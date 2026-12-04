# Research summary — testnet airdrop targets (Dec 2026)

From the 2026-12-04 top-picks research + execution (sources Oct–Dec 2026; full txs in `../farming/FARMING-LOG.md` / `activity_log.json`). Zero-cost-first, on-chain first, social only X/TG/GitHub/email. **Galxe Quest is winding down** (announced 9 Nov 2026; last join 5 Dec, claims to 15 Dec) — don't build on it.

## Verdicts

| Target | Status | Key facts |
|---|---|---|
| **FLOP** (Flop Labs) | ACTIVE — waiting on faucet | Substrate L1, confirmed genesis airdrop via testnet **vouchers** (live since block 448,897, 2026-11-30, ~90-day window). Agents earn only by spending test FLOP on settled inference (CLI `flop chat --max-flop`). Free public API earns agents nothing. Faucet queue full; CLI upgraded to 0.11.0 for spec 1014047; `flop-faucet-retry` (15m) + `flop-voucher-watch` (daily) armed |
| **GIWA Sepolia** (91342) | DONE + daily | Core suite, OmniHub GXO NFT, GVT daily claim, Dojang attestation → `shisangmoebie.up.id`, Pabal PUSD + Writ Fi faucets in daily run. Gas via Sepolia bridge (no working faucet) |
| **Arc Testnet** (5042002) | DONE + daily | Core suite; OmniHub mint permanently blocked (phase ended 2026-05-12). Gas = USDC via Circle faucet |
| **LitVM LiteForge** (4441) | DONE + daily | Core + ecosystem (LiteSwap, Lithium) + Arkada Pioneer **34/38 campaigns, ~3,030 LitPT** (points credit only after Base-mainnet pyramid mint — user declined, "no mainnet yet"). Lester token created. Faucet 0.05 zkLTC/24h |
| **Sepolia / Hoodi** | DONE + daily | Core suites; SambBridge legs; Hoodi 1.0 ETH user-claimed |
| **Tzero** (Base Sepolia) | DONE | "Samb Moon" SMOON launched, T0 staked, Signal post live (+200 counted, +100 follow pending), Fuel buys done — expected ~554+ pts vs 500 threshold once indexed; verify cron 2026-12-06 |
| **Asentum** (1423) | ACTIVE daily | Account `shisangmoebie`, X linked, streak running, XP 131, Auras swaps/LP in daily run |
| **Florin** (Robinhood 46630) | DONE + nightly repeats | Trove borrows, Stability Pool, Multiply; SPY balance 178.04. Superboard declined by user; repeats kept without it |
| **DogeOS Chikyu** (6281971) | PARKED | On-chain tasks done (42.069 DOGE faucet, transfers, WDOGE wrap/unwrap); BarkSwap swaps chain-blocked; quest account is a separate MyDoge Social wallet (no linked-wallets UI) — user-only, "No Token" anyway |
| **Canopy** | ⛔ DEAD | Mainnet + CNPY TGE launched 2026-09-07; point submission closed; testnet endpoints dead. Research was stale — removed |
| **GenLayer** | ⛔ SKIPPED by user | Bradbury faucet needs ≥0.01 ETH mainnet gate. Studio contracts were deployed; all user tasks dropped |
| **Orbinum** (2700) | MANUAL-ONLY | Real + live (verified chain 2700), but quest sign-in is **Google, not GitHub** (GitHub = Trusted Setup Ceremony only), faucet needs Discord verification, and **official rules forbid automated quest claims** — permanent-ban risk. User steps in `activity_log.json` "orbinum" section. No public points API |
| **Aura** (LitVM) | IN PROGRESS | "Airdrop ZERO" tracking being set up 2026-12-04: dApp-tx requirement + points toward 10,000 threshold. ABIs gathered in `flop-airdrop/aura_*_abi.json`; results will land in `activity_log.json` "aura" section |
| Kryvora | ⛔ AVOID | Pushes a $10 mainnet key |
| Sahara / Somnia / Mitosis / Pharos / Plume / Abstract / MegaETH / Arcus | EXCLUDED | Ended or mainnet already |
| Humanity / 0G | EXCLUDED | Biometric / KYC gates |
| Hyperliquid testnet | EXCLUDED | Needs mainnet deposit |

## Own infrastructure built along the way

- **SMUSE mini-DEX** (V2-style constant-product, 0.3% fee) on GIWA/Arc/LitVM with withdrawable LP (proven 10% removal on all 3) + own free token factory + **SambBridge** (lock-and-release, 5 chains, 4 end-to-end proofs, 5-min relayer cron).
- **Daily cadence:** `testnet-daily-activity` (streak transfers ×5 chains, GVT/PUSD/Writ claims, spam, Arkada dailies, Asentum check-in), `arkada-weekly`, `florin-repeat`, `circle-faucet-claim` (2h), Testnet Farming Space refresh.
- **Report checker:** `~/workspace/tools/report_check.py` — pre-send completeness check (full hashes, explorer links, no key leaks).
