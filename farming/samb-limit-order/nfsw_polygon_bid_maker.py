#!/usr/bin/env python3
"""NFSW Polygon Limit Order — bid maker (watchdog-run).   v2.7 (GhostBird lottery audit pass, 2026-12-07)

Signs one BUY bid per token: the maker sells wPOL and wants the token. Orders carry an expiry
(default 24h) and are signed off-chain (gasless). A taker fills via fillOrder on Polygon.

PRICING MODES (--pricing)
  lottery (default, your 2026-12-06/07 model, behaviour unchanged):
      normal tokens   : price = --lottery-price wPOL per WHOLE token (default 1)  -> buy = sell / price
      "trillion" set  : price = --trillion-price wPOL per token (default 1e-12), sell = --trillion-bid-wpol
                        (default 1e-13). Set = supply >= 1T from nfsw_polygon_classified.json + POLYDOGE.
      Bids are NOT derived from the pool price, so many are far ABOVE market (instant loss if filled)
      and many far BELOW (fill only after a crash). v2.2 measures and prints this for every run.
  spot (v2.1 behaviour): live QuickSwap V2 reserves + --edge-bps, rounded UP in the maker's favour.

v2.7 — SUPPLY LOOKUP: a token with no supply in the files is read from totalSupply() on-chain (so e.g. a bridged BONK above 10B gets the 10% rule).
      Only if that also fails is it treated as unit, flagged supply_source "unknown" and counted in the RISK line; --unknown-supply skip drops it.
v2.6 — TIERS: supply <= 10B = 1 wPOL per token; supply > 10B (incl. the 10B..1T tier and the 1T+ set) = 1 wPOL buys 10% of total supply.
      --gap-policy supply-pct (default) | unit | skip controls the 10B..1T tier. All bids still capped at 0.5x market.
v2.5 — UNIT TIER = supply <= 10B (was < 1B): 1 wPOL = 1 whole token, bid price still capped at 0.5x market (--unit-max-supply to change).
      The "gap" tier is 10B..1T (--gap-policy).
v2.4 — DEFAULT RULE (2026-12-07): trillion tier = 1 wPOL buys 10% of TOTAL SUPPLY (--trillion-rule supply-pct, --trillion-pct 0.1),
      price at most 0.5x market (50% below, never above; --max-bid-ratio 0.5). Where 10% of supply would be priced above the cap the
      bid is raised to demand MORE tokens (never fewer). POLYDOGE fallback supply 855,053,366,995,362 (CoinGecko total supply,
      2026-12-07) is used when the classifier has no on-chain value; --supply POLYDOGE=N overrides. --trillion-rule fixed = old 1T/wPOL.
v2.3 — YOUR MODEL (2026-12-07 clarification)
  * BELOW MARKET, ALWAYS: --max-bid-ratio R (default 0.5). Every lottery bid is capped so its price is at most
    R x market, where market = the LOWER of live-pool price and snapshot price (a pumped pool cannot lift your
    bid above real market). If the rule price (1 wPOL/token) is above that cap the bid is raised to demand
    more tokens per wPOL. `capped: true` is recorded. --max-bid-ratio 0 restores the old uncapped behaviour.
  * FULL QUOTA: --full-quota = 1.333 wPOL per token order (incl. the trillion set) with overlapping orders
    (--overlap). Orders are not escrowed: the wallet's real balance is the hard cap, whichever order fills first
    uses it up and later fills revert. Worst-case loss is bounded by min(balance, allowance), printed each run.
  * SUPPLY TIERS: supply <= 10B (v2.5; was < 1B) -> 1 wPOL = 1 whole token. Supply >= 1T ("trillion") -> --trillion-rule fixed
    (1T tokens per wPOL, matches your POLYDOGE example) or supply-pct (1 wPOL buys --trillion-pct of total supply,
    default 10%; needs supply from the classified file or --supply SYM=N). 10B..1T: --gap-policy supply-pct (default, v2.6) | unit | skip.

CHANGES vs the 2026-12-07 build (audit findings)
  * Pricing math unchanged for lottery mode (regression-tested against your 101 signed orders).
  * Guards restored as opt-in flags in lottery mode (--min-pool-wpol, --max-dev-bps, --cap-premium,
    --strict-sell); in spot mode they default ON as in v2.1. No dead `if False` code.
  * Per-order risk report: bid_vs_market_x (live pool), above/below-market counts, wPOL at risk,
    thin-pool count, and sell_check tier (verified | override | legacy-pair-origin).
  * --edge-bps is only meaningful in spot mode; lottery output no longer claims an edge.
  * Universe/TRILLION load from the DATA DIR at run time (the old code read the CWD at import and
    silently fell back to 14 tokens under cron).
  * Committed total = sum of real sellAmounts (was sell_wei x count). Header fields describe the model used.
  * Fallback-RPC code kept. Contract/ABI untouched. Works for decimals > 18 and < 6.
Usage:  nfsw_polygon_bid_maker.py [--dry-run] [--pricing lottery|spot] [--bid-wpol 0.0001] [--full-quota]
        [--budget-wpol 1.333] [--ttl 86400] [--tokens A,B] [--strict-sell] [--cap-premium X]
        [--min-pool-wpol N] [--max-dev-bps N] [--rpc URL] [--contract ADDR] [--rebase-snapshot]
Build credit: 🦞 claude.ai research · 🔬 zync · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu
"""
import argparse, json, math, os, sys, time, urllib.request
from fractions import Fraction

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)                       # farm_lib lives next to this script
from eth_utils import keccak, to_checksum_address as cs
from eth_abi import encode as abi_encode

