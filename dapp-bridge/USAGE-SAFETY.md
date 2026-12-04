# dApp Bridge — usage & safety

`dapp-bridge-multichain.mjs` v3.0.0 (audited 2026-12-04; this copy is byte-identical to the audited one, sha256 `919f086b…`).

## What it does
Single-file Node bridge: launches Playwright Chromium, injects wallet providers (EIP-1193/EIP-6963 EVM, Wallet Standard Solana/Sui, tronLink shim, keplr, nearWallet), signs **in Node** via a Playwright binding — keys never enter the page. One mnemonic derives all families. Includes `--scan` balance scanner and an auto-connect clicker.

## Safety posture (from the audit)
- **No per-signature approval prompt.** Allowed origins sign automatically; the auto-connecter even clicks "Sign" buttons. This is the main risk.
- Protections are structural: **testnet-only by default** (`--allow-mainnet` off), per-tx native value cap (default 0.05; exact for EVM, best-effort TRON/NEAR, not enforceable Solana/Sui/Injective), origin allowlist, chainId verified against the actual RPC, SSRF-hardened fetch (https-only, private/metadata IPs blocked, redirects refused).
- **Keys from env vars or a plaintext `--key-file` — no encrypted vault.** `--signer-module <path>` dynamically imports arbitrary ESM (only use modules you trust).
- Audit log `./dapp-bridge.log.jsonl` records origins/methods/tx hashes — no key material logged (verified in source).
- Wallet-impersonation flags (`isMetaMask`/`isPhantom`/`isTronLink: true`) for dApp compatibility.

## Rules if ever used
1. **Testnet seed only** — never a mainnet-funded key.
2. Keep the testnet default; never pass `--allow-mainnet` for farming.
3. Keep `--max-value` low (≤0.05).
4. Prefer the GhostBird vault (runner/) for key storage over env/key-file.
5. **VM limit:** the live dApp flow needs Chromium egress, which this VM blocks. `--selftest`, `--list-chains`, `--scan` (Node-side RPC) work here.

**Standing recommendation: PARKED.** Our contract-call scripts cover everything this would do, with full control and no auto-signing.
