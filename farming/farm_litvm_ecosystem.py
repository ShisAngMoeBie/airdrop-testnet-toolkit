#!/usr/bin/env python3
"""LitVM LiteForge ecosystem dApp tasks via direct contract calls.
Tasks: LithiumUSDC faucet, Lithium vault deposit, Lithium USDC market supply,
LiteSwap pair swap (test tokens), Ayni vault enumeration (+deposit only if sim passes).
Every call simulated with eth_call before sending. Total zkLTC value cap 0.005.
Logs to activity_log.json under "litvm".
"""
import json, os, time, urllib.request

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

from eth_utils import keccak, to_checksum_address
def sel(sig): return "0x" + keccak(text=sig)[:4].hex()
def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"

# contracts
LITH_USDC = "0xc4361F046d767615ea70b8C65f7740CEB775Bbed"
LITH_VAULT = "0x55eD1A3f1f43C93AC32fEa6f65450a84c209425d"
LITH_USDC_MKT = "0x9AAF693E76547ab9423D680890F5c8432C4c9619"
LS_PAIR = "0x14bFBe5219129d94Db07ea4886adE9F5940de241"
LS_TZK = "0x308CBcd9a2b3C9a6A2A71E0A64C14E3A5cFA5951"   # token0
LS_TUSD = "0xBc963F0Dc2A5FB9F38AA5FAB98208Cf8619EbEBa"  # token1
AYNI_REG = "0x233cf0b612c4907bb7b776ecef665bffc8a0d42d"
WZK_CANDS = ["0xA13C8Ea8E4084AeEbcdb1B951dEDF2d641567ed0", "0xE93d4373CE1eDA3df6c3Ab7ed3ab07A07aA5939F"]
VALUE_CAP = int(0.005 * 10**18)

