#!/usr/bin/env python3
"""Daily activity: one small SAMB token transfer on each farmed chain
(GIWA, Arc, LitVM) to keep a daily on-chain streak. Alternates direction
(main->second / second->main is not possible without second key use; instead
sends 1 SAMB main->second each day). Silent success; prints failures.
Reads contract addresses from activity_log.json.
"""
import json, os, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}
BASE = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(BASE)

CHAINS = {
    "giwa": ("https://sepolia-rpc.giwa.io", 91342),
    "arc": ("https://rpc.testnet.arc.io", 5042002),
    "litvm": ("https://rpc.testnet.liteforge.zeeve.net/", 4441),
    "sepolia": ("https://ethereum-sepolia-rpc.publicnode.com", 11155111),
    "hoodi": ("https://ethereum-hoodi-rpc.publicnode.com", 560048),
}
SECOND = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"

def rpc(url, method, params, retries=4):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            out = json.load(urllib.request.urlopen(req, timeout=40))
            if "error" in out:
                raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise last

def send_with_nonce_retry(url, acct, tx, attempts=3):
    """Send tx, refetching the pending nonce on nonce errors. Parallel jobs
    sharing this wallet (spam cycles, other crons) can race the nonce and
    cause 'nonce too low'; a fresh pending nonce + resend fixes it."""
    last = None
    for i in range(attempts):
        tx["nonce"] = int(rpc(url, "eth_getTransactionCount", [acct.address, "pending"]), 16)
        signed = acct.sign_transaction(tx)
        raw = signed.raw_transaction.hex()
        if not raw.startswith("0x"):
            raw = "0x" + raw
        try:
            return rpc(url, "eth_sendRawTransaction", [raw])
        except Exception as e:
            last = e
            if "nonce" not in str(e).lower() or i == attempts - 1:
                raise
            time.sleep(5 * (i + 1))
    raise last

def main():
    from eth_account import Account
    from eth_utils import to_checksum_address
    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    log = json.load(open("activity_log.json"))
    results = {}

    for name, (url, cid) in CHAINS.items():
        entry = log.get(name) or {}
        token = entry.get("token")
        if not token:
            results[name] = "skipped (no token deployed yet)"
            continue
        try:
            bal = int(rpc(url, "eth_getBalance", [acct.address, "latest"]), 16)
            if bal == 0:
                results[name] = "skipped (no gas balance)"
                continue
            data = "0xa9059cbb" + SECOND.lower().replace("0x", "").rjust(64, "0") + f"{10**18:064x}"
            gas = int(rpc(url, "eth_estimateGas", [{"from": acct.address, "to": token, "data": data}]), 16)
            block = rpc(url, "eth_getBlockByNumber", ["latest", False])
            base = int(block.get("baseFeePerGas", "0x0"), 16)
            try:
                prio = int(rpc(url, "eth_maxPriorityFeePerGas", []), 16)
            except Exception:
                prio = 10**8
            prio = max(prio, 10**8)
            tx = {"type": 2, "chainId": cid, "nonce": 0, "to": to_checksum_address(token),
                  "value": 0, "data": data, "gas": int(gas * 1.3),
                  "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
            h = send_with_nonce_retry(url, acct, tx)
            ok = None
            for _ in range(20):
                time.sleep(4)
                r = rpc(url, "eth_getTransactionReceipt", [h])
                if r:
                    ok = int(r["status"], 16) == 1
                    break
            results[name] = f"{'OK' if ok else 'FAILED'} {h}"
            entry.setdefault("tasks", []).append(
                {"task": "daily_transfer", "tx": h, "ok": bool(ok), "ts": int(time.time())})
            json.dump(log, open("activity_log.json", "w"), indent=2)
        except Exception as e:
            results[name] = f"ERROR {str(e)[:150]}"

    for k, v in results.items():
        print(f"{k}: {v}")
    claim_gvt(acct)
    claim_token(acct, "0x7Fe4A9d12451437119da0Fb1B27Eb499647fD9Fb", "claim()", "pabal pusd")
    claim_token(acct, "0x0b76264Bb1eD80e5FB219828464d0C809567e309", "faucet()", "writ usdc")
    claim_token(acct, "0xD23c5fA0f4029874be6338fdaDC66e81709DAbFf", "faucet()", "writ btc")
    print("DAILY DONE")

GVT = "0x3349D0D92603d534a635d31aBDe1c932d05261fe"  # GiwaVerifiableToken, claimDailyTokens() 24h cooldown

def claim_gvt(acct):
    """Best-effort daily GVT claim on GIWA; cooldown reverts are expected and ignored."""
    from eth_utils import keccak, to_checksum_address
    url, cid = CHAINS["giwa"]
    sel = "0x" + keccak(b"claimDailyTokens()")[:4].hex()
    try:
        # simulate: reverts during cooldown -> skip silently
        rpc(url, "eth_call", [{"from": acct.address, "to": GVT, "data": sel}, "latest"])
    except Exception:
        print("giwa gvt: cooldown (skip)")
        return
    try:
        gas = int(rpc(url, "eth_estimateGas", [{"from": acct.address, "to": GVT, "data": sel}]), 16)
        block = rpc(url, "eth_getBlockByNumber", ["latest", False])
        base = int(block.get("baseFeePerGas", "0x0"), 16)
        try:
            prio = int(rpc(url, "eth_maxPriorityFeePerGas", []), 16)
        except Exception:
            prio = 10**8
        prio = max(prio, 10**8)
        tx = {"type": 2, "chainId": cid, "nonce": 0, "to": to_checksum_address(GVT),
              "value": 0, "data": sel, "gas": int(gas * 1.3),
              "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
        h = send_with_nonce_retry(url, acct, tx)
        print(f"giwa gvt: claimed {h}")
    except Exception as e:
        print(f"giwa gvt: ERROR {str(e)[:150]}")

def claim_token(acct, token, fn_sig, label):
    """Best-effort faucet/claim call on GIWA; cooldown reverts are expected and ignored."""
    from eth_utils import keccak, to_checksum_address
    url, cid = CHAINS["giwa"]
    sel = "0x" + keccak(fn_sig.encode())[:4].hex()
    try:
        rpc(url, "eth_call", [{"from": acct.address, "to": token, "data": sel}, "latest"])
    except Exception:
        print(f"giwa {label}: cooldown (skip)")
        return
    try:
        gas = int(rpc(url, "eth_estimateGas", [{"from": acct.address, "to": token, "data": sel}]), 16)
        block = rpc(url, "eth_getBlockByNumber", ["latest", False])
        base = int(block.get("baseFeePerGas", "0x0"), 16)
        try:
            prio = int(rpc(url, "eth_maxPriorityFeePerGas", []), 16)
        except Exception:
            prio = 10**8
        prio = max(prio, 10**8)
        tx = {"type": 2, "chainId": cid, "nonce": 0, "to": to_checksum_address(token),
              "value": 0, "data": sel, "gas": int(gas * 1.3),
              "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
        h = send_with_nonce_retry(url, acct, tx)
        print(f"giwa {label}: claimed {h}")
    except Exception as e:
        print(f"giwa {label}: ERROR {str(e)[:150]}")

if __name__ == "__main__":
    main()
