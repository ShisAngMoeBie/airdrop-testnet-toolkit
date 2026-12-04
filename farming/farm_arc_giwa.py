#!/usr/bin/env python3
"""Deploy SambToken (ERC20) + SambNFT (ERC721) and run basic activity tasks
on GIWA Sepolia and Arc Testnet. Keys are read from local files, never printed.
Results are appended to activity_log.json.
"""
import json, sys, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}

CHAINS = {
    "giwa": {"rpc": "https://sepolia-rpc.giwa.io", "chain_id": 91342, "native": "ETH",
             "explorer": "https://sepolia-explorer.giwa.io", "weth": "0x4200000000000000000000000000000000000006"},
    "arc": {"rpc": "https://rpc.testnet.arc.io", "chain_id": 5042002, "native": "USDC",
            "explorer": "https://testnet.arcscan.app", "weth": None},
}

def rpc(url, method, params, retries=5):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=json.dumps(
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

SEL = {  # function selectors
    "transfer": "0xa9059cbb",        # transfer(address,uint256)
    "mint": "0x40c10f19",            # mint(address,uint256)
    "transferFrom": "0x23b872dd",    # transferFrom(address,address,uint256)
    "deposit": "0xd0e30db0",         # deposit()
    "withdraw": "0x2e1a7d4d",        # withdraw(uint256)
}

class Chain:
    def __init__(self, name, cfg, acct):
        self.name, self.cfg, self.acct = name, cfg, acct
        self.url = cfg["rpc"]
        self.nonce = int(rpc(self.url, "eth_getTransactionCount", [acct.address, "pending"]), 16)

    def send(self, to, data="0x", value=0, gas=None):
        from eth_utils import to_checksum_address
        if to:
            to = to_checksum_address(to)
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
        prio = max(prio, 10**8)
        max_fee = max(base * 2 + prio, 10**9)
        tx = {"type": 2, "chainId": self.cfg["chain_id"], "nonce": self.nonce, "to": to,
              "value": value, "data": data, "gas": gas,
              "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
        signed = self.acct.sign_transaction(tx)
        raw = signed.raw_transaction.hex()
        if not raw.startswith("0x"):
            raw = "0x" + raw
        h = rpc(self.url, "eth_sendRawTransaction", [raw])
        self.nonce += 1
        for _ in range(30):
            time.sleep(4)
            r = rpc(self.url, "eth_getTransactionReceipt", [h])
            if r:
                ok = int(r["status"], 16) == 1
                return h, ok, r
        return h, None, None

def main():
    from eth_account import Account
    from bip_utils import Bip39SeedGenerator, Bip44, Bip44Coins, Bip44Changes

    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    assert acct.address.lower() == keys["evm"]["address"].lower()

    # second account (index 1) as transfer counterparty — address only
    ident = json.load(open("identity.json"))
    seed = Bip39SeedGenerator(ident["wallet"]["mnemonic"]).Generate()
    ctx = Bip44.FromSeed(seed, Bip44Coins.ETHEREUM).Purpose().Coin().Account(0).Change(Bip44Changes.CHAIN_EXT).AddressIndex(1)
    second = ctx.PublicKey().ToAddress()
    print("main:", acct.address, "| second:", second)

    contracts = compile_contracts()
    print("compiled:", list(contracts.keys()))

    try:
        log = json.load(open("activity_log.json"))
    except Exception:
        log = {}

    for cname, cfg in CHAINS.items():
        print(f"\n=== {cname.upper()} (chain {cfg['chain_id']}) ===")
        entry = log.setdefault(cname, {"tasks": []})
        try:
            ch = Chain(cname, cfg, acct)
            bal = int(rpc(cfg["rpc"], "eth_getBalance", [acct.address, "latest"]), 16)
            print(f"balance: {bal/1e18:.6f} {cfg['native']}, nonce {ch.nonce}")
            if bal == 0:
                print("NO BALANCE — skipping chain")
                continue

            # 1. deploy ERC20 (resume-aware)
            done = {t["task"] for t in entry["tasks"] if t.get("ok")}
            if entry.get("token") and "deploy_erc20" in done:
                token = entry["token"]
                print(f"SambToken already deployed: {token}")
            else:
                h, ok, r = ch.send(None, "0x" + contracts["SambToken"]["bin"])
                token = r["contractAddress"] if r else None
                print(f"deploy SambToken: {h} ok={ok} addr={token}")
                entry["token"] = token
                entry["tasks"].append({"task": "deploy_erc20", "tx": h, "ok": ok, "contract": token, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
                done = {t["task"] for t in entry["tasks"] if t.get("ok")}

            # 2. deploy ERC721 (resume-aware)
            if entry.get("nft") and "deploy_erc721" in done:
                nft = entry["nft"]
                print(f"SambNFT already deployed: {nft}")
            else:
                h, ok, r = ch.send(None, "0x" + contracts["SambNFT"]["bin"])
                nft = r["contractAddress"] if r else None
                print(f"deploy SambNFT: {h} ok={ok} addr={nft}")
                entry["nft"] = nft
                entry["tasks"].append({"task": "deploy_erc721", "tx": h, "ok": ok, "contract": nft, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
                done = {t["task"] for t in entry["tasks"] if t.get("ok")}

            # 3. mint 3 NFTs
            for tid in (1, 2, 3):
                if f"mint_nft_{tid}" in done:
                    continue
                h, ok, _ = ch.send(nft, SEL["mint"] + enc_addr(acct.address) + enc_uint(tid))
                print(f"mint NFT #{tid}: {h} ok={ok}")
                entry["tasks"].append({"task": f"mint_nft_{tid}", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 4. transfer 100 SAMB to second account
            if "transfer_token" not in done:
                h, ok, _ = ch.send(token, SEL["transfer"] + enc_addr(second) + enc_uint(100 * 10**18))
                print(f"transfer 100 SAMB -> second: {h} ok={ok}")
                entry["tasks"].append({"task": "transfer_token", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 5. transfer NFT #3 to second account
            if "transfer_nft" not in done:
                h, ok, _ = ch.send(nft, SEL["transferFrom"] + enc_addr(acct.address) + enc_addr(second) + enc_uint(3))
                print(f"transfer NFT #3 -> second: {h} ok={ok}")
                entry["tasks"].append({"task": "transfer_nft", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 6. native transfer to second account
            if "native_transfer" not in done:
                amt = int(0.0001 * 10**18) if cname == "giwa" else int(0.1 * 10**18)
                h, ok, _ = ch.send(second, "0x", value=amt, gas=21000)
                print(f"native transfer {amt/1e18} {cfg['native']} -> second: {h} ok={ok}")
                entry["tasks"].append({"task": "native_transfer", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            # 7. GIWA only: WETH wrap/unwrap
            if cfg["weth"] and "weth_deposit" not in done:
                h, ok, _ = ch.send(cfg["weth"], SEL["deposit"], value=int(0.001 * 10**18))
                print(f"WETH deposit 0.001: {h} ok={ok}")
                entry["tasks"].append({"task": "weth_deposit", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
            if cfg["weth"] and "weth_withdraw" not in done:
                h, ok, _ = ch.send(cfg["weth"], SEL["withdraw"] + enc_uint(int(0.001 * 10**18)))
                print(f"WETH withdraw 0.001: {h} ok={ok}")
                entry["tasks"].append({"task": "weth_withdraw", "tx": h, "ok": ok, "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)

            json.dump(log, open("activity_log.json", "w"), indent=2)
        except Exception as e:
            print(f"{cname} ERROR: {str(e)[:300]}")
            entry["error"] = str(e)[:300]
            json.dump(log, open("activity_log.json", "w"), indent=2)

    print("\nDONE")

if __name__ == "__main__":
    main()
