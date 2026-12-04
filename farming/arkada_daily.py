#!/usr/bin/env python3
"""Arkada LitVM DAILY quests runner (for the daily cron job).
1) Verify Wallet Daily: POST /wallet/verify -> NetworkStatusV2.updateStatusV2 tx -> check-quest
2) ZNS GM / LitVMSwap Swap / LiteSwap Swap dailies: check-quest only (no on-chain check)
Safe to re-run: completed quests return isCompleted without double-credit.
"""
import gzip, json, os, time, urllib.request
import arkada_lib as A

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json", "Accept-Encoding": "gzip"}
RPC = "https://rpc.testnet.liteforge.zeeve.net/"
CHAIN_ID = 4441
PROXY = "0x3db744585f892dc77750b2f4376B4Fc1Dd66d510"
DIR = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(DIR)

DAILY_CHECK_ONLY = {
    "zns_gm": "64db1cbc-6e49-4188-8f3f-97e75453f5bf",
    "litvmswap_swap": "262d0a3c-c266-4946-9332-0fcbaa0e4edd",
    "liteswap_swap": "0f676fda-594b-4db2-a5b5-0110383cdbc8",
}
VERIFY_QUEST = "877a31b5-9f00-4c4e-8550-9f89abce4b06"

def rpc(method, params, retries=5):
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
            last = e
            time.sleep(3 * (i + 1))
    raise last

def check(qid, tok, label):
    for i in range(4):
        st, d = A.check_quest(qid, tok)
        if st == 429:
            time.sleep(12)
            continue
        break
    comp = d.get("isCompleted") if isinstance(d, dict) else None
    print(f"{label}: {st} completed={comp}")
    time.sleep(3)
    return comp

def main():
    from eth_account import Account
    from eth_abi import encode as abi_encode
    from eth_utils import keccak, to_checksum_address
    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    MAIN = acct.address
    tok, uid = A.token()

    results = {}
    # 1) Verify Wallet Daily
    data = None
    for i in range(3):
        st, d = A.post("/wallet/verify", {"address": MAIN, "chainId": CHAIN_ID}, tok)
        if st in (200, 201):
            data = d
            break
        time.sleep(65 if st == 429 else 10)
    txh = None
    if data:
        p = data["data"]
        price = int(p["price"])
        sel = keccak(text="updateStatusV2((address,uint256,uint256,uint8,(address,uint256)[]),bytes)")[:4]
        referrals = [(to_checksum_address(r["referral"]), int(r["bps"])) for r in p.get("referrals", [])]
        encoded = abi_encode(
            ["(address,uint256,uint256,uint8,(address,uint256)[])", "bytes"],
            [(to_checksum_address(p["user"]), int(p["nonce"]), price, int(p["newStatus"]), referrals),
             bytes.fromhex(data["signature"][2:])])
        calldata = "0x" + (sel + encoded).hex()
        try:
            rpc("eth_call", [{"from": MAIN, "to": PROXY, "data": calldata, "value": hex(price)}, "latest"])
            for attempt in range(5):
                nonce = int(rpc("eth_getTransactionCount", [MAIN, "pending"]), 16)
                gas = int(rpc("eth_estimateGas", [{"from": MAIN, "to": PROXY, "value": hex(price), "data": calldata}]), 16)
                gas = max(int(gas * 1.3), 100000)
                block = rpc("eth_getBlockByNumber", ["latest", False])
                base = int(block.get("baseFeePerGas", "0x0"), 16)
                try:
                    prio = int(rpc("eth_maxPriorityFeePerGas", []), 16)
                except Exception:
                    prio = 10**8
                prio = max(prio, 10**8)
                tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": to_checksum_address(PROXY),
                      "value": price, "data": calldata, "gas": gas,
                      "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
                signed = acct.sign_transaction(tx)
                raw = signed.raw_transaction.hex()
                if not raw.startswith("0x"):
                    raw = "0x" + raw
                try:
                    txh = rpc("eth_sendRawTransaction", [raw])
                    break
                except RuntimeError as e:
                    if "nonce" in str(e).lower():
                        time.sleep(3)
                        continue
                    raise
            for _ in range(30):
                time.sleep(4)
                r = rpc("eth_getTransactionReceipt", [txh])
                if r:
                    break
        except Exception as e:
            print("verify tx failed:", str(e)[:200])
    print("verify tx:", txh)
    if txh:
        time.sleep(30)
        results["verify_wallet"] = check(VERIFY_QUEST, tok, "verify_wallet")
    else:
        results["verify_wallet"] = False

    # 2) check-only dailies
    for label, qid in DAILY_CHECK_ONLY.items():
        results[label] = check(qid, tok, label)

    log = json.load(open("activity_log.json"))
    entry = log.setdefault("litvm", {"tasks": []})
    entry["tasks"].append({"task": "arkada_daily_run", "tx": txh, "ok": all(results.values()),
                           "results": results, "ts": int(time.time())})
    json.dump(log, open("activity_log.json", "w"), indent=2)
    print("daily results:", results)

if __name__ == "__main__":
    main()
