#!/usr/bin/env python3
"""Spam activity: ~100 txs per chain (GIWA, Arc, LitVM) from the main EOA.
Mix: SAMB transfers main<->second, NFT mints, native micro-transfers,
GIWA WETH wrap/unwrap, LitVM LiteSwap buy/sell cycles. Ends with GIWA GVT claim.
Usage: spam_activity.py [tx_count_per_chain] [chain_filter]
Logs a summary entry per chain into activity_log.json. Never prints keys.
"""
import gzip, json, os, sys, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json", "Accept-Encoding": "gzip"}
BASE = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(BASE)

CHAINS = {
    "giwa": ("https://sepolia-rpc.giwa.io", 91342),
    "arc": ("https://rpc.testnet.arc.io", 5042002),
    "litvm": ("https://rpc.testnet.liteforge.zeeve.net/", 4441),
}
SECOND = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"
WETH_GIWA = "0x4200000000000000000000000000000000000006"
GVT = "0x3349D0D92603d534a635d31aBDe1c932d05261fe"
LS_PAIR = "0x14bFBe5219129d94Db07ea4886adE9F5940de241"
LS_TZK = "0x308CBcd9a2b3C9a6A2A71E0A64C14E3A5cFA5951"
LS_TUSD = "0xBc963F0Dc2A5FB9F38AA5FAB98208Cf8619EbEBa"

def rpc(url, method, params, retries=4):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            raw = urllib.request.urlopen(req, timeout=40).read()
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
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

from eth_utils import keccak, to_checksum_address
def sel(sig): return "0x" + keccak(text=sig)[:4].hex()
def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"
def enc_addr_array(addrs):
    return enc_uint(len(addrs)) + "".join(enc_addr(a) for a in addrs)

# Samb Muse V2 pool swap sizes (native value per buy / SMUSE per sell)
BUY_NATIVE = {"giwa": int(0.00005 * 10**18), "arc": int(0.05 * 10**18), "litvm": int(0.0002 * 10**18)}
SELL_SMUSE = {"giwa": 100 * 10**18, "arc": 50 * 10**18, "litvm": 100 * 10**18}
MAX_UINT = 2**256 - 1

class Sender:
    def __init__(self, url, cid, acct):
        self.url, self.cid, self.acct = url, cid, acct
        self.nonce = int(rpc(url, "eth_getTransactionCount", [acct.address, "pending"]), 16)
        self.sent = 0
        self.ok = 0
        self._fee_cache = (0, 0, 10**8)

    def resync_nonce(self, min_nonce=None):
        n = int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "pending"]), 16)
        n_latest = int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "latest"]), 16)
        self.nonce = max(n, n_latest)
        if min_nonce is not None:
            self.nonce = max(self.nonce, min_nonce)

    def send(self, to, data="0x", value=0, gas=None, wait=True):
        to = to_checksum_address(to)
        if gas is None:
            gas = int(rpc(self.url, "eth_estimateGas",
                          [{"from": self.acct.address, "to": to, "value": hex(value), "data": data}]), 16)
            gas = max(int(gas * 1.3), 100000)
        ts, base, prio = self._fee_cache
        if time.time() - ts > 60:
            block = rpc(self.url, "eth_getBlockByNumber", ["latest", False])
            base = int(block.get("baseFeePerGas", "0x0"), 16)
            try:
                prio = int(rpc(self.url, "eth_maxPriorityFeePerGas", []), 16)
            except Exception:
                prio = 10**8
            prio = max(prio, 10**8)
            self._fee_cache = (time.time(), base, prio)
        h = None
        for attempt in range(3):
            tx = {"type": 2, "chainId": self.cid, "nonce": self.nonce, "to": to, "value": value,
                  "data": data, "gas": gas, "maxFeePerGas": max(base * 2 + prio, 10**9),
                  "maxPriorityFeePerGas": prio}
            signed = self.acct.sign_transaction(tx)
            raw_bytes = bytes(signed.raw_transaction)
            raw = raw_bytes.hex()
            if not raw.startswith("0x"):
                raw = "0x" + raw
            tx_hash = "0x" + keccak(raw_bytes).hex()
            try:
                # retries=1: never blindly resubmit a raw tx on network errors
                h = rpc(self.url, "eth_sendRawTransaction", [raw], retries=1)
                break
            except Exception as e:
                # tx may have landed despite the error; check by computed hash first
                landed = None
                for _ in range(5):
                    time.sleep(3)
                    try:
                        landed = rpc(self.url, "eth_getTransactionReceipt", [tx_hash])
                    except Exception:
                        landed = None
                    if landed:
                        break
                if landed:
                    h = tx_hash
                    break
                msg = str(e).lower()
                if "nonce too low" in msg and attempt < 2:
                    import re
                    m = re.search(r"state:\s*(\d+)", msg)
                    state_nonce = int(m.group(1)) if m else None
                    time.sleep(2)
                    self.resync_nonce(min_nonce=state_nonce)
                    continue
                raise
        self.nonce += 1
        self.sent += 1
        if wait:
            for _ in range(30):
                time.sleep(1)
                r = rpc(self.url, "eth_getTransactionReceipt", [h])
                if r:
                    if int(r["status"], 16) == 1:
                        self.ok += 1
                    return h
        else:
            self.ok += 1
        return h

    def call(self, to, data, value=0):
        return rpc(self.url, "eth_call",
                   [{"from": self.acct.address, "to": to_checksum_address(to), "data": data,
                     "value": hex(value)}, "latest"])

