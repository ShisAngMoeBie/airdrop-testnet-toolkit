// Self-test for the page bridge: inject.js (MAIN world) <-> content.js (isolated world).
// Run: node tests/test-bridge.cjs
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..');
const injectSrc = fs.readFileSync(path.join(root, 'inject.js'), 'utf8');
const contentSrc = fs.readFileSync(path.join(root, 'content.js'), 'utf8');

const state = { chain: '0xaa36a7', accounts: [], nextError: null };
let storageListener = null;
const listeners = {};
const win = {
  location: { origin: 'https://dapp.example' },
  addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
  dispatchEvent: (ev) => { (listeners[ev.type] || []).forEach((fn) => fn(ev)); return true; },
  postMessage: (data) => setTimeout(() => (listeners.message || []).forEach((fn) => fn({ source: win, data })), 0)
};
const chrome = {
  runtime: {
    lastError: undefined,
    getURL: (p) => 'chrome-extension://x/' + p,
    sendMessage: (msg, cb) => setTimeout(() => {
      if (state.nextError) { const e = state.nextError; state.nextError = null; return cb({ ok: false, error: e.msg, code: e.code }); }
      if (msg.method === 'eth_chainId') return cb({ ok: true, result: state.chain });
      if (msg.method === 'eth_accounts') return cb({ ok: true, result: state.accounts });
      cb({ ok: false, error: 'Unsupported method: ' + msg.method, code: 4200 });
    }, 0)
  },
  storage: { onChanged: { addListener: (fn) => { storageListener = fn; } } }
};
const ctx = vm.createContext({ window: win, chrome, location: win.location, setTimeout, clearTimeout, console, CustomEvent, Event, URL });
vm.runInContext(injectSrc, ctx);
vm.runInContext(contentSrc, ctx);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + e.message); } }

