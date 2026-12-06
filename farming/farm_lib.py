#!/usr/bin/env python3
"""Shared helpers for ARC/GIWA contract-call farming tasks.
Keys are read from local files, never printed.
"""
import json, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json"}

CHAINS = {
    "giwa": {"rpc": "https://sepolia-rpc.giwa.io", "chain_id": 91342, "native": "ETH",
             "explorer_api": "https://sepolia-explorer.giwa.io"},
    "arc": {"rpc": "https://rpc.testnet.arc.io", "chain_id": 5042002, "native": "USDC",
            "explorer_api": "https://testnet.arcscan.app"},
}

MAIN = "0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7"
SECOND = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"

def rpc(url, method, params, retries=6):
    import gzip
    last = None
    for i in range(retries):
        try:
            headers = dict(UA)
            headers["Accept-Encoding"] = "gzip"
            req = urllib.request.Request(url, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=headers)
            resp = urllib.request.urlopen(req, timeout=45)
            data = resp.read()
            if resp.headers.get("Content-Encoding") == "gzip":
                data = gzip.decompress(data)
            out = json.loads(data)
            if "error" in out:
                raise RuntimeError(f"{method}: {out['error']}")
            return out["result"]
        except RuntimeError:
            raise
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise last

def http_get_json(url, retries=6):
    import gzip
    last = None
    for i in range(retries):
        try:
            headers = dict(UA)
            headers["Accept-Encoding"] = "gzip"
            req = urllib.request.Request(url, headers=headers)
            resp = urllib.request.urlopen(req, timeout=45)
            data = resp.read()
            if resp.headers.get("Content-Encoding") == "gzip":
                data = gzip.decompress(data)
            return json.loads(data)
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise last

def verify_chain_id(rpc_url, expected):
    """Verify the RPC actually serves `expected` chain id (eth_chainId).

    Pattern cherry-picked 2026-12-05 from setyamickala/airdrop-agent
    (aa/chains.py, MIT) — see ~/workspace/airdrop-agent-audit/AUDIT.md.
    Raises RuntimeError on mismatch so a hijacked/wrong RPC can never
    send on the wrong chain. Returns the verified chain id.
    """
    got = int(rpc(rpc_url, "eth_chainId", []), 16)
    if got != int(expected):
        raise RuntimeError(
            f"RPC chain-id mismatch: {rpc_url} reports chain {got}, expected {expected}")
    return got

def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"
def enc_bytes32(h): return h.lower().replace("0x", "").rjust(64, "0")

def enc_string(s):
    b = s.encode()
    pad = (32 - len(b) % 32) % 32
    return enc_uint(len(b)) + b.hex() + "00" * pad

def selector(sig):
    from eth_utils import keccak
    return "0x" + keccak(text=sig)[:4].hex()

def load_account():
    from eth_account import Account
    keys = json.load(open("multichain_keys.json"))
    acct = Account.from_key(keys["evm"]["private_key"])
    assert acct.address.lower() == MAIN.lower()
    return acct

class Chain:
    def __init__(self, name, acct):
        self.name = name
        self.cfg = CHAINS[name]
        self.acct = acct
        self.url = self.cfg["rpc"]
        verify_chain_id(self.url, self.cfg["chain_id"])
        self.nonce = int(rpc(self.url, "eth_getTransactionCount", [acct.address, "pending"]), 16)

    def call(self, to, data, value=0, from_addr=None):
        """eth_call simulation. Returns result hex or raises RuntimeError with revert info."""
        tx = {"to": to, "data": data, "value": hex(value)}
        if from_addr:
            tx["from"] = from_addr
        return rpc(self.url, "eth_call", [tx, "latest"])

    def send(self, to, data="0x", value=0, gas=None):
        from eth_utils import to_checksum_address
        if to:
            to = to_checksum_address(to)
        # refresh nonce: other processes may have sent txs since init;
        # GIWA's "pending" can lag, so take the max of pending/latest
        self.nonce = max(
            self.nonce,
            int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "pending"]), 16),
            int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "latest"]), 16),
        )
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
        for _ in range(40):
            time.sleep(4)
            r = rpc(self.url, "eth_getTransactionReceipt", [h])
            if r:
                ok = int(r["status"], 16) == 1
                return h, ok, r
        return h, None, None

def log_task(chain_name, entry):
    try:
        log = json.load(open("activity_log.json"))
    except Exception:
        log = {}
    log.setdefault(chain_name, {"tasks": []})["tasks"].append(entry)
    json.dump(log, open("activity_log.json", "w"), indent=2)

def fetch_abi(explorer_api, addr):
    d = http_get_json(f"{explorer_api}/api/v2/smart-contracts/{addr}")
    return d

def describe_abi(abi):
    lines = []
    for f in abi or []:
        if f.get("type") == "function":
            ins = ",".join(i["type"] for i in f.get("inputs", []))
            lines.append(f"{f['name']}({ins}) [{f.get('stateMutability')}]")
    return lines
