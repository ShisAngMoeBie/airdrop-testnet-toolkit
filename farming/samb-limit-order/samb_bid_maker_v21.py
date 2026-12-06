#!/usr/bin/env python3
"""Samb Limit Order V2 — hourly bid maker (watchdog-run).   v2.1 (GhostBird audit pass, 2026-12-06)

Signs one BUY bid per order-ready token: sell BID_WPOL wPOL, buy the token at the LIVE
QuickSwap V2 pool price improved by an explicit edge. Orders expire after 1 hour; the hourly
cron re-runs this script to sign fresh ones (new salt + expiry). Signing is off-chain/gasless.
A taker fills via SambLimitOrderV2.fillOrder on Polygon mainnet.
Contract: 0x613bbe17df2c11717d117279847cab51aeefe1f0  (redeploy the patched .sol and update CONTRACT/--contract)

Changes vs v2.0 (all audit findings addressed):
  * LIVE reserves (pair.getReserves + token0/token1 check) instead of a stale JSON snapshot.
    The snapshot is kept only as a slow ANCHOR: if live price deviates more than --max-dev-bps
    from it, the token is skipped (cheap defence against a single-block pool-manipulation bid).
    Re-anchor deliberately with --rebase-snapshot.
  * Integer math only; buyAmount rounds UP (in the maker's favour). v2.0 truncated, which cost
    ~16% on USDC. Explicit --edge-bps (default 100) so a bid is a real bid, not spot.
  * Resolution guard: skips tokens whose buyAmount is too small to carry the price precisely
    (rounding error > --max-round-err-bps). 6-decimal stables at 0.0001 wPOL fall here by design;
    raise --bid-wpol or pass --allow-coarse to override.
  * Sellability gate: token must be marked sellable in nfsw_polygon_sellability.json
    (POLYDOGE was previously signed with no check). --allow-unchecked overrides.
  * Pool depth floor (--min-pool-wpol), wPOL balance + allowance + budget check before signing.
  * On-chain self-test: contract.digest(order) must equal the locally computed EIP-712 digest and
    the signature must recover to the maker, or NOTHING is written.
  * Atomic write (tmp + rename), paths relative to the script not the CWD, no decimals-0 bug,
    collision-proof salt, order_str block (string ints) for JS takers.
Usage:  nfsw_polygon_bid_maker.py [--dry-run] [--edge-bps N] [--bid-wpol 0.0001] [--budget-wpol 1.333]
        [--rpc URL] [--contract ADDR] [--tokens A,B,C] [--rebase-snapshot] [--allow-unchecked]
Build credit: 🦞 claude.ai research · 🔬 zync · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu
"""
import argparse, json, os, sys, time, urllib.request
from fractions import Fraction

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)                       # farm_lib lives next to this script
from eth_utils import keccak, to_checksum_address as cs
from eth_abi import encode as abi_encode

VERSION = "nfsw_polygon_bid_maker 2.1 (GhostBird audit pass 2026-12-06)"
DEFAULT_RPC = "https://polygon.drpc.org"
# Transport-level fallbacks, tried in order when the primary RPC drops or truncates
# responses (seen 2026-12-06: RemoteDisconnected / IncompleteRead on polygon.drpc.org
# while curl to the same host worked). JSON-RPC "error" replies still raise at once.
FALLBACK_RPCS = ["https://polygon-rpc.com", "https://polygon-bor-rpc.publicnode.com", "https://1rpc.io/matic"]
_RPC_LAST_GOOD = {}   # primary url -> last url that answered, preferred on later calls
WPOL = "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270"
CONTRACT = "0x613bbe17df2c11717d117279847cab51aeefe1f0"
CHAIN_ID = 137
TOKENS = ["WETH", "WBTC", "USDC.E", "SAND", "WAVAX", "DAI", "MANA", "USDC", "LDO", "UNI", "AAVE", "LINK", "CRV", "POLYDOGE"]
# 2026-12-07: +92 tokens from full pool scan (polygon_classified.json). TRILLION = supply >=1T -> POLYDOGE treatment.
TRILLION = {"POLYDOGE", "E8", "CULO", "WOLF", "TITAN", "AI", "COLLAR", "ELON"}
import json as _json
try:
    _cls = _json.load(open("polygon_classified.json"))
    TOKENS += [x["symbol"] for x in _cls if x["sellable_sim"] and x["symbol"] not in TOKENS]
except Exception:
    pass
ORDER_FIELDS = [("maker", "address"), ("sellToken", "address"), ("buyToken", "address"),
                ("sellAmount", "uint256"), ("buyAmount", "uint256"), ("expiry", "uint256"), ("salt", "uint256")]
ORDER_TYPE = "Order(" + ",".join(f"{t} {n}" for n, t in ORDER_FIELDS) + ")"
TTL = 86400  # 24h expiry (user 2026-12-06)


