# Recommendations — cherry-pick verdicts + next steps

## Cherry-pick verdicts (from the 2026-12-04 audits)

| Component | Verdict | Why |
|---|---|---|
| `scout/nfsw_chain_scout_v2.1.1.mjs` | ✅ **USE** | Read-only, zero deps, no keys, works from this VM. Smoke-tested on GIWA/Arc/LitVM |
| `wallet/` dwif.muse v0.3.6 | ✅ **USE (on your machine)** | Audited clean; approval-gated signing is the gold standard here. Blocked only by this VM's egress — load it in your own Chrome |
| `farming/` scripts + contracts | ✅ **USE (primary route)** | Direct contract calls: full control, every tx verifiable, no auto-signing, works from this VM |
| `faucets/` scripts + directory | ✅ **USE** | Proven routes only in FAUCET-NOTES; directory for discovery (verify before use) |
| `dapp-bridge/` | ⏸ **PARKED** | No malware, but **no approval prompt + auto-clicks Sign** and plaintext key paths. Only with testnet seed + low `--max-value` if a browser flow is ever unavoidable |
| `runner/` GhostBird | ⏸ **PARKED** | Strong vault, wrong defaults (**mainnet ANY**, approval opt-in). Only `--approve --testnet-only`, vault-only keys, testnet seed |
| nfsw C scanner (not included) | ❌ **SKIP** | Random brute force, no Kangaroo/checkpointing — hopeless vs our Python Kangaroo for pubkey-known puzzles. Stays in the audit folder |
| Orbinum automation | ❌ **NEVER AUTOMATE** | Official rules forbid automated quest claims; permanent ban risk. Manual user activity only |

## Next steps (standing, from our records)

1. **FLOP:** faucet retry (15m) + voucher watch (daily) fire automatically; once funded, run ONE bounded `flop chat` session and verify the Agent voucher on FLOPScan. If offers need ~3.5 FLOP min escrow, report the blocker — never force.
2. **Daily cadence keeps running:** streaks, spam, Arkada dailies, Asentum, Circle claims, Florin repeats (to 2026-12-13), bridge relayer.
3. **Pending user decisions:** (a) make the LitVM faucet claim daily recurring (~10:22 WIB); (b) Arkada fee campaigns — LastHero+LitNames (400 LitPT / 0.02 zkLTC) or all three incl. OmniHub (420 / 0.04), simulate-first. Base-mainnet pyramid mint stays declined ("no mainnet yet").
4. **User-side tasks:** MyDoge Social Wallet backup (2FA + recovery email → seed retrieval, 48h — offline paper, never share); Writ Fi option write at writ.fi/early; Pabal X follow/repost; Orbinum Google sign-in if wanted (manual).
5. **Watch items:** Tzero points verify 2026-12-06 (500-pt line); Arkada weekly restart check 2026-12-05; GIWA gas runway (~0.0205 ETH after Dec 4 top-up; bridge more from Sepolia when low, keep ≥0.03 ETH reserve); Dojang renewal 2026-12-28.
6. **New targets:** expand only zero-cost-first (see RESEARCH.md exclusions). Tempo / MegaETH / Monad faucets from the guide are candidates — verify official URLs before any claim; skip anything blocked.
