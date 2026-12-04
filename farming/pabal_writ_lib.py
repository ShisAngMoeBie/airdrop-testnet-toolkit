#!/usr/bin/env python3
"""Nonce-safe sender for concurrent-wallet GIWA work (Pabal + Writ tasks).
Fetches fresh pending nonce before EVERY send; retries on nonce errors.
Keys read from local files, never printed.
"""
import json, time
import farm_lib

URL = "https://sepolia-rpc.giwa.io"
CHAIN_ID = 91342

def fresh_nonce(acct):
    return int(farm_lib.rpc(URL, "eth_getTransactionCount", [acct.address, "pending"]), 16)

def send_fresh(acct, to, data="0x", value=0, gas=None, retries=5):
    """Simulate-free send with fresh nonce each attempt. Returns (hash, ok, receipt)."""
    from eth_utils import to_checksum_address
    if to:
        to = to_checksum_address(to)
    last_err = None
    for attempt in range(retries):
        nonce = fresh_nonce(acct)
        try:
            g = gas
            if g is None:
                g = int(farm_lib.rpc(URL, "eth_estimateGas",
                        [{"from": acct.address, "to": to, "value": hex(value), "data": data}]), 16)
                g = int(g * 1.3)
            block = farm_lib.rpc(URL, "eth_getBlockByNumber", ["latest", False])
            base = int(block.get("baseFeePerGas", "0x0"), 16)
            try:
                prio = int(farm_lib.rpc(URL, "eth_maxPriorityFeePerGas", []), 16)
            except Exception:
                prio = 10**8
            prio = max(prio, 10**8)
            max_fee = max(base * 2 + prio, 10**9)
            tx = {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "to": to, "value": value,
                  "data": data, "gas": g, "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
            signed = acct.sign_transaction(tx)
            raw = signed.raw_transaction.hex()
            if not raw.startswith("0x"):
                raw = "0x" + raw
            h = farm_lib.rpc(URL, "eth_sendRawTransaction", [raw])
        except Exception as e:
            msg = str(e).lower()
            last_err = e
            if "nonce" in msg or "already known" in msg or "replacement" in msg:
                time.sleep(3 * (attempt + 1))
                continue
            raise
        # wait for receipt
        for _ in range(40):
            time.sleep(3)
            r = farm_lib.rpc(URL, "eth_getTransactionReceipt", [h])
            if r:
                return h, int(r["status"], 16) == 1, r
        return h, None, None
    raise RuntimeError(f"send failed after {retries} attempts: {last_err}")

def sim(acct, to, data, value=0):
    return farm_lib.rpc(URL, "eth_call",
                        [{"from": acct.address, "to": to, "data": data, "value": hex(value)}, "latest"])

def balance_eth(acct):
    return int(farm_lib.rpc(URL, "eth_getBalance", [acct.address, "latest"]), 16) / 1e18
