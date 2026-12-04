#!/usr/bin/env python3
"""Arkada API helper: SIWE-style signup (fixed message), JWT auth, quest check/complete.
Token cached in arkada_auth.json. Never prints keys.
"""
import gzip, http.client, json, os, time, urllib.request, urllib.error

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Accept-Encoding": "gzip", "Accept": "application/json", "Content-Type": "application/json"}
BASE = "https://app-api.arkada.gg"
MSG = "Welcome to Arkada!\n\nThis request will not trigger a blockchain transaction or cost any gas fees.\n\nIt's needed to authenticate your wallet address."
DIR = os.path.expanduser("~/workspace/flop-airdrop")

def _req(method, path, body=None, token=None, tries=4):
    data = json.dumps(body).encode() if body is not None else None
    headers = dict(UA)
    if token:
        headers["Authorization"] = f"Bearer {token}"
    last = None
    for i in range(tries):
        req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
        try:
            r = urllib.request.urlopen(req, timeout=40)
            raw = r.read()
            try: raw = gzip.decompress(raw)
            except Exception: pass
            return r.status, json.loads(raw) if raw else {}
        except http.client.IncompleteRead as e:
            raw = e.partial
            try: raw = gzip.decompress(raw)
            except Exception: pass
            try: return 200, json.loads(raw)
            except Exception:
                last = e
                time.sleep(2 * (i + 1))
                continue
        except urllib.error.HTTPError as e:
            b = e.read()
            try: b = gzip.decompress(b)
            except Exception: pass
            try: return e.code, json.loads(b)
            except Exception: return e.code, {"raw": b.decode("utf-8", "ignore")[:300]}
        except Exception as e:
            last = e
            time.sleep(2 * (i + 1))
    raise last

def login(chain_id=4441):
    from eth_account import Account
    from eth_account.messages import encode_defunct
    keys = json.load(open(os.path.join(DIR, "multichain_keys.json")))
    acct = Account.from_key(keys["evm"]["private_key"])
    sig = "0x" + acct.sign_message(encode_defunct(text=MSG)).signature.hex()
    st, d = _req("POST", "/auth/signup", {"address": acct.address, "signature": sig, "chainId": chain_id})
    if st not in (200, 201):
        raise RuntimeError(f"signup failed {st}: {d}")
    json.dump(d, open(os.path.join(DIR, "arkada_auth.json"), "w"), indent=1)
    return d["user"]["accessToken"], d["user"]["user"]["id"]

def token():
    p = os.path.join(DIR, "arkada_auth.json")
    if os.path.exists(p):
        d = json.load(open(p))
        return d["user"]["accessToken"], d["user"]["user"]["id"]
    return login()

def get(path, tok):
    return _req("GET", path, token=tok)

def post(path, body, tok):
    return _req("POST", path, body, token=tok)

def check_quest(qid, tok):
    return post("/quests/check-quest", {"id": qid}, tok)

def complete_quest(qid, tok):
    return post("/quests/complete-quest", {"id": qid}, tok)

def completions(user_id, tok):
    return get(f"/quests/completions/user/{user_id}", tok)
