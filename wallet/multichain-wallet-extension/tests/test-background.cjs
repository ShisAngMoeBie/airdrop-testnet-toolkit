// Self-test for dwif.muse Wallet v0.3.6 background.js (no browser needed).
// Run: node tests/test-background.cjs        (Node 18+)
// It loads the real background.js + vendored ethers into a sandbox with a mocked
// chrome.* API and a fake RPC, then exercises the security-relevant flows.
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { webcrypto } = require('crypto');
const root = path.join(__dirname, '..');
const bgSrc = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
const ethersSrc = fs.readFileSync(path.join(root, 'vendor/ethers.umd.min.js'), 'utf8');

const MNEMONIC = 'test test test test test test test test test test test junk'; // public Hardhat test seed
const HARDHAT0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const DAPP = { id: 'testid', url: 'https://dapp.example/page', origin: 'https://dapp.example', tab: { id: 1, windowId: 1, url: 'https://dapp.example/page' } };
const DAPP2 = { id: 'testid', url: 'https://other.example/', origin: 'https://other.example', tab: { id: 2, windowId: 1, url: 'https://other.example/' } };
const UI = { id: 'testid', url: 'chrome-extension://testid/popup.html' };

function makeStore() {
  const d = {};
  const pick = (keys) => {
    if (keys == null) return { ...d };
    const ks = typeof keys === 'string' ? [keys] : keys; const o = {};
    for (const k of ks) if (k in d) o[k] = JSON.parse(JSON.stringify(d[k]));
    return o;
  };
  return { d, get: async (k) => pick(k), set: async (o) => { for (const k in o) d[k] = JSON.parse(JSON.stringify(o[k])); }, remove: async (k) => { for (const x of [].concat(k)) delete d[x]; } };
}
function boot(shared) {
  const local = shared.local, session = shared.session;
  let handler = null, onRemoved = null, winSeq = 100;
  const ctl = { windows: [], autoAnswer: null, rpcCalls: [], sent: null, rpc: { eth_getBalance: '0xde0b6b3a7640000', eth_blockNumber: '0x10' } };
  const chrome = {
    storage: { local, session, onChanged: { addListener() {} } },
    runtime: { id: 'testid', getURL: (p) => 'chrome-extension://testid/' + p, onMessage: { addListener: (fn) => { handler = fn; } } },
    windows: {
      create: async ({ url }) => {
        const w = { id: ++winSeq, url }; ctl.windows.push(w);
        const id = new URL(url).searchParams.get('id');
        if (ctl.autoAnswer) setTimeout(async () => {
          const pend = (await local.get('dwif_pending_' + id))['dwif_pending_' + id]; ctl.lastPending = pend;
          const verdict = typeof ctl.autoAnswer === 'function' ? ctl.autoAnswer(pend) : ctl.autoAnswer;
          call('approval_response', { id, approved: verdict === 'approve' }, { id: 'testid', url: 'chrome-extension://testid/approval.html?id=' + id, tab: { windowId: w.id } });
        }, 5);
        return w;
      },
      remove: async () => {}, onRemoved: { addListener: (fn) => { onRemoved = fn; } }
    },
    alarms: { get: async () => undefined, create() {}, onAlarm: { addListener() {} } }
  };
  const ctx = vm.createContext({ chrome, console, crypto: webcrypto, TextEncoder, TextDecoder, atob, btoa, URL, setTimeout, clearTimeout, Uint8Array, ArrayBuffer, DataView, Uint16Array, Uint32Array, Int32Array, BigUint64Array, Date });
  ctx.self = ctx; ctx.importScripts = () => vm.runInContext(ethersSrc, ctx);
  vm.runInContext(bgSrc, ctx);
  ctx.providerFor = () => ({ send: async (m, p) => { ctl.rpcCalls.push([m, p]); if (ctl.delay) await new Promise((r) => setTimeout(r, ctl.delay)); if (m in ctl.rpc) return ctl.rpc[m]; throw new Error('no fake rpc for ' + m); } });
  ctx.ethers.HDNodeWallet.prototype.sendTransaction = async function (tx) { ctl.sent = tx; return { hash: '0x' + 'ab'.repeat(32) }; };
  function call(type, extra, sender) {
    return new Promise((resolve) => handler({ type, ...extra }, sender || UI, resolve));
  }
  const dapp = (method, params, sender) => call('provider_request', { method, params }, sender || DAPP);
  return { ctx, ctl, call, dapp, closeWindow: (id) => onRemoved && onRemoved(id) };
}

let passed = 0, failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message)); }
}
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
const expectErr = (r, code) => { assert.strictEqual(r.ok, false, 'expected an error, got ' + JSON.stringify(r)); if (code !== undefined) assert.strictEqual(r.code, code, 'error code ' + r.code + ' (' + r.error + ')'); };

