# Samb Limit Order v2.7 — Full Audit Report

**Audited:** 2026-12-07, by Muse (independent verification, same standard as the v2.1 audit of 2026-12-06)
**Package audited:** `nfsw-polygon-limit-order-v2.7_0_bztg.zip` → extracted to `~/workspace/flop-airdrop/nfsw-v27-audit/nfsw-polygon-limit-order-v2.7/`
**Compared against:** live v2.1 build in `~/workspace/flop-airdrop/nfsw-v21/` and the live hourly bid maker in `~/workspace/flop-airdrop/nfsw_polygon_bid_maker.py`
**Live contract:** Polygon mainnet `0x8e87343d8858accc11dd15c2f99e7cfdf9831f34`, deploy tx `0x35bddbd621b73862eaae7a022b23edfbd6e54778dfb35cc550abb5ec047cc586`

## Verdict: ADOPT WITH CHANGES

The **contract is byte-identical to v2.1** — no new deployment, no migration, no re-approval needed. The **scripts are clean** (no exfiltration, no hidden transactions, no secrets). The **data files are safe improvements** (corrected prices, added sell-check tiers).

**But do NOT drop in the v2.7 bid maker with its defaults.** Its defaults change the live pricing model the user approved on 2026-12-06/07 (1:1 normal bids, fixed 1 trillion tokens per wPOL for the trillion set, no market cap). With defaults, **80 of 105 orders would change buy amounts**, including gap-tier bids demanding 120,000–9,241,305 tokens per 0.0001 wPOL bid (vs 0.0001 token live) and POLYDOGE at 8.55 tokens per bid (vs 0.1 live).

**Safe adoption path (recommended):** adopt the v2.7 data files, classifier, scanner and token_safety as-is; adopt the v2.7 bid maker only with flags that reproduce the live model: `--trillion-rule fixed --gap-policy unit --max-bid-ratio 0`. That keeps every live buy amount identical while gaining the on-chain supply lookup, unknown-supply flagging, corrected prices, RISK line and sell-check tiers. The 0.5x market cap and the 10%-of-supply rules are a **user decision** — they match the "bids below market, never above" preference in the v2.3 notes, but they contradict the user's POLYDOGE example (1.333 wPOL = 1.333T tokens = fixed 1T/wPOL) and were never explicitly approved for the gap tier.

---

## 1. Shipped audit notes — claims vs independent verification

The notes file (`nfsw_polygon_audit_notes.md`, GhostBird audit pass, 2026-12-07) claims:

| Claim | Verified? |
|---|---|
| Contract unchanged from v2.1 (same ABI/EIP-712) | ✅ YES — source diff empty, ABI diff empty, bytecode identical (see §2) |
| 98 script tests + 26 contract tests pass | ✅ YES — re-ran: **98/98** script, **26/26** contract (see §4) |
| v2.4 default: trillion = 10% of supply per wPOL, cap 0.5x market | ✅ Code matches the claim (defaults `--trillion-rule supply-pct`, `--trillion-pct 0.1`, `--max-bid-ratio 0.5`) |
| v2.5: unit tier ≤10B; v2.6: gap tier follows 10% rule; v2.7: on-chain supply lookup | ✅ All present in code, tested (see §5) |
| 62 of 101 live bids were above market | ✅ Consistent with the 0.5x cap raising 62 unit-tier bids in my offline run (§5) |
| `price_usd` in classified file was wrong ~1.6e25x (reserves swapped) | ✅ Confirmed — v2.7 recomputes from snapshot wPOL/USD = 0.06033, old value preserved as `price_usd_old_wrong` (§6) |
| "0x8e87…1F34 was not confirmed to run the patched bytecode" | ✅ **Now confirmed by this audit** — on-chain runtime bytecode matches a fresh solc 0.8.26 compile except the immutable DOMAIN_SEPARATOR, which I recomputed independently and matched exactly (§3) |
| "No live-network run" | ✅ True — and my live dry-run also failed on an RPC timeout (§5). All test evidence is in-process EVM + offline stubbed run |

