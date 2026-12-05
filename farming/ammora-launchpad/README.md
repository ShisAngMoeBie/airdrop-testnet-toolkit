# 🦞 Samb Launchpad — built with the Ammora SDK

A real launchpad integration built with **@ammora-protocol/sdk 0.3.9** on **GIWA Sepolia** (chain 91342), for the Ammora Season 2 Builder mission. Testnet only, zero cost.

## What was built

| Item | Value |
| --- | --- |
| Launchpad Config | **#166** on Registry `0x6d043014972b87406C4757a5f2d655A24e0b0aF9` |
| Config hash | `0x5a4c68b5fa67a48f3eb09b3ac76bc9a292a6267dc81a8f8287b4855db7849d03` |
| Config creation tx | [`0x09115b0980c02e9582c856d803fdd83a83e092289d1f1254df65f0644a32bd5f`](https://sepolia-explorer.giwa.io/tx/0x09115b0980c02e9582c856d803fdd83a83e092289d1f1254df65f0644a32bd5f) (block 43151220) |
| Token | **Samb Launch (SAMBL)** `0xf9EA0D4D8B7bAea022045FdE07FFe5080827eE72` (9 decimals) |
| Bonding curve | `0xE5388D25A2e9872aBabC17BbD554a9896A17B65A` |
| Token issuance tx | [`0xa7e3a165fa3dc837174dd3476ddee479b85672a5617624318e7f6dc6151c7bf2`](https://sepolia-explorer.giwa.io/tx/0xa7e3a165fa3dc837174dd3476ddee479b85672a5617624318e7f6dc6151c7bf2) (block 43151399) |
| Factory | `0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA` |
| Curve quote (verified) | 0.0001 ETH → 94,103.633114949 SAMBL (full fill) |

## Config economics (derived, reconciled)

- Template: Config **#10** (`0xec0f91c5bf2943454abdc139170e5ea204a38fc1e102541a6a27224ec881a293`) — enabled, with a successful historical graduation. Config #6 is quarantined per Ammora docs and was **not** used.
- Sale supply: 1,000,000,000,000,000 raw (1,000,000 SAMBL)
- Migration quote threshold: 2,000,000,000,000,000 wei (0.002 ETH)
- Derived migration base reserve: 500,000,000,000,000 raw
- Total supply: 1,500,000,000,000,000 raw = sale + migration reserve + locked (0) ✔
- All four recipient roles (config owner, partner recipient, liquidity partner, leftover receiver) = the builder wallet.

## How to reproduce

```bash
# 1. Get the official examples (SHA-256 verified manifest)
curl -fL https://docs.ammora.org/examples/setup.mjs -o ammora-examples-setup.mjs
node ammora-examples-setup.mjs ./ammora-agent
cd ammora-agent && npm ci --ignore-scripts

# 2. Verify the deployment (read-only)
AMMORA_CHAIN_ID=91342 AMMORA_GIWA_GENERATION=auto-route npm run quickstart:verify

# 3. Preview our Config from template #10 (read-only, prints reviewHash)
AMMORA_CHAIN_ID=91342 AMMORA_GIWA_GENERATION=auto-route \
  npm run launch:team-config -- preview team-recipients.json 1000000000000000 2000000000000000

# 4. Create it (signs with your testnet wallet)
AMMORA_CHAIN_ID=91342 AMMORA_GIWA_GENERATION=auto-route AMMORA_SEND=1 \
  npm run launch:team-config -- create team-recipients.json 1000000000000000 2000000000000000 <reviewHash>

# 5. Issue a token on the new Config
AMMORA_CHAIN_ID=91342 AMMORA_GIWA_GENERATION=auto-route AMMORA_SEND=1 \
  npm run launch:create-launch -- <configId> "Samb Launch" SAMBL "https://shisangmoebie.github.io"

# 6. Quote the curve
AMMORA_CHAIN_ID=91342 AMMORA_GIWA_GENERATION=auto-route \
  npm run launch:quote -- <curve> buy 100000000000000
```

`team-recipients.json` in this folder is the exact recipient policy used.

## Two fixes found along the way

1. **Curve math constraint:** `buildSingleSegmentCurve` requires `migrationQuoteThreshold > saleSupply` in raw units (with `startSqrtPrice = 2^64`), otherwise it throws *"initial price is too high for the requested supply/threshold"*. Our 2:1 ratio satisfies it.
2. **Zero-address template recipients:** template #10 carries zero-address `leftoverReceiver` / liquidity partner, so `assertAmmoraV4Config` fails inside `deriveConfigFromTemplate` once a nonzero `migrationBaseThreshold` is derived. Fix: inject the reviewed recipient policy into the template copy **before** deriving (one small patch in `src/launch/team/policy.ts`, `planTeamConfig`).

## Links

- Ammora docs: https://docs.ammora.org · SDK: https://www.npmjs.com/package/@ammora-protocol/sdk
- Examples repo: https://github.com/AmmoraLabs/ammora-examples
- Builder: https://shisangmoebie.github.io · https://x.com/ShisAngMoeBie
- Ammora Season 2: https://ammora.org/waitlist

*Testnet only. Nothing here is financial advice.*