def run_chain(name, main_acct, second_acct, target, log):
    url, cid = CHAINS[name]
    entry = log.get(name) or {}
    token, nft = entry.get("token"), entry.get("nft")
    if not token or not nft:
        print(f"{name}: SKIP (contracts missing)")
        return
    s = Sender(url, cid, main_acct)
    s2 = Sender(url, cid, second_acct)
    MAIN = main_acct.address
    tid_base = (int(time.time()) % 900000) * 100
    tid = 0
    t0 = time.time()
    print(f"--- {name}: target {target} txs ---")

    def samb_transfer(sender, to):
        return sender.send(token, sel("transfer(address,uint256)") + enc_addr(to) + enc_uint(10**18))

    def nft_mint():
        nonlocal tid
        tid += 1
        return s.send(nft, sel("mint(address,uint256)") + enc_addr(MAIN) + enc_uint(tid_base + tid))

    def native_transfer():
        amt = int(0.0001 * 10**18) if name == "giwa" else int(0.001 * 10**18)
        return s.send(SECOND, "0x", value=amt, gas=100000)

    def weth_cycle():
        s.send(WETH_GIWA, sel("deposit()"), value=int(0.0005 * 10**18))
        return s.send(WETH_GIWA, sel("withdraw(uint256)") + enc_uint(int(0.0005 * 10**18)))

    def liteswap_buy():
        # mint 1 test zk (mock), transfer to pair, swap out test USD
        s.send(LS_TZK, sel("mint(address,uint256)") + enc_addr(MAIN) + enc_uint(10**18))
        res = s.call(LS_PAIR, sel("getReserves()"))
        r0, r1 = int(res[2:66], 16), int(res[66:130], 16)
        amt_in = 10**18
        amt_out = (amt_in * 997 * r1) // (r0 * 1000 + amt_in * 997) * 99 // 100
        s.send(LS_TZK, sel("transfer(address,uint256)") + enc_addr(LS_PAIR) + enc_uint(amt_in))
        return s.send(LS_PAIR, sel("swap(uint256,uint256,address)") + enc_uint(0) + enc_uint(amt_out) + enc_addr(MAIN))

    def liteswap_sell():
        bal = int(s.call(LS_TUSD, sel("balanceOf(address)") + enc_addr(MAIN)), 16)
        if bal < 10**18:
            return samb_transfer(s, SECOND)
        res = s.call(LS_PAIR, sel("getReserves()"))
        r0, r1 = int(res[2:66], 16), int(res[66:130], 16)
        amt_in = 10**18
        amt_out = (amt_in * 997 * r0) // (r1 * 1000 + amt_in * 997) * 99 // 100
        s.send(LS_TUSD, sel("transfer(address,uint256)") + enc_addr(LS_PAIR) + enc_uint(amt_in))
        return s.send(LS_PAIR, sel("swap(uint256,uint256,address)") + enc_uint(amt_out) + enc_uint(0) + enc_addr(MAIN))

    # ---- Samb Muse V2 own-pool swaps ----
    sm = entry.get("smuse") or {}
    sm_token, sm_wrapped, sm_router = sm.get("token"), sm.get("wrapped"), sm.get("router")

    def smuse_amounts_out(amount_in, path):
        data = (sel("getAmountsOut(uint256,address[])") + enc_uint(amount_in)
                + enc_uint(0x40) + enc_addr_array(path))
        out = s.call(sm_router, data)
        # return: offset(32) len(32) amt0(32) amt1(32)
        return int(out[194:258], 16)

    def smuse_approve():
        return s.send(sm_token, sel("approve(address,uint256)") + enc_addr(sm_router) + enc_uint(MAX_UINT))

    def smuse_buy():
        amt_in = BUY_NATIVE[name]
        path = [sm_wrapped, sm_token]
        expected = smuse_amounts_out(amt_in, path)
        min_out = expected * 90 // 100
        deadline = int(time.time()) + 3600
        data = (sel("swapExactETHForTokens(uint256,address[],address,uint256)")
                + enc_uint(min_out) + enc_uint(0x80) + enc_addr(MAIN) + enc_uint(deadline)
                + enc_addr_array(path))
        s.call(sm_router, data, value=amt_in)  # simulate; raises on revert
        return s.send(sm_router, data, value=amt_in)

    def smuse_sell():
        amt_in = SELL_SMUSE[name]
        path = [sm_token, sm_wrapped]
        expected = smuse_amounts_out(amt_in, path)
        min_out = expected * 90 // 100
        deadline = int(time.time()) + 3600
        data = (sel("swapExactTokensForETH(uint256,uint256,address[],address,uint256)")
                + enc_uint(amt_in) + enc_uint(min_out) + enc_uint(0xa0) + enc_addr(MAIN)
                + enc_uint(deadline) + enc_addr_array(path))
        s.call(sm_router, data)  # simulate; raises on revert
        return s.send(sm_router, data)

    WEIGHTS = {"ls_buy": 3, "ls_sell": 2, "weth": 2}
    skip_smuse = os.environ.get("SPAM_SKIP_SMUSE") == "1"
    smuse_actions = [] if skip_smuse else ([("smuse_approve", smuse_approve)] +
                   [("smuse_buy", smuse_buy)] * 15 + [("smuse_sell", smuse_sell)] * 15)
    actions = []
    if name == "litvm":
        # smuse: 1 approve + 15 buy + 15 sell = 31; liteswap: 5 buy(15) + 5 sell(10) = 25;
        # samb 15+10, nft 10, native 9 -> 100
        actions = (smuse_actions +
                   [("ls_buy", liteswap_buy)] * 5 + [("ls_sell", liteswap_sell)] * 5 +
                   [("samb_out", lambda: samb_transfer(s, SECOND))] * 15 +
                   [("samb_back", lambda: samb_transfer(s2, MAIN))] * 10 +
                   [("nft", nft_mint)] * 10 + [("native", native_transfer)] * 9)
    elif name == "giwa":
        # smuse 31 + weth 5 cycles(10) + samb 25+10 + nft 15 + native 9 = 100
        actions = (smuse_actions +
                   [("weth", weth_cycle)] * 5 +
                   [("samb_out", lambda: samb_transfer(s, SECOND))] * 25 +
                   [("samb_back", lambda: samb_transfer(s2, MAIN))] * 10 +
                   [("nft", nft_mint)] * 15 + [("native", native_transfer)] * 9)
    else:  # arc
        # smuse 31 + samb 30+10 + nft 20 + native 9 = 100
        actions = (smuse_actions +
                   [("samb_out", lambda: samb_transfer(s, SECOND))] * 30 +
                   [("samb_back", lambda: samb_transfer(s2, MAIN))] * 10 +
                   [("nft", nft_mint)] * 20 + [("native", native_transfer)] * 9)

    # scale down proportionally if target < planned total
    if target < 100:
        keep = []
        est = 0
        for a in actions:
            w = WEIGHTS.get(a[0], 1)
            if est + w > target:
                break
            keep.append(a); est += w
        actions = keep

    # balance floors: stop chain if main balance would drop below floor
    start_bal = int(rpc(url, "eth_getBalance", [MAIN, "latest"]), 16)
    # litvm floor was 0.055 as a hard reserve for the Lester 0.05 zkLTC fee;
    # Lester completed 2026-12-04, so floor lowered to 0.005 (streak-gas reserve)
    floors = {"giwa": int(0.001 * 10**18), "litvm": int(0.005 * 10**18),
              "arc": start_bal - int(15 * 10**18)}
    floor = floors.get(name, 0)
    print(f"{name}: start balance {start_bal/1e18:.6f}, floor {floor/1e18:.6f}")

    consec_fail = 0
    cycle = 0
    while True:
        cycle += 1
        stop = False
        for idx, (label, fn) in enumerate(actions):
            if cycle > 1 and label == "smuse_approve":
                continue
            if (s.sent + s2.sent) >= target:
                stop = True
                break
            if idx % 10 == 0:
                try:
                    bal_now = int(rpc(url, "eth_getBalance", [MAIN, "latest"]), 16)
                    if bal_now < floor:
                        print(f"{name}: STOP balance {bal_now/1e18:.6f} below floor {floor/1e18:.6f}")
                        stop = True
                        break
                except Exception:
                    pass
            try:
                fn()
                consec_fail = 0
            except Exception as e:
                consec_fail += 1
                print(f"{name} {label} ERR ({consec_fail}): {str(e)[:120]}")
                try:
                    s.resync_nonce()
                    s2.resync_nonce()
                except Exception:
                    pass
                if consec_fail >= 3:
                    print(f"{name}: STOP after 3 consecutive failures")
                    stop = True
                    break
        if stop or (s.sent + s2.sent) >= target:
            break
        if target <= 100:
            break
    total = s.sent + s2.sent
    ok = s.ok + s2.ok
    bal = int(rpc(url, "eth_getBalance", [MAIN, "latest"]), 16) / 1e18
    print(f"{name}: sent={total} ok={ok} balance={bal:.6f} elapsed={int(time.time()-t0)}s")
    entry.setdefault("tasks", []).append(
        {"task": "spam_100", "tx": None, "ok": ok > 0, "sent": total, "ok_count": ok,
         "ts": int(time.time())})
    json.dump(log, open("activity_log.json", "w"), indent=2)

