#!/usr/bin/env python3
"""Shared helpers for Samb Muse V2 mini-DEX deploy + spam.
Keys are read from local files, never printed.
"""
import gzip, json, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
      "Content-Type": "application/json", "Accept-Encoding": "gzip"}

CHAINS = {
    "giwa": {"rpc": "https://sepolia-rpc.giwa.io", "chain_id": 91342, "native": "ETH"},
    "arc": {"rpc": "https://rpc.testnet.arc.io", "chain_id": 5042002, "native": "USDC"},
    "litvm": {"rpc": "https://rpc.testnet.liteforge.zeeve.net/", "chain_id": 4441, "native": "zkLTC"},
    "sepolia": {"rpc": "https://ethereum-sepolia-rpc.publicnode.com", "chain_id": 11155111, "native": "ETH"},
    "hoodi": {"rpc": "https://ethereum-hoodi-rpc.publicnode.com", "chain_id": 560048, "native": "ETH"},
}

MAIN = "0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7"
SECOND = "0xCaC3DaEf5F89AcFe431765218F05F8b6bE67d93A"

def rpc(url, method, params, retries=6):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), headers=UA)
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

def enc_addr(a): return a.lower().replace("0x", "").rjust(64, "0")
def enc_uint(n): return f"{n:064x}"

def enc_addr_array(addrs):
    """Tail encoding for address[] (length + elements)."""
    return enc_uint(len(addrs)) + "".join(enc_addr(a) for a in addrs)

def selector(sig):
    from eth_utils import keccak
    return "0x" + keccak(text=sig)[:4].hex()

def load_accounts():
    from eth_account import Account
    Account.enable_unaudited_hdwallet_features()
    keys = json.load(open("multichain_keys.json"))
    main = Account.from_key(keys["evm"]["private_key"])
    assert main.address.lower() == MAIN.lower()
    ident = json.load(open("identity.json"))
    second = Account.from_mnemonic(ident["wallet"]["mnemonic"], account_path="m/44'/60'/0'/0/1")
    assert second.address.lower() == SECOND.lower()
    return main, second

class Chain:
    def __init__(self, name, acct):
        self.name = name
        self.cfg = CHAINS[name]
        self.acct = acct
        self.url = self.cfg["rpc"]
        self.resync_nonce()

    def resync_nonce(self, min_nonce=None):
        n = int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "pending"]), 16)
        n_latest = int(rpc(self.url, "eth_getTransactionCount", [self.acct.address, "latest"]), 16)
        self.nonce = max(n, n_latest)
        if min_nonce is not None:
            self.nonce = max(self.nonce, min_nonce)

    def call(self, to, data, value=0, from_addr=None):
        from eth_utils import to_checksum_address
        tx = {"to": to_checksum_address(to), "data": data, "value": hex(value)}
        if from_addr:
            tx["from"] = from_addr
        return rpc(self.url, "eth_call", [tx, "latest"])

    def balance(self, addr=None):
        return int(rpc(self.url, "eth_getBalance", [addr or self.acct.address, "latest"]), 16)

    def token_balance(self, token, addr=None):
        out = self.call(token, selector("balanceOf(address)") + enc_addr(addr or self.acct.address))
        return int(out, 16)

    def send(self, to, data="0x", value=0, gas=None, wait=True):
        from eth_utils import to_checksum_address
        if to:
            to = to_checksum_address(to)
        if gas is None:
            try:
                est = {"from": self.acct.address, "value": hex(value), "data": data}
                if to:
                    est["to"] = to
                gas = int(rpc(self.url, "eth_estimateGas", [est]), 16)
                gas = int(gas * 1.3)
            except Exception:
                gas = 3_000_000
            if self.name == "litvm":
                gas = max(gas, 100000)
        block = rpc(self.url, "eth_getBlockByNumber", ["latest", False])
        base = int(block.get("baseFeePerGas", "0x0"), 16)
        try:
            prio = int(rpc(self.url, "eth_maxPriorityFeePerGas", []), 16)
        except Exception:
            prio = 10**8
        prio = max(prio, 10**8)
        max_fee = max(base * 2 + prio, 10**9)
        for attempt in range(3):
            tx = {"type": 2, "chainId": self.cfg["chain_id"], "nonce": self.nonce, "to": to,
                  "value": value, "data": data, "gas": gas,
                  "maxFeePerGas": max_fee, "maxPriorityFeePerGas": prio}
            signed = self.acct.sign_transaction(tx)
            raw_bytes = bytes(signed.raw_transaction)
            raw = raw_bytes.hex()
            if not raw.startswith("0x"):
                raw = "0x" + raw
            from eth_utils import keccak as _kec
            tx_hash = "0x" + _kec(raw_bytes).hex()
            try:
                # retries=1: never blindly resubmit a raw tx on network errors
                h = rpc(self.url, "eth_sendRawTransaction", [raw], retries=1)
                break
            except Exception as e:
                # The tx may have landed despite the error (lost response / duplicate).
                # Check by computed hash before any retry to avoid double-sends.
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
                    if state_nonce is not None and self.nonce < state_nonce:
                        self.nonce = state_nonce
                    continue
                raise
        self.nonce += 1
        if not wait:
            return h, None, None
        for _ in range(40):
            time.sleep(3)
            r = rpc(self.url, "eth_getTransactionReceipt", [h])
            if r:
                return h, int(r["status"], 16) == 1, r
        return h, None, None

def load_log():
    try:
        return json.load(open("activity_log.json"))
    except Exception:
        return {}

def save_log(log):
    json.dump(log, open("activity_log.json", "w"), indent=2)

def log_task(log, chain_name, entry):
    log.setdefault(chain_name, {"tasks": []})["tasks"].append(entry)
    save_log(log)
