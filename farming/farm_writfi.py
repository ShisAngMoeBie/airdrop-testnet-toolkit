#!/usr/bin/env python3
"""Writ Fi (GIWA Sepolia): claim test funds if possible, fetch RFQ quote, approve, writeOption put.
Simulate-first. Testnet only."""
import json, os, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from farm_lib import rpc, load_account, Chain
from eth_utils import keccak
from eth_abi import encode as abi_encode

def sel(s): return "0x" + keccak(text=s)[:4].hex()

acct = load_account()
ch = Chain("giwa", acct)
USDC = "0x0b76264Bb1eD80e5FB219828464d0C809567e309"
WRIT = "0xca0470B69c5fb9f28C64d65228f3e4879b85b4F2"

# fresh quote
url = ("https://writ.fi/api/rfq?writer=" + acct.address +
       "&isPut=true&strike=41000&qty=0.01&expiry=1796976000")
q = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))
quote, sig = q["quote"], q["signature"]
print("quote premium:", quote["premium"], "collateral:", q["meta"]["collateral"], "deadline:", quote["quoteDeadline"])

# approve collateral (only if allowance short)
collat = int(q["meta"]["collateral"])
allow = int(rpc(ch.url, "eth_call", [{"to": USDC, "data": sel("allowance(address,address)") + abi_encode(["address", "address"], [acct.address, WRIT]).hex()}, "latest"]), 16)
print("allowance:", allow, "needed:", collat)
if allow < collat:
    data = sel("approve(address,uint256)") + abi_encode(["address", "uint256"], [WRIT, collat]).hex()
    tx = ch.send(USDC, data, gas=300000)
    print("approve tx:", tx[0] if isinstance(tx, tuple) else tx)

# writeOption
tuple_t = "(address,address,bool,uint64,uint64,uint64,uint128,uint64,uint256)"
vals = (quote["writer"], quote["maker"], quote["isPut"], int(quote["strike"]), int(quote["qty"]),
        int(quote["expiry"]), int(quote["premium"]), int(quote["quoteDeadline"]), int(quote["nonce"]))
data = sel(f"writeOption({tuple_t},bytes)") + abi_encode([tuple_t, "bytes"], [vals, bytes.fromhex(sig[2:])]).hex()
try:
    r = rpc(ch.url, "eth_call", [{"from": acct.address, "to": WRIT, "data": data}, "latest"])
    print("writeOption simulate OK -> id:", int(r, 16) if r != "0x" else r)
except Exception as e:
    print("writeOption simulate FAILED:", str(e)[:250]); raise SystemExit(1)
tx = ch.send(WRIT, data, gas=1_500_000)
tx = tx[0] if isinstance(tx, tuple) else tx
print("writeOption tx:", tx)
log = json.load(open("activity_log.json"))
w = log.setdefault("writfi", {})
w["writ_options"] = WRIT; w["test_usdc"] = USDC
w.setdefault("positions", []).append({"tx": tx, "side": "put", "strike": 41000, "qty": 0.01, "expiry": 1796976000, "premium_raw": quote["premium"]})
json.dump(log, open("activity_log.json", "w"), indent=1)
print("logged")
