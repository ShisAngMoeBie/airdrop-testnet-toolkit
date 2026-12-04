#!/usr/bin/env python3
"""SambBridge relayer — ONE poll cycle per run.
Scans BridgeOut events on GIWA/Arc/LitVM/Sepolia from bridge_state.json
last_block, relays each unprocessed event via bridgeIn on the destination
chain (simulate first). Idempotent: on-chain processed-set + state file.
Schedule every 5 min (main agent owns scheduling). Never prints keys.
"""
import json, os, time

os.chdir(os.path.expanduser("~/workspace/flop-airdrop"))
from smuse_lib import CHAINS, MAIN, Chain, enc_addr, enc_uint, load_accounts, rpc, selector
from eth_utils import keccak

BRIDGE_OUT_TOPIC = "0x" + keccak(text="BridgeOut(address,uint256,uint256,address,uint256)").hex()
CHAIN_ID_TO_NAME = {v["chain_id"]: k for k, v in CHAINS.items()}
CHUNK = 1000

def load_state():
    try:
        return json.load(open("bridge_state.json"))
    except Exception:
        return {"chains": {}, "processed": []}

def save_state(state):
    json.dump(state, open("bridge_state.json", "w"), indent=2)

def get_logs(url, addr, from_block, to_block):
    logs = []
    b = from_block
    while b <= to_block:
        e = min(b + CHUNK - 1, to_block)
        out = rpc(url, "eth_getLogs", [{"address": addr, "topics": [BRIDGE_OUT_TOPIC],
                                        "fromBlock": hex(b), "toBlock": hex(e)}])
        logs.extend(out)
        b = e + 1
    return logs

def decode_event(lg):
    data = lg["data"][2:]
    words = [data[i:i+64] for i in range(0, len(data), 64)]
    return {
        "from": "0x" + lg["topics"][1][-40:],
        "amount": int(words[0], 16),
        "dest_chain_id": int(words[1], 16),
        "recipient": "0x" + words[2][-40:],
        "nonce": int(words[3], 16),
        "tx_hash": lg["transactionHash"],
        "block": int(lg["blockNumber"], 16),
    }

def main():
    main_acct, _ = load_accounts()
    log = json.load(open("activity_log.json"))
    state = load_state()
    processed = set(state.get("processed", []))
    chains = {}
    relayed = 0

    def get_chain(name):
        if name not in chains:
            chains[name] = Chain(name, main_acct)
        return chains[name]

    for name in ("giwa", "arc", "litvm", "sepolia", "hoodi"):
        sm = log.get(name, {}).get("smuse", {})
        bridge = sm.get("bridge")
        if not bridge:
            print(f"[{name}] no bridge recorded, skip")
            continue
        url = CHAINS[name]["rpc"]
        cstate = state["chains"].setdefault(name, {"last_block": 0})
        try:
            latest = int(rpc(url, "eth_blockNumber", []), 16)
        except Exception as e:
            print(f"[{name}] blockNumber ERR: {str(e)[:120]}")
            continue
        from_block = cstate["last_block"] + 1
        if from_block > latest:
            print(f"[{name}] up to date at {latest}")
            continue
        try:
            logs = get_logs(url, bridge, from_block, latest)
        except Exception as e:
            print(f"[{name}] getLogs ERR: {str(e)[:150]}")
            continue
        print(f"[{name}] scanned {from_block}..{latest}: {len(logs)} BridgeOut events")
        failed_block = None
        for lg in logs:
            ev = decode_event(lg)
            src_tx = ev["tx_hash"]
            if src_tx in processed:
                continue
            dest_name = CHAIN_ID_TO_NAME.get(ev["dest_chain_id"])
            if not dest_name:
                print(f"  unknown dest chain {ev['dest_chain_id']} tx={src_tx}, skip")
                processed.add(src_tx)
                continue
            dest_sm = log.get(dest_name, {}).get("smuse", {})
            dest_bridge = dest_sm.get("bridge")
            if not dest_bridge:
                print(f"  no bridge on {dest_name}, skip tx={src_tx}")
                continue
            dchain = get_chain(dest_name)
            data = (selector("bridgeIn(uint256,address,bytes32)") + enc_uint(ev["amount"])
                    + enc_addr(ev["recipient"]) + src_tx[2:].rjust(64, "0"))
            try:
                dchain.call(dest_bridge, data, from_addr=MAIN)  # simulate
            except Exception as e:
                print(f"  bridgeIn sim FAILED dest={dest_name} tx={src_tx}: {str(e)[:150]}")
                failed_block = ev["block"] if failed_block is None else min(failed_block, ev["block"])
                continue
            try:
                h, ok, _ = dchain.send(dest_bridge, data)
            except Exception as e:
                print(f"  bridgeIn send ERR dest={dest_name} tx={src_tx}: {str(e)[:150]}")
                failed_block = ev["block"] if failed_block is None else min(failed_block, ev["block"])
                continue
            if ok:
                processed.add(src_tx)
                relayed += 1
                print(f"  relayed {name}->{dest_name} amount={ev['amount']} to={ev['recipient']} src={src_tx} dst_tx={h}")
                log.setdefault(dest_name, {"tasks": []})["tasks"].append(
                    {"task": "bridge_in", "tx": h, "ok": True, "src_chain": name,
                     "src_tx": src_tx, "amount": str(ev["amount"]), "recipient": ev["recipient"],
                     "ts": int(time.time())})
                json.dump(log, open("activity_log.json", "w"), indent=2)
            else:
                print(f"  bridgeIn reverted dest={dest_name} tx={src_tx} dst_tx={h}")
                failed_block = ev["block"] if failed_block is None else min(failed_block, ev["block"])
        cstate["last_block"] = (failed_block - 1) if failed_block is not None else latest
        state["processed"] = sorted(processed)
        save_state(state)

    print(f"RELAYER DONE relayed={relayed}")

if __name__ == "__main__":
    main()
