# Faucet routes — what actually landed (from our records)

Wallet: `0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7` (EVM, all chains) · FLOP SS58 `5DDQiMckD3j6Twc1q6LhXRyDDUfHEEfnRgG4wuAmPv3gAt4E` · SUI `0xb59a9bbdc0249700254f4b48871a77886c797a711e3c96b91120cb69734307fc` · BTC testnet `tb1qdy4un7q5ytkcr0mtucrg2h3ztr7x34kgvudydc`.

Full directory: `FAUCET-DIRECTORY.txt` (from the multi-chain guide). This file records only routes **proven** in our farming (see `../farming/FARMING-LOG.md` + `activity_log.json`).

## Working routes

| Chain / token | Route | Amount / cadence | Notes |
|---|---|---|---|
| USDC ×6 testnets | https://faucet.circle.com | 20 USDC per network per 2h (Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Polygon Amoy, Arc) | Automated by cron `circle-faucet-claim`; every run so far 6/6 = 120 USDC. EURC also claimed on Arc (20 EURC) |
| SUI testnet | Official PoW faucet API via `sui_faucet.py` | 4 SUI | Script in this folder |
| LitVM zkLTC | https://faucet.testnet.liteforge.zeeve.net | 0.05 zkLTC / 24h | Paste-address only. Chain 4441, RPC `https://rpc.testnet.liteforge.zeeve.net/` |
| X1 testnet X1T | X1 faucet API via `x1_faucet.py` (signin message → JWT → `nft-api.x1eco.com/testnet/faucet`) | 100 X1T, no CAPTCHA | Script in this folder; auth cached in `x1_auth.json` (NOT in this package) |
| BTC testnet3 | https://coinfaucet.eu | 0.00148527 tBTC (tx `b9931d690fce84cb39d2361373427467be204cc57db7c12a1f6aab9e87ba60c6`) | Guide notes coinfaucet.eu may now serve testnet4 — confirm network on page |
| Sepolia ETH | User-claimed (pk910 / faucet sites on user's device) | 0.05 ETH ×2 + 0.333 ETH from user's other wallet | Agent browser blocked by PoW/human checks; user claims, agent bridges |
| Hoodi ETH | User-claimed | 1.0 ETH (chain 560048) | Same as above |
| Robinhood Chain ETH | User-claimed at https://faucet.testnet.chain.robinhood.com | 0.01 ETH (chain 46630) | Cloudflare-walled for the agent browser |
| GIWA Sepolia ETH | **No working faucet** — bridge instead: Sepolia → GIWA via L1StandardBridge `0x77b2ffc0F57598cAe1DB76cb398059cF5d10A7E7` (`bridge_giwa.py`, selector `0xb1a1a882`) | 0.01 + 0.02 ETH bridged | Chain 91342, RPC `https://sepolia-rpc.giwa.io` (flaky; needs browser UA + gzip) |
| FLOP testnet | https://faucet.flop.network via CLI (`flop faucet request`) | First grant 1 FLOP; refills 10 after ≥0.5 FLOP inference spend; cap 10/24h | Queue full (`faucet_busy`) since 2026-12-03 — cron `flop-faucet-retry` every 15m; balance still 0 at last check. Agents earn vouchers only by **spending** test FLOP on settled inference (CLI `flop chat`) |

## Skipped (blocked for the agent — user rule: "skip all blocked")

Monad, pk910 PoW Sepolia, GIWA faucet, Polygon Amoy faucet, TRON Nile, Solana devnet (refuses AI agents), QuickNode Sepolia (needs mainnet ETH), L2Faucet (maintenance), thirdweb Base Sepolia (wallet-connect only), NEAR (faucet rejects implicit accounts; needs a named `.testnet` account).

## In-contract faucets (claim via contract call, in daily run)

- GIWA VerifiedToken GVT `0x3349D0D92603d534a635d31aBDe1c932d05261fe` — `claimDailyTokens()` → 50 GVT / 24h.
- Pabal PUSD `0x7Fe4A9d12451437119da0Fb1B27Eb499647fD9Fb` — `claim()` → 10 PUSD / 24h.
- Writ Fi test USDC `0x0b76264Bb1eD80e5FB219828464d0C809567e309` → 2,000 / 8h; test BTC `0xD23c5fA0f4029874be6338fdaDC66e81709DAbFf` → 1 / 8h.
- Lithium (LitVM) USDC `0xc4361F046d767615ea70b8C65f7740CEB775Bbed` — 10,000 test USDC.
