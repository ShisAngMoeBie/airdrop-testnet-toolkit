# GhostBird dapp runner v0.6.1: six chains + Bitcoin SegWit, encrypted vault, mainnet + testnet + devnet, NEW Chromium dapp browser with extension support

# INSTALL (start here)

**Which device:** a PC (Windows, Mac or Linux) with a terminal. The browser part (Playwright Chromium) does not run on Android/Termux.
A phone (Termux) can only run the tests and the key generator.

## PC: step by step
1. Install Node.js 20 or newer (LTS) from the official site nodejs.org.
2. Unzip ghostbird-dapp-runner-v0.6.zip into a folder.
3. Open a terminal in that folder (Windows: PowerShell or Windows Terminal; Mac: Terminal).
4. Run:
       npm install
       npx playwright install chromium
       npm test
   Expected: "12 tests passed", "14 multichain tests passed", "27 v0.3 tests passed", "24 v0.4 tests passed", "29 v0.5 tests passed", "24 v0.6 tests passed", "11 v0.6.1 tests passed".
5. Make or import a wallet into the ENCRYPTED VAULT (see "Wallet import / export" below):
       node vault.mjs init              # new wallet, phrase shown once: write it down offline
       node vault.mjs import phrase     # or bring an existing 12/24-word phrase
   (npm run newkey still just prints a throwaway phrase + addresses.) The runner can sign on MAINNET: fund only what you can afford to lose.
6. Run it against a dapp (first run: a throwaway testnet dapp such as a Sepolia faucet):
   - Vault (asks the vault password, input hidden):
         node run.mjs https://dapp-url --approve --keep
   - Or a phrase from the environment (Mac/Linux): GHOSTBIRD_MNEMONIC="your 12 words" node run.mjs https://dapp-url --approve --keep
   - Windows PowerShell: $env:GHOSTBIRD_MNEMONIC="your 12 words"; node run.mjs https://dapp-url --approve --keep
   --keep shows the browser window. --approve asks y/N in the terminal before every signature.
   Network mode: default is ANY (mainnet + testnet + devnet, no network blocker). Add --testnet-only (or GHOSTBIRD_NETWORK_MODE=testnet) to bring back the v0.3 testnet guards. --no-broadcast signs but never sends.
   TON dapps: add GHOSTBIRD_TON_KEY=<wallet key the dapp expects> (default: ghostbird).

## Run it on a VM for everyday use (v0.6.1)
`bash vm/setup-vm.sh` on an Ubuntu/Debian VM installs Node, Chromium and a localhost-only VNC desktop; you view it through an SSH tunnel and answer all wallet prompts in your SSH terminal (tmux). New flags: `--vm`, `--no-sandbox`, `GHOSTBIRD_WINDOW`, `GHOSTBIRD_CHROMIUM_ARGS`. Full guide and hardening checklist: `vm/README-VM.md`. `npm test` now also runs 11 v0.6.1 tests.

## Dapp browser with extensions (v0.6)
A real Chromium window (Playwright, persistent profile) where you browse any dapp in normal tabs, optionally load unpacked Chrome extensions, and use the GhostBird wallet on the sites you approve.

    node browser.mjs https://app.example --approve
    node browser.mjs --ext ./extensions/my-ext --ext ./extensions/other https://app.example
    npm run browser -- --profile ./my-profile https://app.example

| Flag / env | What it does |
|---|---|
| `--ext <folder>` (repeatable) or `GHOSTBIRD_EXTENSIONS="a;b"` | Load UNPACKED extensions (a folder with `manifest.json`). `.crx`/`.zip` must be unzipped first. Extensions need a visible window, so headless is turned off automatically. |
| `--profile <dir>` or `GHOSTBIRD_PROFILE` | Persistent profile (cookies, localStorage, extension data). Default `./ghostbird-profile` (owner-only). Keep it private and out of git. |
| `--allow-origin <url>` (repeatable) | Sites allowed to use the GhostBird wallet from the start. URLs you pass on the command line are allowed too. |
| `--no-inject` | Do not inject GhostBird at all (no vault password needed). Use this when an extension wallet such as MetaMask should be the only wallet, so two wallets do not fight over `window.ethereum`. |
| `--approve`, `--vault[=file]`, `--testnet-only`, `--no-broadcast` | Same as run.mjs. |