VERSION = "nfsw_polygon_bid_maker 2.7 (GhostBird lottery audit pass 2026-12-07)"
DEFAULT_RPC = "https://polygon.drpc.org"
# Transport-level fallbacks, tried in order when the primary RPC drops or truncates
# responses (seen 2026-12-06: RemoteDisconnected / IncompleteRead on polygon.drpc.org
# while curl to the same host worked). JSON-RPC "error" replies still raise at once.
FALLBACK_RPCS = ["https://polygon-rpc.com", "https://polygon-bor-rpc.publicnode.com", "https://1rpc.io/matic"]
_RPC_LAST_GOOD = {}   # primary url -> last url that answered, preferred on later calls
WPOL = "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270"
CONTRACT = "0x8e87343D8858acCC11DD15C2f99e7cfDF9831F34"   # patched deployment (was 0x613bbe17…e1f0)
CHAIN_ID = 137
BASE_TOKENS = ["WETH", "WBTC", "USDC.E", "SAND", "WAVAX", "DAI", "MANA", "USDC", "LDO", "UNI", "AAVE", "LINK", "CRV", "POLYDOGE"]
DEFAULT_SUPPLY = {"POLYDOGE": 855_053_366_995_362}   # whole tokens; CoinGecko total supply 2026-12-07; classifier/--supply override it
LEGACY_TRILLION = {"POLYDOGE", "E8", "CULO", "WOLF", "TITAN", "AI", "COLLAR", "ELON"}   # your 2026-12-07 set
ORDER_FIELDS = [("maker", "address"), ("sellToken", "address"), ("buyToken", "address"),
                ("sellAmount", "uint256"), ("buyAmount", "uint256"), ("expiry", "uint256"), ("salt", "uint256")]
ORDER_TYPE = "Order(" + ",".join(f"{t} {n}" for n, t in ORDER_FIELDS) + ")"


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
def ceil_div(a, b): return -(-a // b)


def bid_amount(sell_wei, r_token, r_wpol, edge_bps):
    """SPOT mode: tokens demanded for `sell_wei` wPOL = spot * (1 + edge). Ceil => never below target."""
    return ceil_div(sell_wei * r_token * (10_000 + edge_bps), r_wpol * 10_000)


def lottery_amount(sell_wei, dec, price_wpol):
    """LOTTERY mode: raw tokens for `sell_wei` wPOL at a fixed `price_wpol` per whole token.
    Exact for your defaults (1 wPOL/token; 1e-12 wPOL/token); ceil otherwise; any decimals."""
    return int(math.ceil(Fraction(sell_wei) * 10**dec / (Fraction(price_wpol) * 10**18)))


def premium_x(sell, buy, r_w, r_t):
    """bid price / live market price (>1 = maker pays MORE than market per token)."""
    return Fraction(sell * r_t, buy * r_w)


def atomic_json(path, obj):
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=1)
        f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)


def onchain_digest(url, contract, order):
    sig = "digest((address,address,address,uint256,uint256,uint256,uint256))"
    args = abi_encode(["(address,address,address,uint256,uint256,uint256,uint256)"], [tuple(order[k] for k, _ in ORDER_FIELDS)])
    return bytes.fromhex(ecall(url, contract, sel(sig) + args)[2:])


