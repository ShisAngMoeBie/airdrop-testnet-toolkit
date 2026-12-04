# SECURITY — hard rules + audit verdicts

## Hard rules

1. **Testnet-only identities.** The farming seed was AI-generated and delivered via chat. All derived mainnet addresses are receive/farming-only; sweep real value to an offline wallet. Never use these identities for mainnet savings.
2. **Secrets never leave their files.** Mnemonic, private keys, wallet passwords, and auth tokens live only in `~/workspace/flop-airdrop/` (`identity.json`, `multichain_keys.json`, `wallet.json` + `wallet.password`, `*_auth*.json`, `asentum_privy.json`, `dwif_wallet_password.txt`) — none of which are in this package. Never print them in chat or reports.
3. **Audit before use.** Every user-shared file/tool/zip is code-audited before any use (user rule, 2026-12-04). New versions get diffed against the audited twin; a security-relevant difference blocks inclusion.
4. **Zero-cost first, no mainnet spending** without explicit user approval. No Superboard. Blocked faucets are skipped, not retried endlessly.
5. **Found puzzle keys are private.** A found Bitcoin Puzzle private key goes only to the user privately in chat — never in any report, site, or file in this package.
6. **Complete-detail reports.** Full tx hashes, contract addresses, official links; pre-send check via `~/workspace/tools/report_check.py`. Gaps are disclosed, never guessed.

## Audit verdicts per component (2026-12-04 diff round)

| Component | Source file | Diff vs audited twin | Verdict |
|---|---|---|---|
| dwif.muse Wallet v0.3.6 | `dwifmuse-wallet-v0.3.6_2_0afj.zip` (sha256 `94182c11…`) | **Byte-identical** to audited `dwifmuse-wallet-v0.3.6_1_z51e.zip` | **CLEAN** — MV3; perms storage+alarms only; AES-GCM + PBKDF2-600k seed storage; approval-gated signing incl. `eth_sendRawTransaction` (v0.3.6 fix, verified in code); RPC-only network. VM egress blocks it here; fine on user's machine |
| dwif release notes | `v0.3.6-release_5_gyce.md` (sha256 `67858f79…`) | **Byte-identical** to Dec 2 copy; claims spot-verified in extension code (send_raw approval, PRE-SIGNED warning, PBKDF2-600k, version 0.3.6) | Consistent with audit |
| Multi-chain guide | `Multi-Chain_Wallet_and_Testnet_Faucet_Guide_0_wbrv.txt` (NEW) | New document — read in full; derivation paths match our multichain records; **no secrets** (template placeholders only) | **SAFE** — documentation only; useful faucet directory + offline backup template |
| Chain scout | `nfsw_chain_scout_v2.1.1_4_7l9d.mjs` (sha256 `ead8a10e…`) | **Byte-identical** to `~/workspace/tools/chain-scout/` copy | **USE** — read-only, zero deps, no keys |
| dApp bridge v3.0.0 | `dapp-bridge-multichain_1_mu6q.mjs` (sha256 `919f086b…`) | **Byte-identical** to audited copy in ai-agent-builder zip | **PARKED** — no malware found; testnet-default + 0.05 value cap + SSRF-hardened, but **no approval prompt and auto-clicks Sign**; keys from env/plaintext file. Testnet seed only |
| GhostBird runner | `ghostbird-dapp-runner-v0_61-vm_3_c3h0.zip` (sha256 `c8d0c828…`) | Same 31-file set as audited **v0.6.2**; **all code files byte-identical** (vault, signers, wallet, provider logic). Differences are only: version strings 0.6.1↔0.6.2, README wording, `package.json` version + test script (v0.61 doesn't run `test8.mjs` in `npm test` though the file is present), `.gitignore` (v0.62 added `package-lock.json`, `HIT-*`) | **PARKED** — no behavioral differences (network calls, key handling, approval flow, defaults all identical to audited v0.6.2). Vault crypto strong (scrypt N=2¹⁶ + AES-256-GCM, 0600, typed-EXPORT gates) but **defaults to mainnet ANY, approval opt-in** — only `--approve --testnet-only` |
| Farming scripts | `~/workspace/flop-airdrop/*.py` + `contracts/*.sol` | Our own working code, copied as-is | **USE** — keys read at runtime from excluded files; no secrets embedded (swept) |

Full prior audit: `~/workspace/ai-agent-builder-audit/AUDIT.md` (2026-12-04, verdict: usable with caution, testnet-only, no malicious behavior found).

## Secret sweep (this package)

Excluded by name: `identity.json`, `multichain_keys.json`, `wallet.json`, `wallet.password`, `dwif_wallet_password.txt`, `arkada_auth.json`, `asentum_privy.json`, `x1_auth.json`, `asentum_wallet.json`, `.venv`, `node_modules`, `dwif-chrome-profile`, `__pycache__`.

Included after verification: `activity_log.json` (0 occurrences of `private_key`/`mnemonic` — public addresses + tx hashes only), `bridge_state.json` (keys: chains/processed; no key material).

Post-build grep sweep results are recorded in the build report (counts only, no values printed).
