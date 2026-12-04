#!/usr/bin/env python3
"""Asentum daily cadence runner (for cron).

1) Daily check-in (streak resets 00:00 UTC): authenticated API loads auto-complete
   the daily:checkin quest (verified 2026-12-03: XP landed 2s after first login;
   no POST claim endpoint exists — probed 404s). We GET /api/me + /api/quests and
   verify done=true, then read streak/XP from /api/me.
2) Faucet: POST /api/faucet (5 ASE / 60 min). 403 "link X first" -> skip gracefully.
3) If the Asentum wallet holds ASE, run asentum-sdk/auras_daily.mjs for up to
   6 Auras swaps + 2 LP adds (daily XP caps 150/90).

Privy token (1h lifetime) cached in asentum_privy.json; re-login via SIWE when stale.
Keys are read from files and never printed. Logs to activity_log.json ("asentum").
"""
import gzip, json, os, subprocess, sys, time, urllib.request, urllib.error, uuid, datetime

DIR = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(DIR)
AIRDROP = "https://airdrop.asentum.com"
RPC = "https://testnet.asentum.com"
ASE_ADDR = "ase173f725r879sprulsgg5gsex938zlt4rqfewecr"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
      "Accept-Encoding": "gzip", "Accept": "application/json",
      "Origin": AIRDROP, "Referer": AIRDROP + "/dashboard"}

def req(url, method="GET", body=None, headers=None, retries=4):
    h = dict(UA)
    if headers: h.update(headers)
    data = json.dumps(body).encode() if body is not None else None
    if data: h["Content-Type"] = "application/json"
    last = None
    for i in range(retries):
        r = urllib.request.Request(url, data=data, headers=h, method=method)
        try:
            resp = urllib.request.urlopen(r, timeout=60)
            d = resp.read()
            if resp.headers.get("Content-Encoding") == "gzip": d = gzip.decompress(d)
            return resp.status, d.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            d = e.read()
            try:
                if e.headers.get("Content-Encoding") == "gzip": d = gzip.decompress(d)
            except Exception: pass
            return e.code, d.decode("utf-8", "ignore")
        except Exception as e:
            last = e
            time.sleep(4 * (i + 1))
    raise last

def relogin():
    """Privy SIWE login (adapted from asentum_privy_login.py, quiet). Returns token.

    Retries with a FRESH nonce on failure (a 422 from siwe/authenticate was seen
    2026-12-04 — likely a stale/consumed nonce); error bodies are included in
    the raised message so the next failure is diagnosable from logs.
    """
    sys.path.insert(0, DIR)
    from farm_lib import load_account
    from eth_account.messages import encode_defunct
    acct = load_account()
    addr = acct.address
    app = "cmq6jimt9001b0cjrwxo31on8"
    last_err = "unknown"
    for attempt in range(3):
        ca_id = str(uuid.uuid4())
        ph = {"privy-app-id": app, "privy-client": "js-sdk-core:0.55.0", "privy-ca-id": ca_id}
        s, t = req("https://auth.privy.io/api/v1/siwe/init", "POST", {"address": addr}, ph)
        if s != 200:
            last_err = f"siwe/init -> {s}: {t[:300]}"
            time.sleep(3)
            continue
        nonce = json.loads(t)["nonce"]
        issued = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        msg = (f"airdrop.asentum.com wants you to sign in with your Ethereum account:\n{addr}\n\n"
               f"By signing, you are proving you own this wallet and logging in. This does not initiate a transaction or cost any fees.\n\n"
               f"URI: https://airdrop.asentum.com\nVersion: 1\nChain ID: 1\nNonce: {nonce}\nIssued At: {issued}\nResources:\n- https://privy.io")
        sig = acct.sign_message(encode_defunct(text=msg)).signature.hex()
        if not sig.startswith("0x"): sig = "0x" + sig
        body = {"signature": sig, "message": msg, "chainId": "eip155:1",
                "walletClientType": "metamask", "connectorType": "injected"}
        s2, t2 = req("https://auth.privy.io/api/v1/siwe/authenticate", "POST", body, ph)
        if s2 != 200:
            last_err = f"siwe/authenticate -> {s2}: {t2[:300]}"
            time.sleep(3)
            continue
        result = json.loads(t2)
        token = result.get("token") or result.get("access_token")
        out = {"token": token, "refresh_token": result.get("refresh_token"),
               "user": result.get("user", {}), "ca_id": ca_id, "address": addr}
        with open("asentum_privy.json", "w") as f:
            json.dump(out, f, indent=2)
        os.chmod("asentum_privy.json", 0o600)
        return token
    raise RuntimeError(last_err)

