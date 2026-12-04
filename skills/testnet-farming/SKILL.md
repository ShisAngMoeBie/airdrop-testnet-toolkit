# Testnet Airdrop Farming

## Pick the work

- Start with free zero-cost tasks only. On-chain tasks with the farming wallet come first, and social tasks only through X, Telegram, GitHub, and email.

- Skip anything that blocks automation with a human check, a login wall, or a mainnet balance gate. Note it once and move on instead of retrying.

- Stop and ask before any step that spends mainnet funds, pays a fee beyond testnet gas, or routes quests through a platform the user has declined.

- Verify each project from its official site or docs before acting. Search results find sources and never confirm that a task, faucet, or reward is live.

## Audit before use

- Audit any file, tool, or zip the user shares before running it. Read the code first and check permissions, network calls, key handling, approval flow, and default network.

- Diff a re-shared file against the previously audited copy. A byte-identical hash means the earlier verdict stands.

- Park tools that auto-sign without an approval prompt or default to mainnet. Use them only with approval mode on, testnet only, and a low value cap.

- Prefer direct contract calls with the farming wallet over browser dApp flows. Browser extension and Playwright flows may not reach dApp sites from this VM, while RPC calls work.

## Run the farming

- Simulate every contract call with eth_call before sending it. Send the real transaction only after the simulation succeeds.

- Fetch a fresh pending nonce immediately before each send. Other runs share the wallet, so a cached nonce goes stale.

- Use checksummed addresses, a 0x prefix on raw transaction hex, and fee floors on chains where the base fee is near zero. Send browser-style headers with gzip and retries on flaky testnet RPCs.

- Verify the receipt before re-sending after a dropped response. A lost reply often means the transaction already landed.

- Claim faucets through proven routes first, such as paste-address web faucets, official APIs, and in-contract faucet functions. Record the cooldown so the next run skips cleanly.

- Keep a daily cadence for streaks, claims, and points checks. Make each daily script idempotent so a double run does no harm.

## Guard the secrets

- Never print a mnemonic, private key, wallet password, or auth token in chat, logs, reports, or files meant for sharing. Report public addresses and amounts only.

- Keep secret files out of every package, repo, and zip. Sweep the tree for forbidden filenames and key-like assignments before publishing, and report counts only.

- Treat the farming seed as testnet only. Derived mainnet addresses are receive and farming only, and real value gets swept to an offline wallet.

## Report in complete detail

- Include full untruncated transaction hashes, contract addresses, and official or explorer links in every farming, faucet, and puzzle report.

- Run each draft report through the completeness checker before sending it. Fix gaps from the actual records and never guess or complete a hash or link.

- Disclose a detail that genuinely does not exist, such as a faucet that never showed a hash, instead of inventing one.

- Name blocked work plainly with the exact blocker and the next workaround already running. Log every result to the activity log so the next run builds on it.

## Available connectors

- [GitHub](/opt/hatch/connectors/github/CONNECTOR.md) for publishing farming repos, roadmaps, and issues, and for GitHub-gated programs.

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.
