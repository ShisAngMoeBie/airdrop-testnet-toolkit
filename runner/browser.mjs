// GhostBird dapp browser v0.6.1 (NFSW GhostBird crew | claude.ai research © 2026)
// Chromium web3 browser: multi-tab, persistent profile, unpacked-extension support, GhostBird wallet injected into every allowed origin.
// Usage: node browser.mjs [url ...] [--ext <unpacked-folder>]... [--profile <dir>] [--allow-origin <url>]... [--no-inject] [--approve] [--vault[=file]] [--testnet-only] [--no-broadcast]
// VM:    --vm  --no-sandbox   GHOSTBIRD_WINDOW=1280x800  GHOSTBIRD_CHROMIUM_ARGS="--flag;--flag"  (see vm/README-VM.md)
// Env:   GHOSTBIRD_EXTENSIONS="dirA;dirB"  GHOSTBIRD_PROFILE=<dir>  (+ every wallet env var from run.mjs)
// Needs: npm install && npx playwright install chromium   (run on YOUR PC; extensions need a visible window, so no headless here).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import readline from 'node:readline/promises';
import { loadSecrets, buildWallet, makePrompter } from './boot.mjs';
import { readExtension, collectExtensionDirs, launchOptions, ensureProfile, originOfUrl, parseOrigins, makeOriginGate, makeBindingHandler, vmArgs } from './browserlib.mjs';
const E = process.env, A = process.argv.slice(2);
const flagVals = f => A.flatMap((a, i) => a === f && A[i + 1] ? [A[i + 1]] : a.startsWith(f + '=') ? [a.slice(f.length + 1)] : []);
const valueFlags = new Set(['--ext', '--profile', '--allow-origin']);
const urls = A.filter((a, i) => !a.startsWith('--') && !valueFlags.has(A[i - 1])).map(u => /^[a-z]+:\/\//i.test(u) ? u : 'https://' + u);
const noInject = A.includes('--no-inject');
const exts = collectExtensionDirs(A, E).map(readExtension);
for (const x of exts) console.log(`extension: ${x.name} ${x.version} (MV${x.mv})${x.mv2 ? '  [warning: Manifest V2 is being retired by Chromium; it may not load]' : ''}  ${x.dir}`);
const allow = [...new Set([...urls.map(originOfUrl).filter(Boolean), ...parseOrigins(flagVals('--allow-origin').join(','))])];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const P = makePrompter(rl);
let wallet = null, cfg = null, tonKey = 'ghostbird', networkMode = 'any';
if (!noInject) {
  const src = await loadSecrets(A, E);
  ({ wallet, cfg, tonKey, networkMode } = buildWallet({ src, A, E, allowOrigins: allow, approve: A.includes('--approve') ? P.approve : null }));
}
const profile = ensureProfile(flagVals('--profile')[0] || E.GHOSTBIRD_PROFILE || 'ghostbird-profile');
const vm = vmArgs(A, E, typeof process.getuid === 'function' ? process.getuid() : null);
if (vm.noSandbox) console.log('WARNING: Chromium sandbox is OFF (--no-sandbox / root). Browse only sites you trust, or run as a normal user instead.');
const ctx = await chromium.launchPersistentContext(profile, launchOptions({ extDirs: exts.map(x => x.dir), extraArgs: vm.args }));
if (!noInject) {
  const gate = makeOriginGate({ allow, ask: P.askOrigin, log: console.log });
  await ctx.exposeBinding('__ghostbirdRpc', makeBindingHandler({ wallet, gate, log: console.log }));
  await ctx.addInitScript(`window.__ghostbirdTonKey=${JSON.stringify(tonKey)};window.__ghostbirdCfg=${JSON.stringify(cfg)};`);
  await ctx.addInitScript(readFileSync(new URL('./provider.js', import.meta.url), 'utf8'));
}
ctx.on('page', p => { console.log('[tab] opened', p.url() || '(blank)'); p.on('framenavigated', f => { if (f === p.mainFrame()) console.log('[tab]', f.url()); }); });
const first = ctx.pages()[0]; if (first) { first.on('framenavigated', f => { if (f === first.mainFrame()) console.log('[tab]', f.url()); }); }
for (let i = 0; i < urls.length; i++) { const p = i === 0 && first ? first : await ctx.newPage(); await p.goto(urls[i]).catch(e => console.log('[tab] load failed:', urls[i], e.message)); }
if (!urls.length && first) await first.goto('about:blank');
console.log(noInject ? '\nGhostBird wallet NOT injected (--no-inject): extension wallets run alone.' : networkMode === 'any' ? '\nNETWORK MODE: ANY (mainnet enabled): signatures can move REAL funds. Use --approve and read every request.' : '\nNETWORK MODE: TESTNET-ONLY guards ON.');
if (wallet) console.log(wallet.addresses, '\nAllowed origins at start:', allow.length ? allow.join(', ') : '(none; each new site asks you first)');
console.log('Browse freely in the window; new sites ask before they may use the wallet. Close the window or Ctrl+C to stop.');
ctx.on('close', () => process.exit(0)); process.on('SIGINT', async () => { await ctx.close().catch(() => {}); process.exit(0); });
await new Promise(() => {});
