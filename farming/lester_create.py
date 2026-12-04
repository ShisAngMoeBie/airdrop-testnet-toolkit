#!/usr/bin/env python3
"""Lester Labs token creation via Arkada quest factory on LitVM LiteForge (chain 4441).
Factory: 0x93acc61fcdc2e3407A0c03450Adfd8aE78964948
createToken(string,string,uint256,uint8,bool,bool,bool) payable, creationFee()=0.05 zkLTC.
Simulates with eth_call first; sends only if sim passes and balance covers fee+gas.
Logs to activity_log.json under litvm tasks (task lester_create_token). Never prints keys.
Run with ./venv/bin/python lester_create.py [--sim-only]
"""
import json, os, sys, time

os.chdir(os.path.expanduser("~/workspace/flop-airdrop"))
sys.path.insert(0, os.getcwd())

from farm_lib import rpc, http_get_json, selector, enc_uint, enc_string, load_account

RPC = "https://rpc.testnet.liteforge.zeeve.net/"
CHAIN_ID = 4441
FACTORY = "0x93acc61fcdc2e3407A0c03450Adfd8aE78964948"
NAME = "SambCoin"
SYMBOL = "SAMB"
SUPPLY = 1_000_000 * 10**18
DECIMALS = 18
BOOLS = (1, 1, 0)  # mintable, burnable, pausable (order per factory template; any combo is valid)
SIM_ONLY = "--sim-only" in sys.argv

def build_calldata():
    # head: 2 string offsets, supply, decimals, 3 bools = 7 words = 224 bytes
    head_len = 7 * 32
    name_enc = enc_string(NAME)
    sym_enc = enc_string(SYMBOL)
    off1 = head_len
    off2 = head_len + len(name_enc) // 2
    data = selector("createToken(string,string,uint256,uint8,bool,bool,bool)")
    data += enc_uint(off1) + enc_uint(off2) + enc_uint(SUPPLY) + enc_uint(DECIMALS)
    data += enc_uint(BOOLS[0]) + enc_uint(BOOLS[1]) + enc_uint(BOOLS[2])
    data += name_enc + sym_enc
    return data

def main():
    acct = load_account()
    MAIN = acct.address
    print("main:", MAIN)

    bal = int(rpc(RPC, "eth_getBalance", [MAIN, "latest"]), 16)
    print(f"balance: {bal/1e18:.6f} zkLTC")

    fee_hex = rpc(RPC, "eth_call", [{"to": FACTORY, "data": selector("creationFee()")}, "latest"])
    fee = int(fee_hex, 16)
    print(f"creationFee: {fee/1e18:.6f} zkLTC ({fee} wei)")

    data = build_calldata()
    print("calldata:", data[:120], "... len", len(data))

    # simulate
    try:
        out = rpc(RPC, "eth_call", [{"from": MAIN, "to": FACTORY, "data": data, "value": hex(fee)}, "latest"])
        print("sim ok, return:", out)
        sim_ok = True
    except Exception as e:
        print("sim FAILED:", str(e)[:400])
        sim_ok = False

    # gas estimate
    try:
        gas = int(rpc(RPC, "eth_estimateGas", [{"from": MAIN, "to": FACTORY, "value": hex(fee), "data": data}]), 16)
        print(f"gas estimate: {gas}")
    except Exception as e:
        print("gas estimate failed:", str(e)[:300])
        gas = 1_100_000

    block = rpc(RPC, "eth_getBlockByNumber", ["latest", False])
    base = int(block.get("baseFeePerGas", "0x0"), 16)
    try:
        prio = int(rpc(RPC, "eth_maxPriorityFeePerGas", []), 16)
    except Exception:
        prio = 10**8
    prio = max(prio, 10**8)
    max_fee = max(base * 2 + prio, 10**9)
    gas_cost = gas * max_fee
    print(f"baseFee={base} prio={prio} maxFee={max_fee} est gas cost={gas_cost/1e18:.8f} zkLTC")
    print(f"need total: {(fee+gas_cost)/1e18:.6f} zkLTC; have {bal/1e18:.6f}")

    if SIM_ONLY:
        print("SIM_ONLY: not sending.")
        return

    if not sim_ok:
        print("ABORT: simulation failed.")
        sys.exit(2)
    if bal < fee + gas_cost:
        print("ABORT: insufficient balance for fee+gas.")
        sys.exit(3)

    nonce = int(rpc(RPC, "eth_getTransactionCount", [MAIN, "pending"]), 16)
    gas_send = max(int(gas * 1.3), 100000)
    tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": FACTORY, "value": fee,
          "data": data, "gas": gas_send, "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
    signed = acct.sign_transaction(tx)
    raw = signed.raw_transaction.hex()
    if not raw.startswith("0x"):
        raw = "0x" + raw
    h = rpc(RPC, "eth_sendRawTransaction", [raw])
    print("sent tx:", h)

    receipt = None
    for _ in range(40):
        time.sleep(4)
        r = rpc(RPC, "eth_getTransactionReceipt", [h])
        if r:
            receipt = r
            break
    if receipt:
        ok = int(receipt["status"], 16) == 1
        print(f"receipt status ok={ok} gasUsed={int(receipt['gasUsed'],16)} block={int(receipt['blockNumber'],16)}")
        # token address: createToken returns address; also check logs for Transfer from 0x0
        token_addr = None
        for lg in receipt.get("logs", []):
            topics = lg.get("topics", [])
            if topics and topics[0].lower().startswith("0xddf252ad"):  # Transfer
                token_addr = lg.get("address")
                break
        print("token (from Transfer log):", token_addr)
    else:
        ok = None
        token_addr = None
        print("no receipt yet")

    bal2 = int(rpc(RPC, "eth_getBalance", [MAIN, "latest"]), 16)
    print(f"final balance: {bal2/1e18:.6f} zkLTC")

    # log (arkada result filled in by caller script step; store pending here)
    log = json.load(open("activity_log.json"))
    entry = log.setdefault("litvm", {"tasks": []})
    rec = {"task": "lester_create_token", "tx": h, "ok": ok, "ts": int(time.time()),
           "factory": FACTORY, "token_name": NAME, "token_symbol": SYMBOL,
           "supply": str(SUPPLY), "decimals": DECIMALS, "fee_wei": str(fee),
           "token_address": token_addr, "arkada_check": None}
    entry["tasks"].append(rec)
    json.dump(log, open("activity_log.json", "w"), indent=2)
    print("logged to activity_log.json")
    print(json.dumps({"tx": h, "ok": ok, "token_address": token_addr}))

if __name__ == "__main__":
    main()