(async () => {
  console.log('dwif.muse Wallet v0.3.6 — bridge self-test');
  await sleep(20);
  const eth = win.ethereum;
  await t('provider is installed as window.ethereum / window.dwifWallet with the honest flag', async () => {
    assert.ok(eth && eth.isDwifWallet && win.dwifWallet === eth);
  });
  await t('requests round-trip and the synced chainId is live (not the hard-coded default)', async () => {
    state.chain = '0x1'; assert.strictEqual(await eth.request({ method: 'eth_chainId' }), '0x1');
    assert.strictEqual(eth.chainId, '0x1'); state.chain = '0xaa36a7'; await eth.request({ method: 'eth_chainId' });
  });
  await t('EIP-1193 error codes survive the bridge (4001 / 4200 / 4902)', async () => {
    for (const [code, msg] of [[4001, 'User rejected'], [4902, 'Unrecognized chain']]) {
      state.nextError = { code, msg };
      try { await eth.request({ method: 'wallet_switchEthereumChain', params: [] }); assert.fail('should reject'); }
      catch (e) { assert.strictEqual(e.code, code); assert.strictEqual(e.message, msg); }
    }
    try { await eth.request({ method: 'nope' }); assert.fail('should reject'); } catch (e) { assert.strictEqual(e.code, 4200); }
  });
  await t('malformed request() argument is rejected locally with -32600', async () => {
    try { await eth.request(); assert.fail('should reject'); } catch (e) { assert.strictEqual(e.code, -32600); }
    try { await eth.request({ params: [] }); assert.fail('should reject'); } catch (e) { assert.strictEqual(e.code, -32600); }
  });
  await t('chainChanged / accountsChanged are emitted when wallet state changes', async () => {
    const seen = [];
    eth.on('chainChanged', (c) => seen.push(['chain', c]));
    eth.once('accountsChanged', (a) => seen.push(['accounts', a.join(',')]));
    state.chain = '0x14a34'; state.accounts = ['0xabc'];
    storageListener({ dwif_chain_id: {} }, 'local'); await sleep(40);
    assert.deepStrictEqual(seen.map((s) => s.join(':')), ['chain:0x14a34', 'accounts:0xabc']);
    assert.strictEqual(eth.chainId, '0x14a34'); assert.strictEqual(eth.selectedAddress, '0xabc');
    state.accounts = ['0xdef']; storageListener({ dwif_permissions: {} }, 'local'); await sleep(40);
    assert.strictEqual(seen.length, 2, 'once() listener fired again');
  });
  await t('off() / removeListener() unsubscribe; unrelated storage changes do nothing', async () => {
    let n = 0; const fn = () => n++; eth.on('chainChanged', fn); eth.off('chainChanged', fn);
    state.chain = '0x1'; storageListener({ dwif_chain_id: {} }, 'local'); await sleep(40); assert.strictEqual(n, 0);
    storageListener({ somethingElse: {} }, 'local'); storageListener({ dwif_chain_id: {} }, 'sync'); await sleep(20);
  });

  // ---- v0.3.5: compatibility modes (fresh window per case, with / without another wallet) ----
  function load(prior) {
    const ls = {};
    const w2 = { location: { origin: 'https://dapp.example' }, ethereum: prior,
      addEventListener: (t, fn) => { (ls[t] = ls[t] || []).push(fn); },
      dispatchEvent: (ev) => { (ls[ev.type] || []).forEach((fn) => fn(ev)); return true; },
      postMessage: (data) => setTimeout(() => (ls.message || []).forEach((fn) => fn({ source: w2, data })), 0) };
    const c2 = vm.createContext({ window: w2, chrome: { runtime: { sendMessage: (m, cb) => setTimeout(() => cb({ ok: true, result: '0x1' }), 0) } }, location: w2.location, setTimeout, clearTimeout, console, CustomEvent, Event, URL });
    vm.runInContext(injectSrc, c2);
    return { w2, mode: async (m) => { w2.postMessage({ channel: 'DWIF_WALLET_CONFIG', mode: m }); await sleep(10); } };
  }
  await t('mode takeover (default) with another wallet: ours is window.ethereum, isMetaMask true, other reachable via providers', async () => {
    const other = { isMetaMask: true, isOther: true };
    const { w2 } = load(other); await sleep(5);
    assert.ok(w2.ethereum.isDwifWallet && w2.ethereum.isMetaMask === true);
    assert.ok(w2.ethereum.providers.includes(other) && w2.ethereum.providers.includes(w2.dwifWallet));
  });
  await t('mode coexist with another wallet: window.ethereum is the OTHER wallet, ours is not isMetaMask, still on window.dwifWallet', async () => {
    const other = { isMetaMask: true, isOther: true };
    const { w2, mode } = load(other); await mode('coexist');
    assert.strictEqual(w2.ethereum, other); assert.strictEqual(w2.dwifWallet.isMetaMask, false);
    assert.ok(other.providers.includes(w2.dwifWallet));
  });
  await t('mode eip6963 with another wallet: other wallet untouched (not even its providers list), we remain announced', async () => {
    const other = { isMetaMask: true, isOther: true };
    const { w2, mode } = load(other); await mode('eip6963');
    assert.strictEqual(w2.ethereum, other); assert.ok(!(other.providers || []).includes(w2.dwifWallet), 'we left ourselves in the other wallet providers list');
    assert.strictEqual(w2.dwifWallet.isMetaMask, false);
  });
  await t('mode eip6963 with no other wallet: window.ethereum is removed; coexist installs ours without isMetaMask; takeover restores', async () => {
    const { w2, mode } = load(undefined); await mode('eip6963');
    assert.strictEqual(w2.ethereum, undefined); assert.ok(w2.dwifWallet.isDwifWallet);
    await mode('coexist'); assert.ok(w2.ethereum === undefined || w2.ethereum.isDwifWallet);
    assert.strictEqual(w2.dwifWallet.isMetaMask, false);
    await mode('takeover'); assert.strictEqual(w2.ethereum, w2.dwifWallet); assert.strictEqual(w2.ethereum.isMetaMask, true);
  });
  await t('unknown / malformed mode messages are ignored', async () => {
    const { w2, mode } = load(undefined); await mode('nonsense'); await mode(undefined);
    assert.strictEqual(w2.ethereum, w2.dwifWallet);
  });
  console.log('\n' + passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
})();
