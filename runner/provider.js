// GhostBird injected multichain provider v0.6.1 (mainnet + testnet; run.mjs injects window.__ghostbirdCfg): EVM (EIP-1193 + EIP-6963) and Solana (Phantom-style + wallet-standard).
// Runs inside the page. No keys here: every request goes to window.__ghostbirdRpc (Node-side signer).
(function () {
  if (window.__ghostbirdInjected) return; window.__ghostbirdInjected = true;
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  const unb64 = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const call = async (method, params) => {
    const r = await window.__ghostbirdRpc(JSON.stringify({ method, params: params || [], origin: location.origin }));
    const res = typeof r === 'string' ? JSON.parse(r) : r;
    if (res.error) { const e = new Error(res.error.message); e.code = res.error.code; throw e; }
    return res.result;
  };
  const mkEmitter = () => { const L = {}; return { L, emit: (e, d) => (L[e] || []).slice().forEach(f => { try { f(d); } catch (_) {} }),
    on(e, f) { (L[e] = L[e] || []).push(f); }, off(e, f) { L[e] = (L[e] || []).filter(x => x !== f); } }; };
  const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';

  // ---------------- EVM ----------------
  const ev = mkEmitter();
  const eth = {
    isGhostBird: true, isMetaMask: true, chainId: null, selectedAddress: null, networkVersion: null,
    async request({ method, params }) {
      const result = await call(method, params);
      if (method === 'eth_chainId') { if (eth.chainId !== result) { eth.chainId = result; ev.emit('chainChanged', result); } }
      else if (method === 'wallet_switchEthereumChain') { eth.chainId = null; const c = await eth.request({ method: 'eth_chainId' }); ev.emit('chainChanged', c); }
      else if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        eth.selectedAddress = result[0] || null; if (method === 'eth_requestAccounts') ev.emit('accountsChanged', result);
      }
      return result;
    },
    enable() { return eth.request({ method: 'eth_requestAccounts' }); },
    on(e, f) { ev.on(e, f); return eth; }, removeListener(e, f) { ev.off(e, f); return eth; }, off(e, f) { ev.off(e, f); return eth; },
    isConnected() { return true; },
  };
  window.ethereum = eth;
  const info = { uuid: 'b0a7f3de-6d3c-4c2a-9a0e-0000ghostbird', name: 'GhostBird', icon: ICON, rdns: 'app.nfsw.ghostbird' };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider: eth }) }));
  window.addEventListener('eip6963:requestProvider', announce); announce();

  // ---------------- Solana ----------------
  const se = mkEmitter(), wsEv = mkEmitter();
  class PK { constructor(a, b) { this._a = a; this._b = b; } toBase58() { return this._a; } toString() { return this._a; } toJSON() { return this._a; }
    toBytes() { return this._b; } toBuffer() { return this._b; } equals(o) { return !!o && String(o) === this._a; } }
  const sol = { pk: null };
  const CFG = window.__ghostbirdCfg || {}; const TESTONLY = CFG.mode === 'testnet';
  const CHAINS = TESTONLY ? ['solana:devnet', 'solana:testnet'] : ['solana:mainnet', 'solana:devnet', 'solana:testnet'];
  const ser = tx => tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  const rebuild = (tx, bytes) => { const C = tx.constructor; return C && C.from ? C.from(bytes) : C && C.deserialize ? C.deserialize(bytes) : bytes; };
  const connect = async () => {
    const r = await call('sol_connect'); sol.pk = new PK(r.address, unb64(r.publicKey));
    phantom.publicKey = sol.pk; phantom.isConnected = true; se.emit('connect', sol.pk); wsEv.emit('change', { accounts: wallet.accounts }); return sol.pk;
  };
  const phantom = {
    isPhantom: true, isGhostBird: true, publicKey: null, isConnected: false,
    async connect() { return { publicKey: await connect() }; },
    async disconnect() { sol.pk = null; phantom.publicKey = null; phantom.isConnected = false; se.emit('disconnect'); wsEv.emit('change', { accounts: [] }); },
    async signMessage(msg) { const r = await call('sol_signMessage', [b64(msg)]); return { signature: unb64(r), publicKey: sol.pk }; },
    async signTransaction(tx) { return rebuild(tx, unb64(await call('sol_signTransaction', [b64(ser(tx))]))); },
    async signAllTransactions(txs) { const out = []; for (const t of txs) out.push(await phantom.signTransaction(t)); return out; },
    async signAndSendTransaction(tx) { const r = await call('sol_signAndSendTransaction', [b64(ser(tx))]); return { signature: r.sig58 }; },
    on(e, f) { se.on(e, f); return phantom; }, off(e, f) { se.off(e, f); return phantom; }, removeListener(e, f) { se.off(e, f); return phantom; },
  };
  const FEATURES = ['standard:connect', 'standard:events', 'solana:signMessage', 'solana:signTransaction', 'solana:signAndSendTransaction'];
  const wallet = {
    version: '1.0.0', name: 'GhostBird', icon: ICON, chains: CHAINS,
    get accounts() { return sol.pk ? [{ address: sol.pk._a, publicKey: sol.pk._b, chains: CHAINS, features: FEATURES.slice(2), label: 'GhostBird' }] : []; },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { await connect(); return { accounts: wallet.accounts }; } },
      'standard:disconnect': { version: '1.0.0', disconnect: () => phantom.disconnect() },
      'standard:events': { version: '1.0.0', on: (e, f) => { wsEv.on(e, f); return () => wsEv.off(e, f); } },
      'solana:signMessage': { version: '1.0.0', signMessage: (...inputs) => Promise.all(inputs.map(async i => ({ signedMessage: i.message, signature: unb64(await call('sol_signMessage', [b64(i.message)])) }))) },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signTransaction: (...inputs) => Promise.all(inputs.map(async i => ({ signedTransaction: unb64(await call('sol_signTransaction', [b64(i.transaction), i.chain])) }))) },
      'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signAndSendTransaction: (...inputs) => Promise.all(inputs.map(async i => ({ signature: unb64((await call('sol_signAndSendTransaction', [b64(i.transaction), i.chain])).sigB64) }))) },
    },
  };
  window.solana = phantom; window.phantom = { solana: phantom };
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(wallet) })); } catch (_) {}
  window.addEventListener('wallet-standard:app-ready', e => { try { e.detail.register(wallet); } catch (_) {} });

  // ---------------- SUI (wallet-standard) ----------------
  const suiEv = mkEmitter(), sui = { addr: null, pkb: null };
  const SUI_CHAINS = TESTONLY ? ['sui:testnet', 'sui:devnet'] : ['sui:mainnet', 'sui:testnet', 'sui:devnet'], SUI_FEATS = ['sui:signPersonalMessage', 'sui:signTransaction', 'sui:signAndExecuteTransaction'];
  const suiAcc = () => sui.addr ? [{ address: sui.addr, publicKey: sui.pkb, chains: SUI_CHAINS, features: SUI_FEATS, label: 'GhostBird' }] : [];
  const suiConnect = async () => { const r = await call('sui_connect'); sui.addr = r.address; sui.pkb = unb64(r.publicKey); suiEv.emit('change', { accounts: suiAcc() }); return suiAcc(); };
  const txJson = async t => typeof t === 'string' ? t : (t && t.toJSON ? await t.toJSON() : JSON.stringify(t));
  const suiWallet = {
    version: '1.0.0', name: 'GhostBird (Sui)', icon: ICON, chains: SUI_CHAINS, get accounts() { return suiAcc(); },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: await suiConnect() }) },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { sui.addr = null; suiEv.emit('change', { accounts: [] }); } },
      'standard:events': { version: '1.0.0', on: (e, f) => { suiEv.on(e, f); return () => suiEv.off(e, f); } },
      'sui:signPersonalMessage': { version: '1.1.0', signPersonalMessage: i => call('sui_signPersonalMessage', [b64(i.message)]) },
      'sui:signTransaction': { version: '2.0.0', signTransaction: async i => call('sui_signTransaction', [await txJson(i.transaction), i.chain]) },
      'sui:signAndExecuteTransaction': { version: '2.0.0', signAndExecuteTransaction: async i => call('sui_signAndExecute', [await txJson(i.transaction), i.chain]) },
    },
  };
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(suiWallet) })); } catch (_) {}
  window.addEventListener('wallet-standard:app-ready', e => { try { e.detail.register(suiWallet); } catch (_) {} });

  // ---------------- TRON (TronLink-style shim; signing + address only) ----------------
  const TRON_HOST = CFG.tronHost || (TESTONLY ? 'https://nile.trongrid.io' : 'https://api.trongrid.io');
  const tw = { ready: false, defaultAddress: { base58: false, hex: false }, fullNode: { host: TRON_HOST }, solidityNode: { host: TRON_HOST }, eventServer: { host: TRON_HOST },
    isGhostBird: true, address: { toHex: a => a, fromHex: a => a },
    trx: { sign: async t => call('tron_sign', [JSON.stringify(t)]), signTransaction: async t => call('tron_sign', [JSON.stringify(t)]),
      signMessageV2: async m => call('tron_signMessage', [m]), signMessage: async m => call('tron_signMessage', [m]) } };
  const tl = { ready: false, isGhostBird: true, tronWeb: tw,
    async request({ method }) {
      if (method === 'tron_requestAccounts' || method === 'eth_requestAccounts') {
        const a = await call('tron_connect'); tw.defaultAddress = { base58: a.base58, hex: a.hex }; tw.ready = tl.ready = true;
        window.postMessage({ message: { action: 'setAccount', data: { address: a.base58 } }, isTronLink: true }, '*'); return { code: 200, message: 'ok' };
      }
      return { code: 4001, message: 'unsupported tron method' };
    } };
  window.tronWeb = tw; window.tronLink = tl;

  // ---------------- TON (TON Connect injected bridge; mainnet + testnet) ----------------
  const tonKey = window.__ghostbirdTonKey || 'ghostbird'; const tonSubs = []; let tonEvId = 0, tonOn = false, tonLast = null;
  const tonEmit = ev => tonSubs.slice().forEach(f => { try { f(ev); } catch (_) {} });
  const tonconnect = {
    deviceInfo: { platform: 'browser', appName: tonKey, appVersion: '0.6.1', maxProtocolVersion: 2, features: [{ name: 'SendTransaction', maxMessages: 4 }] },
    walletInfo: { name: 'GhostBird', image: ICON, about_url: 'https://claude.ai' }, protocolVersion: 2, isWalletBrowser: false,
    async connect(_pv, message) {
      const payload = await call('ton_connect', [JSON.stringify(message || {})]); tonOn = true; tonLast = { event: 'connect', id: ++tonEvId, payload };
      tonEmit(tonLast); return tonLast;
    },
    async restoreConnection() { return tonOn && tonLast ? tonLast : { event: 'connect_error', id: ++tonEvId, payload: { code: 100, message: 'not connected' } }; },
    async send(req) { const r = await call('ton_send', [JSON.stringify(req)]); if (req.method === 'disconnect') { tonOn = false; tonEmit({ event: 'disconnect', id: ++tonEvId, payload: {} }); } return r; },
    listen(cb) { tonSubs.push(cb); return () => { const i = tonSubs.indexOf(cb); if (i >= 0) tonSubs.splice(i, 1); }; },
  };
  window[tonKey] = window[tonKey] || {}; window[tonKey].tonconnect = tonconnect;

  // ---------------- NEAR (window.ghostbird.near; NEP-413 + raw tx signing) ----------------
  const nearState = { id: null };
  window.ghostbird = window.ghostbird || {};
  window.ghostbird.near = { network: CFG.nearNetwork || (TESTONLY ? 'testnet' : 'mainnet'), isGhostBird: true,
    async signIn() { const r = await call('near_connect'); nearState.id = r.accountId; return [{ accountId: r.accountId, publicKey: r.publicKey }]; },
    async getAccounts() { return nearState.id ? [{ accountId: nearState.id }] : []; },
    async signOut() { nearState.id = null; },
    async signMessage({ message, recipient, nonce, callbackUrl }) { return call('near_signMessage', [{ message, recipient, nonce: b64(nonce), callbackUrl }]); },
    async signTransaction(borshBytes) { return call('near_signTransaction', [b64(borshBytes)]); } };
})();
