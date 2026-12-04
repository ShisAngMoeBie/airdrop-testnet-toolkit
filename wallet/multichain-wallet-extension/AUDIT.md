# dwif.muse Wallet — audit reports (v0.3.0 → v0.3.1 → v0.3.2 → v0.3.3 → v0.3.4 → v0.3.5 → v0.3.6)

Scope: every file in the v0.3.0 package (all five uploaded zips contain the same content). Method: line-by-line review, `ethers` bundle checked against the official npm tarball, then fixes verified with Node self-tests that run the real `background.js`, `inject.js` and `content.js` against a mocked `chrome.*` API.

Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026

## Supply chain / privacy
| Check | Result |
|---|---|
| `vendor/ethers.umd.min.js` vs official `ethers@6.13.4` | **Identical** (SHA-256 `fd66c04651929c6a37806a37e8217e6b6aac07c7e816ad478f52690b7429bc61`) |
| Cloudflare beacon / analytics / tracking | **None** (only Ethereum's `parentBeaconBlockRoot` field name matches "beacon") |
| Network calls | Only the public RPCs in the chain tables. No other hosts. |
| Secrets in package | None |

## Findings and status
Severity is relative to a wallet that can hold real funds. **Fixed** = changed in v0.3.1 and covered by a test unless noted.

| # | Sev | Finding (v0.3.0) | Status |
|---|---|---|---|
| 1 | High | `eth_accounts` revealed your address to **any** site with no connection approval; sign/send did not require a connection | **Fixed** – per-origin permissions, `[]` / 4100 otherwise, popup list + revoke |
| 2 | High | `personal_sign` with non-UTF-8 data signed the *hex text*, not the bytes (wrong signature, and what was shown ≠ what was signed). Verified against ethers | **Fixed** – signs exact bytes, flags binary data |
| 3 | High | `eth_signTypedData_v4` threw for any payload containing `EIP712Domain` or unused types (i.e. most real dApps). Verified against ethers | **Fixed** – only reachable types are signed; chain-mismatch and Permit/Order warnings added |
| 4 | High | Unlock was lost after ~30 s idle: MV3 kills idle service workers, wiping the in-memory wallet. The 15-min "inactivity" alarm was really a fixed timer and was re-created on every worker start | **Fixed** – AES key in `chrome.storage.session`, real inactivity lock |
| 5 | High | Approval showed only some tx fields (not `nonce`, `maxFeePerGas`, `maxPriorityFeePerGas`, type) but signed the raw dApp object; no `to` / `value` / `data` validation; `gas` key silently dropped | **Fixed** – validate → normalise → display everything → send exactly that. Unlimited `approve`, `setApprovalForAll`, `transfer*` decoded |
| 6 | Med | Closing the approval window left the dApp hanging 5 min and leaked a pending record; unlimited approval windows could be spawned by a hostile page | **Fixed** – close = Reject, 5-min timeout, max 5 pending, stale records purged on start |
| 7 | Med | Background accepted privileged messages (`import/unlock/forget/set_chain/approval_response`) from any extension context, no sender check; `approval_response` not tied to its window | **Fixed** – extension-page senders only; response must come from the request's own window |
| 8 | Med | Origin came from `sender.tab.url` | **Fixed** – `sender.origin` (browser-supplied) |
| 9 | Med | `eth_getBalance` returned a **decimal** string (EIP-1193 requires hex) | **Fixed** – raw JSON-RPC passthrough |
| 10 | Med | No `eth_getTransactionReceipt`, `eth_getBlockByNumber`, `eth_getLogs`, fee methods etc. → dApps cannot confirm txs or price gas | **Fixed** – read-only passthrough allow-list |
| 11 | Med | No `chainChanged` / `accountsChanged` / `connect` events; errors lost their EIP-1193 `code` (dApps rely on 4001 / 4902) | **Fixed** – events via storage changes, codes propagated |
| 12 | Med | PBKDF2 210k iterations (OWASP: 600k for SHA-256); no brute-force throttle | **Fixed** – 600k for new blobs, silent upgrade on unlock, 5-try back-off |
| 13 | Med | Popup showed hard-coded non-EVM addresses as "Your public addresses" although they are not derived from the imported seed | **Mitigated** – kept (no feature removed) but now labelled as a static reference list |
| 14 | Low | `innerHTML` with request fields in the approval window | **Fixed** – `textContent` |
| 15 | Low | `import_wallet` could overwrite an existing wallet; 12-word only; no password confirmation; sloppy whitespace handling | **Fixed** |
| 16 | Low | Popup polled the RPC every 5 s and reset an open network dropdown; balance said "import a wallet" while merely locked | **Fixed** |
| 17 | Low | Runner's "send to self on Sepolia" would send on whatever chain was active (incl. mainnet) | **Fixed** – refuses unless on a testnet |
| 18 | Low | Unneeded `windows` permission; `inject.js` exposed as web-accessible resource and loaded by `<script>` tag (can fail under strict page CSP) | **Fixed** – permission removed, MAIN-world content script (**Chrome 111+**, needs a manual check) |
| 19 | Low | Version strings inconsistent (manifest 0.3.0, `background.js`/`popup.js` headers said 0.2.0) | **Fixed** – 0.3.1 everywhere |
| 20 | Info | `eth_sign` is implemented as EIP-191-prefixed `personal_sign` (safe, but not the legacy raw-hash semantics) | Kept, documented |

## Deliberately left unchanged (your call)
- `window.ethereum` takeover and `isMetaMask: true` (OKX-style). Works for MetaMask-only dApps, but it overrides other installed wallets and misreports identity. A "compatibility mode" toggle would be the safer design.
- Testnet chain switches by a dApp need no approval (only mainnet does), and the active chain is global rather than per-site.
- Only built-in chains are supported; `wallet_addEthereumChain` still refuses custom RPCs (good for safety, limiting for custom networks).
- `EXPECTED_EVM` and the static addresses remain hard-coded.
- Reminder from your own popup text: a seed that was pasted into a chat should be treated as exposed. Use a fresh offline seed for anything with real value.

## Verification
- `node tests/test-background.cjs` → 30 passed, 0 failed
- `node tests/test-bridge.cjs` → 6 passed, 0 failed
- **Not verified here (no browser available):** MAIN-world injection, popup / approval rendering, live RPC. Do one pass in Chrome 111+: load unpacked → import → `http://localhost:8000/runner/` → connect, sign, verify, then the gated Sepolia send.


---

# v0.3.1 → v0.3.2 (second pass)

Scope: v0.3.1 as shipped. Method: code review plus a probe script that drives the real `background.js` through the same mocked `chrome.*` harness as the test suite. Every item below was reproduced on v0.3.1 before it was fixed, and each fix has a regression test (`tests/test-background.cjs`, section "v0.3.2 regressions"; the tests fail on v0.3.1 and pass on v0.3.2).

Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026

| # | Sev | Finding (v0.3.1) | Status |
|---|---|---|---|
| 21 | Medium | Idle auto-lock bypass: `handleProviderRequest` called `touch()` before `getWallet()` ran `idleCheck()`, so any request refreshed the timer first. `content.js` sends `eth_chainId` + `eth_accounts` on every page load in every tab, so normal browsing kept the wallet unlocked indefinitely (probe: 20 min idle + one `eth_chainId` from an unconnected site → still unlocked) | **Fixed** – idle check first; passive requests never bump activity; only approved actions, approval answers, chain changes and unlock count |
| 22 | Low | Any site, connected or not, could silently switch the global testnet (and fire `chainChanged` in every tab) | **Fixed** – `wallet_switchEthereumChain` / `wallet_addEthereumChain` require a connected site (4100) |
| 23 | Low | `eth_sendRawTransaction` was in the unauthenticated passthrough list (relay through the user's RPC) | **Fixed** – moved out of the passthrough set; requires a connected site |
| 24 | Low | Connect requests from one origin were not de-duplicated: 6 requests opened 5 windows, repeatable after each reject | **Fixed** – one pending connect per origin (-32002) |
| 25 | Info | Legacy `eth_signTypedData` (v1, `[data, address]`) was routed to v4 logic and failed with a misleading "signer mismatch" | **Fixed** – explicit 4200 message |
| 26 | Info | Popup said "12 or 24 words" but accepted 12/15/18/21/24 | **Fixed** – wording |

# v0.3.4 → v0.3.5 (audit of v0.3.4, then custom networks)

Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026

Method: the v0.3.4 zip was unpacked and its 54 + 11 tests re-run; derivation re-checked (Hardhat #0–#2, and the passphrase seed against Node's native PBKDF2 incl. non-ASCII); source read line by line. The finding below was reproduced on v0.3.4 before it was fixed. Tests: 69 background + 11 bridge, all passing.

## Audit of v0.3.4

| # | Sev | Finding (v0.3.4) | Status |
|---|---|---|---|
| 33 | Medium | In-flight TOCTOU: a send / sign request holds the wallet object from `requireWallet()`, then fetches fees (several RPC calls). If the account was switched during that window, the approval opened afterwards for the OLD account and, once approved, signed with it, although v0.3.4 documented "pending approvals are rejected on switch" (only approvals already open were). | **Fixed** – `requestApproval` refuses a request prepared for a stale account; every signing / grant path checks `stillActive(w)` after the approval; regression test reproduced the signed transaction on v0.3.4. |
| 34 | Medium | Locking (or idle auto-lock) did not cancel open approvals: reproduced on v0.3.4 — the dApp request hung and the approval window stayed open on a locked wallet until the 5-minute TTL. By code reading, an approval answered after the lock could still sign with the wallet object captured earlier (not exercised separately). | **Fixed** – `clearUnlocked()` rejects all pending approvals, plus the `stillActive` check; test added. |
| 35 | Info | Comments gave wrong feature-origin versions (idle check, raw-tx relay, unconnected chain switch, fee fill). | **Fixed** |
| – | OK | Derivation, passphrase handling (NFKD, no trimming), payload format, per-account permission migration, popup / approval ids, no storage leaks, vendored ethers hash. | Verified |

## Custom networks — design review

New feature, so a design review. Threat model: the site is hostile; the RPC may be hostile; the wallet itself must not become a network probe.

| # | Item | Design / decision |
|---|---|---|
| 36 | Who may ask | Only a connected site (4100 otherwise). At most one pending add / switch request per site; at most 10 custom networks. |
| 37 | Input validation | Strict, before any window opens or any request is sent (see README). Name / currency text rejects control and bidi characters; `decimals` must be 18; symbol 2–6 alphanumerics; chain ID hex without leading zeros, safe integer. |
| 38 | Wallet as a probe (SSRF) | `https` only; private, loopback (except an explicit local node over http / https with a visible warning), link-local, CGNAT, IPv6-literal, single-label and `.local`-style hosts refused for non-local RPCs; the URL parser normalises decimal / hex IP forms, and the normalised URL is what is shown and used. No contact at all until the user approves; the probe is one POST with `redirect: 'error'`, `credentials: 'omit'`, 10 s timeout, 4 KB cap. |
| 39 | Chain-ID spoofing | After approval the RPC must report exactly the approved chain ID, otherwise nothing is saved. A custom chain can never shadow a built-in ID (the site's RPC list is ignored for built-ins). |
| 40 | Hijack by replacement | A site cannot change the RPC of a saved custom chain: re-adding the same ID takes the switch path, which ignores the supplied details and says so. Replacing needs a removal in the popup. |
| 41 | Real value | Custom ⇒ treated as mainnet-class: banner, confirm in the popup, approval for every dApp switch, "CUSTOM NETWORK" head on send approvals. |
| 42 | Spoofing by name | The name is shown labelled "chosen by the site" next to the chain ID and RPC; the native symbol cannot contain punctuation or direction controls. A name cannot be validated against the chain, so the approval asks the user to trust the site and RPC. |
| 43 | Provider cache | Keyed by chain ID **and** RPC so a removed / re-added network never reuses an old provider. |

Security notes
- An approved custom RPC sees every address and call made on that chain, can lie about balances, gas and receipts, and can censor transactions. Signed transactions still carry the approved chain ID, so they cannot be replayed on another chain.
- RPCs must allow CORS (no new host permission is requested). A CORS-blocked RPC fails the probe and nothing is saved.
- The remaining TOCTOU window between the chain probe and saving is a few milliseconds and only affects wallet configuration, not keys.

## Still open / by design
- No manual "add network" form in the popup (networks are added by a connected site and approved); no RPC editing (remove and re-add); hard-coded `EXPECTED_EVM` and static non-EVM addresses in the popup.
- Account list shows 10 entries; higher indexes via the index field. No account names, no hardware wallets, no other derivation paths (e.g. Ledger Live) or non-EVM chains.
- The unlock throttle slows UI guessing only; offline guessing is limited by the 600k-iteration PBKDF2 cost. A seed pasted into a chat must be treated as exposed.
- Not verified without a browser: popup / approval rendering of the new sections, injection timing, live RPC and real-world CORS behaviour.

# v0.3.5 → v0.3.6 (independent audit fixes + live-check cosmetics)

Scope: the four minor items from the independent audit of v0.3.5 plus three cosmetic notes from the live Chromium check of v0.3.5 (see the audit report in the project workspace, `flop-testnet/work/audit/report.md` and `live-verify-v0.3.5.md`). Method: each fix has a regression test in `tests/test-background.cjs`; the old `eth_sendRawTransaction` test asserted the previous no-approval behaviour and was rewritten for the approval flow. Tests: 69 background + 11 bridge, 0 failed. Live-checked in real Chromium (import, unlock, connect, personal_sign, chain switch, approval rendering).

| # | Sev | Finding (v0.3.5) | Status |
|---|---|---|---|
| 44 | Low | `eth_sendRawTransaction` broadcast without an approval window (connected site only, but the user never saw what was relayed) | **Fixed** – the raw tx is decoded with `ethers.Transaction.from`, checked (chain must match the active network, signer must be the connected wallet), shown in an approval window ("Broadcast a signed transaction", PRE-SIGNED warning, decoded to/value/gas/fees/nonce/data via `describeTx`) and broadcast only after Approve. Garbage or wrong-chain blobs are refused before any window opens. |
| 45 | Low | `approval_response` accepted any extension page when `windowId == null` | **Fixed** – only the approval window that was opened may answer; if window creation returns no ID the request is rejected at once instead of waiting for the 5-minute TTL. |
| 46 | Low | `forget_wallet` left custom networks, the selected chain and the compat mode configured | **Fixed** – all three are removed (and the in-memory custom table cleared); the wallet resets to Sepolia defaults. |
| 47 | Info | Unlock throttle imposed no delay for the first 4 wrong passwords | **Fixed** – progressive delay from the first failure: 2 s, 4 s, 8 s, 16 s, 32 s, … capped at 300 s. |
| 48 | Cosmetic | "Use this index" button wrapped over three lines in the popup | **Fixed** – button sizes to its label (`white-space: nowrap`, no flex grow); the input takes the remaining space. |
| 49 | Cosmetic | Compat-mode dropdown option text truncated ("shown as MetaMas…") | **Fixed** – option labels shortened to fit; the detail (isMetaMask reporting) stays in the paragraph below. |
| 50 | Cosmetic | Approval-window footer credit wrapped onto a second line | **Fixed** – approval footer is now a single short line. |
| 51 | Cosmetic | No "built by" credit in the extension itself | **Fixed** – popup and approval footers now read "dwif.muse Wallet v0.3.6 — built by dwif.muse"; README carries the same line. |

Still open from the v0.3.5 audit (by design or documented): the compat-mode first-milliseconds timing window (reload tabs after switching modes); `eth_sign` is supported by design (approval-gated); AUDIT.md history for v0.3.2→v0.3.3 and v0.3.3→v0.3.4 is still missing from this file (dropped in v0.3.5) — the full history is in the workspace audit report.