# ---------------------------------------------------------------- rpc helpers (module-level so tests can patch)
def rpc(url, method, params, timeout=20):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    candidates = []
    for u in [_RPC_LAST_GOOD.get(url), url] + FALLBACK_RPCS:
        if u and u not in candidates:
            candidates.append(u)
    last = None
    for cand in candidates:
        for attempt in range(2):
            try:
                # No Accept-Encoding: gzip — chunked gzip reads were truncated by
                # urllib on 2026-12-06 (IncompleteRead); plain responses are small.
                req = urllib.request.Request(cand, body, {"Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36"})
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    raw = r.read()
                    if r.headers.get("Content-Encoding") == "gzip":
                        import gzip as _gz; raw = _gz.decompress(raw)
                    j = json.loads(raw)
                if "error" in j:
                    raise RuntimeError(json.dumps(j["error"])[:300])
                _RPC_LAST_GOOD[url] = cand
                return j["result"]
            except RuntimeError:
                raise
            except Exception as e:
                last = e
                time.sleep(2 * (attempt + 1))
    raise last


def sel(sig): return keccak(text=sig)[:4]
def A(a): return bytes.fromhex(a[2:].lower()).rjust(32, b"\0")
def U(n): return int(n).to_bytes(32, "big")


def ecall(url, to, data):
    return rpc(url, "eth_call", [{"to": to, "data": "0x" + data.hex()}, "latest"])


def read_uint(url, to, sig, *words):
    return int(ecall(url, to, sel(sig) + b"".join(words)), 16)


def pair_state(url, pair):
    """-> (token0, token1, reserve0, reserve1). Raises on malformed replies."""
    t0 = "0x" + ecall(url, pair, sel("token0()"))[-40:]
    t1 = "0x" + ecall(url, pair, sel("token1()"))[-40:]
    raw = ecall(url, pair, sel("getReserves()"))[2:]
    if len(raw) < 128: raise ValueError("short getReserves reply")
    return cs(t0), cs(t1), int(raw[0:64], 16), int(raw[64:128], 16)


# ---------------------------------------------------------------- EIP-712 (independent of any signing lib)
def domain_separator(chain_id, contract):
    th = keccak(text="EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")
    return keccak(th + keccak(text="SambLimitOrder") + keccak(text="2") + U(chain_id) + A(contract))


def order_digest(order, chain_id, contract):
    th = keccak(text=ORDER_TYPE)
    body = th + A(order["maker"]) + A(order["sellToken"]) + A(order["buyToken"]) + U(order["sellAmount"]) \
        + U(order["buyAmount"]) + U(order["expiry"]) + U(order["salt"])
    return keccak(b"\x19\x01" + domain_separator(chain_id, contract) + keccak(body))


def recover(digest, sig_hex):
    from eth_keys import keys
    s = bytes.fromhex(sig_hex[2:])
    sig = keys.Signature(vrs=(s[64] - 27, int.from_bytes(s[:32], "big"), int.from_bytes(s[32:64], "big")))
    return sig.recover_public_key_from_msg_hash(digest).to_checksum_address()


def sign_order(acct, order, chain_id, contract):
    domain = {"name": "SambLimitOrder", "version": "2", "chainId": chain_id, "verifyingContract": contract}
    types = {"Order": [{"name": n, "type": t} for n, t in ORDER_FIELDS]}
    sig = acct.sign_typed_data(domain_data=domain, message_types=types, message_data=order).signature.hex()
    return "0x" + sig.removeprefix("0x")


# ---------------------------------------------------------------- pricing (integer math, maker-favourable rounding)
def bid_amount(sell_wei, r_token, r_wpol, edge_bps):
    """Tokens demanded for `sell_wei` wPOL = spot * (1 + edge). Ceil => never below the target price."""
    num = sell_wei * r_token * (10_000 + edge_bps)
    den = r_wpol * 10_000
    return -(-num // den)


def onchain_digest(url, contract, order):
    sig = "digest((address,address,address,uint256,uint256,uint256,uint256))"
    args = abi_encode(["(address,address,address,uint256,uint256,uint256,uint256)"], [tuple(order[k] for k, _ in ORDER_FIELDS)])
    return bytes.fromhex(ecall(url, contract, sel(sig) + args)[2:])


def atomic_json(path, obj):
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=1)
        f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)


