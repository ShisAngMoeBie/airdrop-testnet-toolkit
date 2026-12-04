#!/usr/bin/env python3
"""X1 EcoChain (Maculatus) faucet claim via API:
GET testnet-api.x1eco.com/signin?address= -> message
sign -> POST /signin -> token
GET nft-api.x1eco.com/testnet/faucet?address= (Authorization: token)
Then verify X1T balance via RPC. Keys never printed.
"""
import gzip, json, time, urllib.request, urllib.error, os

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Accept-Encoding": "gzip", "Content-Type": "application/json"}
DIR = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(DIR)
MAIN = "0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7"
API = "https://testnet-api.x1eco.com"
NFTAPI = "https://nft-api.x1eco.com"
X1RPC = "https://maculatus-rpc.x1eco.com"

def req(method, url, body=None, headers=None, tries=4):
    data = json.dumps(body).encode() if body is not None else None
    h = dict(UA)
    if headers: h.update(headers)
    last = None
    for i in range(tries):
        r = urllib.request.Request(url, data=data, headers=h, method=method)
        try:
            resp = urllib.request.urlopen(r, timeout=40)
            raw = resp.read()
            try: raw = gzip.decompress(raw)
            except Exception: pass
            return resp.status, raw.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            b = e.read()
            try: b = gzip.decompress(b)
            except Exception: pass
            return e.code, b.decode("utf-8", "ignore")
        except Exception as e:
            last = e; time.sleep(3 * (i + 1))
    raise last

def rpc(method, params, retries=6):
    last = None
    for i in range(retries):
        try:
            r = urllib.request.Request(X1RPC, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            resp = urllib.request.urlopen(r, timeout=40)
            raw = resp.read()
            try: raw = gzip.decompress(raw)
            except Exception: pass
            out = json.loads(raw)
            if "error" in out:
                raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e; time.sleep(3 * (i + 1))
    raise last

from eth_account import Account
from eth_account.messages import encode_defunct
keys = json.load(open("multichain_keys.json"))
acct = Account.from_key(keys["evm"]["private_key"])
assert acct.address.lower() == MAIN.lower()

bal_before = int(rpc("eth_getBalance", [MAIN, "latest"]), 16)
print(f"X1T balance before: {bal_before/1e18:.6f}")

st, txt = req("GET", f"{API}/signin?address={MAIN}")
print("signin GET:", st, txt[:200])
msg = json.loads(txt)["message"]
print("message:", msg[:120])
sig = "0x" + acct.sign_message(encode_defunct(text=msg)).signature.hex()
st, txt = req("POST", f"{API}/signin", {"signature": sig, "address": MAIN, "ref_code": ""})
print("signin POST:", st, txt[:200])
d = json.loads(txt)
token = d["token"]
json.dump({"token": token, "user": d.get("user")}, open("x1_auth.json", "w"), indent=1)
print("token saved to x1_auth.json")

st, txt = req("GET", f"{NFTAPI}/testnet/faucet?address={MAIN}", headers={"Authorization": token})
print("faucet:", st, txt[:300])

for i in range(10):
    time.sleep(6)
    bal = int(rpc("eth_getBalance", [MAIN, "latest"]), 16)
    print(f"X1T balance: {bal/1e18:.6f}")
    if bal > bal_before:
        break

log = json.load(open("activity_log.json"))
entry = log.setdefault("x1", {"tasks": []})
entry["tasks"].append({"task": "x1_faucet_claim", "tx": None, "ok": bal > bal_before,
                       "balance_x1t": bal / 1e18, "ts": int(time.time()),
                       "note": "API faucet via nft-api.x1eco.com/testnet/faucet"})
json.dump(log, open("activity_log.json", "w"), indent=2)
print("DONE")
