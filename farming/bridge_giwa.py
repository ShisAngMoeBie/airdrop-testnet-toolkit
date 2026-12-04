#!/usr/bin/env python3
"""Bridge Sepolia ETH -> GIWA Sepolia via the canonical L1StandardBridge.

depositETH(uint32 _minGasLimit, bytes _extraData) payable, selector 0xb1a1a882.
Private key is read from multichain_keys.json and never printed.
"""
import json, sys, time, urllib.request

L1_RPC = "https://ethereum-sepolia-rpc.publicnode.com"
BRIDGE = "0x77b2ffc0F57598cAe1DB76cb398059cF5d10A7E7"  # GIWA Sepolia L1StandardBridge on Ethereum Sepolia
CHAIN_ID = 11155111
AMOUNT_WEI = int(0.01 * 10**18)
MIN_GAS_LIMIT = 200000

def rpc(method, params, retries=4):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(
                L1_RPC,
                data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                headers={"Content-Type": "application/json"},
            )
            out = json.load(urllib.request.urlopen(req, timeout=30))
            if "error" in out:
                raise RuntimeError(f"{method} error: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e
            time.sleep(2 * (i + 1))
    raise last

def main():
    from eth_account import Account
    keys = json.load(open("multichain_keys.json"))
    evm = keys["evm"]
    acct = Account.from_key(evm["private_key"])
    assert acct.address.lower() == evm["address"].lower(), "key/address mismatch"
    sender = acct.address
    print("sender:", sender)

    balance = int(rpc("eth_getBalance", [sender, "latest"]), 16)
    print(f"Sepolia balance: {balance/1e18:.6f} ETH")
    if balance < AMOUNT_WEI:
        print("INSUFFICIENT BALANCE")
        sys.exit(1)

    # calldata: depositETH(uint32,bytes)
    calldata = (
        "0xb1a1a882"
        + f"{MIN_GAS_LIMIT:064x}"
        + f"{0x40:064x}"   # offset to bytes
        + f"{0:064x}"      # bytes length 0
    )

    gas_est = int(rpc("eth_estimateGas", [{"from": sender, "to": BRIDGE, "value": hex(AMOUNT_WEI), "data": calldata}]), 16)
    print("gas estimate:", gas_est)

    # EIP-1559 fees
    base = int(rpc("eth_getBlockByNumber", ["latest", False])["baseFeePerGas"], 16)
    try:
        prio = int(rpc("eth_maxPriorityFeePerGas", []), 16)
    except Exception:
        prio = 10**9
    prio = max(prio, 100_000_000)  # 0.1 gwei floor
    max_fee = max(base * 2 + prio, 1_000_000_000)  # 1 gwei floor
    print(f"baseFee {base/1e9:.3f} gwei, priority {prio/1e9:.3f} gwei, maxFee {max_fee/1e9:.3f} gwei")

    nonce = int(rpc("eth_getTransactionCount", [sender, "pending"]), 16)
    tx = {
        "type": 2,
        "chainId": CHAIN_ID,
        "nonce": nonce,
        "to": BRIDGE,
        "value": AMOUNT_WEI,
        "data": calldata,
        "gas": int(gas_est * 1.2),
        "maxFeePerGas": max_fee,
        "maxPriorityFeePerGas": prio,
    }
    signed = acct.sign_transaction(tx)
    raw = signed.raw_transaction.hex()
    if not raw.startswith("0x"):
        raw = "0x" + raw
    tx_hash = rpc("eth_sendRawTransaction", [raw])
    print("L1 tx hash:", tx_hash)

    for _ in range(40):
        time.sleep(6)
        rcpt = rpc("eth_getTransactionReceipt", [tx_hash])
        if rcpt:
            status = int(rcpt["status"], 16)
            print("receipt status:", "SUCCESS" if status == 1 else "FAILED", "block", int(rcpt["blockNumber"], 16))
            print(json.dumps({"l1_tx": tx_hash, "status": status, "amount_eth": AMOUNT_WEI / 1e18}))
            return
    print("receipt not seen yet; check explorer for", tx_hash)

if __name__ == "__main__":
    main()
