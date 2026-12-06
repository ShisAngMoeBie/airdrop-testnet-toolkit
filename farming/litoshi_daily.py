#!/usr/bin/env python3
"""Litoshi daily streak: one tiny buy of SLIT per UTC day (LitVM 4441). Simulate-first."""
import json, os, time, urllib.request
from eth_account import Account
from eth_abi import encode as abi_encode, decode as abi_decode
from eth_utils import keccak, to_checksum_address

BASE = os.path.expanduser("~/workspace/flop-airdrop")
os.chdir(BASE)
RPC = "https://rpc.testnet.liteforge.zeeve.net/"
CHAIN_ID = 4441
LAUNCHER = "0xfFBEefe1CF3c89c56B51a3350f175baA0bB38d71"
TOKEN = "0x7FeD8eD8fa6F8A4825356e1aEBb835BC3134297d"
UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}

def rpc(method, params, retries=5):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(RPC, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
            out = json.load(urllib.request.urlopen(req, timeout=45))
            if "error" in out: raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError: raise
        except Exception as e: last = e; time.sleep(3 * (i + 1))
    raise last

def sel(sig): return "0x" + keccak(text=sig)[:4].hex()

keys = json.load(open("multichain_keys.json"))
acct = Account.from_key(keys["evm"]["private_key"])
val = 10**14  # 0.0001 zkLTC
data = sel("buy(address,uint256,address)") + abi_encode(["address", "uint256", "address"], [TOKEN, 0, acct.address]).hex()
res = rpc("eth_call", [{"from": acct.address, "to": LAUNCHER, "value": hex(val), "data": data}, "latest"])
out = abi_decode(["uint256"], bytes.fromhex(res[2:]))[0]
print("simulate OK out:", out)
nonce = int(rpc("eth_getTransactionCount", [acct.address, "pending"]), 16)
block = rpc("eth_getBlockByNumber", ["latest", False])
base = int(block.get("baseFeePerGas", "0x0"), 16)
tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": to_checksum_address(LAUNCHER), "value": val,
      "data": data, "gas": 1_500_000, "maxFeePerGas": max(base * 2 + 10**8, 10**9), "maxPriorityFeePerGas": 10**8}
h = rpc("eth_sendRawTransaction", ["0x" + acct.sign_transaction(tx).raw_transaction.hex()])
print("tx:", h)
for _ in range(40):
    r = rpc("eth_getTransactionReceipt", [h])
    if r: print("status:", r["status"]); break
    time.sleep(3)