def claim_gvt(main_acct):
    url, cid = CHAINS["giwa"]
    s = Sender(url, cid, main_acct)
    data = sel("claimDailyTokens()")
    try:
        s.call(GVT, data)
    except Exception:
        print("giwa gvt: cooldown (skip)")
        return
    try:
        h = s.send(GVT, data)
        print(f"giwa gvt: claimed {h}")
    except Exception as e:
        print(f"giwa gvt: ERROR {str(e)[:120]}")

def main():
    from eth_account import Account
    Account.enable_unaudited_hdwallet_features()
    target = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    only = sys.argv[2] if len(sys.argv) > 2 else None
    keys = json.load(open("multichain_keys.json"))
    main_acct = Account.from_key(keys["evm"]["private_key"])
    ident = json.load(open("identity.json"))
    second_acct = Account.from_mnemonic(ident["wallet"]["mnemonic"], account_path="m/44'/60'/0'/0/1")
    assert second_acct.address == SECOND, "second account mismatch"
    log = json.load(open("activity_log.json"))
    for name in CHAINS:
        if only and name != only:
            continue
        try:
            run_chain(name, main_acct, second_acct, target, log)
        except Exception as e:
            print(f"{name}: FATAL {str(e)[:200]}")
    if not only or only == "giwa":
        claim_gvt(main_acct)
    print("SPAM DONE")

if __name__ == "__main__":
    main()
