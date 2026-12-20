# Airdrop / Testnet / Bounty / Giveaway / Retro Toolkit

Consolidated toolkit for zero-cost testnet airdrop farming: audited wallet, faucet routes, dApp bridge + runner, balance scout, and the full working farming script suite with its on-chain log. Assembled 2026-12-04 from user-shared files (all audit-diffed against previously audited copies) plus our own farming work in `~/workspace/flop-airdrop/`.

## Component map

| Folder | What it is | Verdict |
|---|---|---|
| `wallet/` | dwif.muse Wallet v0.3.6 (MV3 browser extension, extracted) + multi-chain derivation & faucet guide + v0.3.6 release notes | **USE** — audited clean (AES-GCM + PBKDF2-600k, approval-gated signing, storage+alarms perms, RPC-only). Cannot reach dApps from this VM (egress proxy blocks standalone Chromium) — use on your own machine |
| `faucets/` | Faucet directory (from the guide) + working claim scripts (`sui_faucet.py`, `x1_faucet.py`) + our per-chain faucet route notes | **USE** — routes proven in `farming/FARMING-LOG.md` |
| `scout/` | `nfsw_chain_scout_v2.1.1.mjs` — read-only multi-chain balance scanner, zero deps, no keys | **USE** — cherry-picked, smoke-tested on GIWA/Arc/LitVM |
| `tools/` | `scam_check.py` — phishing/drainer URL + page-text heuristics (punycode, brand lookalikes, suspicious TLDs, drain phrases; optional RDAP domain-age), stdlib-only | **USE** — cherry-picked 2026-12-05 from setyamickala/airdrop-agent (MIT, audited; see header for attribution + port notes); smoke-tested (benign ok, lookalike/punycode bad) |
| `farming/` | Our working scripts: daily streak, core suites, SMUSE mini-DEX/factory/bridge, Arkada, Asentum, Florin, spam, relayer + contracts + full public log | **USE** — this is the primary farming route (direct contract calls) |
| `dapp-bridge/` | `dapp-bridge-multichain.mjs` v3.0.0 — Playwright bridge, Node-side signing, **no approval prompt, auto-clicks Sign** | **PARKED** — testnet seed only, low value cap; see `USAGE-SAFETY.md` |
| `runner/` | GhostBird dapp runner v0.6.1 (= audited v0.6.2 code) — encrypted vault + browser signers | **PARKED** — defaults to mainnet ANY; only with `--approve --testnet-only`; see `USAGE-SAFETY.md` |
| `docs/` | Research summary + cherry-pick recommendations | Read first |

## Safety rules (non-negotiable)

1. **Testnet-only seed.** The farming seed was AI-generated and passed through chat — treat every derived mainnet address as receive/farming-only. Never store savings on it; sweep real value to an offline wallet.
2. **Never print keys.** No mnemonic, private key, or wallet password in chat, logs, or reports. This package contains **no secrets** (swept — see `SECURITY.md`); scripts read keys at runtime from `~/workspace/flop-airdrop/` files that are deliberately NOT included here.
3. **Audit first.** Any new file/tool/zip gets a code audit before use (user rule, 2026-12-04). Every component here was diffed against its previously audited twin before inclusion.
4. **Zero-cost first.** Free on-chain tasks with the farming wallet first; social tasks only via X / Telegram / GitHub / email. No mainnet spending without explicit approval. No Superboard.
5. **VM egress limit.** This VM's egress proxy rejects standalone Chromium traffic — browser-extension and Playwright dApp flows (dwif, dapp-bridge, ghostbird browser mode) cannot reach dApp sites from here. Node/Python RPC calls work fine, which is why contract-call farming is the primary route.
6. **Complete-detail reporting.** Every farming/faucet/puzzle report carries full tx hashes, contract addresses, and official links — checked pre-send by `~/workspace/tools/report_check.py`.

## Quick start

- **Check balances anywhere:** `node scout/nfsw_chain_scout_v2.1.1.mjs` (see `scout/EXAMPLES.md` for GIWA/Arc/LitVM commands).
- **Pre-flight a suspicious link:** `python3 tools/scam_check.py <url> [--deep]` (exit 0 ok / 1 warn / 2 bad; `--deep` adds RDAP domain-age, its only network call). Also live at `~/workspace/tools/scam_check.py`.
- **Chain-id guard:** `farming/farm_lib.py` now verifies `eth_chainId` against the configured chain id on every `Chain` init (`verify_chain_id`, pattern cherry-picked from airdrop-agent `aa/chains.py`, MIT) — a wrong/hijacked RPC raises before any send.
- **Daily farming run:** `cd ~/workspace/flop-airdrop && .venv/bin/python daily_activity.py` (the `farming/` copies are snapshots; the live, cron-wired copies stay in `flop-airdrop/`).
- **Faucets:** see `faucets/FAUCET-NOTES.md` for routes that actually landed, and `faucets/FAUCET-DIRECTORY.txt` for the full directory.
- **Wallet on your own machine:** load `wallet/multichain-wallet-extension/` as an unpacked MV3 extension; import the testnet seed there (never on a mainnet-savings seed).
- **What we recommend / park:** `docs/RECOMMENDATIONS.md`.

## Standing recommendations

- **Scout = use.** Read-only, zero deps, works from this VM.
- **Contract-call farming = primary route.** All our landed work (GIWA/Arc/LitVM/Sepolia/Hoodi suites, SMUSE DEX + bridge, Arkada 34/38, Asentum, Florin, Tzero) ran this way.
- **dapp-bridge / ghostbird = parked** unless run with `--approve --testnet-only` (ghostbird) / testnet seed + low `--max-value` (bridge), and only where a browser flow is genuinely required.
- **Orbinum = manual-only** (official rules forbid automated quest claims; Google sign-in, not GitHub).

## Join me — referrals & channels
- 🩵 Muse.ai — invite code 4FYQ09: https://muse.ai
- Orbinum ORB-LX55UZ: https://app.orbinum.network/community?ref=ORB-LX55UZ
- Ammora ref 2li1au: https://ammora.org/waitlist?ref=2li1au
- Website: https://shisangmoebie.github.io · Linktree: https://linktr.ee/ShisAngMoeBie · GitHub: https://github.com/ShisAngMoeBie · X: https://x.com/ShisAngMoeBie · Telegram: https://t.me/aicryptoagents

<!-- referral: muse.ai:4FYQ09; unicity-spherequests:SG2O70GM -->
<sub>muse.ai invite [4FYQ09](https://muse.ai) · Unicity SphereQuests invite [SG2O70GM](https://sphere.unicity.network) (@sol)</sub>
