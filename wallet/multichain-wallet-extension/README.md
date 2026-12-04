# dwif.muse Wallet — wallet extension + dApp bridge + dApp runner

A Chrome extension wallet like OKX Wallet, built for dwif on this VM. **v0.3.6 — testnet-first, mainnet as an explicit opt-in.** (Audit fixes from the independent v0.3.5 review on top of v0.3.5; see `AUDIT.md`.)

Built by dwif.muse.

## What's new in v0.3.6

Fixes the four minor items from the independent audit of v0.3.5 plus three cosmetic rendering notes from the live Chromium check:

- **`eth_sendRawTransaction` now needs an approval window.** A connected site could previously relay any pre-signed transaction without you ever seeing it. The raw transaction is now decoded (recipient, value, gas, fees, nonce, data, chain), checked (chain must match the active network, signer must be the connected wallet), shown in an approval window labelled "Broadcast a signed transaction" with a PRE-SIGNED warning, and broadcast only after you Approve. Garbage or wrong-chain blobs are refused before any window opens.
- **Approval answers are strictly window-bound.** The old fallback let any extension page answer a pending approval when no window ID was recorded. Now only the approval window that was opened can answer; if window creation fails to return an ID, the request is rejected at once instead of waiting for the 5-minute timeout.
- **Forget wallet also clears custom networks, the selected chain and the compat mode.** Forgetting used to leave custom RPCs configured; the wallet now resets fully to Sepolia defaults.
- **Unlock throttle bites from the first wrong password.** The delay is now progressive from the first failure (2 s, 4 s, 8 s, 16 s, 32 s, … capped at 300 s) instead of starting only after 5 failures.
- **Cosmetic:** the "Use this index" button no longer wraps over three lines; the dApp-compatibility dropdown options are short enough to read in full; the approval-window footer is a single line.
- **Credit:** the popup footer (and the approval-window footer) now read "dwif.muse Wallet v0.3.6 — built by dwif.muse".
- Tests: 69 background + 11 bridge, 0 failed (the old `eth_sendRawTransaction` test asserted the previous no-approval behaviour and was rewritten for the approval flow).

## What's new in v0.3.5

- **Custom networks (`wallet_addEthereumChain` for chains that are not built in).** Strict by design:
  - Only a **connected** site may ask. Every parameter is validated before any window opens: chain ID (hex, no leading zeros), name (1–64 chars, no control or direction-changing characters), currency symbol (2–6 letters/digits), `decimals` must be 18, RPC must be `https` (plain `http` only for a node on `localhost` / `127.0.0.1`); URLs with a user name, password or `#fragment`, private / link-local / CGNAT / IPv6-literal / single-label / `.local` hosts, and URLs over 2048 characters are refused.
  - The approval window shows the chain ID, the name *labelled as chosen by the site*, the currency, the exact RPC (odd IP forms are shown normalised) and the explorer, with a **CUSTOM NETWORK — REAL VALUE ASSUMED** banner: the wallet cannot know whether a custom chain is a testnet, so it is always treated like a mainnet.
  - The RPC is contacted **only after you approve**, once, to confirm it reports the chain ID you were shown (POST `eth_chainId`, no redirects, no cookies, bounded reply). A mismatch or an unreachable RPC saves nothing. The RPC must allow browser (CORS) requests; no new extension permission is requested.
  - A site can **never change the RPC of a saved network** and can never redefine a built-in chain (its RPC list is ignored). To change an RPC, remove the network in the popup and add it again. Switching to a saved custom network from a site needs an approval too. At most 10 custom networks.
  - Popup: new **Custom networks** section (list + Remove) and a "Custom networks" group in the network selector; picking one asks for confirmation. Removing the active network falls back to Sepolia.
- **Audit fix — in-flight requests.** A request still being prepared (fee / gas lookups can take seconds) when you switched account could open an approval for, and sign with, the previous account; locking the wallet while an approval was open did not cancel it. Now: lock cancels every pending approval, a request prepared for a stale account is refused before any window opens, and after an approval the wallet object that was shown must still be the unlocked one.
- Provider cache is keyed by chain **and** RPC. Comment fixes (feature-origin versions).

## What's new in v0.3.4