One claim needs a correction: the notes present the 10%-of-supply rule and the gap-tier treatment as "your rule / your call". The user's recorded model (MEMORY.md, 2026-12-06/07) is **1 wPOL = 1 token for normal tokens and fixed 1 trillion tokens per wPOL for the trillion set** (POLYDOGE 1.333 wPOL = 1.333T). The 10% rule gives POLYDOGE 85.5T per wPOL — 85.5x the user's example. The gap-tier 10% rule was never in the user's model at all (live treats gap tokens 1:1). Treat these as builder-chosen defaults, not user-approved rules.

---

## 2. Contract: v2.7 vs v2.1 — NO CHANGES

- `diff nfsw_polygon_limit_order.sol` v2.7 vs v2.1: **empty** (both 147 lines, identical).
- ABI diff: **empty**.
- Shipped bytecode diff (`nfsw_polygon_limit_order.bytecode.txt`): **identical to v2.1** (6,978 hex chars).
- Therefore: **no new functions, no changed logic, no changed constants, no EIP-712 domain change** (name `SambLimitOrder`, version `2`, `ORDER_TYPEHASH` unchanged), no new events, no access-control change, no owner/admin powers, no fees, no upgradeability, no selfdestruct, no delegatecall, no new token approvals. Trust assumptions are exactly the v2.1 ones already audited and deployed.

## 3. Compile + on-chain verification (solc 0.8.26, optimizer on, 200 runs)

- Compiled v2.7 source with `~/.solcx/solc-v0.8.26 --bin --optimize --optimize-runs 200`: creation bytecode matches the shipped file **except the last 106 hex chars (IPFS metadata hash)** — the same benign difference the v2.1 audit found (source-path hash). Code prefix identical.
- Runtime bytecode vs on-chain `eth_getCode(0x8e87…1F34)` (via `https://polygon.drpc.org`): same length (6,424 hex chars). Only two differing regions:
  1. **Hex positions 852–934**: the immutable `_CACHED_DOMAIN_SEPARATOR`. My compile shows the zero placeholder; on-chain holds `f3d224a0…98f28`. I recomputed it independently with eth_abi: `keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, 137, 0x8e87343d8858accc11dd15c2f99e7cfdf9831f34))` = `f3d224a0e52e5f99b92b6dee03b1168a7300719299685a8a09d1cb7d62798f28` — **exact match**. This proves the deployed contract was built from this exact source with chain 137 and this address.
  2. **Tail (metadata hash only)**: same benign metadata difference.
- **Conclusion: the live v2.1 contract on Polygon IS the v2.7 contract source. No redeployment is needed or possible to improve on this — the code is already live.**

## 4. Tests — re-run independently

Ran in `/tmp/v27tests` (solc 0.8.26 via npm, `~/workspace/flop-airdrop/.venv/bin/python`, eth-tester/py-evm, no network):

- `node nfsw_test_compile.js nfsw_polygon_limit_order.sol nfsw_test_mocks.sol` — compiled clean: `SambLimitOrderV2`, `MockERC20`, `MockFactory`, `MockFalse`, `MockHoney`, `MockNoReturn`, `MockPair`.
- `python3 nfsw_test_contract.py` — **26 passed, 0 failed** (identical test list to v2.1: digest match, full/partial fills, ceil rounding, expiry, cancel, high-s/v=0/1/wrong-length/foreign/tampered sigs, zero buyAmount, no-return/false-return/non-contract tokens, no allowance, filled[] untouched after revert).
- `PKG=/tmp/v27tests python3 nfsw_test_scripts.py` — **98 passed, 0 failed** (v2.1 had 26 script tests; v2.7 adds 72, covering: lottery/spot pricing, 0.5x cap, trillion fixed vs supply-pct, POLYDOGE 855T fallback, unit tier ≤10B, gap-tier policies, on-chain supply lookup + unknown-supply handling, holder discovery, batch merge/downgrade rules, scanner failure-safety, classifier price/supply/sell-path).
- Mocks diff vs v2.1: only test-support changes — `MockERC20`/`MockHoney` now emit `Transfer` events and track `totalSupply` (needed for holder discovery), plus a new `MockFactory`. No production-code impact.