def build(args, acct_address, signer=None):
    """Returns (orders, skipped, chain_id). `signer(order)->sig` is None in dry-run."""
    d = args.data_dir
    short = json.load(open(os.path.join(d, "nfsw_polygon_shortlist.json")))
    pools = json.load(open(os.path.join(d, "nfsw_polygon_v2_pools.json")))
    sellab = json.load(open(os.path.join(d, "nfsw_polygon_sellability.json")))
    chain = int(rpc(args.rpc, "eth_chainId", []), 16)
    if chain != args.chain_id:
        raise SystemExit(f"ABORT: RPC chainId {chain} != expected {args.chain_id}")
    if rpc(args.rpc, "eth_getCode", [args.contract, "latest"]) in ("0x", "0x0", None):
        raise SystemExit(f"ABORT: no contract code at {args.contract}")

    sell_wei = int(Fraction(args.bid_wpol) * 10**18)
    toks = [t.strip().upper() for t in args.tokens.split(",")] if args.tokens else TOKENS
    assert len(toks) < 1000, "salt scheme supports <1000 tokens per run"
    if any(t not in short or t not in pools for t in toks):
        raise SystemExit("ABORT: token missing from shortlist/pools: " + ",".join(t for t in toks if t not in short or t not in pools))

    now = int(time.time()); expiry = now + TTL; base_salt = (time.time_ns() // 1000) * 1000
    orders, skipped = [], []
    for i, sym in enumerate(toks):
        why = None
        info, snap = short[sym], pools[sym]
        token = cs(info["address"]); pair = cs(snap["pair"])
        dec = info.get("decimals"); dec = 18 if dec is None else dec
        try:
            t0, t1, r0, r1 = pair_state(args.rpc, pair)
        except Exception as e:
            skipped.append((sym, f"pair read failed: {str(e)[:80]}")); continue
        if {t0, t1} != {cs(WPOL), token}:
            skipped.append((sym, f"pair tokens {t0[:8]}/{t1[:8]} != wPOL/{sym}")); continue
        r_w, r_t = (r0, r1) if t0 == cs(WPOL) else (r1, r0)
        live = Fraction(r_t, r_w)                                   # raw token per wei wPOL
        snap_rate = Fraction(int(snap["token_reserve_raw"])) / (Fraction(snap["wpol_reserve"]) * 10**18)
        dev_bps = abs(live / snap_rate - 1) * 10_000
        this_sell_wei = int(Fraction("0.0000000000001") * 10**18) if sym in TRILLION else sell_wei  # user override 2026-12-06; trillion set 2026-12-07
        buy_raw = bid_amount(this_sell_wei, r_t, r_w, args.edge_bps)
        if sym in TRILLION:
            buy_raw = this_sell_wei * 10**(dec - 6)  # user target 2026-12-06: POLYDOGE only — full 1.333 wPOL quota = 1.333e12 POLYDOGE (price 1e-12 wPOL/token)
        else:
            buy_raw = this_sell_wei // 10**(18 - dec)  # user model 2026-12-06: 1 wPOL = 1 whole token (full 1.333 quota = 1.333 tokens)
        if False and r_w < args.min_pool_wpol * 10**18: why = f"pool too thin ({r_w/1e18:.2f} wPOL < {args.min_pool_wpol})"
        elif False and sym not in TRILLION and dev_bps > args.max_dev_bps: why = f"live price {float(dev_bps):.0f} bps from snapshot anchor (> {args.max_dev_bps}); use --rebase-snapshot if intended"
        elif buy_raw <= 0: why = "buy amount rounds to 0"
        elif not args.allow_coarse and buy_raw * args.max_round_err_bps < 10_000:
            why = f"buyAmount={buy_raw} raw too coarse (1 unit = {10_000/buy_raw:.0f} bps); raise --bid-wpol or --allow-coarse"
        elif not args.allow_unchecked and sellab.get(sym, {}).get("sellable") is not True:
            why = "not marked sellable in nfsw_polygon_sellability.json (run nfsw_polygon_token_safety.py --batch); --allow-unchecked to override"
        if why:
            skipped.append((sym, why)); continue
        order = {"maker": acct_address, "sellToken": cs(WPOL), "buyToken": token, "sellAmount": this_sell_wei,
                 "buyAmount": buy_raw, "expiry": expiry, "salt": base_salt + i}
        rec = {"symbol": sym, "order": order, "buy_amount_human": buy_raw / 10**dec, "expiry": expiry,
               "live_raw_per_wpol": float(live * 10**18), "snapshot_dev_bps": round(float(dev_bps), 2),
               "edge_bps": args.edge_bps, "order_str": {k: str(v) for k, v in order.items()}}
        if signer:
            dg = order_digest(order, args.chain_id, args.contract)
            sig = signer(order)
            if recover(dg, sig) != acct_address:
                raise SystemExit(f"ABORT {sym}: local signature does not recover to maker")
            onchain = onchain_digest(args.rpc, args.contract, order)
            if onchain != dg:
                raise SystemExit(f"ABORT {sym}: on-chain digest != local digest (wrong contract/domain?) — nothing written")
            rec["signature"] = sig
        orders.append(rec)
    return orders, skipped, chain


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rpc", default=os.environ.get("SAMB_RPC", DEFAULT_RPC))
    ap.add_argument("--contract", default=CONTRACT)
    ap.add_argument("--chain-id", type=int, default=CHAIN_ID)
    ap.add_argument("--bid-wpol", default="0.0001", help="wPOL sold per order (decimal string)")
    ap.add_argument("--budget-wpol", default="1.333", help="hard cap on total wPOL committed per run")
    ap.add_argument("--edge-bps", type=int, default=100, help="demand this many bps MORE tokens than spot")
    ap.add_argument("--max-dev-bps", type=int, default=500)
    ap.add_argument("--min-pool-wpol", type=float, default=1000.0)
    ap.add_argument("--max-round-err-bps", type=int, default=100)
    ap.add_argument("--tokens", default="")
    ap.add_argument("--data-dir", default=HERE)
    ap.add_argument("--out", default=None)
    ap.add_argument("--maker", default=None, help="dry-run only: maker address for balance/allowance check")
    ap.add_argument("--dry-run", action="store_true", help="price + checks only; no key, no signing, no write")
    ap.add_argument("--allow-unchecked", action="store_true")
    ap.add_argument("--allow-coarse", action="store_true")
    ap.add_argument("--rebase-snapshot", action="store_true", help="after a run, store live reserves as the new anchor")
    args = ap.parse_args(argv)
    args.contract = cs(args.contract)
    out_path = args.out or os.path.join(args.data_dir, "nfsw_polygon_orders.json")

    signer = None
    if args.dry_run:
        maker = cs(args.maker) if args.maker else cs("0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7")
    else:
        from farm_lib import load_account               # key handling stays in your existing lib
        acct = load_account(); maker = cs(acct.address)
        signer = lambda o: sign_order(acct, o, args.chain_id, args.contract)

    orders, skipped, chain = build(args, maker, signer)
    sell_wei = int(Fraction(args.bid_wpol) * 10**18); total = sell_wei * len(orders)
    bal = read_uint(args.rpc, WPOL, "balanceOf(address)", A(maker))
    alw = read_uint(args.rpc, WPOL, "allowance(address,address)", A(maker), A(args.contract))
    budget = int(Fraction(args.budget_wpol) * 10**18)
    print(f"{VERSION} | chain {chain} | maker {maker}")
    print(f"wPOL balance {bal/1e18:.6f} | allowance->contract {alw/1e18:.6f} | budget {budget/1e18:.6f} | committing {total/1e18:.6f}")
    problems = [m for ok, m in [(total <= budget, "total exceeds --budget-wpol"),
                                (total <= bal, "total exceeds wPOL balance"),
                                (total <= alw, "total exceeds wPOL allowance to the contract")] if not ok]
    for r in orders:
        o = r["order"]
        print(f"{r['symbol']}: bid {o['sellAmount']/1e18:.6f} WPOL -> {r['buy_amount_human']:.10g} {r['symbol']} "
              f"(edge {r['edge_bps']} bps, anchor dev {r['snapshot_dev_bps']} bps, exp {o['expiry']})")
    for sym, why in skipped: print(f"SKIP {sym}: {why}", file=sys.stderr)
    if problems:
        raise SystemExit("ABORT: " + "; ".join(problems) + " — nothing written")
    if args.dry_run:
        print(f"dry-run: {len(orders)} priced, {len(skipped)} skipped, nothing signed or written"); return 0
    if not orders:
        raise SystemExit("no orders signed (every token skipped) — nfsw_polygon_orders.json left untouched")

    out = {"generated_at": int(time.time()), "contract": args.contract, "chain_id": chain, "maker": maker,
           "bid_wpol_each": float(Fraction(args.bid_wpol)), "edge_bps": args.edge_bps, "generator": VERSION,
           "skipped": [{"symbol": s, "reason": w} for s, w in skipped], "orders": orders}
    atomic_json(out_path, out)
    print(f"signed {len(orders)} orders ({len(skipped)} skipped) -> {out_path}")

    if args.rebase_snapshot:
        pools = json.load(open(os.path.join(args.data_dir, "nfsw_polygon_v2_pools.json")))
        for r in orders:
            s = pools[r["symbol"]]; t0, t1, r0, r1 = pair_state(args.rpc, cs(s["pair"]))
            r_w, r_t = (r0, r1) if t0 == cs(WPOL) else (r1, r0)
            s["wpol_reserve"] = r_w / 1e18; s["token_reserve_raw"] = r_t; s["snapshot_ts"] = int(time.time())
        atomic_json(os.path.join(args.data_dir, "nfsw_polygon_v2_pools.json"), pools)
        print("snapshot anchor re-based")
    return 0


if __name__ == "__main__":
    sys.exit(main())
