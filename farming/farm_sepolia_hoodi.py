#!/usr/bin/env python3
"""Core suite on Ethereum Sepolia + Hoodi: deploy SambToken + SambNFT,
mint 3 NFTs, transfer 100 SAMB + NFT#3 + tiny native to second account.
Free-tasks sweep: gas only, hard budget caps per chain.
Fresh pending nonce before EVERY send (concurrent agent transacting).
eth_call simulation before every send. Keys never printed.
"""
import json, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json", "Accept-Encoding": "gzip"}

CHAINS = {
    "sepolia": {"rpc": "https://ethereum-sepolia-rpc.publicnode.com", "chain_id": 11155111,
                "native": "ETH", "explorer": "https://sepolia.etherscan.io", "budget": 0.005},
    "hoodi": {"rpc": "https://ethereum-hoodi-rpc.publicnode.com", "chain_id": 560048,
              "native": "ETH", "explorer": "https://hoodi.etherscan.io", "budget": 0.01},
}

MAIN = "0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7"
SECOND = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"

def rpc(url, method, params, retries=8):
    import gzip
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            resp = urllib.request.urlopen(req, timeout=45)
            data = resp.read()
            if resp.headers.get("Content-Encoding") == "gzip":
                data = gzip.decompress(data)
            out = json.loads(data)
            if "error" in out:
                raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise last

def compile_contracts():
    import solcx
    src = open("contracts/Samb.sol").read()
    out = solcx.compile_source(src, output_values=["abi", "bin"], solc_version="0.8.26")
    contracts = {}
    for k, v in out.items():
        name = k.split(":")[-1]
        contracts[name] = {"abi": v["abi"], "bin": v["bin"]}
    return contracts

def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"

SEL = {
    "transfer": "0xa9059cbb",
    "mint": "0x40c10f19",
    "transferFrom": "0x23b872dd",
}