How wallet access works in browser mode: you may open any site in any tab, but the wallet answers ONLY origins you allowed. The first time a new site calls the wallet, the terminal asks `Allow this origin for this session? [y/N]` (one question at a time, remembered until you quit). `--approve` still asks before every signature. Extension pages, `about:blank`, `file:` and `data:` frames are never served.

**Security fix (also applies to run.mjs):** until v0.5 the page reported its own origin to the signer, so a hostile page could claim to be the allowed dapp. v0.6 ignores that claim: Node reads the real URL of the calling frame, and an iframe from another site is a different origin and gets refused.

Limits: Chromium is retiring Manifest V2 (it may not load); extension popups work but extension-injected wallets are outside GhostBird's control (their requests do not pass through this approval flow); real Chromium, live sites and live extensions were NOT tested here (sandbox has no network): the 24 v0.6 tests cover extension validation, launch flags, origin handling and the consent gate offline.

## Android (Termux): tests and key generator only (not tested by the author)
1. Install Termux from F-Droid (the Play Store build is outdated).
2. In Termux: pkg update && pkg install nodejs unzip
3. Run termux-setup-storage, then unzip the file into a folder and cd into it.
4. Run: npm install, then npm test, then npm run newkey
5. For real dapp runs use a PC or a small Linux VPS.

## Troubleshooting
- "playwright: browser not found": rerun npx playwright install chromium.
- "node: command not found": reinstall Node.js, then open a NEW terminal window.
- Linux server missing libraries: npx playwright install-deps chromium
- Dapp does not see the wallet: check the dapp URL is exactly the one you passed (only that origin is served); for TON set GHOSTBIRD_TON_KEY.
- Anything signs unexpectedly: always use --approve and read the request before pressing y.

---
NFSW GhostBird crew: 0xindy, aoxy, agnarez, dra69on, 0xfinu, zync | claude.ai research © 2026

Injects one wallet into headless Chromium. Keys never enter the page; signing happens in Node.

| Chain | Page API | Path | Networks (default `any` mode) |
|---|---|---|---|
| EVM | window.ethereum + EIP-6963 | m/44'/60'/0'/0/0 | Ethereum, OP, BSC, Gnosis, Polygon, zkSync, Base, Arbitrum, Celo, Avalanche, Linea, Scroll + all testnets; any other chain via wallet_addEthereumChain (https RPC, asks you with --approve) |
| Solana | window.solana + wallet-standard | m/44'/501'/0'/0' | mainnet-beta, devnet, testnet, localnet (chain-less calls auto-detect the cluster from the blockhash before broadcast) |
| SUI | wallet-standard ("GhostBird (Sui)") | m/44'/784'/0'/0'/0' | sui:mainnet, testnet, devnet, localnet; sender must be this wallet |
| TRON | window.tronLink + window.tronWeb shim | m/44'/195'/0'/0/0 | mainnet / nile / shasta (GHOSTBIRD_TRON_NETWORK); txID must equal sha256(raw_data_hex); tx owner must be this wallet |
| TON | TON Connect bridge window[key].tonconnect (v4R2) | m/44'/607'/0' | mainnet -239 and testnet -3 (per-request network picks the toncenter endpoint); expired requests refused |
| NEAR | window.ghostbird.near (NEP-413 + borsh tx) | m/44'/397'/0' | mainnet / testnet label (GHOSTBIRD_NEAR_NETWORK); tx signer/pubkey must be this wallet |
| BTC | address + WIF only (no BTC signer / no BTC tx signing) | m/84'/0'/0'/0/0 (bc1q...) / m/84'/1'/0'/0/0 (tb1q...) | BIP84 native SegWit mainnet + testnet; `vault.mjs addresses` / `export keys` / `export wallet` include both |

Always on (these are not network blockers): origin allowlist (only the dapp URL you pass), eth_sign blocked, wallet must be the signer, full request log, optional --approve y/N per signature.

## Run (on YOUR PC / VPS / Termux)
    npm install && npx playwright install chromium
    npm test                      # 130 tests
    npm run newkey                # NEW phrase + all six addresses
    GHOSTBIRD_MNEMONIC="..." node run.mjs https://dapp.example --approve --keep
    # TON: most dapps only look for known wallet keys. Set GHOSTBIRD_TON_KEY=<key the dapp expects> (default: ghostbird)

## Wallet import / export (v0.5)
All through `node vault.mjs ...` (or `npm run vault -- ...`). The vault is ONE file, `ghostbird.vault.json`: scrypt + AES-256-GCM, owner-only permissions, no plaintext phrase or addresses inside. `--file <path>` picks another file.