- **Optional BIP-39 passphrase** ("25th word") at import. It is stored encrypted together with the seed (never in plain text), and a passphrase gives a completely different wallet — the import form says so. Wallets imported without one are stored exactly as before.
- **Account selector** (popup → "Account", shown while unlocked): the first 10 accounts of the seed (`m/44'/60'/0'/0/i`) in a dropdown, plus any index from 0 to 2147483647. The active account survives service-worker restarts.
- **Site connections are per account.** Switching account hides the new address from every site until it is connected again for that account; switching back restores the earlier grants. Pending approvals are rejected on switch, so nothing can be answered for a different account. Connections from older versions count for the account that was active when you first switch.
- Popup note about "address differs from the reference dwif EVM address" now explains when that is expected (another account or a passphrase).
- **Downgrade note:** a wallet imported *with* a passphrase cannot be unlocked by v0.3.0 – v0.3.3 (they do not know the format); wallets without a passphrase stay readable by older versions. Keep your seed backup.

## What's new in v0.3.3

- **dApp compatibility mode** (popup → "dApp compatibility"), because the `window.ethereum` takeover overrode other wallets:
  - *Takeover* (default, unchanged behaviour): `window.ethereum` + `isMetaMask: true`, previous wallet stays in `.providers`.
  - *Coexist*: only takes `window.ethereum` if nobody else did; `isMetaMask: false`; another wallet is left in place.
  - *EIP-6963 only*: never touches `window.ethereum`; wagmi / RainbowKit / OpenSea still list the wallet by name.
  - The default is installed synchronously (so MetaMask-only dApps keep working) and the saved mode is applied a moment later; reload open dApp tabs after changing it. In *Coexist* / *EIP-6963* a dApp that reads `window.ethereum` in the first milliseconds of page load may briefly see this wallet.
- **Approval shows the real gas limit, fees and nonce.** They are fetched from the RPC *before* the window opens (gas = estimate + 20%, fee = 2 × base fee + priority tip, or `eth_gasPrice` on legacy chains) and exactly those values are sent. If the RPC cannot answer, the field says `auto` plus a WARNING (a failed gas estimate usually means the transaction will revert). Fields the dApp supplied are never overwritten.
- **One chain table.** The popup now asks `background.js` for the network list (`get_networks`), so there are no duplicate tables to drift; a test also checks `runner.js` against it.

## What's new in v0.3.2 (hardening release)

Four findings from the second audit pass (see the v0.3.2 section of [`AUDIT.md`](AUDIT.md)), each with a regression test:

- **Idle auto-lock can no longer be kept alive by web pages.** Passive requests (content scripts poll `eth_chainId` / `eth_accounts` on every page load) no longer reset the inactivity timer, and the idle check runs *before* any activity bump. Only approved signatures/sends/connections and wallet-UI actions count as activity.
- **Unconnected sites cannot switch the wallet's network** (`wallet_switchEthereumChain` / `wallet_addEthereumChain` now need a connected site → 4100).
- **`eth_sendRawTransaction` needs a connected site** (it was an unauthenticated relay through your RPC).
- **One pending connect request per site** (-32002 for duplicates), so a page cannot stack popup windows.
- Legacy `eth_signTypedData` (v1) now fails with a clear 4200 message; the popup seed wording now matches the accepted lengths (12/15/18/21/24).

## What's new in v0.3.1 (audit release)

Full findings and rationale: [`AUDIT.md`](AUDIT.md). Highlights:

- **Per-site connections.** A site sees your address only after you approve it (`eth_accounts` returns `[]` otherwise). The approval is remembered per origin and listed under **Connected sites** in the popup, where you can disconnect it. Sign / typed-data / send still open their own approval window every time.
- **What you see is what you sign.** `personal_sign` signs the exact bytes shown (binary data is flagged, not silently re-encoded); transactions are validated and normalised first, the approval shows every fee field / nonce / data, and exactly those fields are sent. Common `approve` / `transfer` / `setApprovalForAll` calls are decoded and **unlimited allowances are flagged**.
- **Bug fixes:** `eth_signTypedData_v4` no longer throws when the payload includes `EIP712Domain` or extra types; `eth_getBalance` returns hex (EIP-1193) instead of a decimal string; `wallet_switchEthereumChain` to an unknown chain returns code 4902; user rejection returns 4001 (errors keep their EIP-1193 codes across the bridge).
- **Missing methods added:** read-only RPC passthrough (`eth_getTransactionReceipt`, `eth_getBlockByNumber`, `eth_getLogs`, `eth_getCode`, `eth_feeHistory`, `eth_maxPriorityFeePerGas`, `eth_sendRawTransaction`, …), `personal_ecRecover`, `eth_signTypedData` / `_v3`, `wallet_revokePermissions`, `eth_coinbase`. The provider now emits `chainChanged` / `accountsChanged` / `connect`, and has `once` / `off` / `addListener` / `enable`.
- **Wallet no longer silently locks after ~30 s.** MV3 service workers are killed when idle, which wiped the unlocked wallet. Now only the derived AES key lives in `chrome.storage.session` (RAM only, cleared on browser exit), and the idle auto-lock is a real 15-minute inactivity timer.
- **Stronger storage crypto:** PBKDF2 600,000 iterations for new wallets; v0.3.0 wallets are upgraded transparently on the next unlock. Wrong-password throttling (5 tries, then growing back-off). Password confirmation on import; 12 **or 24**-word seeds.
- **Hardening:** wallet-UI messages accepted only from extension pages; origin taken from the browser (not the page); approval windows are capped (5), time out after 5 min, and closing the window counts as Reject; approval UI built with `textContent` (no `innerHTML`); unneeded `windows` permission dropped; `inject.js` is now a MAIN-world content script (no `web_accessible_resources`, works under strict page CSP — needs Chrome 111+).
- **Runner:** the 0-ETH send test now refuses to run unless the wallet is on a testnet.
- **Popup:** refresh is every 15 s (was 5 s) and no longer resets an open network dropdown; balance shows while locked; the non-EVM addresses are labelled as a static reference list (they are *not* derived from the seed).
- **Self-tests:** `node tests/test-background.cjs` (30 checks) and `node tests/test-bridge.cjs` (6 checks) run the real code against a mocked `chrome.*` API — no browser needed.

## OKX Wallet learnings (v0.3.0)