def api(path, tok, method="GET", body=None):
    return req(AIRDROP + path, method, body, {"Authorization": f"Bearer {tok}"})

def log_task(entry):
    try:
        log = json.load(open("activity_log.json"))
    except Exception:
        log = {}
    sec = log.setdefault("asentum", {"tasks": []})
    if isinstance(sec, dict):
        sec.setdefault("tasks", []).append(entry)
    json.dump(log, open("activity_log.json", "w"), indent=2)

def main():
    ts = int(time.time())
    tok = json.load(open("asentum_privy.json"))["token"]
    s, t = api("/api/me", tok)
    if s in (401, 403):
        try:
            tok = relogin()
        except Exception as e:
            print(f"asentum_daily: relogin failed: {e}")
            log_task({"task": "asentum_daily_run", "ok": False, "ts": ts,
                      "note": f"relogin failed: {str(e)[:400]}"})
            return 1
        s, t = api("/api/me", tok)
    if s != 200:
        print(f"asentum_daily: /api/me -> {s}, aborting")
        log_task({"task": "asentum_daily_run", "ok": False, "ts": ts, "note": f"/api/me -> {s}"})
        return 1
    me = json.loads(t)

    # 1) check-in (auto-completed by authenticated loads; verify via /api/quests)
    s, t = api("/api/quests", tok)
    quests = json.loads(t) if s == 200 else {}
    checkin_done = any(q.get("key") == "daily:checkin" and q.get("done") for q in quests.get("quests", []))
    if not checkin_done:
        # one more authenticated load, then re-read
        api("/api/me", tok)
        s, t = api("/api/quests", tok)
        quests = json.loads(t) if s == 200 else {}
        checkin_done = any(q.get("key") == "daily:checkin" and q.get("done") for q in quests.get("quests", []))
    s, t = api("/api/me", tok)
    if s == 200:
        me = json.loads(t)
    xp = me.get("xp", {})
    streak = xp.get("streak", {}).get("current")
    total_xp = xp.get("total")
    flagged = me.get("user", {}).get("flagged")

    # 2) faucet
    faucet_note = ""
    s, t = api("/api/faucet", tok, method="POST")
    if s == 200:
        faucet_note = "faucet ok"
    elif s == 403 and "link X" in t:
        faucet_note = "faucet skipped: X not linked"
    elif s == 429 or "cooldown" in t.lower() or "wait" in t.lower():
        faucet_note = "faucet cooldown"
    else:
        faucet_note = f"faucet -> {s}"

    # 3) balance + Auras activity if funded
    bal_wei = 0
    try:
        s, t = req(f"{RPC}/balance/{ASE_ADDR}")
        if s == 200:
            bal_wei = int(json.loads(t).get("balance", "0"))
    except Exception:
        pass
    auras = None
    if bal_wei > 10**17:  # > 0.1 ASE
        try:
            out = subprocess.run(["node", "asentum-sdk/auras_daily.mjs"], capture_output=True,
                                 text=True, timeout=600, cwd=DIR)
            lines = [ln for ln in out.stdout.strip().splitlines() if ln.strip()]
            auras = json.loads(lines[-1]) if lines else {"ok": False, "reason": "no output"}
            if out.returncode != 0 and not auras.get("ok"):
                auras["stderr"] = out.stderr[-300:]
        except Exception as e:
            auras = {"ok": False, "reason": f"node helper failed: {e}"}

    summary = (f"asentum_daily: checkin={'done' if checkin_done else 'NOT done'} streak={streak} "
               f"xp={total_xp} flagged={flagged} | {faucet_note} | balance={bal_wei/1e18:.4f} ASE"
               + (f" | auras swaps={auras.get('swaps')} lp={auras.get('lp_adds')}" if auras and auras.get("ok")
                  else (f" | auras skipped ({auras.get('reason')})" if auras else " | auras skipped (no funds)")))
    print(summary)
    log_task({"task": "asentum_daily_run", "ok": bool(checkin_done), "ts": ts,
              "checkin_done": checkin_done, "streak": streak, "total_xp": total_xp,
              "flagged": flagged, "faucet": faucet_note, "balance_wei": str(bal_wei),
              "auras": auras})
    return 0 if checkin_done else 1

if __name__ == "__main__":
    sys.exit(main())