(async () => {
  const shared = { local: makeStore(), session: makeStore() };
  let w = boot(shared);
  const E = w.ctx.ethers;
  console.log('dwif.muse Wallet v0.3.6 — background self-test');

  console.log('Wallet storage & crypto');
  await t('import (messy whitespace/case) derives the right address, stores v2 blob @600k', async () => {
    let r = await w.call('import_wallet', { seed: '  ' + MNEMONIC.toUpperCase().replace(/ /g, '   ') + ' ', password: 'short' });
    expectErr(r, -32602);
    r = await w.call('import_wallet', { seed: '  ' + MNEMONIC.toUpperCase().replace(/ /g, '   ') + ' ', password: 'correct horse' });
    assert.ok(r.ok, r.error); assert.strictEqual(r.address, HARDHAT0);
    const blob = shared.local.d.dwif_encrypted_seed; assert.strictEqual(blob.iter, 600000); assert.strictEqual(blob.v, 2);
    assert.ok(!JSON.stringify(shared.local.d).includes('junk'), 'seed words leaked into local storage');
    assert.ok(!JSON.stringify(shared.session.d).includes('junk'), 'seed words leaked into session storage');
  });
  await t('importing a second wallet over the first is refused', async () => expectErr(await w.call('import_wallet', { seed: MNEMONIC, password: 'another pass' }), -32602));
  await t('wallet survives a service-worker restart (session key re-hydrates)', async () => {
    w = boot(shared);
    const st = await w.call('get_status'); assert.ok(st.unlocked && st.address === HARDHAT0 && st.version === '0.3.6');
  });
  await t('lock clears the session key; stored address stays visible when locked', async () => {
    await w.call('lock_wallet');
    assert.ok(!shared.session.d.dwif_session_key);
    const st = await w.call('get_status'); assert.ok(!st.unlocked && st.address === null && st.storedAddress === HARDHAT0);
  });
  await t('wrong password rejected; unlock throttle delays from the first failure and grows', async () => {
    // v0.3.6: the old behaviour (no delay for the first 4 failures) is gone — a wrong password
    // now locks the next attempt out for 2 s, doubling each time, capped at 300 s.
    expectErr(await w.call('unlock_wallet', { password: 'nope nope nope' }));
    expectErr(await w.call('unlock_wallet', { password: 'correct horse' }), -32005); // throttled right after the failure
    delete shared.local.d.dwif_unlock_fail;
    const ok = await w.call('unlock_wallet', { password: 'correct horse' }); assert.ok(ok.ok && ok.address === HARDHAT0);
    await w.call('lock_wallet');
    await shared.local.set({ dwif_unlock_fail: { count: 4, until: 0 } }); // 4 failures on record, not currently locked out
    expectErr(await w.call('unlock_wallet', { password: 'wrong' }));
    const rec = shared.local.d.dwif_unlock_fail;
    assert.strictEqual(rec.count, 5);
    const waitMs = rec.until - Date.now();
    assert.ok(waitMs > 25000 && waitMs <= 32000, 'delay after 5 failures should be ~32 s, got ' + waitMs + ' ms');
    expectErr(await w.call('unlock_wallet', { password: 'correct horse' }), -32005);
    delete shared.local.d.dwif_unlock_fail;
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });
  await t('legacy v0.3.0 blob (210k, no version) unlocks and is upgraded to 600k', async () => {
    const shared2 = { local: makeStore(), session: makeStore() };
    const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12));
    const base = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('legacy-pass-1'), 'PBKDF2', false, ['deriveKey']);
    const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const data = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(MNEMONIC));
    const b64 = (b) => Buffer.from(new Uint8Array(b)).toString('base64');
    await shared2.local.set({ dwif_encrypted_seed: { salt: b64(salt), iv: b64(iv), data: b64(data) } });
    const w2 = boot(shared2);
    const r = await w2.call('unlock_wallet', { password: 'legacy-pass-1' });
    assert.ok(r.ok && r.address === HARDHAT0, r.error);
    assert.strictEqual(shared2.local.d.dwif_encrypted_seed.iter, 600000);
    await w2.call('lock_wallet'); assert.ok((await w2.call('unlock_wallet', { password: 'legacy-pass-1' })).ok);
  });
  await t('idle auto-lock after 15 min without activity', async () => {
    await shared.session.set({ dwif_last_active: Date.now() - 16 * 60 * 1000 });
    const st = await w.call('get_status'); assert.ok(!st.unlocked);
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });

  console.log('Sender checks');
  await t('web pages cannot send wallet-UI messages; UI cannot send provider requests', async () => {
    expectErr(await w.call('forget_wallet', {}, DAPP), 4100);
    expectErr(await w.call('approval_response', { id: 'x', approved: true }, DAPP), 4100);
    expectErr(await w.call('provider_request', { method: 'eth_chainId' }, UI), 4100);
    assert.ok((await w.call('get_status')).hasWallet);
  });

  console.log('Connection & permissions');
  await t('unconnected site gets [] from eth_accounts and 4100 from sign/send', async () => {
    same((await w.dapp('eth_accounts')).result, []);
    expectErr(await w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]), 4100);
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0 }]), 4100);
  });
  await t('rejecting a connection gives EIP-1193 code 4001 and grants nothing', async () => {
    w.ctl.autoAnswer = 'reject';
    expectErr(await w.dapp('eth_requestAccounts'), 4001);
    same((await w.dapp('eth_accounts')).result, []);
  });
  await t('approved connection is remembered per origin (no 2nd window), other origins stay hidden', async () => {
    w.ctl.autoAnswer = 'approve';
    const r = await w.dapp('eth_requestAccounts'); same(r.result, [HARDHAT0]);
    const windowsBefore = w.ctl.windows.length;
    same((await w.dapp('eth_requestAccounts')).result, [HARDHAT0]);
    assert.strictEqual(w.ctl.windows.length, windowsBefore);
    same((await w.dapp('eth_accounts')).result, [HARDHAT0]);
    same((await w.dapp('eth_accounts', [], DAPP2)).result, []);
    same((await w.call('get_permissions')).origins, ['https://dapp.example']);
  });
  await t('origin comes from the browser sender (not page-controlled) and appears in the approval', async () => {
    w.ctl.autoAnswer = (p) => { assert.strictEqual(p.origin, 'https://dapp.example'); return 'reject'; };
    await w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]);
  });

  console.log('personal_sign / typed data');
  await t('personal_sign signs the exact bytes (utf-8 text)', async () => {
    w.ctl.autoAnswer = (p) => { assert.ok(p.detail.includes('hello dwif')); return 'approve'; };
    const hex = E.hexlify(E.toUtf8Bytes('hello dwif'));
    const r = await w.dapp('personal_sign', [hex, HARDHAT0]); assert.ok(r.ok, r.error);
    assert.strictEqual(E.verifyMessage('hello dwif', r.result), HARDHAT0);
  });
  await t('personal_sign over binary data signs the bytes (not the hex text) and warns', async () => {
    w.ctl.autoAnswer = (p) => { assert.ok(p.detail.startsWith('WARNING: binary data')); return 'approve'; };
    const r = await w.dapp('personal_sign', ['0xdeadbeef00ff', HARDHAT0]); assert.ok(r.ok, r.error);
    assert.strictEqual(E.verifyMessage(E.getBytes('0xdeadbeef00ff'), r.result), HARDHAT0);
  });
  await t('personal_sign with a mismatching signer address is refused (4100)', async () => {
    w.ctl.autoAnswer = 'approve';
    expectErr(await w.dapp('personal_sign', ['0x68656c6c6f', '0x000000000000000000000000000000000000dEaD']), 4100);
  });
  await t('user reject → 4001', async () => { w.ctl.autoAnswer = 'reject'; expectErr(await w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]), 4001); });
  await t('personal_ecRecover round-trips', async () => {
    w.ctl.autoAnswer = 'approve';
    const sig = (await w.dapp('personal_sign', [E.hexlify(E.toUtf8Bytes('recover me')), HARDHAT0])).result;
    assert.strictEqual((await w.dapp('personal_ecRecover', [E.hexlify(E.toUtf8Bytes('recover me')), sig])).result, HARDHAT0);
  });
  const mail = { types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }], Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person[]' }, { name: 'contents', type: 'string' }], Unused: [{ name: 'x', type: 'uint256' }] },
    primaryType: 'Mail', domain: { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC' },
    message: { from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' }, to: [{ name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' }], contents: 'Hello, Bob!' } };
  await t('eth_signTypedData_v4 with EIP712Domain + unused types works (previously threw) and warns on chain mismatch', async () => {
    w.ctl.autoAnswer = (p) => { assert.ok(p.detail.includes('differs from the active chain')); return 'approve'; };
    const r = await w.dapp('eth_signTypedData_v4', [HARDHAT0, JSON.stringify(mail)]); assert.ok(r.ok, r.error);
    const types = { Person: mail.types.Person, Mail: mail.types.Mail };
    assert.strictEqual(E.verifyTypedData(mail.domain, types, mail.message, r.result), HARDHAT0);
  });

  console.log('eth_sendTransaction');
  await t('malformed requests are rejected before any approval window opens', async () => {
    w.ctl.autoAnswer = 'approve'; const n = w.ctl.windows.length;
    expectErr(await w.dapp('eth_sendTransaction', [{ to: '0x1234' }]), -32602);
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0.toLowerCase().replace('0xf39', '0xF39') }]), -32602); // bad checksum
    expectErr(await w.dapp('eth_sendTransaction', [{ from: '0x000000000000000000000000000000000000dEaD', to: HARDHAT0 }]), 4100);
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, chainId: '0x1' }]), -32602);
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '-1' }]), -32602);
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, data: '0xabc' }]), -32602);
    assert.strictEqual(w.ctl.windows.length, n);
  });
  await t('unlimited ERC-20 approve is decoded + flagged; every fee field is displayed; sent tx == displayed tx', async () => {
    const spender = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', token = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
    const data = '0x095ea7b3' + spender.slice(2).toLowerCase().padStart(64, '0') + 'f'.repeat(64);
    w.ctl.autoAnswer = (p) => { for (const s of ['UNLIMITED', 'approve(spender=' + spender, 'Max fee: 30.0 gwei', 'Nonce: 7', 'Gas limit: 60000', 'TESTNET']) assert.ok(p.detail.includes(s), 'missing: ' + s + '\n' + p.detail); return 'approve'; };
    const r = await w.dapp('eth_sendTransaction', [{ from: HARDHAT0, to: token, data, gas: '0xea60', maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', nonce: '0x7' }]);
    assert.ok(r.ok, r.error); assert.strictEqual(r.result, '0x' + 'ab'.repeat(32));
    const s = w.ctl.sent; assert.ok(!('from' in s) && !('gas' in s)); assert.strictEqual(s.gasLimit, 60000n); assert.strictEqual(s.nonce, 7); assert.strictEqual(s.to, token);
  });
  await t('plain value transfer is shown in the chain symbol', async () => {
    w.ctl.autoAnswer = (p) => { assert.ok(p.detail.includes('Value: 1.0 ETH')); return 'reject'; };
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '0xde0b6b3a7640000' }]), 4001);
  });

  console.log('RPC, chains, events');
  await t('eth_getBalance / eth_blockNumber pass through as hex; unknown methods → 4200', async () => {
    assert.strictEqual((await w.dapp('eth_getBalance', [HARDHAT0, 'latest'])).result, '0xde0b6b3a7640000');
    assert.strictEqual((await w.dapp('eth_blockNumber')).result, '0x10');
    expectErr(await w.dapp('eth_getTransactionReceipt', ['0x00']), -32603); // passthrough reached the (fake) RPC
    expectErr(await w.dapp('eth_doesNotExist'), 4200);
  });
  await t('switch: unknown chain → 4902; testnet silent; mainnet needs approval (reject keeps chain)', async () => {
    expectErr(await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x539' }]), 4902);
    expectErr(await w.dapp('wallet_switchEthereumChain', [{ chainId: 'nope' }]), -32602);
    w.ctl.autoAnswer = 'reject';
    assert.ok((await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x14a34' }])).ok);           // Base Sepolia, silent
    assert.strictEqual((await w.dapp('eth_chainId')).result, '0x14a34');
    expectErr(await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x1' }]), 4001);           // Ethereum mainnet
    assert.strictEqual((await w.dapp('eth_chainId')).result, '0x14a34');
    w.ctl.autoAnswer = (p) => { assert.ok(p.isMainnet && p.detail.startsWith('MAINNET — REAL VALUE')); return 'approve'; };
    assert.ok((await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x1' }])).ok);
    assert.strictEqual((await w.dapp('net_version')).result, '1');
    await w.call('set_chain', { chainId: 11155111 });
  });
  await t('mainnet tx approval carries the MAINNET — REAL VALUE warning', async () => {
    await w.call('set_chain', { chainId: 1 });
    w.ctl.autoAnswer = (p) => { assert.ok(p.isMainnet && p.detail.includes('MAINNET — REAL VALUE')); return 'reject'; };
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '0x1' }]), 4001);
    await w.call('set_chain', { chainId: 11155111 });
  });
  await t('popup get_balance returns a formatted amount', async () => { assert.strictEqual((await w.call('get_balance', { address: HARDHAT0 })).balance, '1.0'); });

  console.log('Approval window robustness');
  await t('approval answered from a different window is ignored; the right window works', async () => {
    w.ctl.autoAnswer = null; const before = w.ctl.windows.length;
    const p = w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]);
    await new Promise((r) => setTimeout(r, 30));
    const win = w.ctl.windows[w.ctl.windows.length - 1]; const id = new URL(win.url).searchParams.get('id');
    await w.call('approval_response', { id, approved: true }, { id: 'testid', url: 'chrome-extension://testid/approval.html', tab: { windowId: 9999 } });
    await new Promise((r) => setTimeout(r, 30));
    // v0.3.6: an answer with no tab at all (the old windowId == null fallback) is also ignored.
    await w.call('approval_response', { id, approved: true }, { id: 'testid', url: 'chrome-extension://testid/approval.html' });
    await new Promise((r) => setTimeout(r, 30));
    await w.call('approval_response', { id, approved: false }, { id: 'testid', url: 'chrome-extension://testid/approval.html', tab: { windowId: win.id } });
    expectErr(await p, 4001); assert.ok(w.ctl.windows.length > before);
  });
  await t('closing the approval window with the X rejects (no 5-minute hang)', async () => {
    const p = w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]);
    await new Promise((r) => setTimeout(r, 30));
    w.closeWindow(w.ctl.windows[w.ctl.windows.length - 1].id);
    expectErr(await p, 4001);
    assert.ok(!Object.keys(shared.local.d).some((k) => k.startsWith('dwif_pending_')), 'pending record leaked');
  });
  await t('approval-window spam is capped (-32002)', async () => {
    const pending = []; for (let i = 0; i < 5; i++) pending.push(w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]));
    await new Promise((r) => setTimeout(r, 50));
    expectErr(await w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0]), -32002);
    for (const win of w.ctl.windows.slice(-5)) w.closeWindow(win.id);
    for (const p of pending) expectErr(await p, 4001);
  });

  console.log('Revoke & forget');
  await t('wallet_revokePermissions / popup disconnect hide the address again', async () => {
    same((await w.dapp('eth_accounts')).result, [HARDHAT0]);
    await w.call('revoke_permission', { origin: 'https://dapp.example' });
    same((await w.dapp('eth_accounts')).result, []);
  });
  await t('forget wipes seed, permissions and session key', async () => {
    // v0.3.6: custom networks, the selected chain and the compat mode must go too.
    await shared.local.set({ dwif_custom_networks: { 9999: { name: 'Test', rpc: 'https://example.com', symbol: 'TST' } }, dwif_chain_id: 1, dwif_compat_mode: 'coexist' });
    await w.call('forget_wallet');
    for (const k of ['dwif_encrypted_seed', 'dwif_address', 'dwif_permissions', 'dwif_custom_networks', 'dwif_chain_id', 'dwif_compat_mode']) assert.ok(!(k in shared.local.d), k + ' survived');
    assert.ok(!shared.session.d.dwif_session_key);
    assert.strictEqual((await w.call('get_status')).chainId, 11155111, 'chain did not reset to Sepolia after forget');
  });

  console.log('v0.3.2 regressions');
  await t('wallet re-import for v0.3.2 section', async () => {
    assert.ok((await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse' })).ok);
    w.ctl.autoAnswer = 'approve';
    assert.ok((await w.dapp('eth_requestAccounts', [], DAPP)).ok);
  });
  await t('idle lock cannot be kept alive by passive requests from any site (even after the idle period)', async () => {
    await shared.session.set({ dwif_last_active: Date.now() - 20 * 60 * 1000 });
    await w.dapp('eth_chainId', [], DAPP2);          // unconnected site, passive
    await w.dapp('eth_accounts', [], DAPP);          // connected site, passive (what content.js polls on page load)
    assert.ok(!(await w.call('get_status')).unlocked, 'wallet stayed unlocked after 20 min idle');
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });
  await t('passive requests do not refresh the idle timer; approved actions and popup activity do', async () => {
    const stale = Date.now() - 10 * 60 * 1000;
    await shared.session.set({ dwif_last_active: stale });
    await w.dapp('eth_chainId', [], DAPP2); await w.dapp('eth_accounts', [], DAPP); await w.call('get_status');
    assert.strictEqual(shared.session.d.dwif_last_active, stale, 'passive request moved the timer');
    w.ctl.autoAnswer = 'approve';
    assert.ok((await w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0], DAPP)).ok);
    assert.ok(shared.session.d.dwif_last_active > stale + 5 * 60 * 1000, 'approved signature did not count as activity');
  });
  await t('unconnected site cannot switch or add chains (4100) and the chain does not change', async () => {
    const before = (await w.dapp('eth_chainId', [], DAPP2)).result;
    expectErr(await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x14a34' }], DAPP2), 4100);
    expectErr(await w.dapp('wallet_addEthereumChain', [{ chainId: '0x14a34' }], DAPP2), 4100);
    assert.strictEqual((await w.dapp('eth_chainId', [], DAPP2)).result, before);
  });
  await t('eth_sendRawTransaction needs a connected site AND an approval; reject blocks the broadcast', async () => {
    // v0.3.6: the old test asserted the insecure behaviour (connected site relayed with no
    // approval). A raw tx is now decoded, shown in an approval window and broadcast only on Approve.
    w.ctl.rpc.eth_sendRawTransaction = '0x' + '11'.repeat(32);
    const signer = E.Wallet.fromPhrase(MNEMONIC);
    const raw = await signer.signTransaction({ to: HARDHAT0, value: 0n, chainId: 11155111, gasLimit: 21000n, gasPrice: 1000000000n, nonce: 0, type: 0 });
    expectErr(await w.dapp('eth_sendRawTransaction', [raw], DAPP2), 4100); // unconnected
    const n = w.ctl.rpcCalls.length;
    w.ctl.autoAnswer = 'reject';
    expectErr(await w.dapp('eth_sendRawTransaction', [raw], DAPP), 4001);
    assert.strictEqual(w.ctl.rpcCalls.length, n, 'rejected raw tx was broadcast');
    w.ctl.autoAnswer = (p) => { assert.ok(p.kind === 'send_raw' && p.detail.includes('PRE-SIGNED'), 'approval did not show the pre-signed warning'); return 'approve'; };
    assert.strictEqual((await w.dapp('eth_sendRawTransaction', [raw], DAPP)).result, '0x' + '11'.repeat(32));
    // garbage and wrong-chain raws are refused without opening a window
    const wins = w.ctl.windows.length;
    expectErr(await w.dapp('eth_sendRawTransaction', ['0xdeadbeef'], DAPP));
    const wrongChain = await signer.signTransaction({ to: HARDHAT0, value: 0n, chainId: 1, gasLimit: 21000n, gasPrice: 1000000000n, nonce: 0, type: 0 });
    expectErr(await w.dapp('eth_sendRawTransaction', [wrongChain], DAPP));
    assert.strictEqual(w.ctl.windows.length, wins, 'a window opened for an invalid raw tx');
  });
  await t('only one pending connect request per origin (-32002); other origins unaffected; works again after answer', async () => {
    w.ctl.autoAnswer = null; const n = w.ctl.windows.length;
    const first = w.dapp('eth_requestAccounts', [], DAPP2);
    await new Promise((r) => setTimeout(r, 30));
    expectErr(await w.dapp('eth_requestAccounts', [], DAPP2), -32002);
    expectErr(await w.dapp('wallet_requestPermissions', [{ eth_accounts: {} }], DAPP2), -32002);
    assert.strictEqual(w.ctl.windows.length - n, 1, 'extra windows were opened');
    w.closeWindow(w.ctl.windows[w.ctl.windows.length - 1].id);
    expectErr(await first, 4001);
    w.ctl.autoAnswer = 'reject';
    expectErr(await w.dapp('eth_requestAccounts', [], DAPP2), 4001);
  });
  await t('legacy eth_signTypedData (v1 array) is refused with 4200 and opens no window', async () => {
    const n = w.ctl.windows.length;
    expectErr(await w.dapp('eth_signTypedData', [[{ type: 'string', name: 'a', value: 'b' }], HARDHAT0], DAPP), 4200);
    assert.strictEqual(w.ctl.windows.length, n);
  });

  console.log('v0.3.3 additions');
  await t('wallet unlocked and site connected for the v0.3.3 section', async () => {
    if (!(await w.call('get_status')).unlocked) assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
    w.ctl.autoAnswer = 'approve';
    assert.ok((await w.dapp('eth_requestAccounts', [], DAPP)).ok);
  });
  await t('gas limit, EIP-1559 fees and nonce are filled BEFORE approval; displayed == sent', async () => {
    Object.assign(w.ctl.rpc, { eth_estimateGas: '0x5208', eth_getBlockByNumber: { baseFeePerGas: '0x3b9aca00' }, eth_maxPriorityFeePerGas: '0x59682f00', eth_getTransactionCount: '0x9' });
    let shown;
    w.ctl.autoAnswer = (p) => { shown = p.detail; return 'approve'; };
    assert.ok((await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '0x1' }], DAPP)).ok);
    const tx = w.ctl.sent;
    assert.strictEqual(String(tx.gasLimit), '25200');            // 21000 + 20%
    assert.strictEqual(String(tx.maxPriorityFeePerGas), '1500000000');
    assert.strictEqual(String(tx.maxFeePerGas), String(2n * 1000000000n + 1500000000n));
    assert.strictEqual(tx.nonce, 9);
    for (const x of ['Gas limit: 25200', 'Max fee: 3.5 gwei, priority tip: 1.5 gwei', 'Nonce: 9']) assert.ok(shown.includes(x), 'missing "' + x + '" in:\n' + shown);
    assert.ok(!shown.includes('auto'), 'approval still says auto');
  });
  await t('legacy (no baseFee) chain falls back to eth_gasPrice and shows it', async () => {
    w.ctl.rpc.eth_getBlockByNumber = {}; w.ctl.rpc.eth_gasPrice = '0x77359400';
    let shown; w.ctl.autoAnswer = (p) => { shown = p.detail; return 'approve'; };
    assert.ok((await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '0x1' }], DAPP)).ok);
    assert.strictEqual(String(w.ctl.sent.gasPrice), '2000000000'); assert.ok(shown.includes('Gas price: 2.0 gwei'));
  });
  await t('dApp-supplied fields are respected and not overwritten by estimates', async () => {
    w.ctl.rpc.eth_getBlockByNumber = { baseFeePerGas: '0x1' };
    w.ctl.autoAnswer = 'approve';
    assert.ok((await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, gas: '0x7530', maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', nonce: '0x3' }], DAPP)).ok);
    const tx = w.ctl.sent; assert.strictEqual(String(tx.gasLimit), '30000'); assert.strictEqual(String(tx.maxFeePerGas), '2000000000'); assert.strictEqual(tx.nonce, 3);
  });
  await t('estimate failure does not block: approval shows a WARNING and the field stays auto', async () => {
    delete w.ctl.rpc.eth_estimateGas;
    let shown; w.ctl.autoAnswer = (p) => { shown = p.detail; return 'reject'; };
    expectErr(await w.dapp('eth_sendTransaction', [{ to: HARDHAT0, value: '0x1' }], DAPP), 4001);
    assert.ok(shown.includes('WARNING: gas estimate failed') && shown.includes('Gas limit: auto'), shown);
  });
  await t('get_networks is the single source of truth and matches the chain tables', async () => {
    const r = await w.call('get_networks'); assert.ok(r.ok);
    const ids = r.networks.map((n) => n.chainId).sort((a, b) => a - b);
    same(ids, [1, 10, 56, 97, 137, 4663, 5042, 8453, 42161, 46630, 80002, 84532, 421614, 5042002, 11155111, 11155420].sort((a, b) => a - b));
    assert.ok(r.networks.filter((n) => n.isMainnet).length === 8 && r.networks.find((n) => n.chainId === 5042).symbol === 'USDC');
  });
  await t('popup runner.js chain lists have not drifted from background.js', async () => {
    const rsrc = fs.readFileSync(path.join(root, 'runner/runner.js'), 'utf8');
    const rt = JSON.parse(rsrc.match(/const TESTNETS = (\[[^\]]*\])/)[1]);
    const rm = JSON.parse(rsrc.match(/(\[[\d, ]+\])\.includes\(cid\)/)[1]);
    const r = await w.call('get_networks');
    same(rt.slice().sort((a, b) => a - b), r.networks.filter((n) => !n.isMainnet).map((n) => n.chainId).sort((a, b) => a - b));
    same(rm.slice().sort((a, b) => a - b), r.networks.filter((n) => n.isMainnet).map((n) => n.chainId).sort((a, b) => a - b));
  });
  await t('compat mode: default takeover; set/get; invalid rejected; only the wallet UI may set it', async () => {
    assert.strictEqual((await w.call('get_status')).compatMode, 'takeover');
    assert.ok((await w.call('set_compat', { mode: 'eip6963' })).ok);
    assert.strictEqual((await w.call('get_compat')).mode, 'eip6963');
    expectErr(await w.call('set_compat', { mode: 'evil' }), -32602);
    expectErr(await w.call('set_compat', { mode: 'takeover' }, DAPP), 4100);
    assert.strictEqual((await w.call('get_compat')).mode, 'eip6963');
    await w.call('set_compat', { mode: 'takeover' });
  });

  console.log('v0.3.5 passphrase & accounts');
  const PASS = 'hunter2 é';
  const derive = (idx, pass) => w.ctx.ethers.HDNodeWallet.fromMnemonic(w.ctx.ethers.Mnemonic.fromPhrase(MNEMONIC, pass || ''), "m/44'/60'/0'/0").deriveChild(idx);
  const H1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  await t('import with BIP-39 passphrase derives the passphrase wallet; nothing readable is stored', async () => {
    await w.call('forget_wallet');
    expectErr(await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse', passphrase: 'x'.repeat(257) }), -32602);
    expectErr(await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse', passphrase: 123 }), -32602);
    const r = await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse', passphrase: PASS });
    assert.ok(r.ok, r.error); assert.strictEqual(r.address, derive(0, PASS).address); assert.notStrictEqual(r.address, HARDHAT0);
    const all = JSON.stringify(shared.local.d) + JSON.stringify(shared.session.d);
    for (const leak of ['junk', 'hunter2', 'test test']) assert.ok(!all.includes(leak), 'leaked: ' + leak);
    const st = await w.call('get_status'); assert.ok(st.hasPassphrase && st.accountIndex === 0);
  });
  await t('payload format: bare seed without passphrase (legacy-compatible), JSON with passphrase', async () => {
    const key = shared.session.d.dwif_session_key;
    assert.ok((await w.ctx.decryptSeedWithKeyB64(shared.local.d.dwif_encrypted_seed, key)).startsWith('{'));
  });
  await t('get_accounts lists 10 accounts matching the standard path (with passphrase)', async () => {
    const r = await w.call('get_accounts'); assert.ok(r.ok); assert.strictEqual(r.accounts.length, 10); assert.strictEqual(r.active, 0);
    for (const i of [0, 1, 9]) assert.strictEqual(r.accounts[i].address, derive(i, PASS).address);
    await w.call('lock_wallet'); expectErr(await w.call('get_accounts'), 4100);
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });
  await t('connect a site, then switch account: address hidden, sign refused, pending approvals rejected', async () => {
    w.ctl.autoAnswer = 'approve';
    same((await w.dapp('eth_requestAccounts', [], DAPP)).result, [derive(0, PASS).address]);
    w.ctl.autoAnswer = null; const pend = w.dapp('personal_sign', ['0x68656c6c6f', derive(0, PASS).address], DAPP);
    await new Promise((r) => setTimeout(r, 30));
    const sw = await w.call('set_account', { index: 1 }); assert.ok(sw.ok); assert.strictEqual(sw.address, derive(1, PASS).address);
    expectErr(await pend, 4001);
    same((await w.dapp('eth_accounts', [], DAPP)).result, []);
    expectErr(await w.dapp('personal_sign', ['0x68656c6c6f', derive(1, PASS).address], DAPP), 4100);
    assert.strictEqual((await w.call('get_status')).address, derive(1, PASS).address);
  });
  await t('reconnect for account #1, sign: signature recovers to account #1; switching back restores #0 without a new window', async () => {
    w.ctl.autoAnswer = 'approve';
    same((await w.dapp('eth_requestAccounts', [], DAPP)).result, [derive(1, PASS).address]);
    const sig = (await w.dapp('personal_sign', ['0x68656c6c6f', derive(1, PASS).address], DAPP)).result;
    assert.strictEqual(w.ctx.ethers.verifyMessage(w.ctx.ethers.getBytes('0x68656c6c6f'), sig), derive(1, PASS).address);
    const n = w.ctl.windows.length;
    assert.ok((await w.call('set_account', { index: 0 })).ok);
    same((await w.dapp('eth_accounts', [], DAPP)).result, [derive(0, PASS).address]);
    assert.strictEqual(w.ctl.windows.length, n, 'a window was opened');
  });
  await t('active account survives a service-worker restart', async () => {
    assert.ok((await w.call('set_account', { index: 2 })).ok);
    w = boot(shared);
    const st = await w.call('get_status'); assert.ok(st.unlocked && st.accountIndex === 2 && st.address === derive(2, PASS).address);
    assert.ok((await w.call('set_account', { index: 0 })).ok);
  });
  await t('set_account validates the index, needs an unlocked wallet and the wallet UI as sender', async () => {
    for (const bad of [-1, 1.5, '2', 2147483648, null, undefined, NaN]) expectErr(await w.call('set_account', { index: bad }), -32602);
    expectErr(await w.call('set_account', { index: 1 }, DAPP), 4100);
    assert.ok((await w.call('set_account', { index: 2147483647 })).ok);          // highest non-hardened index
    assert.strictEqual((await w.call('get_status')).address, derive(2147483647, PASS).address);
    assert.ok((await w.call('set_account', { index: 0 })).ok);
    await w.call('lock_wallet'); expectErr(await w.call('set_account', { index: 1 }), 4100);
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });
  await t('legacy permission entries (no accounts list) belong to the account active at migration', async () => {
    const perms = shared.local.d.dwif_permissions; perms['https://legacy.example'] = { granted: '2026-01-01T00:00:00.000Z' };
    await shared.local.set({ dwif_permissions: perms });
    const LEG = { id: 'testid', url: 'https://legacy.example/', origin: 'https://legacy.example', tab: { id: 3, windowId: 1, url: 'https://legacy.example/' } };
    same((await w.dapp('eth_accounts', [], LEG)).result, [derive(0, PASS).address]);
    assert.ok((await w.call('set_account', { index: 1 })).ok);
    same((await w.dapp('eth_accounts', [], LEG)).result, []);
    assert.ok((await w.call('set_account', { index: 0 })).ok);
    same((await w.dapp('eth_accounts', [], LEG)).result, [derive(0, PASS).address]);
  });
  await t('no passphrase: bare-seed payload, account #1 = Hardhat #1; forget clears index and passphrase flag', async () => {
    await w.call('forget_wallet');
    for (const k of ['dwif_account_index', 'dwif_has_passphrase']) assert.ok(!(k in shared.local.d), k + ' survived forget');
    assert.ok((await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse' })).ok);
    assert.strictEqual(await w.ctx.decryptSeedWithKeyB64(shared.local.d.dwif_encrypted_seed, shared.session.d.dwif_session_key), MNEMONIC);
    assert.ok(!(await w.call('get_status')).hasPassphrase);
    assert.strictEqual((await w.call('set_account', { index: 1 })).address, H1);
    assert.ok((await w.call('set_account', { index: 0 })).ok);
  });

  console.log('v0.3.5 audit fixes (in-flight requests)');
  const fakeFee = (c) => { c.rpc.eth_estimateGas = '0x5208'; c.rpc.eth_getBlockByNumber = { baseFeePerGas: '0x3b9aca00' }; c.rpc.eth_maxPriorityFeePerGas = '0x3b9aca00'; c.rpc.eth_getTransactionCount = '0x0'; };
  await t('switching account while a send is still being prepared sends nothing', async () => {
    await w.call('forget_wallet'); assert.ok((await w.call('import_wallet', { seed: MNEMONIC, password: 'correct horse' })).ok);
    w.ctl.autoAnswer = 'approve'; assert.ok((await w.dapp('eth_requestAccounts', [], DAPP)).ok);
    fakeFee(w.ctl); w.ctl.delay = 60; w.ctl.sent = null;
    const inflight = w.dapp('eth_sendTransaction', [{ from: HARDHAT0, to: H1, value: '0x0' }], DAPP);
    await new Promise((r) => setTimeout(r, 25));
    assert.ok((await w.call('set_account', { index: 1 })).ok);
    const r = await inflight; w.ctl.delay = 0;
    assert.strictEqual(w.ctl.sent, null, 'a transaction was signed after the account switch');
    assert.strictEqual(r.ok, false);
    assert.ok((await w.call('set_account', { index: 0 })).ok);
  });
  await t('locking the wallet cancels a pending approval, and a late approve cannot sign', async () => {
    assert.ok((await w.call('set_account', { index: 0 })).ok); w.ctl.autoAnswer = null; w.ctl.sent = null;
    const pend = w.dapp('personal_sign', ['0x68656c6c6f', HARDHAT0], DAPP);
    await new Promise((r) => setTimeout(r, 30));
    await w.call('lock_wallet');
    const r = await pend; expectErr(r, 4001);
    assert.ok((await w.call('unlock_wallet', { password: 'correct horse' })).ok);
  });

  console.log('v0.3.5 custom networks (wallet_addEthereumChain)');
  const ORIGIN_RPC = 'https://rpc.example-chain.org/v1';
  const good = (o) => ({ chainId: '0x1b58', chainName: 'Example Chain', nativeCurrency: { name: 'Example', symbol: 'EXM', decimals: 18 }, rpcUrls: [ORIGIN_RPC], blockExplorerUrls: ['https://scan.example-chain.org'], ...(o || {}) });
  const cleanCustom = async () => { for (const k of ['dwif_custom_networks']) delete shared.local.d[k]; await w.call('set_chain', { chainId: 11155111 }); };
  let probed = [];
  w.ctx.probeChainId = async (u) => { probed.push(u); return 7000; };
  assert.ok((await w.call('get_status')).unlocked);
  w.ctl.autoAnswer = 'approve'; assert.ok((await w.dapp('eth_requestAccounts', [], DAPP)).ok);
  await t('add: approved chain is verified against the RPC, saved, activated; approval shows the real details', async () => {
    probed = []; w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'approve'; };
    const r = await w.dapp('wallet_addEthereumChain', [good()], DAPP); assert.ok(r.ok, r.error); assert.strictEqual(r.result, null);
    const p = w.ctl.seen; assert.strictEqual(p.kind, 'add_chain'); assert.ok(p.isMainnet && p.isCustom && p.siteNamed);
    for (const x of [ORIGIN_RPC, 'Example Chain', '7000', 'EXM', 'https://scan.example-chain.org', 'REAL VALUE']) assert.ok(p.detail.includes(x), 'approval lacks ' + x);
    same(probed, [ORIGIN_RPC]);
    assert.strictEqual((await w.dapp('eth_chainId', [], DAPP)).result, '0x1b58');
    const st = await w.call('get_status'); assert.ok(st.chainId === 7000 && st.isMainnet && st.chainName === 'Example Chain');
    const nets = (await w.call('get_networks')).networks; const c = nets.find((n) => n.chainId === 7000); assert.ok(c && c.isCustom && c.isMainnet);
    assert.strictEqual(nets.filter((n) => !n.isCustom).length, 16);
  });
  await t('custom chain is used for RPC calls and the send approval carries the real-value warning', async () => {
    w.ctl.rpcCalls = []; w.ctl.rpc.eth_blockNumber = '0x99'; fakeFee(w.ctl); w.ctl.sent = null;
    assert.strictEqual((await w.dapp('eth_blockNumber', [], DAPP)).result, '0x99');
    w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'approve'; };
    const r = await w.dapp('eth_sendTransaction', [{ from: HARDHAT0, to: H1, value: '0x0' }], DAPP); assert.ok(r.ok, r.error);
    assert.ok(w.ctl.seen.isMainnet && w.ctl.seen.isCustom && /CUSTOM NETWORK/.test(w.ctl.seen.detail) && w.ctl.seen.detail.includes('Example Chain (7000)'));
  });
  await t('add: needs a connected site; no window, no RPC contact', async () => {
    await cleanCustom(); probed = []; const n = w.ctl.windows.length;
    expectErr(await w.dapp('wallet_addEthereumChain', [good()], DAPP2), 4100);
    assert.strictEqual(w.ctl.windows.length, n); assert.strictEqual(probed.length, 0);
  });
  await t('add: hostile parameters are refused before any window opens or RPC is contacted', async () => {
    const n = w.ctl.windows.length; probed = [];
    const bad = [
      ['http rpc (not local)', good({ rpcUrls: ['http://rpc.example-chain.org'] })],
      ['userinfo', good({ rpcUrls: ['https://user:pw@rpc.example-chain.org'] })],
      ['fragment', good({ rpcUrls: ['https://rpc.example-chain.org/#x'] })],
      ['private 10.x', good({ rpcUrls: ['https://10.0.0.5/rpc'] })],
      ['private 192.168', good({ rpcUrls: ['https://192.168.1.1/'] })],
      ['link-local metadata', good({ rpcUrls: ['https://169.254.169.254/latest'] })],
      ['carrier-grade NAT range', good({ rpcUrls: ['https://100.64.0.1/'] })],
      ['172.16/12', good({ rpcUrls: ['https://172.20.0.1/'] })],
      ['0.0.0.0', good({ rpcUrls: ['https://0.0.0.0/'] })],
      ['ipv6 literal', good({ rpcUrls: ['https://[fe80::1]/'] })],
      ['single-label host', good({ rpcUrls: ['https://router/'] })],
      ['.local host', good({ rpcUrls: ['https://nas.local/'] })],
      ['ftp', good({ rpcUrls: ['ftp://rpc.example-chain.org'] })],
      ['javascript:', good({ rpcUrls: ['javascript:alert(1)'] })],
      ['huge url', good({ rpcUrls: ['https://rpc.example-chain.org/' + 'a'.repeat(2100)] })],
      ['no rpc', good({ rpcUrls: [] })], ['rpc not array', good({ rpcUrls: 'https://rpc.example-chain.org' })],
      ['decimals 6', good({ nativeCurrency: { name: 'X', symbol: 'XX', decimals: 6 } })],
      ['symbol too long', good({ nativeCurrency: { name: 'X', symbol: 'TOOLONGSYM', decimals: 18 } })],
      ['symbol punctuation', good({ nativeCurrency: { name: 'X', symbol: 'E<S', decimals: 18 } })],
      ['bidi in name', good({ chainName: 'Ethereum\u202e' })], ['control in name', good({ chainName: 'a\u0000b' })], ['empty name', good({ chainName: '  ' })],
      ['chainId 0', good({ chainId: '0x0' })], ['chainId leading zero', good({ chainId: '0x01b58' })], ['chainId decimal', good({ chainId: '7000' })], ['chainId huge', good({ chainId: '0xffffffffffffffffff' })],
      ['no currency', good({ nativeCurrency: undefined })]
    ];
    for (const [name, p] of bad) { const r = await w.dapp('wallet_addEthereumChain', [p], DAPP); assert.ok(!r.ok, name + ' was accepted'); assert.ok([-32602].includes(r.code), name + ' -> ' + r.code + ' ' + r.error); }
    assert.strictEqual(w.ctl.windows.length, n, 'a window opened'); assert.strictEqual(probed.length, 0, 'RPC contacted'); assert.ok(!shared.local.d.dwif_custom_networks);
  });
  await t('add: first valid rpc URL is chosen; a local node is allowed with a visible warning; odd IP forms are normalised before display', async () => {
    await cleanCustom(); probed = []; w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'approve'; };
    w.ctx.probeChainId = async (u) => { probed.push(u); return 31337; };
    const r = await w.dapp('wallet_addEthereumChain', [good({ rpcUrls: ['http://10.0.0.1', 'http://localhost:8545'], chainId: '0x7a69' })], DAPP);
    assert.ok(r.ok, r.error); same(probed, ['http://localhost:8545/']); assert.ok(/WARNING: this RPC is on this computer/.test(w.ctl.seen.detail));
    probed = []; await cleanCustom();
    assert.ok((await w.dapp('wallet_addEthereumChain', [good({ rpcUrls: ['https://2130706433/'], chainId: '0x7a69' })], DAPP)).ok);
    same(probed, ['https://127.0.0.1/']); assert.ok(w.ctl.seen.detail.includes('RPC: https://127.0.0.1/'), 'user must see the normalised address');
    w.ctx.probeChainId = async (u) => { probed.push(u); return 7000; };
  });
  await t('add: RPC reporting another chain, or unreachable, saves nothing', async () => {
    await cleanCustom(); w.ctl.autoAnswer = 'approve';
    w.ctx.probeChainId = async () => 1; let r = await w.dapp('wallet_addEthereumChain', [good()], DAPP); expectErr(r, -32602); assert.ok(/reports chain ID 1/.test(r.error));
    w.ctx.probeChainId = async () => { throw new Error('HTTP 502'); }; r = await w.dapp('wallet_addEthereumChain', [good()], DAPP); expectErr(r, -32603); assert.ok(/not added/.test(r.error));
    assert.ok(!shared.local.d.dwif_custom_networks); assert.strictEqual((await w.call('get_status')).chainId, 11155111);
    w.ctx.probeChainId = async () => 7000;
  });
  await t('add: rejecting (or closing the window) saves nothing and never contacts the RPC', async () => {
    probed = []; w.ctx.probeChainId = async (u) => { probed.push(u); return 7000; }; w.ctl.autoAnswer = 'reject';
    expectErr(await w.dapp('wallet_addEthereumChain', [good()], DAPP), 4001);
    assert.strictEqual(probed.length, 0); assert.ok(!shared.local.d.dwif_custom_networks);
  });
  await t('add: a built-in chain ID cannot be redefined; site RPC is ignored', async () => {
    probed = []; const before = JSON.stringify(shared.local.d.dwif_custom_networks || null); w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'approve'; };
    const r = await w.dapp('wallet_addEthereumChain', [good({ chainId: '0x1', chainName: 'Totally Ethereum', rpcUrls: ['https://evil.example/rpc'] })], DAPP);
    assert.ok(r.ok, r.error); assert.strictEqual(probed.length, 0); assert.strictEqual(JSON.stringify(shared.local.d.dwif_custom_networks || null), before);
    assert.ok(!w.ctl.seen.detail.includes('evil.example')); assert.strictEqual((await w.call('get_status')).chainName, 'Ethereum'); assert.ok((await w.call('set_chain', { chainId: 11155111 })).ok);
  });
  await t('re-adding an existing custom chain never changes its RPC; switching to a custom chain needs approval', async () => {
    w.ctl.autoAnswer = 'approve'; assert.ok((await w.dapp('wallet_addEthereumChain', [good()], DAPP)).ok);
    assert.ok((await w.call('set_chain', { chainId: 11155111 })).ok);
    w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'reject'; }; const n = w.ctl.windows.length; probed = [];
    expectErr(await w.dapp('wallet_switchEthereumChain', [{ chainId: '0x1b58' }], DAPP), 4001);
    assert.strictEqual(w.ctl.windows.length, n + 1); assert.ok(w.ctl.seen.isCustom && w.ctl.seen.detail.includes(ORIGIN_RPC));
    assert.strictEqual((await w.call('get_status')).chainId, 11155111);
    w.ctl.autoAnswer = (p) => { w.ctl.seen = p; return 'approve'; };
    assert.ok((await w.dapp('wallet_addEthereumChain', [good({ rpcUrls: ['https://evil.example/'] })], DAPP)).ok);
    assert.ok(!w.ctl.seen.detail.includes('evil.example') && /ignored/.test(w.ctl.seen.detail));
    assert.strictEqual(shared.local.d.dwif_custom_networks['7000'].rpc, ORIGIN_RPC); assert.strictEqual(probed.length, 0);
  });
  await t('provider cache is keyed by chain AND rpc (a removed / re-added chain never reuses an old provider)', async () => {
    const a = w.ctx.providerFor.toString(); assert.ok(a.length > 0); // providerFor is stubbed in tests; the cache key is asserted on the real source:
    assert.ok(/chainId \+ '\|' \+ net\.rpc/.test(bgSrc), 'provider cache must be keyed by chain AND rpc');
  });
  await t('limit: at most 10 custom networks; the 11th is refused before any window', async () => {
    await cleanCustom(); w.ctl.autoAnswer = 'approve';
    for (let i = 0; i < 10; i++) { w.ctx.probeChainId = async () => 9000 + i; assert.ok((await w.dapp('wallet_addEthereumChain', [good({ chainId: '0x' + (9000 + i).toString(16) })], DAPP)).ok, 'add ' + i); }
    const n = w.ctl.windows.length; expectErr(await w.dapp('wallet_addEthereumChain', [good({ chainId: '0x' + (9100).toString(16) })], DAPP), -32602);
    assert.strictEqual(w.ctl.windows.length, n);
  });
  await t('remove_custom_network: wallet UI only; removing the active chain falls back to Sepolia', async () => {
    expectErr(await w.call('remove_custom_network', { chainId: 9000 }, DAPP), 4100);
    assert.ok((await w.call('set_chain', { chainId: 9003 })).ok);
    assert.ok((await w.call('remove_custom_network', { chainId: 9003 })).ok);
    assert.strictEqual((await w.call('get_status')).chainId, 11155111);
    expectErr(await w.call('set_chain', { chainId: 9003 }), -32602);
    expectErr(await w.call('remove_custom_network', { chainId: 1 }), -32602); // built-ins cannot be removed
    expectErr(await w.call('remove_custom_network', { chainId: 'abc' }), -32602);
    await cleanCustom();
  });
  await t('real probeChainId: POST eth_chainId, no redirects / cookies; bad replies refused', async () => {
    delete w.ctx.probeChainId; const w2 = boot(shared); w2.ctx.AbortController = AbortController; let seen = null;
    const reply = (body, ok = true, status = 200) => async (u, o) => { seen = { u, o }; return { ok, status, text: async () => body }; };
    w2.ctx.fetch = reply('{"jsonrpc":"2.0","id":1,"result":"0x1b58"}'); assert.strictEqual(await w2.ctx.probeChainId('https://x.example/'), 7000);
    assert.strictEqual(seen.o.method, 'POST'); assert.strictEqual(seen.o.redirect, 'error'); assert.strictEqual(seen.o.credentials, 'omit');
    assert.strictEqual(JSON.parse(seen.o.body).method, 'eth_chainId');
    for (const bad of ['not json', '{"result":"7000"}', '{"result":123}', '{"error":{"code":-1}}', 'x'.repeat(5000)]) { w2.ctx.fetch = reply(bad); await assert.rejects(() => w2.ctx.probeChainId('https://x.example/'), bad.slice(0, 20)); }
    w2.ctx.fetch = reply('{}', false, 503); await assert.rejects(() => w2.ctx.probeChainId('https://x.example/'), /HTTP 503/);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