**All shipped test claims verified. Total: 124/124 pass.**

## 5. Bid maker — the part that changes behavior

Files: v2.1 bid maker 267 lines → v2.7 bid maker 476 lines. Live bid maker (`~/workspace/flop-airdrop/nfsw_polygon_bid_maker.py`, 305 lines, the user's modified 1:1/trillion version) is a different file again.

### Defaults that match the live system (safe)
- `--bid-wpol 0.0001`, `--trillion-bid-wpol 0.0000000000001`, `--ttl 86400` (24h), `--budget-wpol 1.333`, contract default `0x8e87343D8858acCC11DD15C2f99e7cfDF9831F34`, chain 137, RPC `https://polygon.drpc.org` + fallbacks, pricing `lottery`.

### Defaults that DIFFER from the live model (the decision point)
| Setting | Live model | v2.7 default | Effect |
|---|---|---|---|
| Trillion rule | fixed 1T tokens per wPOL (0.1 token per 1e-13 wPOL bid) | `supply-pct`, 10% of total supply per wPOL | POLYDOGE 8.55 tokens/bid (**85.5x** live), E8 1.0 (**10x**), TITAN 0.35 (**3.5x**), COLLAR 0.264 (**2.64x**); ELON 0.027 (**0.27x**), AI 0.0198 (**0.20x**), CULO/WOLF 0.01 (**0.10x**) |
| Gap tier (10B–1T: SPEPE, EXO, GONE, CPR, CONE, NSFW, VERSE, GENI, TEL, PIKA) | 1:1 (0.0001 token per bid) | `supply-pct`, 10% of supply per wPOL | SPEPE 6,969,111 tokens/bid, PIKA 9,241,305, CONE 6,080,000, GENI 1,695,222, GONE 693,391, NSFW 690,000, TEL 393,551, VERSE 158,649, EXO 120,000, CPR 108,000 — i.e. **1.08 billion to 92 billion times** the live buy amount |
| Market cap | none | `--max-bid-ratio 0.5` (bid price ≤ 0.5x market, buy raised to meet it) | 62 unit-tier bids raised (matches the notes' "62 above-market bids"); **0 bids above market remain** (live has 62) |
| Unit-tier boundary | all non-trillion 1:1 | supply ≤ 10B = 1:1 | Same as live for supply ≤10B; tokens above 10B fall into the gap tier instead |
| Unknown supply (13 blue chips: WETH, USDC.E, USDC, DAI, WAVAX, MANA, SAND, UNI, LDO, LINK, AAVE, CRV, WBTC) | treated as unit (1:1) | `totalSupply()` read on-chain at runtime; unreadable → unit + `supply_source: unknown` + counted in RISK line; `--unknown-supply skip` drops them | **Watch USDC**: its on-chain supply (~70B) exceeds 10B, so a live run would flip USDC to the gap tier and demand ~700,000 USDC per 0.0001 wPOL bid. My offline run could not read on-chain supplies, so this is **unverified — check before any live run** |

### Offline deterministic run (live prices ≈ snapshot)
Because the live dry-run timed out on the RPC (see below), I ran v2.7 `build()` with stubbed RPC (live reserves = snapshot reserves, chain 137, contract code present) and the shipped data files:
- **105 orders priced, 1 skipped** (CEL — buyAmount too coarse; live also skips CEL).
- **80 of 105 orders differ from the live `nfsw_polygon_orders.json`** (103 orders); only 25 unchanged (AAVE, ADS, AMUSDC, CRV, CYC, DAI, ETH2X-FLI-P, FLUID, GAINS, GBYTE, GEOD, IFARM, KIT, LDO, LGNS, LINK, MIMATIC, PPC, UNI, USDC, USDC.E, USDT0, WAVAX, WBTC, WETH — mostly blue chips where 1:1 is already below 0.5x market).
- **62 capped** (all unit tier), 0 bids above market, total sell 0.0097 wPOL per run.
- **2 new tokens vs live**: CPR and TEL now get orders (live skipped them: buy rounded to zero / too coarse). Under live-equivalent flags they would skip again.
- New per-order fields: `supply_whole`, `supply_source` (`file` 92 / `unknown` 13 in offline run), `supply_tier` (unit 87 / gap 10 / trillion 8), `capped`, `bid_vs_market_x`, `bid_vs_ref_x`, `pool_wpol`, `pricing`, `sell_check`.
- Output file shape is a **superset** of the live one (same top-level keys + `pricing`, `total_wpol`, `overlap`, `max_bid_ratio`, `trillion_rule`, `gap_policy`, `risk`) — compatible with the website orderbook and the hourly publish step.

### Live dry-run attempt
`nfsw_polygon_bid_maker.py --dry-run` against live Polygon RPC **failed at the first call** (`eth_getCode`, `TimeoutError` reading `https://polygon.drpc.org`, after the built-in fallback retries). This is environmental, not a code bug — the live hourly bid-maker process was also running slowly at the same time (started 08:12, still running past 7 min). Retry the dry-run when the RPC is healthy; do not run it for real until the USDC gap-flip question is answered.

### Reproducing the live model with v2.7
`--trillion-rule fixed --gap-policy unit --max-bid-ratio 0` reproduces the live math exactly (verified by code reading: unit + gap-unit = 1:1 for all non-trillion, fixed = 1T/wPOL, cap off). Everything else in v2.7 (supply lookup, RISK line, sell tiers, corrected prices) is then a pure improvement.

### Script safety audit (bid maker, token_safety, classify, scan)
- **No exfiltration**: network calls are only JSON-RPC `eth_call`/`eth_chainId`/`eth_getCode`/`eth_getLogs` to the configured Polygon RPCs and the Etherscan helper (classifier only, via env var `NFSW_ETHERSCAN_CMD`, optional). No `requests.post`, no external uploads, no wallet data sent anywhere.
- **No hidden transactions**: the only `transact`/`send_transaction` occurrences are inside `tests/` (in-process EVM). Production scripts use `eth_call` only; token_safety's header states "Read-only: uses eth_call only, never sends transactions" — verified by grep. Signing happens only in the bid maker via the user's existing `farm_lib.load_account()` (same as live; that lib itself remains unaudited, as the v2.1 notes already flagged).
- **No secrets in the zip**: grep for mnemonic/seed/private-key/password/API-key patterns found nothing. Key handling is unchanged from live (load_account only).
- **Hardcoded addresses**: only public ones — wPOL `0x0d500B…f1270`, contract `0x8e87343D…1F34`, old v2 `0x613bbe17…e1f0`, QuickSwap factory `0x57573714…b32`, USDC.e `0x2791bca1…4174` + its pair. All match the live system.
- **No owner/admin/fee/upgrade code** in any script; no `delegatecall`/`selfdestruct` anywhere in the package.
- Genuine improvements over v2.1 scripts: universe/supplies load from `--data-dir` at runtime (not CWD at import — the cron bug from v2.1 notes is fixed); scanner treats RPC failure as UNRESOLVED, not "no pool"; classifier reads `totalSupply()` on-chain (the hardcoded `/home/hatch` Etherscan path is gone — only an env-var fallback remains); token_safety's `--discover-holder` finds a real holder from Transfer logs and runs holder→pair (fixes the v2.1 finding that "sellable" only proved the buy path).

## 6. Data files — diff vs live

| File | v2.7 | Live | Difference |
|---|---|---|---|
| `nfsw_polygon_classified.json` | 93 entries | 93 entries | Same 93 symbols, same supplies/treatments (0 non-price field diffs). **All 93 `price_usd` values corrected** (live values are wrong by ~1e25x, reserves swapped); v2.7 adds `price_wpol`, `price_usd_old_wrong`, `price_usd_note`, `sell_check` (92 `legacy-pair-origin`, 1 other — see sellability). |
| `nfsw_polygon_shortlist.json` | 126 keys | 126 keys | **Identical** (0 value diffs). |
| `nfsw_polygon_pool_scan.json` | 93 entries | 93 entries | **Identical** (0 entry diffs). |
| `nfsw_polygon_v2_pools.json` | 125 keys | 125 keys | **Identical** (0 value diffs). |
| `nfsw_polygon_sellability.json` | 106 entries | 106 entries | Same values + added `sell_check` per entry: 92 `legacy-pair-origin`, 12 `legacy-quote-and-transfer`, 1 `override`, 1 `inconclusive`. DQUICK still `null` (not sellable). 0 entries sellable=False. |

Trillion set (8) — supplies **identical** in v2.7 and live: AI 1,979,918,622,510.528 · COLLAR 26,404,625,771,187.55 · CULO 1,000,000,000,000 · E8 100,000,000,000,000 · ELON 2,736,311,450,936.674 · TITAN 35,005,725,274,582.633 · WOLF 1,000,000,000,000 · POLYDOGE **absent from both classified files** (handled by the bid maker's built-in 855,053,366,995,362 fallback, CoinGecko total supply 2026-12-07).

## 7. Compatibility with the live system

- **Contract**: identical — v2.7 orders are fillable by the live v2.1 contract and vice versa. **No new deployment, no new address, no wPOL re-approval, no migration of the 101 live bids.** The 24h-expiry hourly re-signing just keeps working; switching bid-maker versions only changes the *next* hour's signed orders.
- **Hourly bid maker cron**: the cron body runs `nfsw_polygon_bid_maker.py --contract 0x8e87…1F34` with no pricing flags, so **dropping v2.7 in as-is would silently switch the book to the new defaults** (80/105 orders change). If adopted, either (a) add `--trillion-rule fixed --gap-policy unit --max-bid-ratio 0` to the cron body, or (b) get the user's explicit approval for the new defaults first.
- **Orderbook/website**: v2.7 output is a JSON superset — the SMUSE page and GitHub publish need no changes. The new `risk` block and per-order fields are additive.
- **token_safety / classifier / scanner**: drop-in safe; they only read on-chain data and write local JSONs. The classifier's `treatment` field is still only `trillion`/`1:1` (no gap tier) — it does not drive the bid maker's gap logic, which reads raw supply.
- **CPR/TEL**: v2.7 defaults add them; live-equivalent flags skip them again (same as today).

## 8. Open items / things to verify before a live v2.7 run

1. **USDC gap flip** — run the v2.7 bid maker `--dry-run` once the RPC is healthy and check USDC's `supply_tier`/`supply_whole`. If it flips to gap, decide: `--supply USDC=...` override, `--gap-policy unit`, or accept the ~700k-USDC bid.
2. **Live dry-run** — the one attempted here died on an RPC timeout at the first call; re-run to get real live-price/cap numbers (my offline run assumed live = snapshot).
3. **User decision** — 10%-of-supply rule + 0.5x cap vs the approved 1:1 + fixed-1T model. The cap eliminates all above-market bids (an improvement the user asked for in v2.3: "bids BELOW market never above"), but the 10% rule contradicts the POLYDOGE 1.333T example.
4. `farm_lib.load_account` remains unaudited (carried over from v2.1, unchanged).

## 9. Recommended next step

1. Adopt the v2.7 **data files, classifier, scanner, token_safety** now (safe, pure improvements).
2. Adopt the v2.7 **bid maker with live-equivalent flags** (`--trillion-rule fixed --gap-policy unit --max-bid-ratio 0`) added to the hourly cron body — keeps the 101 live bids' pricing identical, gains supply lookup + RISK line + sell tiers.
3. Ask the user whether to enable the 0.5x market cap and/or the 10%-of-supply rules (gap + trillion) as a separate, explicit decision — do not switch them on by default.
4. No contract deployment, no approval changes, no bid migration needed at any step.
