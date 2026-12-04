# Project Roadmap — Airdrop / Testnet Farming

Zero-cost-first testnet airdrop farming across many chains, run by contract
calls from one multichain farming wallet. This file is the living roadmap:
what is done, what runs daily, and what is waiting on a decision.

## Chains in rotation

| Chain | Chain ID | Status |
|---|---|---|
| GIWA Sepolia | 91342 | Core suite + SMUSE DEX/bridge live; daily streak; UP ID registered |
| Arc Testnet | 5042002 | Core suite + SMUSE DEX/bridge live; daily streak; Circle USDC/EURC faucets |
| LitVM LiteForge | 4441 | Core + ecosystem suites; Arkada Pioneer 34/38 campaigns; Aura tracking live |
| Ethereum Sepolia | 11155111 | Core suite live; bridge hub; daily streak |
| Hoodi | 560048 | Core suite live; bridge; daily streak |
| Base Sepolia | 84532 | Tzero Season 0: token launched, curve buys, T0 staked |
| Robinhood Chain testnet | 46630 | Florin: troves, Stability Pool, Multiply; nightly repeats |
| Asentum testnet | 1423 | Account + daily check-in + Auras swaps/LP |
| DogeOS Chikyu | 6281971 | On-chain tasks done; BarkSwap chain-blocked; quests parked |
| FLOP testnet | Substrate | Wallet + DID ready; faucet queue full; voucher watch armed |

## Daily cadence (automated)

- **Daily activity run (~10:40 WIB):** one SAMB transfer per farmed chain
  (GIWA, Arc, LitVM, Sepolia, Hoodi), GVT/PUSD/Writ faucet claims when
  cooldowns allow, own-pool SMUSE spam (Arc 100 / LitVM 20 / GIWA 10),
  Arkada daily quests (200 LitPT/day), Asentum check-in + Auras, Aura
  points check toward 10,000.
- **Circle faucet (every 2h):** 20 USDC × 6 networks (Sepolia, Base Sepolia,
  Arbitrum Sepolia, OP Sepolia, Polygon Amoy, Arc).
- **FLOP faucet retry (every 15m):** until the first grant lands, then one
  settled inference session for the Agent voucher.
- **Bridge relayer (every 5m):** SambBridge lock-and-release across
  GIWA/Arc/LitVM/Sepolia/Hoodi.
- **Weekly:** Arkada weekly campaigns (Fridays). **Nightly:** Florin repeats
  (until 2026-12-13).

## Milestones done

- [x] Multichain wallet derived (EVM/BTC/Solana/SUI/TRON/NEAR/FLOP) + backups
- [x] Core suites on GIWA, Arc, LitVM, Sepolia, Hoodi (token + NFT + transfers)
- [x] SMUSE mini-DEX (V2-style) + own token factory + 5-chain bridge, all proven
- [x] GIWA UP ID (`shisangmoebie.up.id`) + Dojang attestation (renewal scheduled)
- [x] Arkada LitVM Pioneer 34/38 campaigns, ~2,930+ LitPT recorded
- [x] Tzero: Samb Moon launched, Fuel buys done, Signal +200 counted
- [x] Asentum: account, X linked, daily streak running
- [x] Florin: 2 troves, Stability Pool, Multiply; SPY balance 178.04
- [x] Aura Protocol Airdrop ZERO: registered, first stake done, 110 points
- [x] Toolkit packaged + audited (this repo)

## Waiting on a decision / next steps

- [ ] **FLOP voucher:** first settled inference session once the faucet grant
  lands (watch armed; may need ~3.5 FLOP min escrow — verify offers first)
- [ ] **Aura 10,000 points:** user steps remain (connect X, humanity check,
  Telegram +1,000); paid booster declined (mainnet ETH)
- [ ] **Arkada fee campaigns:** LastHero + LitNames (400 LitPT / 0.02 zkLTC)
  or all three incl. OmniHub (420 / 0.04) — simulate first, after faucet
- [ ] **LitVM faucet:** make the 0.05 zkLTC claim daily recurring (~10:22 WIB)
- [ ] **Tzero points verify:** scheduled check vs the 500-point eligibility line
- [ ] **Orbinum:** manual-only (anti-automation rules); Trusted Setup Ceremony
  contribution prepared, browser steps remain
- [ ] **NEAR:** named `.testnet` account so the faucet works (optional)

## Standing rules

- Zero-cost first; no mainnet spending without explicit approval; no Superboard.
- Audit every shared file/tool before use.
- Complete-detail reporting: full hashes, addresses, official links, pre-send
  checked.
- Testnet-only seed; never print keys; sweep real value to an offline wallet.