STRICT_OK = ("verified", "override", "legacy-quote-and-transfer")   # real holder transfer and/or human decision


def sell_tier(entry):
    """verified = holder->pair sell-path test by nfsw_polygon_token_safety >= 2.1 passed;
    override = explicit human override recorded; legacy = pair-origin transfer only (proves nothing about selling)."""
    if entry.get("sell_check"): return entry["sell_check"]
    if entry.get("user_override"): return "override"
    cb = str(entry.get("checked_by", ""))
    if cb.startswith("nfsw_polygon_token_safety") and entry.get("transfer_pair_sim") == "ok" and entry.get("sellable") is True:
        return "verified"
    if entry.get("note") and "pair" in str(entry.get("note")): return "legacy-pair-origin"
    return "legacy-unspecified" if entry.get("sellable") else "unverified"


def load_universe(data_dir):
    """Tokens + trillion set from the DATA DIR (not the CWD)."""
    toks = list(BASE_TOKENS); tri = set(LEGACY_TRILLION)
    p = os.path.join(data_dir, "nfsw_polygon_classified.json")
    if os.path.exists(p):
        cls = json.load(open(p))
        toks += [x["symbol"] for x in cls if x.get("sellable_sim") is not False and x["symbol"] not in toks]   # exclude only KNOWN failures
        tri |= {x["symbol"] for x in cls if x.get("treatment") == "trillion"}
    else:
        print(f"WARNING: {p} not found - universe limited to {len(toks)} base tokens", file=sys.stderr)
    return toks, tri


def load_supplies(data_dir, overrides=()):
    """symbol -> total supply (whole tokens) from the classified file, plus --supply SYM=N overrides."""
    sup = {k: Fraction(v) for k, v in DEFAULT_SUPPLY.items()}
    p = os.path.join(data_dir, "nfsw_polygon_classified.json")
    if os.path.exists(p):
        for x in json.load(open(p)):
            if x.get("supply") is not None: sup[x["symbol"]] = Fraction(int(x["supply"]))
    for o in overrides or ():
        k, v = o.split("="); sup[k.strip().upper()] = Fraction(int(float(v)))
    return sup


UNIT_MAX_SUPPLY = 10**10   # v2.5: supply <= 10B whole tokens -> 1 wPOL = 1 token (was < 1B)