OKX Wallet extension connects and signs on dApp browsers like this, and we copy it:
- It injects `window.okxwallet` as the EVM provider itself, and overrides `window.ethereum` with the same provider, setting `isMetaMask: true` on it — so dApps that only look for MetaMask (OpenSea's "MetaMask" button included) detect it. We do the same: `window.dwifWallet` / `window.ethereum`, `isDwifWallet: true` (true identifier) + `isMetaMask: true` (detection compatibility only).
- It supports **EIP-6963** multi-provider discovery: announces `{ name: 'OKX Wallet', rdns: 'com.okex.wallet' }` on `eip6963:announceProvider` and answers `eip6963:requestProvider`. We announce `{ name: 'dwif.muse Wallet', rdns: 'com.dwif.wallet' }`, so EIP-6963 dApps can list us by name.
- It exposes chain-specific sub-providers under `window.okxwallet` (`.ethereum`, `.solana`, `.bitcoin`, …). We expose `.ethereum` on `window.dwifWallet`.
- Its content script re-injects after every navigation, so SPA route changes don't stale the provider. Ours runs at `document_start` on every navigation and re-announces on `eip6963:requestProvider`, `popstate`, and `hashchange`.
- Every connect / sign / send still requires explicit approval in the wallet UI — no auto-approve, same as ours.

Scope change (2026-12-01, dwif): not testnet only — dwif uses mainnet sometimes. The default network stays **Sepolia testnet (11155111)**. Mainnet chains are available only when dwif explicitly chooses them for a task, and every mainnet switch / sign / send shows a prominent **MAINNET — REAL VALUE** warning in the approval window and requires explicit Approve. **FLOP work stays TESTNET ONLY.**

## What it is

- **Extension** (`manifest.json`, `popup.html/js`, `background.js`, `content.js`, `inject.js`, `approval.html/js`): a Manifest V3 wallet. It injects an EIP-1193 provider as `window.ethereum` / `window.dwifWallet` into every dApp page, so dApps can connect, read balances, and ask for signatures — exactly like MetaMask / OKX Wallet.
- **dApp bridge** (`content.js` ↔ `background.js`): the injected page script talks to the content script only via `window.postMessage` (`DWIF_WALLET_BRIDGE`), and the content script forwards to the background service worker via `chrome.runtime` messaging. The bridge never sees a seed or private key, and never approves anything.
- **dApp runner** (`runner/index.html`, `runner/runner.js`): a local test dApp. Connect, read a Sepolia balance, sign a test message with `personal_sign`, verify it locally, and — behind a checkbox + an extension approval — send a 0-ETH testnet transaction to yourself.

## Your public addresses (shown in the popup)

- EVM: `0xE3da2F9545d560873646E6C5CbD9f2cb9a5863D1` (same on every EVM chain)
- Solana: `FhUUJHuKAQ5nWuF89PmqLhQzxv2Sc9dLeFokdGuXCkbR`
- Bitcoin (native SegWit): `bc1qu5c5r6lqpe9mfk0x9e0jna5ghwcaluwpvms9hs`
- TRON: `TWcTr3p55bRmQ2PsPRjv3MNLnfve5UZwWV`
- SUI: `0x5b596a1699bf667e5ed558b0a3af9415187ded9ac4aa64d1088c11ab0ef8e06a`
- FLOP testnet: `5Ess926iyQzgwAeWDMD9BQoGYcvArufp8BU6F7KApyh6z5jk`

No seed phrase, mnemonic, or private key is in any file in this folder. The extension ships with **no wallet loaded** — you import your own seed in the popup.

## Networks — testnets by default, mainnets opt-in

### Testnets (default — Sepolia)

| Network | Chain ID | Gas |
|---|---|---|
| Sepolia | 11155111 | ETH |
| Base Sepolia | 84532 | ETH |
| Arbitrum Sepolia | 421614 | ETH |
| Optimism Sepolia | 11155420 | ETH |
| Polygon Amoy | 80002 | POL |
| BNB Testnet | 97 | BNB |
| Arc Testnet | 5042002 | USDC |
| Robinhood Testnet | 46630 | ETH |

### Mainnets (explicit opt-in only — real value)

| Network | Chain ID | Gas | RPC |
|---|---|---|---|
| Ethereum | 1 | ETH | https://ethereum-rpc.publicnode.com |
| Base | 8453 | ETH | https://mainnet.base.org |
| Arbitrum One | 42161 | ETH | https://arb1.arbitrum.io/rpc |
| Optimism | 10 | ETH | https://mainnet.optimism.io |
| Polygon | 137 | POL | https://polygon-bor-rpc.publicnode.com |
| BNB Smart Chain | 56 | BNB | https://bsc-dataseed.bnbchain.org |
| Arc | 5042 | USDC | https://rpc.mainnet.arc.io |
| Robinhood Chain | 4663 | ETH | https://rpc.mainnet.chain.robinhood.com |

Switching to a mainnet — in the popup, or via a dApp's `wallet_switchEthereumChain` / `wallet_addEthereumChain` — requires explicit confirmation and shows a **MAINNET — REAL VALUE** warning. Custom networks get the same treatment with a **CUSTOM NETWORK** banner. Every mainnet sign and send shows the same warning in the approval window, with chain, amount, gas, recipient, and the exact message / transaction, and requires explicit Approve. Nothing is auto-approved.

## Supported provider methods

Wallet: `eth_requestAccounts`, `eth_accounts`, `eth_coinbase`, `eth_chainId`, `net_version`, `wallet_getPermissions`, `wallet_requestPermissions`, `wallet_revokePermissions`, `wallet_switchEthereumChain`, `wallet_addEthereumChain`. Signing / sending (always approved per request): `personal_sign`, `eth_sign` (EIP-191 prefixed), `eth_signTypedData`, `eth_signTypedData_v3`, `eth_signTypedData_v4`, `eth_sendTransaction`. Local: `personal_ecRecover`. Read-only RPC passthrough to the selected chain: `eth_blockNumber`, `eth_getBalance`, `eth_call`, `eth_getTransactionCount`, `eth_gasPrice`, `eth_estimateGas`, `eth_getBlockByNumber`, `eth_getBlockByHash`, `eth_getTransactionByHash`, `eth_getTransactionReceipt`, `eth_getCode`, `eth_getLogs`, `eth_getStorageAt`, `eth_feeHistory`, `eth_maxPriorityFeePerGas`, `eth_sendRawTransaction`, `web3_clientVersion`. Testnets work by default; mainnet switches / signs / sends require the MAINNET — REAL VALUE approval described above.

Every connect (first time per site) / sign / send opens an **approval window** showing the site origin, wallet address, chain, and the exact message or transaction details, with Approve / Reject. Nothing is auto-approved. The popup keeps a bridge log (last 20 requests: time, origin, method, approved/rejected).

## Security — how the seed is handled

1. In the popup, type your own 12- or 24-word seed + a password (8+ characters, entered twice).
2. The background service worker validates it with `ethers.Mnemonic.isValidMnemonic`, derives the wallet, and encrypts the seed with **WebCrypto AES-GCM-256, key from PBKDF2(password, random 16-byte salt, 600,000 iterations, SHA-256)** (v0.3.0 used 210,000; old wallets upgrade on next unlock). Only the ciphertext is stored in `chrome.storage.local`.
3. While unlocked, the decrypted wallet lives in the service worker's memory, and the derived AES key is kept in `chrome.storage.session` (RAM only, never written to disk) so the wallet survives service-worker restarts. Everything is cleared on Lock, on Forget, after 15 minutes without a dApp request, and when the browser closes — then you unlock again with your password.
4. It is never logged and never sent anywhere. The extension makes no network call except public testnet RPCs for balance / calls / sending an approved testnet transaction.

**Warning:** the seed used for the FLOP testnet wallet was pasted in chat once. Do NOT fund mainnet addresses from it with large real value. Use a fresh offline seed for any real funds. FLOP work stays TESTNET ONLY — mainnet opt-in in this extension does not change that.

## How to load it in Chrome

1. Open Chrome on a desktop (extensions cannot be loaded unpacked in Chrome on Android).
2. Go to `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked**, pick this folder: `multichain-wallet-extension/` (the folder containing `manifest.json`).
4. The extension icon appears in the toolbar. Click it to open the popup.
5. Import your 12/24-word seed + password. Check the derived EVM address matches `0xE3da2F9545d560873646E6C5CbD9f2cb9a5863D1` — if it does not, you typed a different seed.
6. Pick a testnet (Sepolia by default). The popup shows your testnet balance.

## How to test with the dApp runner

1. Serve the runner locally from this folder (Chrome extensions do not inject into `file://` pages by default):
   ```bash
   cd multichain-wallet-extension
   python3 -m http.server 8000
   ```
   Then open `http://localhost:8000/runner/` in Chrome.
2. Click **1. Connect wallet** — approve the connection in the extension approval window.
3. Click **2. Read Sepolia balance** (needs Sepolia test ETH for a non-zero balance; 0 is fine for the test).
4. Click **3. Sign test message** — approve it, then **4. Verify signature locally**. The recovered address must match the connected wallet.
5. Optional: tick the send-test checkbox, then **Send 0 ETH to self on Sepolia** — approve it in the extension. This needs Sepolia test ETH for gas.

## How to test on a real Sepolia dApp

1. Load the extension as above and import / unlock the wallet.
2. Open a Sepolia dApp (for example a Sepolia faucet, a testnet DEX, or a testnet NFT mint — check it is the official site first).
3. Click its Connect Wallet button, choose the injected wallet (`dwif.muse Wallet` / `window.ethereum`). Approve the connection.
4. Any sign / send it asks for will open an approval window in the extension — read the exact message / transaction before approving.

## How to test a mainnet connect (read-only / sign-in only, no transaction)

Mainnet is for tasks dwif explicitly chooses — not the default.

1. Load the extension and unlock the wallet as above.
2. In the popup, pick a mainnet (e.g. Ethereum 1). Confirm the **MAINNET — REAL VALUE** prompt. The popup shows a red MAINNET banner while you are on mainnet.
3. Open the dApp, click Connect Wallet, choose the injected wallet, and approve the connection in the extension window — the approval shows **MAINNET — REAL VALUE** and the chain name.
4. If the dApp asks for an off-chain sign-in message, read the exact message in the approval window before approving. **Do not approve any transaction, listing, or approval unless that is the task you chose.**
5. When done, switch back to Sepolia in the popup. The red banner disappears.

To test a testnet connect instead, stay on Sepolia (the default) and follow the runner steps above — no MAINNET warning appears, and no real funds are involved.

## OpenSea

OpenSea no longer supports testnets. On 2026-12-01 a browser check found: `testnets.opensea.io` redirects to OpenSea's Help Center article "Farewell, Testnets 👋" (July 24, 2025) — "Testnets are no longer supported on OpenSea" / "With OS2 launch, we have discontinued dedicated environment for testnets." The `opensea.io` chain selector lists mainnets only, and no wallet was available in that browser. So a testnet-only OpenSea sign-in is impossible; a mainnet OpenSea connect is possible only as an explicit mainnet task (read-only / sign-in only, no transaction unless dwif chooses it), with the MAINNET — REAL VALUE approval above.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Manifest V3: popup, service worker, isolated content script + MAIN-world provider script (Chrome 111+) |
| `popup.html` / `popup.js` | Wallet UI: import/unlock/lock/forget, network selector, public addresses, bridge log |
| `background.js` | Service worker: encrypted-seed storage, signing (ethers v6), RPC, approval flow, bridge log |
| `content.js` | dApp bridge (isolated world): forwards page messages to background |
| `inject.js` | Injected EIP-1193 provider (`window.ethereum`, `window.dwifWallet`) in the page |
| `approval.html` / `approval.js` | Approval window: shows origin / chain / exact message or tx, Approve / Reject |
| `styles.css` | Shared popup / approval styling |
| `icons/icon16.png`, `icon48.png`, `icon128.png` | Extension icons, generated locally |
| `vendor/ethers.umd.min.js` | ethers v6.13.4 UMD bundle — verified byte-identical to the official npm package (`dist/ethers.umd.min.js`, SHA-256 `fd66c046…bc61`) |
| `tests/test-background.cjs`, `tests/test-bridge.cjs` | Node self-tests (see above) |
| `AUDIT.md` | Audit reports (v0.3.0 → v0.3.1 → v0.3.2 → v0.3.3 → v0.3.4) |
| `runner/index.html` / `runner/runner.js` | Local test dApp: connect, balance, sign + verify, gated 0-ETH send test |
| `README.md` | This file |

## Validation (done on the VM, 2026-12-01)

- `node --check` on every `.js` file: all pass.
- `python3 -m json.tool manifest.json`: valid JSON, Manifest V3.
- Secret scan of the whole folder: no 12-word seed phrase, no 64-hex private key, no mnemonic/private-key file — only public addresses. (The word "seed" appears only in UI text and this README.)
- Signing round-trip: a throwaway Node test with a random wallet verified ethers `signMessage` / `verifyMessage` round-trips; the dwif EVM address itself was already verified in the earlier local test (`test-sign-connect.cjs` in `~/workspace/flop-testnet/work/`), where the recovered address matched `0xE3da2F9545d560873646E6C5CbD9f2cb9a5863D1`.
- Encryption round-trip: a throwaway Node test using the same WebCrypto AES-GCM + PBKDF2 parameters as `background.js` verified encrypt → decrypt returns the original text, and a wrong password fails to decrypt.

## Validation (v0.2.0 patch, 2026-12-01)

- `node --check` on every `.js` file: all pass.
- `python3 -m json.tool manifest.json`: valid JSON, Manifest V3, version 0.2.0, name "dwif.muse Wallet".
- Secret scan of the whole folder: no 12-word seed phrase, no 64-hex private key, no mnemonic/private-key file — only public addresses. (The word "seed" appears only in UI text and this README.)
- Mainnet patch check: default chain is still Sepolia 11155111; mainnet chains (1, 8453, 42161, 10, 137, 56, 5042, 4663) are in the popup selector, `MAINNETS` in `background.js`, and `host_permissions` in `manifest.json`; mainnet switch / sign / send all route through the approval window with `isMainnet: true` and the red MAINNET banner.

## Validation (v0.3.5, 2026-12-01)

- `node tests/test-background.cjs`: 69 passed, 0 failed (v0.3.4 had 54). `node tests/test-bridge.cjs`: 11 passed, 0 failed.
- v0.3.4 package re-verified first: its 54 + 11 tests reproduced; Hardhat vectors #0–#2 match; passphrase seed (including non-ASCII, NFKD) matches an independent PBKDF2-HMAC-SHA512 computed with Node's own `crypto`.
- The in-flight regression (account switch while a send is being prepared) was reproduced on v0.3.4 — a transaction was signed after the switch — and passes on v0.3.5.
- Static check: every element id used by `popup.js` and `approval.js` exists in the HTML. `node --check` on every `.js` file; manifest version 0.3.5; `vendor/ethers.umd.min.js` unchanged (SHA-256 `fd66c046…`).
- Not covered by Node tests: popup / approval rendering of the new sections, a live CORS check against real RPCs, MAIN-world injection timing. Manual Chrome 111+ pass: add a custom network from a test dApp (approve, reject, wrong chain ID RPC), then remove it in the popup.

## Validation (v0.3.4, 2026-12-01)

- `node tests/test-background.cjs`: 54 passed, 0 failed (v0.3.3 had 45). `node tests/test-bridge.cjs`: 11 passed, 0 failed.
- Derivation checked against the public Hardhat test vectors (accounts #0, #1, #2 of the test mnemonic) and, with a passphrase, against ethers' own `Mnemonic.fromPhrase(phrase, passphrase)`; the new tests fail on the v0.3.3 code.
- Storage leak test: neither seed words nor the passphrase appear in `chrome.storage.local` or `.session`.
- Static check: every element id used by `popup.js` exists in `popup.html`. `node --check` on every `.js` file; manifest version 0.3.4; `vendor/ethers.umd.min.js` unchanged (SHA-256 `fd66c046…bc61`).
- Still not covered by Node tests: popup rendering of the new Account section and passphrase field, live RPC, MAIN-world injection timing. Do the manual Chrome 111+ pass, and import once with and once without a passphrase on a throwaway seed.

## Validation (v0.3.3, 2026-12-01)

- `node tests/test-background.cjs`: 45 passed, 0 failed (v0.3.2 had 37). `node tests/test-bridge.cjs`: 11 passed, 0 failed (v0.3.2 had 6).
- The compatibility-mode tests cover all three modes with and without another wallet present, live switching, and ignoring malformed config messages. The gas/fee tests cover EIP-1559, legacy, dApp-supplied fields and estimate failure.
- `node --check` on every `.js` file; manifest version 0.3.3; `vendor/ethers.umd.min.js` unchanged (SHA-256 `fd66c046…bc61`).
- Still not covered by Node tests: real MAIN-world injection timing, popup / approval rendering, live RPC. Do the manual Chrome 111+ pass described above; also try each compatibility mode once with another wallet installed.

## Validation (v0.3.2, 2026-12-01)

- `node tests/test-background.cjs`: 37 passed, 0 failed (30 from v0.3.1 + 7 new regressions). `node tests/test-bridge.cjs`: 6 passed, 0 failed.
- The new regression tests were run against the v0.3.1 `background.js` and fail there (idle lock stays alive, unconnected chain switch and raw-tx relay succeed, duplicate connect windows hang), then pass on v0.3.2.
- `node --check` on every `.js` file; manifest version 0.3.2; version strings consistent. `vendor/ethers.umd.min.js` unchanged (SHA-256 `fd66c046…bc61`).
- Still not covered by Node tests: MAIN-world injection, popup / approval rendering, live RPC. Do the manual Chrome 111+ pass described above.

## Validation (v0.3.1 audit, 2026-12-01)

- `node tests/test-background.cjs`: 30 passed, 0 failed. `node tests/test-bridge.cjs`: 6 passed, 0 failed.
- `node --check` on every `.js` file; `manifest.json` valid MV3 JSON, version 0.3.1; version strings consistent across manifest, popup, approval window, runner, scripts and README.
- `vendor/ethers.umd.min.js` matches the official ethers 6.13.4 npm tarball byte-for-byte. The only "beacon" strings in it are Ethereum's `parentBeaconBlockRoot` field; no Cloudflare beacon, analytics or tracking code anywhere in the package.
- Secret scan: no seed phrase or private key in any shipped file (the test files use the public Hardhat test mnemonic only).
- **Not covered by the Node tests (needs a quick manual pass in Chrome 111+):** the MAIN-world script injection, popup rendering, approval-window flow, and a real Sepolia round-trip via the dApp runner.

## Credits

dwif.muse Wallet — built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
