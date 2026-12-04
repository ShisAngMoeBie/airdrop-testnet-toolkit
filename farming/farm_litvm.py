#!/usr/bin/env python3
"""LitVM LiteForge (chain 4441) farming: deploy SambToken + SambNFT, mint, transfer.
Reuses patterns from farm_arc_giwa.py. Logs to activity_log.json under "litvm".
"""
import json, os, sys, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}
RPC = "https://rpc.testnet.liteforge.zeeve.net/"
CHAIN_ID = 4441
BASE = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(BASE)

def rpc(method, params, retries=5):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(RPC, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            out = json.load(urllib.request.urlopen(req, timeout=45))
            if "error" in out:
                raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise last

def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"
SEL = {"transfer": "0xa9059cbb", "mint": "0x40c10f19", "transferFrom": "0x23b872dd"}

def main():
    from eth_account import Account
    from eth_utils import to_checksum_address
    import solcx

    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    second = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"
    print("main:", acct.address)

    src = open("contracts/Samb.sol").read()
    out = solcx.compile_source(src, output_values=["abi", "bin"], solc_version="0.8.26")
    contracts = {k.split(":")[-1]: v["bin"] for k, v in out.items()}

    try:
        log = json.load(open("activity_log.json"))
    except Exception:
        log = {}
    entry = log.setdefault("litvm", {"tasks": []})
    done = {t["task"] for t in entry["tasks"] if t.get("ok")}

    bal = int(rpc("eth_getBalance", [acct.address, "latest"]), 16)
    print(f"balance: {bal/1e18:.6f} zkLTC")
    if bal == 0:
        print("NO BALANCE — claim faucet first")
        return

    nonce = int(rpc("eth_getTransactionCount", [acct.address, "pending"]), 16)

    def send(to, data="0x", value=0, gas=None):
        nonlocal nonce
        if to:
            to = to_checksum_address(to)
        if gas is None:
            gas = int(rpc("eth_estimateGas", [{"from": acct.address, "to": to, "value": hex(value), "data": data}]), 16)
            gas = int(gas * 1.3)
        block = rpc("eth_getBlockByNumber", ["latest", False])
        base = int(block.get("baseFeePerGas", "0x0"), 16)
        try:
            prio = int(rpc("eth_maxPriorityFeePerGas", []), 16)
        except Exception:
            prio = 10**8
        prio = max(prio, 10**8)
        max_fee = max(base * 2 + prio, 10**9)
        tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": to, "value": value,
              "data": data, "gas": gas, "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
        signed = acct.sign_transaction(tx)
        raw = signed.raw_transaction.hex()
        if not raw.startswith("0x"):
            raw = "0x" + raw
        h = rpc("eth_sendRawTransaction", [raw])
        nonce += 1
        for _ in range(30):
            time.sleep(4)
            r = rpc("eth_getTransactionReceipt", [h])
            if r:
                return h, int(r["status"], 16) == 1, r
        return h, None, None

    def record(task, h, ok, extra=None):
        e = {"task": task, "tx": h, "ok": ok, "ts": int(time.time())}
        if extra:
            e.update(extra)
        entry["tasks"].append(e)
        json.dump(log, open("activity_log.json", "w"), indent=2)

    if entry.get("token") and "deploy_erc20" in done:
        token = entry["token"]; print("SambToken exists:", token)
    else:
        h, ok, r = send(None, "0x" + contracts["SambToken"])
        token = r["contractAddress"] if r else None
        print(f"deploy SambToken: {h} ok={ok} addr={token}")
        entry["token"] = token; record("deploy_erc20", h, ok, {"contract": token})

    if entry.get("nft") and "deploy_erc721" in done:
        nft = entry["nft"]; print("SambNFT exists:", nft)
    else:
        h, ok, r = send(None, "0x" + contracts["SambNFT"])
        nft = r["contractAddress"] if r else None
        print(f"deploy SambNFT: {h} ok={ok} addr={nft}")
        entry["nft"] = nft; record("deploy_erc721", h, ok, {"contract": nft})

    for tid in (1, 2, 3):
        if f"mint_nft_{tid}" in done:
            continue
        h, ok, _ = send(nft, SEL["mint"] + enc_addr(acct.address) + enc_uint(tid))
        print(f"mint NFT #{tid}: {h} ok={ok}"); record(f"mint_nft_{tid}", h, ok)

    if "transfer_token" not in done:
        h, ok, _ = send(token, SEL["transfer"] + enc_addr(second) + enc_uint(100 * 10**18))
        print(f"transfer 100 SAMB: {h} ok={ok}"); record("transfer_token", h, ok)

    if "transfer_nft" not in done:
        h, ok, _ = send(nft, SEL["transferFrom"] + enc_addr(acct.address) + enc_addr(second) + enc_uint(3))
        print(f"transfer NFT #3: {h} ok={ok}"); record("transfer_nft", h, ok)

    if "native_transfer" not in done:
        h, ok, _ = send(second, "0x", value=int(0.001 * 10**18), gas=100000)
        print(f"native transfer 0.001 zkLTC: {h} ok={ok}"); record("native_transfer", h, ok)

    print("LITVM DONE")

if __name__ == "__main__":
    main()
