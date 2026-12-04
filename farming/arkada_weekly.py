#!/usr/bin/env python3
"""Arkada LitVM WEEKLY re-claim runner (for cron, run after each 7d restart).

Weekly campaigns (80 LitPT each): magnetar, tachyonfi, litgames, zns, nothing,
aidm, litpump, chainstreak, weekly-aura. Definitions in arkada_litvm_quests.json.

Per quest, in sequence order:
  1) POST check-quest. If already completed -> skip (current cycle done).
  2) If not completed and the quest has a link_requests check ("any successful tx
     to contract X after compareTime", N>=1): parse validAddresses + required count
     from the expression (regex only — expressions are data, never executed),
     send minimal txs (owner() simulated first, fallback 1-wei transfer),
     wait for explorer indexing, re-check.
  3) No-check quests are completed by check-quest itself (arkada_batch pattern).

Best-effort per quest. Total LitVM spend budget 0.002 zkLTC. Rate limit respected
(~11s between check-quest calls, 429 retry). Logs to activity_log.json ("litvm")
and arkada_weekly_results.json. Keys never printed.
"""
import gzip, json, os, re, sys, time, urllib.request
import arkada_lib as A

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json", "Accept-Encoding": "gzip"}
RPC = "https://rpc.testnet.liteforge.zeeve.net/"
EXPLORER = "https://explorer.testnet.liteforge.zeeve.net"
DIR = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(DIR)
MAIN = "0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7"
BUDGET = int(0.002 * 10**18)
OWNER_SEL = "0x8da5cb5b"  # owner()
spent = 0

