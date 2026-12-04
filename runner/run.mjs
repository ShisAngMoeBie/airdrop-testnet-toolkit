// GhostBird dapp runner v0.6.1 (NFSW GhostBird crew | claude.ai research © 2026)
// Usage: node run.mjs https://dapp.example [--vault[=file]] [--approve] [--keep] [--testnet-only] [--no-broadcast]
// Wallet source (first match): GHOSTBIRD_MNEMONIC env  >  encrypted vault (--vault[=file], GHOSTBIRD_VAULT, or ./ghostbird.vault.json if present; made with: node vault.mjs init|import)
// Default network mode = ANY (mainnet + testnet + devnet, no network blocker). --testnet-only (or GHOSTBIRD_NETWORK_MODE=testnet) restores the v0.3 guards.
// Optional env: GHOSTBIRD_EVM_CHAIN=<id>  GHOSTBIRD_EVM_RPC='{"1":"https://my-rpc"}'  GHOSTBIRD_SOL_CLUSTER=mainnet-beta|devnet|testnet  GHOSTBIRD_SOL_RPC=<url>
//               GHOSTBIRD_TRON_NETWORK=mainnet|nile|shasta  GHOSTBIRD_NEAR_NETWORK=mainnet|testnet  GHOSTBIRD_TON_NETWORK=mainnet|testnet  GHOSTBIRD_TON_KEY=<key>  GHOSTBIRD_TONCENTER_KEY=<api key>
// Needs: npm install && npx playwright install chromium   (run on YOUR device).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import readline from 'node:readline/promises';
import { loadSecrets, buildWallet, makePrompter } from './boot.mjs';
import { makeBindingHandler } from './browserlib.mjs';
const E = process.env, A = process.argv;
const url = A[2]; if (!url || url.startsWith('--')) throw new Error('give a dapp URL');
const src = await loadSecrets(A, E);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const P = makePrompter(rl), allow = [new URL(url).origin];
const { wallet, cfg, networkMode, tonKey } = buildWallet({ src, A, E, allowOrigins: allow, approve: A.includes('--approve') ? P.approve : null });
const browser = await chromium.launch({ headless: !A.includes('--keep') });
const ctx = await browser.newContext();
await ctx.exposeBinding('__ghostbirdRpc', makeBindingHandler({ wallet, gate: async o => allow.includes(o), log: console.log })); // origin = real frame origin, never the page's claim
await ctx.addInitScript(`window.__ghostbirdTonKey=${JSON.stringify(tonKey)};window.__ghostbirdCfg=${JSON.stringify(cfg)};`);
await ctx.addInitScript(readFileSync(new URL('./provider.js', import.meta.url), 'utf8'));
const page = await ctx.newPage(); await page.goto(url);
console.log(networkMode === 'any' ? '\nNETWORK MODE: ANY (mainnet enabled): signatures can move REAL funds. Use --approve and read every request.' : '\nNETWORK MODE: TESTNET-ONLY guards ON.');
console.log(wallet.addresses, '\nInteract with the page; Ctrl+C to stop.');
await new Promise(() => {});