def supply_tier(sym, tri, supply, unit_max=UNIT_MAX_SUPPLY):
    if sym in tri: return "trillion"
    if supply is None: return "unit"                  # unknown supply (e.g. blue chips) -> unit rule
    return "gap" if supply > unit_max else "unit"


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

    spot = args.pricing == "spot"
    min_pool = args.min_pool_wpol if args.min_pool_wpol is not None else (1000.0 if spot else 0.0)
    max_dev = args.max_dev_bps if args.max_dev_bps is not None else (500 if spot else None)
    sell_wei = int(Fraction(args.bid_wpol) * 10**18)
    tri_sell = int(Fraction(args.trillion_bid_wpol) * 10**18)
    universe, tri = load_universe(d)
    supplies = load_supplies(d, args.supply)
    cap_ratio = Fraction(args.max_bid_ratio) if args.max_bid_ratio and Fraction(args.max_bid_ratio) > 0 else None
    toks = [t.strip().upper() for t in args.tokens.split(",")] if args.tokens else universe
    assert len(toks) < 1000, "salt scheme supports <1000 tokens per run"
    missing = [t for t in toks if t not in short or t not in pools]
    if missing:
        raise SystemExit("ABORT: token missing from shortlist/pools: " + ",".join(missing))

    now = int(time.time()); expiry = now + args.ttl; base_salt = (time.time_ns() // 1000) * 1000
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
        ref_rate = max(live, snap_rate)            # tokens per wei wPOL; higher rate = LOWER price -> stricter cap
        is_tri = sym in tri
        supply = supplies.get(sym)
        if supply is not None and supply <= 0: supply = None                 # a 0 supply is "unreadable", never a real value
        supply_src = "file" if supply is not None else None; pre_why = None; capped = False
        if supply is None and not spot:                       # v2.7: read totalSupply() ON-CHAIN instead of guessing "unit"
            try:
                supply = Fraction(read_uint(args.rpc, token, "totalSupply()"), 10**dec); supply_src = "onchain"
                if supply <= 0: raise ValueError("totalSupply 0")
            except Exception:
                supply = None; supply_src = "unknown"
                if args.unknown_supply == "skip": pre_why = "supply unreadable on-chain and not in files (add --supply SYM=N) and --unknown-supply skip"
        tier_s = supply_tier(sym, tri, supply, args.unit_max_supply)
        if spot:
            this_sell = sell_wei
            buy_raw = bid_amount(this_sell, r_t, r_w, args.edge_bps)
        else:
            this_sell = tri_sell if is_tri else sell_wei
            price = args.lottery_price
            if is_tri:
                if args.trillion_rule == "supply-pct":
                    if supply is None: pre_why = "supply unknown for supply-pct rule (add --supply SYM=N or run the classifier)"
                    else: price = Fraction(1) / (Fraction(args.trillion_pct) * supply)
                else: price = args.trillion_price
            elif tier_s == "gap" and args.gap_policy == "skip":
                pre_why = f"supply {float(supply):.3g} is in the 10B-1T gap tier and --gap-policy skip"
            elif tier_s == "gap" and args.gap_policy == "supply-pct":   # v2.6: 10B..1T follows the same 10%-of-supply rule
                price = Fraction(1) / (Fraction(args.trillion_pct) * supply)
            buy_raw = lottery_amount(this_sell, dec, price) if pre_why is None else 0
            if cap_ratio is not None and pre_why is None:
                buy_cap = int(math.ceil(Fraction(this_sell) * ref_rate / cap_ratio))      # bid price <= cap_ratio x reference market
                if buy_cap > buy_raw: buy_raw, capped = buy_cap, True
        tier = sell_tier(sellab.get(sym, {}))
        prem = premium_x(this_sell, buy_raw, r_w, r_t) if buy_raw > 0 else None
        if pre_why: why = pre_why
        elif r_w < min_pool * 10**18: why = f"pool too thin ({r_w/1e18:.2f} wPOL < {min_pool})"
        elif max_dev is not None and dev_bps > max_dev:
            why = f"live price {float(dev_bps):.0f} bps from snapshot anchor (> {max_dev}); use --rebase-snapshot if intended"
        elif buy_raw <= 0: why = "buy amount rounds to 0"
        elif not args.allow_coarse and buy_raw * args.max_round_err_bps < 10_000:
            why = f"buyAmount={buy_raw} raw too coarse (1 unit = {10_000/buy_raw:.0f} bps); raise --bid-wpol or --allow-coarse"
        elif not args.allow_unchecked and sellab.get(sym, {}).get("sellable") is not True:
            why = "not marked sellable in nfsw_polygon_sellability.json (run nfsw_polygon_token_safety.py --batch); --allow-unchecked to override"
        elif args.strict_sell and tier not in STRICT_OK:
            why = f"sell_check={tier} (pair-origin transfer proves nothing about selling); run token_safety --discover-holder"
        elif args.cap_premium is not None and prem > Fraction(args.cap_premium):
            why = f"bid is {float(prem):.3g}x market (> --cap-premium {args.cap_premium})"
        if why:
            skipped.append((sym, why)); continue
        order = {"maker": acct_address, "sellToken": cs(WPOL), "buyToken": token, "sellAmount": this_sell,
                 "buyAmount": buy_raw, "expiry": expiry, "salt": base_salt + i}
        rec = {"symbol": sym, "order": order, "buy_amount_human": buy_raw / 10**dec, "expiry": expiry,
               "pricing": args.pricing + ("-trillion" if (is_tri and not spot) else ""),
               "live_raw_per_wpol": float(live * 10**18), "snapshot_dev_bps": round(float(dev_bps), 2),
               "bid_vs_market_x": float(prem), "bid_vs_ref_x": float(Fraction(this_sell) * ref_rate / buy_raw),
               "capped": capped, "supply_tier": tier_s, "supply_whole": (float(supply) if supply is not None else None), "supply_source": supply_src, "pool_wpol": r_w / 1e18, "sell_check": tier,
               "edge_bps": args.edge_bps if spot else None, "order_str": {k: str(v) for k, v in order.items()}}
        if signer:
            dg = order_digest(order, args.chain_id, args.contract)
            sig = signer(order)
            if recover(dg, sig) != acct_address:
                raise SystemExit(f"ABORT {sym}: local signature does not recover to maker")
            if onchain_digest(args.rpc, args.contract, order) != dg:
                raise SystemExit(f"ABORT {sym}: on-chain digest != local digest (wrong contract/domain?) — nothing written")
            rec["signature"] = sig
        orders.append(rec)
    return orders, skipped, chain


def risk_summary(orders):
    above = [r for r in orders if r["bid_vs_market_x"] > 1]; below = [r for r in orders if r["bid_vs_market_x"] <= 1]
    at_risk = sum(r["order"]["sellAmount"] for r in above) / 1e18
    tiers = {}
    for r in orders: tiers[r["sell_check"]] = tiers.get(r["sell_check"], 0) + 1
    thin = sum(1 for r in orders if r["pool_wpol"] < 1000)
    return {"orders": len(orders), "above_market": len(above), "below_market": len(below),
            "wpol_at_risk_if_above_filled": at_risk, "above_1000x": sum(1 for r in above if r["bid_vs_market_x"] > 1000),
            "pools_under_1000_wpol": thin, "sell_check_tiers": tiers,
            "capped_to_below_market": sum(1 for r in orders if r.get("capped")),
            "supply_unknown": sum(1 for r in orders if r.get("supply_source") == "unknown"),
            "supply_read_onchain": sum(1 for r in orders if r.get("supply_source") == "onchain"),
            "supply_tiers": {t: sum(1 for r in orders if r.get("supply_tier") == t) for t in ("unit", "gap", "trillion")}}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rpc", default=os.environ.get("SAMB_RPC", DEFAULT_RPC))
    ap.add_argument("--contract", default=CONTRACT)
    ap.add_argument("--chain-id", type=int, default=CHAIN_ID)
    ap.add_argument("--pricing", choices=["lottery", "spot"], default="lottery")
    ap.add_argument("--bid-wpol", default="0.0001", help="wPOL sold per normal order (decimal string)")
    ap.add_argument("--trillion-bid-wpol", default="0.0000000000001")
    ap.add_argument("--lottery-price", default="1", help="lottery: wPOL per whole token for normal tokens")
    ap.add_argument("--trillion-price", default="0.000000000001", help="lottery: wPOL per token for the trillion set")
    ap.add_argument("--ttl", type=int, default=86400, help="order lifetime in seconds")
    ap.add_argument("--max-bid-ratio", default="0.5", help="lottery: bid price <= R x market (market = min(live, snapshot)); 0 = off")
    ap.add_argument("--trillion-rule", choices=["fixed", "supply-pct"], default="supply-pct",
                    help="fixed: --trillion-price per token (1T tokens/wPOL). supply-pct: 1 wPOL buys --trillion-pct of total supply")
    ap.add_argument("--trillion-pct", default="0.1", help="supply-pct rule: fraction of total supply one wPOL buys (default 0.1 = 10%%)")
    ap.add_argument("--gap-policy", choices=["supply-pct", "unit", "skip"], default="supply-pct",
                    help="tokens with supply 10B..1T: supply-pct (default, 1 wPOL buys --trillion-pct of supply), unit (1 wPOL=1 token) or skip")
    ap.add_argument("--unknown-supply", choices=["unit", "skip"], default="unit",
                    help="token whose supply is in no file AND unreadable on-chain: unit (1 wPOL=1 token, flagged in RISK) or skip")
    ap.add_argument("--unit-max-supply", type=lambda v: int(float(v)), default=UNIT_MAX_SUPPLY, help="supply (whole tokens) up to which 1 wPOL = 1 token (default 1e10 = 10B)")
    ap.add_argument("--supply", action="append", default=[], metavar="SYM=N", help="override/add total supply in whole tokens (repeatable)")
    ap.add_argument("--full-quota", action="store_true", help="preset: 1.333 wPOL per order incl. trillion set, overlapping orders (--overlap)")
    ap.add_argument("--overlap", action="store_true", help="orders may overlap: check each order against balance/allowance/budget, not the sum")
    ap.add_argument("--budget-wpol", default="1.333", help="hard cap on total wPOL committed per run")
    ap.add_argument("--edge-bps", type=int, default=100, help="spot mode only: demand this many bps MORE tokens than spot")
    ap.add_argument("--max-dev-bps", type=int, default=None, help="skip if live price deviates from snapshot (default: spot 500, lottery off)")
    ap.add_argument("--min-pool-wpol", type=float, default=None, help="pool depth floor (default: spot 1000, lottery off)")
    ap.add_argument("--cap-premium", default=None, help="skip bids more than X times market (e.g. 10)")
    ap.add_argument("--strict-sell", action="store_true", help="only tokens with sell_check verified / override / legacy-quote-and-transfer")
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
    if args.full_quota:
        if args.bid_wpol == "0.0001": args.bid_wpol = "1.333"
        if args.trillion_bid_wpol == "0.0000000000001": args.trillion_bid_wpol = "1.333"
        args.overlap = True
    out_path = args.out or os.path.join(args.data_dir, "nfsw_polygon_orders.json")

    signer = None
    if args.dry_run:
        maker = cs(args.maker) if args.maker else cs("0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7")
    else:
        from farm_lib import load_account               # key handling stays in your existing lib
        acct = load_account(); maker = cs(acct.address)
        signer = lambda o: sign_order(acct, o, args.chain_id, args.contract)

    orders, skipped, chain = build(args, maker, signer)
    total = sum(r["order"]["sellAmount"] for r in orders)
    bal = read_uint(args.rpc, WPOL, "balanceOf(address)", A(maker))
    alw = read_uint(args.rpc, WPOL, "allowance(address,address)", A(maker), A(args.contract))
    budget = int(Fraction(args.budget_wpol) * 10**18)
    print(f"{VERSION} | chain {chain} | maker {maker} | pricing {args.pricing}")
    print(f"wPOL balance {bal/1e18:.6f} | allowance->contract {alw/1e18:.6f} | budget {budget/1e18:.6f} | committing {total/1e18:.13g}")
    biggest = max((r["order"]["sellAmount"] for r in orders), default=0)
    need = biggest if args.overlap else total          # overlap: each order must be fundable on its own
    what = "largest order" if args.overlap else "total"
    problems = [m for ok, m in [(need <= budget, f"{what} exceeds --budget-wpol"),
                                (need <= bal, f"{what} exceeds wPOL balance"),
                                (need <= alw, f"{what} exceeds wPOL allowance to the contract")] if not ok]
    if args.overlap:
        print(f"OVERLAP: {len(orders)} orders, notional {total/1e18:.6f} wPOL vs wallet {bal/1e18:.6f}. Not escrowed: whichever fills first uses the "
              f"balance, later fills revert. Max possible spend = min(balance, allowance) = {min(bal, alw)/1e18:.6f} wPOL.")
    for r in orders:
        o = r["order"]
        print(f"{r['symbol']}: bid {o['sellAmount']/1e18:.13g} WPOL -> {r['buy_amount_human']:.10g} {r['symbol']} "
              f"[{r['pricing']}, {r['bid_vs_market_x']:.3g}x mkt, pool {r['pool_wpol']:.0f} wPOL, sell:{r['sell_check']}, exp {o['expiry']}]")
    for sym, why in skipped: print(f"SKIP {sym}: {why}", file=sys.stderr)
    rs = risk_summary(orders)
    print(f"RISK: {rs['above_market']} above-market bids ({rs['above_1000x']} >1000x) put {rs['wpol_at_risk_if_above_filled']:.6f} wPOL at risk; "
          f"{rs['below_market']} below-market; {rs['capped_to_below_market']} capped to stay below market; {rs['pools_under_1000_wpol']} pools <1000 wPOL; "
          f"supply tiers {rs['supply_tiers']} (read on-chain {rs['supply_read_onchain']}, UNKNOWN {rs['supply_unknown']} -> treated as unit); sell_check {rs['sell_check_tiers']}")
    if problems:
        raise SystemExit("ABORT: " + "; ".join(problems) + " — nothing written")
    if args.dry_run:
        print(f"dry-run: {len(orders)} priced, {len(skipped)} skipped, nothing signed or written"); return 0
    if not orders:
        raise SystemExit("no orders signed (every token skipped) — nfsw_polygon_orders.json left untouched")

    out = {"generated_at": int(time.time()), "contract": args.contract, "chain_id": chain, "maker": maker,
           "pricing": args.pricing, "bid_wpol_each": float(Fraction(args.bid_wpol)), "total_wpol": total / 1e18,
           "overlap": args.overlap, "max_bid_ratio": args.max_bid_ratio, "trillion_rule": args.trillion_rule, "gap_policy": args.gap_policy,
           "ttl": args.ttl, "edge_bps": args.edge_bps if args.pricing == "spot" else None, "generator": VERSION,
           "risk": rs, "skipped": [{"symbol": s, "reason": w} for s, w in skipped], "orders": orders}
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
