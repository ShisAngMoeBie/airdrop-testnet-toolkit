# Chain Scout — example commands

`nfsw_chain_scout_v2.1.1.mjs` — read-only balance scanner (audited 2026-12-04; byte-identical to the cherry-picked copy in `~/workspace/tools/chain-scout/`). Zero npm dependencies, Node ≥18, never handles keys — only public addresses are sent, only to the scanned chains' RPC endpoints.

Farming wallet: `0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7`

## Our chains (custom definitions, smoke-tested 2026-12-04)

```bash
node nfsw_chain_scout_v2.1.1.mjs balances 0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7 \
  --custom giwa=91342:ETH:https://sepolia-rpc.giwa.io \
  --custom arc=5042002:USDC:https://rpc.testnet.arc.io \
  --custom litvm=4441:zkLTC:https://rpc.testnet.liteforge.zeeve.net/
```

## Built-in chains (examples)

```bash
# List supported chains
node nfsw_chain_scout_v2.1.1.mjs chains

# Scan a wallet across built-in EVM testnets/mainnets
node nfsw_chain_scout_v2.1.1.mjs balances 0x2b6AD79Ee4B2c6158Eed275E0B7eb4FfD3884aF7

# Offline selftest (116 tests, no network)
node nfsw_chain_scout_v2.1.1.mjs selftest
```

## Notes
- Some public testnet RPCs time out from this VM — normal; retry or pass a `--custom` endpoint.
- The `connect` WalletConnect probe needs `@walletconnect/cli-sdk` + a Project ID and a wallet approval — skip it; `balances` covers our needs.
- WalletConnect session metadata URL is the author's linktree (`https://linktr.ee/agnarez`) — shown to wallets on connect; another reason to skip `connect`.