def rpc(method, params, retries=6):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(RPC, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            with urllib.request.urlopen(req, timeout=40) as r:
                raw = r.read()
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
from eth_utils import keccak, to_checksum_address
keys = json.load(open("multichain_keys.json"))
acct = Account.from_key(keys["evm"]["private_key"])
assert acct.address.lower() == MAIN.lower()

def sim_ok(to, data, value=0):
    try:
        rpc("eth_call", [{"from": MAIN, "to": to_checksum_address(to), "data": data, "value": hex(value)}, "latest"])
        return True
    except Exception:
        return False

def send(to, data="0x", value=0, label=""):
    global spent
    to = to_checksum_address(to)
    rpc("eth_call", [{"from": MAIN, "to": to, "data": data, "value": hex(value)}, "latest"])  # simulate first
    gas = int(rpc("eth_estimateGas", [{"from": MAIN, "to": to, "value": hex(value), "data": data}]), 16)
    gas = max(int(gas * 1.3), 100000)  # Orbit native-tx floor pattern
    block = rpc("eth_getBlockByNumber", ["latest", False])
    base = int(block.get("baseFeePerGas", "0x0"), 16)
    try:
        prio = int(rpc("eth_maxPriorityFeePerGas", []), 16)
    except Exception:
        prio = 10**8
    prio = max(prio, 10**8)
    est = gas * (base + prio) + value
    if spent + est > BUDGET:
        raise RuntimeError(f"BUDGET: {label} est {est/1e18:.6f} + spent {spent/1e18:.6f} > 0.002")
    h = None
    for attempt in range(4):
        nonce = int(rpc("eth_getTransactionCount", [MAIN, "pending"]), 16)  # fresh pending nonce
        tx = {"type": 2, "chainId": 4441, "nonce": nonce, "to": to, "value": value, "data": data,
              "gas": gas, "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
        signed = acct.sign_transaction(tx)
        raw = signed.raw_transaction.hex()
        if not raw.startswith("0x"):
            raw = "0x" + raw
        local = "0x" + keccak(bytes.fromhex(raw[2:])).hex()
        try:
            h = rpc("eth_sendRawTransaction", [raw])
            break
        except RuntimeError as e:
            m = str(e).lower()
            if "already known" in m:
                h = local; break
            if "nonce" in m:
                time.sleep(3); continue
            raise
    for _ in range(40):
        time.sleep(4)
        r = rpc("eth_getTransactionReceipt", [h])
        if r:
            ok = int(r["status"], 16) == 1
            spent += int(r["gasUsed"], 16) * int(r.get("effectiveGasPrice", "0x0"), 16) + value
            print(f"  {label}: tx={h} ok={ok} spent_total={spent/1e18:.6f}")
            return h, ok
    print(f"  {label}: tx={h} no receipt yet")
    return h, None

tok_ref = {"tok": None, "uid": None}
def get_token(force=False):
    if force or not tok_ref["tok"]:
        if force:
            tok_ref["tok"], tok_ref["uid"] = A.login()
        else:
            tok_ref["tok"], tok_ref["uid"] = A.token()
    return tok_ref["tok"]

def check(qid, label):
    tok = get_token()
    st, d = None, {}
    for i in range(4):
        st, d = A.check_quest(qid, tok)
        if st == 429:
            time.sleep(12); continue
        if st == 401:
            tok = get_token(force=True); continue
        break
    comp = d.get("isCompleted") if isinstance(d, dict) else None
    print(f"  check {label}: {st} completed={comp}" + (f" {json.dumps(d)[:150]}" if not comp else ""))
    time.sleep(11)  # respect ~10s rate limit
    return bool(comp), st, d

def parse_check(quest):
    """Extract (validAddresses, requiredCount) from a link_requests expression. Data only."""
    for c in quest.get("value", {}).get("checks", []):
        expr = c.get("expression", "")
        m = re.search(r"validAddresses\s*=\s*\[([^\]]*)\]", expr)
        if not m:
            continue
        addrs = re.findall(r"0x[0-9a-fA-F]{40}", m.group(1))
        n = re.search(r"matchedCount\s*>=\s*(\d+)", expr)
        return addrs, int(n.group(1)) if n else 1
    return [], 0

def log_task(entry):
    log = json.load(open("activity_log.json"))
    log.setdefault("litvm", {"tasks": []})["tasks"].append(entry)
    json.dump(log, open("activity_log.json", "w"), indent=2)

def main():
    quests = json.load(open("arkada_litvm_quests.json"))
    weekly = {k: v for k, v in quests.items() if "weekly" in k}
    results = {}
    all_already = True
    for slug, camp in weekly.items():
        print(f"\n== {slug} ({camp.get('name')}) cycle {camp.get('started_at')} -> {camp.get('finished_at')}")
        camp_res = []
        for q in sorted(camp["quests"], key=lambda x: x.get("sequence", 0)):
            label = f"{slug} [{q['name']}]"
            try:
                done, st, d = check(q["id"], label)
                if done:
                    camp_res.append({"quest": q["name"], "id": q["id"], "status": "already_completed"})
                    continue
                all_already = False
                addrs, need = parse_check(q)
                if not addrs:
                    camp_res.append({"quest": q["name"], "id": q["id"], "status": "not_completed",
                                     "note": "no on-chain check parsed; server response kept", "server": str(d)[:200]})
                    continue
                # redo minimal on-chain txs
                txs = []
                sent_ok = 0
                for addr in addrs:
                    if sent_ok >= need:
                        break
                    if sim_ok(addr, OWNER_SEL):
                        data, value, kind = OWNER_SEL, 0, "owner()"
                    elif sim_ok(addr, "0x", 1):
                        data, value, kind = "0x", 1, "1wei"
                    else:
                        print(f"  {label}: no minimal tx simulates OK on {addr}")
                        continue
                    for _ in range(need - sent_ok):
                        h, ok = send(addr, data, value, f"{label} {kind}")
                        txs.append(h)
                        if ok:
                            sent_ok += 1
                if sent_ok:
                    print("  waiting 30s for explorer indexing...")
                    time.sleep(30)
                    done2, st2, d2 = check(q["id"], label + " (after txs)")
                    camp_res.append({"quest": q["name"], "id": q["id"],
                                     "status": "completed" if done2 else "tx_sent_not_credited",
                                     "txs": txs, "server": str(d2)[:200]})
                else:
                    camp_res.append({"quest": q["name"], "id": q["id"], "status": "blocked",
                                     "note": "no minimal tx could be sent", "txs": txs})
            except Exception as e:
                print(f"  {label} ERROR {str(e)[:200]}")
                camp_res.append({"quest": q["name"], "id": q["id"], "status": "error", "note": str(e)[:200]})
        results[slug] = camp_res

    json.dump({"results": results, "spent_zkltc": spent / 1e18, "ts": int(time.time())},
              open("arkada_weekly_results.json", "w"), indent=1)
    n_done = sum(1 for v in results.values() for r in v if r["status"] in ("already_completed", "completed"))
    n_total = sum(len(v) for v in results.values())
    log_task({"task": "arkada_weekly_run", "ok": n_done == n_total, "ts": int(time.time()),
              "quests_done": n_done, "quests_total": n_total, "spent_zkltc": spent / 1e18,
              "all_already_completed": all_already})
    print(f"\nSUMMARY: {n_done}/{n_total} weekly quests completed; spent {spent/1e18:.6f} zkLTC (budget 0.002)")
    if all_already:
        print("All weekly quests already completed — current cycle not restarted yet (or just finished). Nothing to redo.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
