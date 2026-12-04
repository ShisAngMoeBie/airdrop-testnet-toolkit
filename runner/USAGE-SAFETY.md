# GhostBird Dapp Runner — usage & safety

GhostBird dapp runner, user-shared zip `ghostbird-dapp-runner-v0_61-vm` (sha256 `c8d0c828…`). Diffed 2026-12-04 against the audited v0.6.2 tree: **all code files byte-identical** — only version strings, README wording, `package.json` test wiring, and `.gitignore` differ. The audit verdict for v0.6.2 therefore applies unchanged. Full audit: `~/workspace/ai-agent-builder-audit/AUDIT.md`.

## What it does
Playwright Chromium (persistent profile, unpacked-extension support) + Node-side signers for EVM, Solana, SUI, TRON, TON, NEAR (+ Bitcoin BIP84 derivation only). Keys in an encrypted vault (`ghostbird.vault.json`); `provider.js` injected into pages; every request crosses a Playwright binding to Node where the **real frame origin** is checked against an allowlist.

## Safety posture (from the audit)
- **Vault (strong):** AES-256-GCM, scrypt N=2¹⁶/r=8/p=1, 0600 atomic writes, password ≥8 chars, exports require password + typing `EXPORT`. Comparable to the dwif wallet at rest.
- **⚠️ Defaults to mainnet ANY mode.** `--testnet-only` restores guards. This is the main trap.
- **Approval is opt-in** (`--approve`); without it, allowed origins sign silently. `eth_sign` hard-blocked; EIP-712 approvals flagged "APPROVAL-LIKE".
- **Extension wallets in the same browser bypass GhostBird approvals entirely** (documented).
- Plaintext paths exist alongside the vault: `GHOSTBIRD_MNEMONIC` / `GHOSTBIRD_VAULT_PASSWORD` env vars — weaker; prefer interactive vault unlock.
- `--no-sandbox` auto-added when running as root (warned). `vm/setup-vm.sh` pipes NodeSource into `sudo bash` and installs a localhost-only VNC desktop — only for a real VM you control.
- No telemetry; network = chain RPCs + registry sync (chainlist.org etc.) + page traffic.

## Rules if ever used
1. **Always `--approve --testnet-only`.** No exceptions for farming.
2. **Vault only** for keys — never env/key-file for real keys.
3. **Testnet seed only.** Never import a mainnet-savings seed.
4. Don't load other wallet extensions into its browser profile (they bypass approvals).
5. **VM limit:** vault CLI/signers/tests are pure Node and run here; the browser flow needs Chromium egress, which this VM blocks.

**Standing recommendation: PARKED.** Kept for reference; contract-call farming is the primary route.