class Chain:
    def __init__(self, name, cfg, acct):
        self.name, self.cfg, self.acct = name, cfg, acct
        self.url = cfg["rpc"]
        self.spent = 0  # wei of gas+value spent by this script

    def fresh_nonce(self):
        return int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "pending"]), 16)

    def balance(self):
        return int(rpc(self.url, "eth_getBalance", [self.acct.address, "latest"]), 16)

    def simulate(self, to, data="0x", value=0):
        """eth_call simulation; raises RuntimeError on revert. For deploys (to=None) skipped."""
        if to is None:
            return None
        tx = {"from": self.acct.address, "to": to, "data": data, "value": hex(value)}
        return rpc(self.url, "eth_call", [tx, "latest"])

    def send(self, to, data="0x", value=0, gas=None, label=""):
        from eth_utils import to_checksum_address
        if to:
            to = to_checksum_address(to)
        # simulate first (non-deploy)
        if to is not None:
            self.simulate(to, data, value)
        if gas is None:
            gas = int(rpc(self.url, "eth_estimateGas",
                          [{"from": self.acct.address, "to": to, "value": hex(value), "data": data}]), 16)
            gas = int(gas * 1.3)
        block = rpc(self.url, "eth_getBlockByNumber", ["latest", False])
        base = int(block.get("baseFeePerGas", "0x0"), 16)
        try:
            prio = int(rpc(self.url, "eth_maxPriorityFeePerGas", []), 16)
        except Exception:
            prio = 10**8
        prio = max(prio, 10**8)  # floor 0.1 gwei
        max_fee = max(base * 2 + prio, 10**9)  # floor 1 gwei
        # budget guard: realistic effective price ~ base + priority (maxFee is only a cap)
        est_price = base + prio
        est_cost = gas * est_price + value
        budget_wei = int(self.cfg["budget"] * 10**18)
        if self.spent + est_cost > budget_wei:
            raise RuntimeError(f"BUDGET: {label} est {est_cost/1e18:.6f} would exceed cap "
                               f"{self.cfg['budget']} (spent so far {self.spent/1e18:.6f})")
        from eth_utils import keccak as _keccak
        h = None
        for attempt in range(3):
            nonce = self.fresh_nonce()
            tx = {"type": 2, "chainId": self.cfg["chain_id"], "nonce": nonce, "to": to,
                  "value": value, "data": data, "gas": gas,
                  "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
            signed = self.acct.sign_transaction(tx)
            raw = signed.raw_transaction.hex()
            if not raw.startswith("0x"):
                raw = "0x" + raw
            local_hash = "0x" + _keccak(bytes.fromhex(raw[2:])).hex()
            try:
                h = rpc(self.url, "eth_sendRawTransaction", [raw])
                break
            except RuntimeError as e:
                msg = str(e).lower()
                if "already known" in msg:
                    h = local_hash  # tx already in mempool (retry double-send); poll by local hash
                    break
                if "nonce too low" in msg or "replacement" in msg:
                    time.sleep(3)
                    continue
                raise
        if h is None:
            raise RuntimeError(f"send failed after retries: {label}")
        for _ in range(45):
            time.sleep(4)
            r = rpc(self.url, "eth_getTransactionReceipt", [h])
            if r:
                ok = int(r["status"], 16) == 1
                gas_used = int(r["gasUsed"], 16)
                eff_price = int(r.get("effectiveGasPrice", "0x0"), 16)
                self.spent += gas_used * eff_price + value
                return h, ok, r
        return h, None, None

def main():
    from eth_account import Account
    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    assert acct.address.lower() == MAIN.lower()

    contracts = compile_contracts()
    print("compiled:", list(contracts.keys()))

    log = json.load(open("activity_log.json"))

    for cname, cfg in CHAINS.items():
        print(f"\n=== {cname.upper()} (chain {cfg['chain_id']}) ===")
        entry = log.setdefault(cname, {"tasks": []})
        try:
            ch = Chain(cname, cfg, acct)
            ch.spent = int(entry.get("core_suite_spend_eth", 0) * 10**18)  # carry over prior runs
            bal = ch.balance()
            print(f"balance: {bal/1e18:.6f} ETH, budget cap: {cfg['budget']} ETH")
            if bal == 0:
                print("NO BALANCE — skipping chain")
                continue

            done = {t["task"] for t in entry["tasks"] if t.get("ok")}

            # 1. deploy SambToken
            if entry.get("token") and "deploy_erc20" in done:
                token = entry["token"]
                print(f"SambToken already deployed: {token}")
            else:
                h, ok, r = ch.send(None, "0x" + contracts["SambToken"]["bin"], label="deploy_erc20")
                token = r["contractAddress"] if r else None
                print(f"deploy SambToken: {h} ok={ok} addr={token} spent={ch.spent/1e18:.6f}")
                entry["token"] = token
                entry["tasks"].append({"task": "deploy_erc20", "tx": h, "ok": ok, "contract": token, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
                done = {t["task"] for t in entry["tasks"] if t.get("ok")}

            # 2. deploy SambNFT
            if entry.get("nft") and "deploy_erc721" in done:
                nft = entry["nft"]
                print(f"SambNFT already deployed: {nft}")
            else:
                h, ok, r = ch.send(None, "0x" + contracts["SambNFT"]["bin"], label="deploy_erc721")
                nft = r["contractAddress"] if r else None
                print(f"deploy SambNFT: {h} ok={ok} addr={nft} spent={ch.spent/1e18:.6f}")
                entry["nft"] = nft
                entry["tasks"].append({"task": "deploy_erc721", "tx": h, "ok": ok, "contract": nft, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
                done = {t["task"] for t in entry["tasks"] if t.get("ok")}

            # 3. mint 3 NFTs
            for tid in (1, 2, 3):
                if f"mint_nft_{tid}" in done:
                    continue
                h, ok, _ = ch.send(nft, SEL["mint"] + enc_addr(acct.address) + enc_uint(tid), label=f"mint_nft_{tid}")
                print(f"mint NFT #{tid}: {h} ok={ok} spent={ch.spent/1e18:.6f}")
                entry["tasks"].append({"task": f"mint_nft_{tid}", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 4. transfer 100 SAMB to second
            if "transfer_token" not in done:
                h, ok, _ = ch.send(token, SEL["transfer"] + enc_addr(SECOND) + enc_uint(100 * 10**18), label="transfer_token")
                print(f"transfer 100 SAMB -> second: {h} ok={ok} spent={ch.spent/1e18:.6f}")
                entry["tasks"].append({"task": "transfer_token", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 5. transfer NFT #3 to second
            if "transfer_nft" not in done:
                h, ok, _ = ch.send(nft, SEL["transferFrom"] + enc_addr(acct.address) + enc_addr(SECOND) + enc_uint(3), label="transfer_nft")
                print(f"transfer NFT #3 -> second: {h} ok={ok} spent={ch.spent/1e18:.6f}")
                entry["tasks"].append({"task": "transfer_nft", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 6. tiny native transfer to second (estimated gas: recipient may execute code, e.g. 7702)
            if "native_transfer" not in done:
                amt = int(0.0001 * 10**18)
                h, ok, _ = ch.send(SECOND, "0x", value=amt, label="native_transfer")
                print(f"native transfer {amt/1e18} ETH -> second: {h} ok={ok} spent={ch.spent/1e18:.6f}")
                entry["tasks"].append({"task": "native_transfer", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            entry["core_suite_spend_eth"] = ch.spent / 1e18
            json.dump(log, open("activity_log.json", "w"), indent=2)
            print(f"{cname} core suite DONE, total spent {ch.spent/1e18:.6f} ETH")
        except Exception as e:
            print(f"{cname} ERROR: {str(e)[:400]}")
            entry["error"] = str(e)[:400]
            json.dump(log, open("activity_log.json", "w"), indent=2)

    print("\nDONE")

if __name__ == "__main__":
    main()