def main():
    from eth_account import Account
    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    MAIN = acct.address
    print("main:", MAIN)

    log = json.load(open("activity_log.json"))
    entry = log.setdefault("litvm", {"tasks": []})
    done = {t["task"] for t in entry["tasks"] if t.get("ok")}
    spent = 0

    bal = int(rpc("eth_getBalance", [MAIN, "latest"]), 16)
    print(f"balance: {bal/1e18:.6f} zkLTC")
    nonce = int(rpc("eth_getTransactionCount", [MAIN, "pending"]), 16)

    def call(to, data, value=0):
        return rpc("eth_call", [{"from": MAIN, "to": to_checksum_address(to), "data": data, "value": hex(value)}, "latest"])

    def sim(to, data, value=0):
        try:
            return True, call(to, data, value)
        except Exception as e:
            return False, str(e)[:220]

    def send(to, data="0x", value=0):
        nonlocal nonce, spent
        assert spent + value <= VALUE_CAP, "value cap exceeded"
        to = to_checksum_address(to)
        gas = int(rpc("eth_estimateGas", [{"from": MAIN, "to": to, "value": hex(value), "data": data}]), 16)
        gas = max(int(gas * 1.3), 100000)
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
        spent += value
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

    results = {}

    # 1) LithiumUSDC faucet
    if "lithium_usdc_faucet" not in done:
        data = sel("faucet()")
        ok, out = sim(LITH_USDC, data)
        print(f"[lithium faucet] sim ok={ok} {out if not ok else ''}")
        if ok:
            h, sok, _ = send(LITH_USDC, data)
            bal_u = int(call(LITH_USDC, sel("balanceOf(address)") + enc_addr(MAIN)), 16)
            print(f"[lithium faucet] tx {h} ok={sok} USDC bal={bal_u/1e6}")
            record("lithium_usdc_faucet", h, sok, {"usdc_balance": bal_u})
            results["lithium_usdc_faucet"] = (h, sok)
        else:
            results["lithium_usdc_faucet"] = (None, False)

    # 2) Lithium vault deposit 0.001 zkLTC
    if "lithium_vault_deposit" not in done:
        amt = int(0.001 * 10**18)
        data = sel("deposit(uint256,address)") + enc_uint(amt) + enc_addr(MAIN)
        ok, out = sim(LITH_VAULT, data, value=amt)
        print(f"[lithium vault] sim ok={ok} {out if not ok else ''}")
        if ok:
            h, sok, _ = send(LITH_VAULT, data, value=amt)
            shares = int(call(LITH_VAULT, sel("balanceOf(address)") + enc_addr(MAIN)), 16)
            print(f"[lithium vault] tx {h} ok={sok} shares={shares}")
            record("lithium_vault_deposit", h, sok, {"amount_zkltc": "0.001", "shares": shares})
            results["lithium_vault_deposit"] = (h, sok)
        else:
            results["lithium_vault_deposit"] = (None, False)

    # 3) Lithium USDC market supply 10 USDC
    if "lithium_usdc_supply" not in done:
        amt = 10 * 10**6
        ubal = int(call(LITH_USDC, sel("balanceOf(address)") + enc_addr(MAIN)), 16)
        print(f"[lithium supply] USDC bal={ubal/1e6}")
        if ubal >= amt:
            adata = sel("approve(address,uint256)") + enc_addr(LITH_USDC_MKT) + enc_uint(amt)
            ok, out = sim(LITH_USDC, adata)
            print(f"[lithium supply] approve sim ok={ok}")
            if ok:
                h, sok, _ = send(LITH_USDC, adata)
                print(f"[lithium supply] approve tx {h} ok={sok}")
                sdata = sel("supply(address,uint256)") + enc_addr(LITH_USDC) + enc_uint(amt)
                ok2, out2 = sim(LITH_USDC_MKT, sdata)
                print(f"[lithium supply] supply sim ok={ok2} {out2 if not ok2 else ''}")
                if ok2:
                    h2, sok2, _ = send(LITH_USDC_MKT, sdata)
                    print(f"[lithium supply] supply tx {h2} ok={sok2}")
                    record("lithium_usdc_supply", h2, sok2, {"amount_usdc": 10, "approve_tx": h})
                    results["lithium_usdc_supply"] = (h2, sok2)
                else:
                    results["lithium_usdc_supply"] = (None, False)
            else:
                results["lithium_usdc_supply"] = (None, False)
        else:
            results["lithium_usdc_supply"] = (None, False)

    # 4) LiteSwap swap: mint test zk -> transfer to pair -> swap
    if "liteswap_swap" not in done:
        mdata = sel("mint(address,uint256)") + enc_addr(MAIN) + enc_uint(10 * 10**18)
        ok, out = sim(LS_TZK, mdata)
        print(f"[liteswap] mint sim ok={ok} {out if not ok else ''}")
        swapped = False
        if ok:
            h, sok, _ = send(LS_TZK, mdata)
            print(f"[liteswap] mint tx {h} ok={sok}")
            res = call(LS_PAIR, sel("getReserves()"))
            r0 = int(res[2:66], 16); r1 = int(res[66:130], 16)
            print(f"[liteswap] reserves r0={r0} r1={r1}")
            amt_in = 10**18
            amt_out = (amt_in * 997 * r1) // (r0 * 1000 + amt_in * 997)
            amt_out = amt_out * 99 // 100
            print(f"[liteswap] amt_in={amt_in} amt_out={amt_out}")
            tdata = sel("transfer(address,uint256)") + enc_addr(LS_PAIR) + enc_uint(amt_in)
            ok, out = sim(LS_TZK, tdata)
            print(f"[liteswap] transfer sim ok={ok}")
            if ok:
                h, sok, _ = send(LS_TZK, tdata)
                print(f"[liteswap] transfer tx {h} ok={sok}")
                sdata = sel("swap(uint256,uint256,address)") + enc_uint(0) + enc_uint(amt_out) + enc_addr(MAIN)
                ok2, out2 = sim(LS_PAIR, sdata)
                print(f"[liteswap] swap sim ok={ok2} {out2 if not ok2 else ''}")
                if ok2:
                    h2, sok2, _ = send(LS_PAIR, sdata)
                    tbal = int(call(LS_TUSD, sel("balanceOf(address)") + enc_addr(MAIN)), 16)
                    print(f"[liteswap] swap tx {h2} ok={sok2} testUSD bal={tbal}")
                    record("liteswap_swap", h2, sok2, {"pair": LS_PAIR, "amount_in_testzk": str(amt_in), "amount_out_testusd": str(amt_out)})
                    results["liteswap_swap"] = (h2, sok2)
                    swapped = True
        if not swapped:
            results["liteswap_swap"] = (None, False)

    # 5) Ayni: enumerate vaults; deposit only if a wrapped-zkLTC vault sim passes
    if "ayni_supply" not in done:
        try:
            vc = int(call(AYNI_REG, sel("vault_count()")), 16)
            print(f"[ayni] vault_count={vc}")
            ayni_done = False
            for i in range(min(vc, 25)):
                v = "0x" + call(AYNI_REG, sel("vault_by_id(uint256)") + enc_uint(i))[-40:]
                try:
                    asset = "0x" + call(v, sel("asset()"))[-40:]
                except Exception:
                    continue
                print(f"[ayni] vault[{i}] {v} asset={asset}")
                if asset.lower() in [w.lower() for w in WZK_CANDS]:
                    amt = int(0.001 * 10**18)
                    wdata = sel("deposit()")
                    ok, out = sim(asset, wdata, value=amt)
                    print(f"[ayni] wrap sim ok={ok} {out if not ok else ''}")
                    if not ok:
                        continue
                    h, sok, _ = send(asset, wdata, value=amt)
                    print(f"[ayni] wrap tx {h} ok={sok}")
                    adata = sel("approve(address,uint256)") + enc_addr(v) + enc_uint(amt)
                    ok, out = sim(asset, adata)
                    if not ok:
                        continue
                    h, sok, _ = send(asset, adata)
                    print(f"[ayni] approve tx {h} ok={sok}")
                    ddata = sel("deposit(uint256,address)") + enc_uint(amt) + enc_addr(MAIN)
                    ok, out = sim(v, ddata)
                    print(f"[ayni] deposit sim ok={ok} {out if not ok else ''}")
                    if ok:
                        h, sok, _ = send(v, ddata)
                        print(f"[ayni] deposit tx {h} ok={sok}")
                        record("ayni_supply", h, sok, {"vault": v, "asset": asset, "amount": str(amt)})
                        results["ayni_supply"] = (h, sok)
                        ayni_done = True
                        break
            if not ayni_done:
                results["ayni_supply"] = (None, False)
        except Exception as e:
            print(f"[ayni] enumeration failed: {e}")
            results["ayni_supply"] = (None, False)

    print("\n=== RESULTS ===")
    for k, (h, ok) in results.items():
        print(f"{k}: ok={ok} tx={h}")
    print(f"total zkLTC value spent: {spent/1e18:.6f}")
    bal = int(rpc("eth_getBalance", [MAIN, "latest"]), 16)
    print(f"final balance: {bal/1e18:.6f} zkLTC")

if __name__ == "__main__":
    main()
