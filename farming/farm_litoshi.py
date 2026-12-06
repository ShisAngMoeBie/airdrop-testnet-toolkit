#!/usr/bin/env python3
"""Litoshi Season 0 quests on LitVM LiteForge (chain 4441): Launch / Buy / Sell via launcher.
Simulate-first (eth_call). Zero-cost testnet only. Raw RPC + eth_abi."""
import json, os, secrets, time, urllib.request
from eth_account import Account
from eth_abi import encode as abi_encode, decode as abi_decode
from eth_utils import keccak, to_checksum_address

BASE = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(BASE)
RPC = "https://rpc.testnet.liteforge.zeeve.net/"
CHAIN_ID = 4441
LAUNCHER = "0xfFBEefe1CF3c89c56B51a3350f175baA0bB38d71"
UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}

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
            last = e; time.sleep(3 * (i + 1))
    raise last

def sel(sig): return "0x" + keccak(text=sig)[:4].hex()
def call(to, data, value=0, frm=None):
    return rpc("eth_call", [{"from": frm or acct.address, "to": to, "value": hex(value), "data": data}, "latest"])

keys = json.load(open("multichain_keys.json"))
acct = Account.from_key(keys["evm"]["private_key"])
print("wallet:", acct.address)
bal = int(rpc("eth_getBalance", [acct.address, "latest"]), 16)
print("zkLTC balance:", bal / 1e18)
nonce = int(rpc("eth_getTransactionCount", [acct.address, "pending"]), 16)

def send(to, data, value=0, gas=None):
    global nonce
    to = to_checksum_address(to)
    if gas is None:
        gas = int(int(rpc("eth_estimateGas", [{"from": acct.address, "to": to, "value": hex(value), "data": data}]), 16) * 1.3)
    block = rpc("eth_getBlockByNumber", ["latest", False])
    base = int(block.get("baseFeePerGas", "0x0"), 16)
    try: prio = int(rpc("eth_maxPriorityFeePerGas", []), 16)
    except Exception: prio = 10**8
    prio = max(prio, 10**8)
    tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": to, "value": value, "data": data,
          "gas": gas, "maxFeePerGas": max(base * 2 + prio, 10**9), "maxPriorityFeePerGas": prio}
    signed = acct.sign_transaction(tx)
    h = rpc("eth_sendRawTransaction", ["0x" + signed.raw_transaction.hex()])
    nonce += 1
    print("tx:", h)
    for _ in range(60):
        rcpt = rpc("eth_getTransactionReceipt", [h])
        if rcpt:
            print("status:", rcpt["status"])
            return h, rcpt
        time.sleep(3)
    raise RuntimeError("receipt timeout " + h)

# --- Launch ---
meta = json.dumps({"description": "Samb Litoshi — AI Crypto Agents testnet coin on LitVM. Zero-cost first.",
                   "website": "https://shisangmoebie.github.io/SMUSE",
                   "x": "https://x.com/ShisAngMoeBie",
                   "telegram": "https://t.me/aicryptoagents"})
salt = secrets.token_bytes(32)
data = sel("launch(string,string,string,bytes32,uint256)") + abi_encode(
    ["string", "string", "string", "bytes32", "uint256"], ["Samb Litoshi", "SLIT", meta, salt, 0]).hex()
try:
    res = call(LAUNCHER, data, value=0)
    print("launch simulate OK ->", abi_decode(["address", "uint256"], bytes.fromhex(res[2:])))
except Exception as e:
    print("launch simulate FAILED:", e); raise SystemExit(1)
txh, rcpt = send(LAUNCHER, data, value=0, gas=6_000_000)
launched_topic = "0x" + keccak(text="Launched(address,address,address,uint256,uint256,uint256)").hex()
token = None
for log in rcpt["logs"]:
    if log["topics"] and log["topics"][0].lower() == launched_topic.lower():
        token = to_checksum_address("0x" + log["topics"][1][-40:])
        print("token:", token, "creator:", "0x" + log["topics"][2][-40:])
if not token:
    print("Launched event not found"); raise SystemExit(1)

# --- Buy 0.0005 zkLTC ---
buy_val = 5 * 10**14
data = sel("buy(address,uint256,address)") + abi_encode(["address", "uint256", "address"], [token, 0, acct.address]).hex()
try:
    res = call(LAUNCHER, data, value=buy_val)
    print("buy simulate OK -> out:", abi_decode(["uint256"], bytes.fromhex(res[2:]))[0])
except Exception as e:
    print("buy simulate FAILED:", e); raise SystemExit(1)
send(LAUNCHER, data, value=buy_val, gas=1_500_000)

bal_tok = abi_decode(["uint256"], bytes.fromhex(call(token, sel("balanceOf(address)") + abi_encode(["address"], [acct.address]).hex())[2:]))[0]
dec = abi_decode(["uint8"], bytes.fromhex(call(token, sel("decimals()"))[2:]))[0]
print("token balance:", bal_tok, "decimals:", dec)

if bal_tok > 0:
    send(token, sel("approve(address,uint256)") + abi_encode(["address", "uint256"], [LAUNCHER, bal_tok]).hex(), gas=300_000)
    sell_amt = bal_tok // 2
    data = sel("sell(address,uint256,uint256,address)") + abi_encode(
        ["address", "uint256", "uint256", "address"], [token, sell_amt, 0, acct.address]).hex()
    try:
        res = call(LAUNCHER, data)
        print("sell simulate OK -> out:", abi_decode(["uint256"], bytes.fromhex(res[2:]))[0])
    except Exception as e:
        print("sell simulate FAILED:", e); raise SystemExit(1)
    send(LAUNCHER, data, gas=1_500_000)

print("DONE token:", token)
# log
log = json.load(open("activity_log.json"))
entry = log.setdefault("litoshi", {"tasks": []})
entry["token"] = token
entry["launcher"] = LAUNCHER
json.dump(log, open("activity_log.json", "w"), indent=1)
