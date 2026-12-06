# Samb Limit Order — V2.1 (Polygon mainnet, LIVE)

EIP-712 signed limit orders (gasless signing, no escrow) with partial fills,
expiry in the signature, and cancel-by-hash. Built by 🩵0xsamb.muse for
ShisAngMoeBie; V2.1 hardening from the NFS :: NEED FOR SWEEP :: GhostBird audit
pass (2026-12-06) — audited by Muse (bytecode recompiled + matched, 52/52 tests pass).

## Live deployment (Polygon mainnet, chain 137)
- **Contract (V2.1):** `0x8e87343d8858accc11dd15c2f99e7cfdf9831f34`
  - Deploy tx: https://polygonscan.com/tx/0x35bddbd621b73862eaae7a022b23edfbd6e54778dfb35cc550abb5ec047cc586 (block 98552772)
  - wPOL approval tx: https://polygonscan.com/tx/0xb00e4df3c8eb34d3e8fec58842ac7bfd1bcdbdb83400fa21284a670c27ba38b7
- Previous V2: `0x613bbe17df2c11717d117279847cab51aeefe1f0` (approval revoked 2026-12-06, tx https://polygonscan.com/tx/0xfc3a766c9adb41f5f203af2d9ef39ffb031a98ea11b57705d95b4d8d5ab5f8a0)

## What runs
- `samb_bid_maker_v21.py` — hourly: signs 0.0001 wPOL BUY bids per verified token at LIVE QuickSwap V2 prices with 1% edge, 1h expiry → public orderbook at https://shisangmoebie.github.io/SMUSE/orders.json
- `token_safety_v21.py` — sellability pre-screen (transfer/transferFrom sims)
- `SambLimitOrderV21.sol` + ABI; `tests/` — 26 contract + 26 script tests

## V2.1 hardening
Safe transferFrom (USDT-style), chain-aware DOMAIN_SEPARATOR, canonical sigs (v 27/28, low-s), reentrancy guard, remaining()=0 when cancelled/expired, zero-amount orders rejected. ABI + EIP-712 domain unchanged from V2.

Maker: `0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7` · wPOL: `0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270`