| Command | What it does |
|---|---|
| `init [--words 12\|24]` | New wallet. The phrase is printed once. |
| `import phrase` | Import a BIP39 phrase (hidden input) plus an optional 25th-word passphrase. Asks `REPLACE` if a vault exists. |
| `import key <evm\|solana\|sui\|tron\|ton\|near>` | Import one chain's private key; it overrides the phrase for that chain only. Accepts: EVM/TRON hex, Solana Phantom base58 or solana-keygen JSON array, SUI `suiprivkey1...` (ed25519), TON hex seed or 64-byte secret, NEAR `ed25519:...`. |
| `import vault <backup.json>` | Restore an encrypted backup. |
| `addresses` | Show the six addresses. |
| `export phrase` | Print the phrase. Needs the password and typing `EXPORT`. |
| `export keys [chain\|all]` | Print private keys in wallet-app formats (MetaMask hex, Phantom base58, suiprivkey, TronLink hex, TON seed, NEAR ed25519). Needs the password and typing `EXPORT`. |
| `backup --out <file>` | Copy the still-encrypted vault (safe to store anywhere). |
| `passwd` | Change the vault password (min 8 characters). |

Notes: `export wallet --out <file>` writes a complete wallet file (all addresses + private keys, owner-only); `export keys` prints to the terminal only; with a 25th-word passphrase, the phrase alone will not restore these addresses. A vault of per-chain keys without a phrase needs all six chains imported before `run.mjs` will start. Non-interactive use: `GHOSTBIRD_VAULT_PASSWORD`, `GHOSTBIRD_NEW_PASSWORD` (passwd), `GHOSTBIRD_CONFIRM=yes`. If you forget the vault password there is no recovery except your written phrase/keys.

## Optional env (v0.4)
    GHOSTBIRD_NETWORK_MODE=testnet|any    GHOSTBIRD_EVM_CHAIN=<id>    GHOSTBIRD_EVM_RPC='{"1":"https://my-rpc"}'
    GHOSTBIRD_SOL_CLUSTER=mainnet-beta|devnet|testnet    GHOSTBIRD_SOL_RPC=<url>
    GHOSTBIRD_TRON_NETWORK=mainnet|nile|shasta    GHOSTBIRD_NEAR_NETWORK=mainnet|testnet    GHOSTBIRD_TON_NETWORK=mainnet|testnet    GHOSTBIRD_TONCENTER_KEY=<key>
    (old GHOSTBIRD_TESTNET_MNEMONIC still works; GHOSTBIRD_VAULT=<file> selects the vault)

## Known limits (read before trusting)
- v0.4 removes the testnet-only blockers by default. A mainnet signature moves real funds and cannot be undone. Public RPCs are rate limited: set your own via the env vars above.
- wallet_addEthereumChain trusts the dapp's RPC for nonce/gas lookups (it cannot change the recipient or amount you approve). Use --approve.
- Not tested: real Chromium, live dapps, live RPC/broadcast (sandbox blocked). 53 tests run in jsdom against standards and independent vectors.
- Address vectors: EVM/Solana published; SUI, TRON, TON (v4R2), NEAR cross-checked against a second library (python bip_utils). TON wallets may use a different contract version or TON-native derivation, so your wallet app may show another address.
- TRON and NEAR transactions carry no chain id, so the network is a label plus the RPC/host in use, not something the signature itself enforces. The same phrase controls the same keys on every network.
- TRON: shim covers address, tx signing and signMessageV2, not the full TronWeb API (contract(), triggerSmartContract builders need a real TronWeb).
- NEAR: no single injected-wallet standard exists; this exposes window.ghostbird.near. Needs per-dapp glue. signAndSend not included.
- TON: ton_proof domain uses the page origin host (spec uses the manifest url host). seqno/broadcast use toncenter (testnet or mainnet by network; rate limited without GHOSTBIRD_TONCENTER_KEY). signData not included.
- NEP-413 and ton_proof were verified against my own spec reimplementation, not an official vector. Test on a throwaway dapp first.
- BTC: SegWit address + WIF derivation only (bitcoin.mjs). No BTC transaction signing in the dapp runner.
- v0.4 adds the any-network mode and v0.5 the vault; their 53 tests run offline (jsdom plus a vault CLI run on a temp folder). Live mainnet broadcast paths (RPC, toncenter, Solana cluster detect) are untested.
