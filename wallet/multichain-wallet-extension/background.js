// Background service worker — dwif.muse Wallet v0.3.6.
// Testnet-first: the default network is Sepolia (11155111). Mainnet is an
// explicit opt-in, and every mainnet switch / sign / send shows a prominent
// "MAINNET — REAL VALUE" warning in the approval window and requires an
// explicit Approve. Signing and sending are NEVER auto-approved.
// Security model:
//  - The seed phrase is NEVER in this file, NEVER logged, NEVER sent anywhere.
//  - It is stored only as AES-GCM ciphertext in chrome.storage.local, keyed by
//    PBKDF2(password, random salt, 600000 iterations, SHA-256). Older v0.3.0
//    blobs (210000 iterations) are still readable and are upgraded on unlock.
//  - While unlocked, only the derived AES key is kept in chrome.storage.session
//    (memory only, never written to disk, cleared when the browser closes), so
//    the wallet survives MV3 service-worker restarts without keeping the
//    plaintext seed anywhere but this worker's memory. Lock / Forget / idle
//    auto-lock (15 min without a dApp request) clears it.
//  - Sites only see your address after you approve a connection; the approval is
//    remembered per site origin and can be revoked in the popup. Every sign /
//    send / typed-data request still opens its own approval window.
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
importScripts('./vendor/ethers.umd.min.js');

const VERSION = '0.3.6';
const EXPECTED_EVM = '0xE3da2F9545d560873646E6C5CbD9f2cb9a5863D1';
const KDF_ITER_NEW = 600000;
const KDF_ITER_LEGACY = 210000;
const IDLE_MS = 15 * 60 * 1000;
const MAX_PENDING = 5;
const APPROVAL_TTL_MS = 5 * 60 * 1000;
const RPC_TIMEOUT_MS = 20000;
const COMPAT_MODES = ['takeover', 'coexist', 'eip6963'];
const COMPAT_DEFAULT = 'takeover';
const CUSTOM_KEY = 'dwif_custom_networks';
const MAX_CUSTOM = 10;
const PROBE_TIMEOUT_MS = 10000;

const TESTNETS = {
  11155111: { name: 'Sepolia', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', symbol: 'ETH', explorer: 'https://sepolia.etherscan.io' },
  84532: { name: 'Base Sepolia', rpc: 'https://sepolia.base.org', symbol: 'ETH', explorer: 'https://sepolia.basescan.org' },
  421614: { name: 'Arbitrum Sepolia', rpc: 'https://sepolia-rollup.arbitrum.io/rpc', symbol: 'ETH', explorer: 'https://sepolia.arbiscan.io' },
  11155420: { name: 'Optimism Sepolia', rpc: 'https://sepolia.optimism.io', symbol: 'ETH', explorer: 'https://sepolia-optimism.etherscan.io' },
  80002: { name: 'Polygon Amoy', rpc: 'https://rpc-amoy.polygon.technology', symbol: 'POL', explorer: 'https://amoy.polygonscan.com' },
  97: { name: 'BNB Testnet', rpc: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', symbol: 'BNB', explorer: 'https://testnet.bscscan.com' },
  5042002: { name: 'Arc Testnet', rpc: 'https://rpc.testnet.arc.io', symbol: 'USDC', explorer: 'https://explorer.testnet.arc.io' },
  46630: { name: 'Robinhood Testnet', rpc: 'https://rpc.testnet.chain.robinhood.com', symbol: 'ETH', explorer: 'https://explorer.testnet.chain.robinhood.com' }
};
const MAINNETS = {
  1: { name: 'Ethereum', rpc: 'https://ethereum-rpc.publicnode.com', symbol: 'ETH', explorer: 'https://etherscan.io', isMainnet: true },
  8453: { name: 'Base', rpc: 'https://mainnet.base.org', symbol: 'ETH', explorer: 'https://basescan.org', isMainnet: true },
  42161: { name: 'Arbitrum One', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'ETH', explorer: 'https://arbiscan.io', isMainnet: true },
  10: { name: 'Optimism', rpc: 'https://mainnet.optimism.io', symbol: 'ETH', explorer: 'https://optimistic.etherscan.io', isMainnet: true },
  137: { name: 'Polygon', rpc: 'https://polygon-bor-rpc.publicnode.com', symbol: 'POL', explorer: 'https://polygonscan.com', isMainnet: true },
  56: { name: 'BNB Smart Chain', rpc: 'https://bsc-dataseed.bnbchain.org', symbol: 'BNB', explorer: 'https://bscscan.com', isMainnet: true },
  5042: { name: 'Arc', rpc: 'https://rpc.mainnet.arc.io', symbol: 'USDC', explorer: 'https://explorer.arc.io', isMainnet: true },
  4663: { name: 'Robinhood Chain', rpc: 'https://rpc.mainnet.chain.robinhood.com', symbol: 'ETH', explorer: 'https://robinhoodchain.blockscout.com', isMainnet: true }
};
// v0.3.5: custom networks (added by the user through a dApp request + approval). They live in chrome.storage.local
// and are mirrored into CUSTOM at the start of every message. A custom network can never shadow a built-in chain
// and is ALWAYS treated as real value: the wallet cannot know whether it is a testnet.
let CUSTOM = {};
async function loadCustom() { const o = await chrome.storage.local.get(CUSTOM_KEY); CUSTOM = (o && o[CUSTOM_KEY]) || {}; }
function netFor(chainId) { return TESTNETS[chainId] || MAINNETS[chainId] || CUSTOM[chainId] || null; }
function isCustom(chainId) { return !TESTNETS[chainId] && !MAINNETS[chainId] && !!CUSTOM[chainId]; }
function isMainnet(chainId) { return !!MAINNETS[chainId] || isCustom(chainId); } // "real value" class: mainnet or custom

// EIP-1193 / JSON-RPC error codes, so dApps (wagmi, RainbowKit, ethers…) can react correctly.
class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const E = {
  rejected: (m) => new RpcError(4001, m || 'User rejected the request.'),
  unauthorized: (m) => new RpcError(4100, m || 'Not authorized. Connect this site first (eth_requestAccounts).'),
  unsupported: (m) => new RpcError(4200, m),
  unrecognizedChain: (m) => new RpcError(4902, m),
  invalid: (m) => new RpcError(-32602, m),
  busy: (m) => new RpcError(-32002, m),
  internal: (m) => new RpcError(-32603, m)
};

// ---- state -----------------------------------------------------------------
let unlockedWallet = null; // ethers HDNodeWallet, memory only
let unlockedAddress = null;
const pendingApprovals = new Map(); // id -> { settle, windowId, timer }

const LOCAL = chrome.storage.local;
const SESSION = chrome.storage.session || null; // MV3 session storage (RAM only)
async function sessGet(keys) { return SESSION ? SESSION.get(keys) : {}; }
async function sessSet(obj) { if (SESSION) await SESSION.set(obj); }
async function sessRemove(keys) { if (SESSION) await SESSION.remove(keys); }
async function bumpTick() { await LOCAL.set({ dwif_state_tick: Date.now() }); } // lets content scripts emit accountsChanged

// ---- crypto ----------------------------------------------------------------
function b64encode(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64decode(str) {
  const s = atob(str);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
}
async function deriveAesKey(password, salt, iterations) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function encryptSeed(seed, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt, KDF_ITER_NEW);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(seed));
  const keyB64 = b64encode(await crypto.subtle.exportKey('raw', key));
  return { blob: { v: 2, iter: KDF_ITER_NEW, salt: b64encode(salt), iv: b64encode(iv), data: b64encode(data) }, keyB64 };
}
async function decryptWithKey(blob, key) {
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(b64decode(blob.iv)) }, key, b64decode(blob.data));
  return new TextDecoder().decode(data);
}
async function decryptSeed(blob, password) {
  const key = await deriveAesKey(password, new Uint8Array(b64decode(blob.salt)), blob.iter || KDF_ITER_LEGACY);
  const seed = await decryptWithKey(blob, key);
  return { seed, keyB64: b64encode(await crypto.subtle.exportKey('raw', key)) };
}
async function decryptSeedWithKeyB64(blob, keyB64) {
  const key = await crypto.subtle.importKey('raw', b64decode(keyB64), { name: 'AES-GCM' }, false, ['decrypt']);
  return decryptWithKey(blob, key);
}
// v0.3.4: what is encrypted is either the bare seed phrase (no passphrase; identical to v0.3.0-v0.3.3 blobs)
// or a small JSON object {m: phrase, p: passphrase}. A seed phrase never starts with '{', so the format is unambiguous.
const ACCOUNT_BASE = "m/44'/60'/0'/0";   // standard Ethereum path; account i = ACCOUNT_BASE/i
const MAX_ACCOUNT_INDEX = 2147483647;
function packPayload(seed, pass) { return pass ? JSON.stringify({ m: seed, p: pass }) : seed; }
function unpackPayload(text) {
  if (text.charAt(0) === '{') { const o = JSON.parse(text); return { seed: o.m, pass: o.p || '' }; }
  return { seed: text, pass: '' };
}
function deriveAccount(payload, index) {
  const mn = ethers.Mnemonic.fromPhrase(payload.seed, payload.pass || '');
  return ethers.HDNodeWallet.fromMnemonic(mn, ACCOUNT_BASE).deriveChild(index);
}
async function loadPayload() { // decrypts with the in-session key; throws 4100 if locked
  await requireWallet();
  const s = await sessGet('dwif_session_key');
  const { dwif_encrypted_seed } = await LOCAL.get('dwif_encrypted_seed');
  if (!s.dwif_session_key || !dwif_encrypted_seed) throw E.unauthorized('Wallet is locked.');
  return unpackPayload(await decryptSeedWithKeyB64(dwif_encrypted_seed, s.dwif_session_key));
}
function normalizeSeed(seed) {
  return String(seed || '').trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

// ---- unlock / lock ---------------------------------------------------------
async function touch() { await sessSet({ dwif_last_active: Date.now() }); }
async function setUnlocked(wallet, keyB64) {
  unlockedWallet = wallet;
  unlockedAddress = wallet.address;
  await sessSet({ dwif_session_key: keyB64, dwif_last_active: Date.now() });
  await bumpTick();
}
async function clearUnlocked() {
  unlockedWallet = null; unlockedAddress = null;
  for (const e of pendingApprovals.values()) e.settle(false); // v0.3.5: a locked wallet answers nothing that was pending
  await sessRemove(['dwif_session_key', 'dwif_last_active']);
  await bumpTick();
}
async function idleCheck() {
  const s = await sessGet(['dwif_session_key', 'dwif_last_active']);
  if ((s.dwif_session_key || unlockedWallet) && Date.now() - (s.dwif_last_active || 0) > IDLE_MS) await clearUnlocked();
}
// Returns the unlocked wallet (re-hydrating it after a service-worker restart) or null.
async function getWallet() {
  await idleCheck();
  if (unlockedWallet) return unlockedWallet;
  const s = await sessGet('dwif_session_key');
  if (!s.dwif_session_key) return null;
  const { dwif_encrypted_seed, dwif_account_index } = await LOCAL.get(['dwif_encrypted_seed', 'dwif_account_index']);
  if (!dwif_encrypted_seed) return null;
  try {
    const text = await decryptSeedWithKeyB64(dwif_encrypted_seed, s.dwif_session_key);
    unlockedWallet = deriveAccount(unpackPayload(text), dwif_account_index || 0);
    unlockedAddress = unlockedWallet.address;
    return unlockedWallet;
  } catch (e) {
    await clearUnlocked();
    return null;
  }
}
async function requireWallet() {
  const w = await getWallet();
  if (!w) throw E.unauthorized('Wallet is locked or not imported. Open the extension popup and unlock it first.');
  return w;
}
async function checkThrottle() {
  const { dwif_unlock_fail } = await LOCAL.get('dwif_unlock_fail');
  if (dwif_unlock_fail && dwif_unlock_fail.until > Date.now()) {
    throw new RpcError(-32005, 'Too many wrong passwords. Try again in ' + Math.ceil((dwif_unlock_fail.until - Date.now()) / 1000) + ' s.');
  }
}
async function recordUnlockFail() {
  const { dwif_unlock_fail } = await LOCAL.get('dwif_unlock_fail');
  const count = ((dwif_unlock_fail && dwif_unlock_fail.count) || 0) + 1;
  // v0.3.6: progressive delay from the very first failure (2 s, 4 s, 8 s, 16 s, 32 s, … capped at 300 s).
  // The old code imposed no delay at all for the first 4 failures.
  const until = Date.now() + Math.min(300000, 2000 * Math.pow(2, count - 1));
  await LOCAL.set({ dwif_unlock_fail: { count, until } });
}

// ---- site permissions ------------------------------------------------------
async function getPerms() { const { dwif_permissions = {} } = await LOCAL.get('dwif_permissions'); return dwif_permissions; }
// v0.3.4: a site's connection is remembered per account. Switching account hides the new address from every
// site until it is connected again for that account; switching back restores the earlier grants.
// Legacy entries (v0.3.0-v0.3.3, no "accounts" list) belong to whichever account was active when the list is migrated.
async function hasPerm(origin) {
  if (!origin || origin === 'unknown') return false;
  const p = (await getPerms())[origin]; if (!p) return false;
  const { dwif_address } = await LOCAL.get('dwif_address'); if (!dwif_address) return false;
  const list = Array.isArray(p.accounts) ? p.accounts : [dwif_address];
  return list.some((a) => sameAddress(a, dwif_address));
}
async function grantPerm(origin, address) {
  const p = await getPerms(); const old = p[origin] || {};
  const accounts = Array.isArray(old.accounts) ? old.accounts.slice() : [];
  if (address && !accounts.some((a) => sameAddress(a, address))) accounts.push(address);
  p[origin] = { granted: old.granted || new Date().toISOString(), accounts };
  await LOCAL.set({ dwif_permissions: p });
}
async function revokePerm(origin) {
  const p = await getPerms(); delete p[origin];
  await LOCAL.set({ dwif_permissions: p });
}
async function requirePerm(origin) {
  if (!(await hasPerm(origin))) throw E.unauthorized();
}

// ---- RPC -------------------------------------------------------------------
const providerCache = new Map();
function providerFor(chainId) {
  const net = netFor(chainId);
  if (!net) throw E.unrecognizedChain('Unsupported chain: ' + chainId);
  const key = chainId + '|' + net.rpc; // a replaced custom RPC must never reuse the old provider
  if (!providerCache.has(key)) {
    const req = new ethers.FetchRequest(net.rpc);
    req.timeout = RPC_TIMEOUT_MS;
    providerCache.set(key, new ethers.JsonRpcProvider(req, chainId, { staticNetwork: ethers.Network.from(chainId) }));
  }
  return providerCache.get(key);
}
// Read-only JSON-RPC methods forwarded unchanged to the selected chain's public RPC.
// Raw passthrough keeps results in exact EIP-1193 form (hex quantities).
// eth_sendRawTransaction is NOT here (v0.3.2): it broadcasts, so it needs a connected site.
const RPC_PASSTHROUGH = new Set([
  'eth_blockNumber', 'eth_getBalance', 'eth_call', 'eth_getTransactionCount', 'eth_gasPrice', 'eth_estimateGas',
  'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getTransactionByHash', 'eth_getTransactionReceipt',
  'eth_getCode', 'eth_getLogs', 'eth_getStorageAt', 'eth_feeHistory', 'eth_maxPriorityFeePerGas',
  'web3_clientVersion'
]);

async function logBridge(origin, method, result) {
  const { dwif_bridge_log = [] } = await LOCAL.get('dwif_bridge_log');
  const entry = { time: new Date().toISOString(), origin: origin || 'popup', method, result };
  const next = [entry, ...dwif_bridge_log].slice(0, 20);
  await LOCAL.set({ dwif_bridge_log: next });
  return next;
}
async function getCompat() {
  const { dwif_compat_mode } = await LOCAL.get('dwif_compat_mode');
  return COMPAT_MODES.includes(dwif_compat_mode) ? dwif_compat_mode : COMPAT_DEFAULT;
}
async function currentChainId() {
  const { dwif_chain_id } = await LOCAL.get('dwif_chain_id');
  return netFor(dwif_chain_id) ? dwif_chain_id : 11155111; // default: Sepolia testnet
}

// ---- approval windows ------------------------------------------------------
async function requestApproval(request) {
  if (pendingApprovals.size >= MAX_PENDING) throw E.busy('Too many pending wallet approvals. Answer or close the open wallet windows first.');
  // v0.3.5: the request was prepared for one wallet object; if the account changed or the wallet locked while it
  // was being prepared (RPC lookups can take seconds), it must not open an approval for a stale account.
  if (request.address && !sameAddress(request.address, unlockedAddress)) throw E.busy('The active account changed or the wallet was locked while this request was prepared. Try again.');
  if (request.kind === 'connect' || request.kind === 'add_chain' || request.kind === 'switch_chain') {
    for (const e of pendingApprovals.values()) {
      if (e.kind === request.kind && e.origin === request.origin) throw E.busy('A ' + request.kind.replace('_', ' ') + ' request from this site is already pending.');
    }
  }
  const id = 'appr_' + crypto.randomUUID();
  const net = netFor(request.chainId);
  const detail = { isMainnet: isMainnet(request.chainId), isCustom: isCustom(request.chainId), chainName: net ? net.name : ('Chain ' + request.chainId), ...request, id }; // request may override (add_chain describes a chain that is not saved yet)
  let settle;
  const decision = new Promise((resolve) => { settle = resolve; });
  const entry = { settle, kind: request.kind, origin: request.origin, windowId: null, timer: setTimeout(() => settle(false), APPROVAL_TTL_MS) };
  pendingApprovals.set(id, entry);
  try {
    await LOCAL.set({ ['dwif_pending_' + id]: detail });
    const win = await chrome.windows.create({
      url: chrome.runtime.getURL('approval.html?id=' + encodeURIComponent(id)),
      type: 'popup', width: 420, height: 680, focused: true
    });
    entry.windowId = win && win.id != null ? win.id : null;
    if (entry.windowId == null) entry.settle(false); // v0.3.6: no window to answer from — reject at once, never leave a null-window approval pending
    return await decision;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(entry.timer);
    pendingApprovals.delete(id);
    try { await LOCAL.remove('dwif_pending_' + id); } catch (e) {}
    if (entry.windowId != null) { try { await chrome.windows.remove(entry.windowId); } catch (e) {} }
  }
}
// Closing the approval window with the X counts as Reject (otherwise the dApp would hang).
if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener((windowId) => {
    for (const entry of pendingApprovals.values()) if (entry.windowId === windowId) entry.settle(false);
  });
}
// Drop stale pending-approval records left behind by a service-worker restart.
LOCAL.get(null).then((all) => {
  const stale = Object.keys(all || {}).filter((k) => k.startsWith('dwif_pending_'));
  if (stale.length) return LOCAL.remove(stale);
}).catch(() => {});

// ---- helpers: messages, typed data, transactions ---------------------------
function describeBytes(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text)) return 'Message (text):\n' + text;
  } catch (e) {}
  return 'WARNING: binary data — you cannot read what you are signing.\nMessage (hex, ' + bytes.length + ' bytes):\n' + ethers.hexlify(bytes);
}
function messageBytes(data) {
  if (typeof data !== 'string') throw E.invalid('Message must be a string.');
  if (ethers.isHexString(data) && data.length % 2 === 0) return ethers.getBytes(data);
  return ethers.toUtf8Bytes(data);
}
function sameAddress(a, b) { return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase(); }
// v0.3.5: after an approval, the wallet object that was shown must still be the unlocked one (no lock / account switch in between).
function stillActive(w) { if (unlockedWallet !== w) throw E.unauthorized('The wallet was locked or the account was changed while waiting for approval. Nothing was done.'); }

// Keep only the types reachable from primaryType, and drop EIP712Domain (ethers adds it itself).
function reachableTypes(types, primary) {
  const out = {};
  const walk = (name) => {
    if (out[name] || !types[name]) return;
    out[name] = types[name];
    for (const f of types[name]) walk(String(f.type).replace(/(\[\d*\])+$/, ''));
  };
  walk(primary);
  delete out.EIP712Domain;
  return out;
}
function parseTypedData(raw) {
  let typed;
  try { typed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { throw E.invalid('Typed data is not valid JSON.'); }
  if (!typed || typeof typed !== 'object' || !typed.types || !typed.message || !typed.primaryType) throw E.invalid('Typed data needs types, primaryType and message.');
  const types = reachableTypes(typed.types, typed.primaryType);
  if (!types[typed.primaryType]) throw E.invalid('primaryType is not defined in types.');
  return { domain: typed.domain || {}, types, message: typed.message, primaryType: typed.primaryType };
}

function qty(name, v) {
  if (v === undefined || v === null) return undefined;
  let n;
  try { n = ethers.getBigInt(v); } catch (e) { throw E.invalid('Invalid ' + name + '.'); }
  if (n < 0n) throw E.invalid(name + ' cannot be negative.');
  return n;
}
function normalizeTx(raw, chainId, wallet) {
  if (!raw || typeof raw !== 'object') throw E.invalid('Transaction object required.');
  if (raw.from && !sameAddress(raw.from, wallet.address)) throw E.unauthorized('Transaction "from" does not match the connected wallet.');
  if (raw.chainId !== undefined && Number(raw.chainId) !== chainId) throw E.invalid('Transaction chainId does not match the active chain (' + chainId + ').');
  const tx = {};
  if (raw.to) {
    try { tx.to = ethers.getAddress(raw.to); } catch (e) { throw E.invalid('Invalid "to" address (bad format or checksum).'); }
  }
  const value = qty('value', raw.value); if (value !== undefined) tx.value = value;
  const gas = qty('gas limit', raw.gasLimit !== undefined ? raw.gasLimit : raw.gas); if (gas !== undefined) tx.gasLimit = gas;
  const gasPrice = qty('gasPrice', raw.gasPrice); if (gasPrice !== undefined) tx.gasPrice = gasPrice;
  const maxFee = qty('maxFeePerGas', raw.maxFeePerGas); if (maxFee !== undefined) tx.maxFeePerGas = maxFee;
  const maxTip = qty('maxPriorityFeePerGas', raw.maxPriorityFeePerGas); if (maxTip !== undefined) tx.maxPriorityFeePerGas = maxTip;
  if (gasPrice !== undefined && (maxFee !== undefined || maxTip !== undefined)) throw E.invalid('Use either gasPrice or EIP-1559 fee fields, not both.');
  const nonce = qty('nonce', raw.nonce); if (nonce !== undefined) tx.nonce = Number(nonce);
  const data = raw.data !== undefined ? raw.data : raw.input;
  if (data !== undefined && data !== null && data !== '') {
    if (!ethers.isHexString(data) || data.length % 2 !== 0) throw E.invalid('Invalid transaction data.');
    tx.data = data;
  }
  if (!tx.to && !tx.data) throw E.invalid('Transaction needs a "to" address or contract-creation data.');
  return tx;
}
// v0.3.3: fill gas limit, fees and nonce BEFORE the approval window so that what is shown is what is sent.
// If the RPC cannot answer, the field stays "auto" and the approval window says so (never blocks).
async function fillTx(tx, wallet, chainId) {
  const p = providerFor(chainId); const out = { ...tx }; const notes = [];
  const msgOf = (e) => String((e && (e.shortMessage || e.message)) || e).slice(0, 120);
  if (out.gasLimit === undefined) {
    try {
      const call = { from: wallet.address };
      if (out.to) call.to = out.to;
      if (out.value !== undefined) call.value = '0x' + out.value.toString(16);
      if (out.data) call.data = out.data;
      const g = BigInt(await p.send('eth_estimateGas', [call]));
      out.gasLimit = g + g / 5n;
      notes.push('Gas limit = RPC estimate ' + g + ' + 20% margin.');
    } catch (e) { notes.push('WARNING: gas estimate failed (' + msgOf(e) + '). The transaction may revert; gas limit will be chosen at send time.'); }
  }
  if (out.gasPrice === undefined && out.maxFeePerGas === undefined && out.maxPriorityFeePerGas === undefined) {
    try {
      const blk = await p.send('eth_getBlockByNumber', ['latest', false]);
      if (blk && blk.baseFeePerGas) {
        const tip = BigInt(await p.send('eth_maxPriorityFeePerGas', []));
        out.maxPriorityFeePerGas = tip;
        out.maxFeePerGas = 2n * BigInt(blk.baseFeePerGas) + tip;
        notes.push('Fees = 2 x current base fee + RPC priority tip.');
      } else {
        out.gasPrice = BigInt(await p.send('eth_gasPrice', []));
        notes.push('Gas price = RPC gas price.');
      }
    } catch (e) { notes.push('Fees could not be fetched (' + msgOf(e) + '); they will be chosen at send time.'); }
  }
  if (out.nonce === undefined) {
    try { out.nonce = Number(BigInt(await p.send('eth_getTransactionCount', [wallet.address, 'pending']))); }
    catch (e) { notes.push('Nonce could not be fetched; it will be chosen at send time.'); }
  }
  return { tx: out, notes };
}
const SELECTORS = {
  '0x095ea7b3': ['approve', ['address', 'uint256'], ['spender', 'amount']],
  '0x39509351': ['increaseAllowance', ['address', 'uint256'], ['spender', 'added amount']],
  '0xa9059cbb': ['transfer', ['address', 'uint256'], ['to', 'amount']],
  '0x23b872dd': ['transferFrom', ['address', 'address', 'uint256'], ['from', 'to', 'amount/id']],
  '0xa22cb465': ['setApprovalForAll', ['address', 'bool'], ['operator', 'approved']]
};
function decodeCall(data) {
  if (!data || data.length < 10) return '';
  const sel = SELECTORS[data.slice(0, 10).toLowerCase()];
  if (!sel) return '';
  try {
    const vals = ethers.AbiCoder.defaultAbiCoder().decode(sel[1], '0x' + data.slice(10));
    let out = 'Decoded call: ' + sel[0] + '(' + sel[2].map((n, i) => n + '=' + vals[i]).join(', ') + ')\n';
    const isMax = vals.some((v) => typeof v === 'bigint' && v === ethers.MaxUint256);
    if (isMax) out += 'WARNING: UNLIMITED token allowance — the spender can take every token of this kind, now and later.\n';
    if (sel[0] === 'setApprovalForAll' && vals[1] === true) out += 'WARNING: grants the operator control of ALL your tokens in this collection.\n';
    return out;
  } catch (e) { return ''; }
}
function describeTx(tx, net, chainId, from, origin, notes) {
  const symbol = net.symbol;
  const head = isCustom(chainId)
    ? 'CUSTOM NETWORK — treated as REAL VALUE. This wallet cannot verify what ' + net.name + ' is; it uses the RPC you approved earlier (' + net.rpc + '). Check every field before approving.\n'
    : isMainnet(chainId)
    ? 'MAINNET — REAL VALUE. This transaction spends real funds on ' + net.name + '. Check every field before approving.\n'
    : 'TESTNET — ' + net.name + ' (test tokens only).\n';
  const fee = tx.gasPrice !== undefined ? 'Gas price: ' + ethers.formatUnits(tx.gasPrice, 'gwei') + ' gwei'
    : tx.maxFeePerGas !== undefined ? 'Max fee: ' + ethers.formatUnits(tx.maxFeePerGas, 'gwei') + ' gwei, priority tip: ' + ethers.formatUnits(tx.maxPriorityFeePerGas || 0n, 'gwei') + ' gwei'
    : 'Gas price: auto';
  return head + (origin && origin.startsWith('http:') ? 'WARNING: this site uses unencrypted http.\n' : '') +
    'Chain: ' + net.name + ' (' + chainId + ')\nFrom: ' + from + '\nTo: ' + (tx.to || '(contract creation)') +
    '\nValue: ' + ethers.formatEther(tx.value || 0n) + ' ' + symbol +
    '\nGas limit: ' + (tx.gasLimit !== undefined ? tx.gasLimit.toString() : 'auto') + '\n' + fee +
    '\nNonce: ' + (tx.nonce !== undefined ? tx.nonce : 'auto') + '\n' + decodeCall(tx.data) +
    'Data: ' + (tx.data || '0x') + (notes && notes.length ? '\n' + notes.join('\n') : '');
}

// ---- custom networks (v0.3.5) ---------------------------------------------
// wallet_addEthereumChain (EIP-3085) for chains that are not built in. Everything the site sends is untrusted:
// it is validated strictly, shown to the user in an approval window, and the RPC is contacted ONLY after approval,
// to confirm it really reports the chain ID that was shown. Nothing is saved unless that check passes.
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
function cleanText(v, name, min, max) {
  if (typeof v !== 'string') throw E.invalid(name + ' must be a string.');
  const t = v.trim();
  if (t.length < min || t.length > max) throw E.invalid(name + ' must be ' + min + '-' + max + ' characters.');
  if (BAD_TEXT.test(t)) throw E.invalid(name + ' contains control or direction-changing characters.');
  return t;
}
function isLoopbackHost(h) { return h === 'localhost' || h === '127.0.0.1' || h === '[::1]'; }
function privateHostReason(h) { // h = URL.hostname after the browser normalised it (so 2130706433 / 0x7f.1 forms are already dotted)
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'a private or local network address';
    return '';
  }
  if (h.startsWith('[')) return 'an IPv6 address literal';
  if (!h.includes('.')) return 'a single-label host name (local network)';
  if (/\.(local|localhost|internal|lan|home|corp|intranet|home\.arpa)$/.test(h)) return 'a local network host name';
  return '';
}
// Returns { url, local }; throws E.invalid with the reason. wantLocal=false (explorer) never allows loopback / http.
function checkUrl(raw, name, allowLoopbackHttp) {
  if (typeof raw !== 'string' || raw.length > 2048) throw E.invalid(name + ' must be a URL string of at most 2048 characters.');
  if (BAD_TEXT.test(raw) || /\s/.test(raw)) throw E.invalid(name + ' contains spaces or control characters.');
  let u; try { u = new URL(raw); } catch (e) { throw E.invalid(name + ' is not a valid URL.'); }
  if (u.username || u.password) throw E.invalid(name + ' must not contain a user name or password.');
  if (u.hash) throw E.invalid(name + ' must not contain a #fragment.');
  const loop = isLoopbackHost(u.hostname);
  if (loop && allowLoopbackHttp) { if (u.protocol !== 'http:' && u.protocol !== 'https:') throw E.invalid(name + ' must use https (or http for a local node).'); return { url: u.href, local: true }; }
  if (u.protocol !== 'https:') throw E.invalid(name + ' must use https' + (allowLoopbackHttp ? ' (plain http is only accepted for a local node on localhost / 127.0.0.1)' : '') + '.');
  const why = privateHostReason(u.hostname);
  if (why) throw E.invalid(name + ' points to ' + why + ', which a website may not ask this wallet to contact.');
  return { url: u.href, local: false };
}
function parseAddChain(p) {
  if (!p || typeof p !== 'object') throw E.invalid('Chain parameters required.');
  const hex = p.chainId;
  if (typeof hex !== 'string' || !/^0x[1-9a-fA-F][0-9a-fA-F]*$/.test(hex)) throw E.invalid('chainId must be a hex string without leading zeros.');
  const id = parseInt(hex, 16);
  if (!Number.isSafeInteger(id)) throw E.invalid('chainId is too large.');
  const name = cleanText(p.chainName, 'chainName', 1, 64);
  const nc = p.nativeCurrency;
  if (!nc || typeof nc !== 'object') throw E.invalid('nativeCurrency is required.');
  const curName = cleanText(nc.name, 'nativeCurrency.name', 1, 50);
  const symbol = cleanText(nc.symbol, 'nativeCurrency.symbol', 2, 6);
  if (!/^[A-Za-z0-9]+$/.test(symbol)) throw E.invalid('nativeCurrency.symbol may only contain letters and digits.');
  if (nc.decimals !== 18) throw E.invalid('nativeCurrency.decimals must be 18 (this wallet formats amounts with 18 decimals).');
  if (!Array.isArray(p.rpcUrls) || p.rpcUrls.length < 1 || p.rpcUrls.length > 5) throw E.invalid('rpcUrls must list 1-5 URLs.');
  let rpc = null, firstErr = null;
  for (const u of p.rpcUrls) { try { rpc = checkUrl(u, 'rpcUrls', true); break; } catch (e) { firstErr = firstErr || e; } }
  if (!rpc) throw firstErr;
  let explorer = '';
  if (Array.isArray(p.blockExplorerUrls)) for (const u of p.blockExplorerUrls.slice(0, 3)) { try { explorer = checkUrl(u, 'blockExplorerUrls', false).url; break; } catch (e) {} }
  return { id, hex, name, curName, symbol, rpc: rpc.url, local: rpc.local, explorer };
}
async function probeChainId(rpc) { // POST eth_chainId; no redirects, no cookies, small bounded reply
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), redirect: 'error', credentials: 'omit', cache: 'no-store', signal: ac.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.length > 4096) throw new Error('reply too large');
    const j = JSON.parse(text);
    if (!j || typeof j.result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(j.result)) throw new Error('not a JSON-RPC eth_chainId reply');
    return parseInt(j.result, 16);
  } finally { clearTimeout(timer); }
}
async function addCustomNetwork(origin, params, chainId) {
  const spec = parseAddChain(params[0]);
  if (Object.keys(CUSTOM).length >= MAX_CUSTOM) throw E.invalid('At most ' + MAX_CUSTOM + ' custom networks can be stored. Remove one in the wallet popup first.');
  const w = await requireWallet();
  let detail = 'CUSTOM NETWORK — treated as REAL VALUE. This wallet cannot tell whether it is a testnet.\n' +
    'A malicious network can show false balances, hide or censor transactions and see every address you query. Add it only if you trust the site AND the RPC below.\n\n' +
    'Name (chosen by the site): ' + spec.name + '\nChain ID: ' + spec.id + ' (' + spec.hex + ')\nCurrency: ' + spec.curName + ' (' + spec.symbol + '), 18 decimals\nRPC: ' + spec.rpc + '\nExplorer: ' + (spec.explorer || '(none)') + '\n';
  if (spec.local) detail += 'WARNING: this RPC is on this computer (localhost), reached over unencrypted http or https.\n';
  detail += '\nAfter you approve, the wallet contacts the RPC once to confirm it reports chain ID ' + spec.id + '. If it does not, nothing is saved. Approving also switches the wallet to this network.';
  const approved = await requestApproval({ kind: 'add_chain', origin, method: 'wallet_addEthereumChain', chainId: spec.id, chainName: spec.name, siteNamed: true, isMainnet: true, isCustom: true, address: w.address, detail });
  await logBridge(origin, 'wallet_addEthereumChain', approved ? 'approved' : 'rejected');
  if (!approved) throw E.rejected('User rejected adding the network.');
  stillActive(w);
  let reported;
  try { reported = await probeChainId(spec.rpc); }
  catch (e) { await logBridge(origin, 'wallet_addEthereumChain', 'approved, RPC check failed'); throw E.internal('Could not verify the RPC (' + String((e && e.message) || e).slice(0, 100) + '). The network was not added.'); }
  if (reported !== spec.id) { await logBridge(origin, 'wallet_addEthereumChain', 'approved, RPC reports chain ' + reported); throw E.invalid('The RPC reports chain ID ' + reported + ', not ' + spec.id + '. The network was not added.'); }
  await touch();
  CUSTOM[spec.id] = { name: spec.name, rpc: spec.rpc, symbol: spec.symbol, currencyName: spec.curName, explorer: spec.explorer, added: new Date().toISOString(), origin };
  await LOCAL.set({ [CUSTOM_KEY]: CUSTOM, dwif_chain_id: spec.id });
  return null;
}

// ---- dApp request handler --------------------------------------------------
async function handleProviderRequest(origin, method, params) {
  if (typeof method !== 'string') throw E.invalid('Method must be a string.');
  if (params === undefined || params === null) params = [];
  if (!Array.isArray(params)) params = [params];
  // v0.3.2: idle check FIRST, and no activity bump here. Passive requests (content scripts poll
  // eth_chainId / eth_accounts on every page load) must never keep the wallet unlocked.
  // Activity is recorded only for user-approved actions and wallet-UI interactions.
  await idleCheck();
  await loadCustom();
  const chainId = await currentChainId();

  if (RPC_PASSTHROUGH.has(method)) return providerFor(chainId).send(method, params);

  switch (method) {
    case 'eth_accounts': {
      if (!(await hasPerm(origin))) return [];
      const w = await getWallet();
      return w ? [w.address] : [];
    }
    case 'eth_requestAccounts': {
      const w = await requireWallet();
      if (await hasPerm(origin)) return [w.address];
      const approved = await requestApproval({ kind: 'connect', origin, method, chainId, address: w.address, detail: 'This site wants to see your wallet address and connect. The connection is remembered until you revoke it in the extension popup.' });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the connection request.');
      stillActive(w);
      await touch();
      await grantPerm(origin, w.address);
      return [w.address];
    }
    case 'wallet_getPermissions':
      return (await hasPerm(origin)) ? [{ parentCapability: 'eth_accounts', invoker: origin }] : [];
    case 'wallet_requestPermissions': {
      const w = await requireWallet();
      const approved = await requestApproval({ kind: 'connect', origin, method, chainId, address: w.address, detail: 'This site wants permission to see your wallet address and connect. The connection is remembered until you revoke it in the extension popup.' });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the connection request.');
      stillActive(w);
      await touch();
      await grantPerm(origin, w.address);
      return [{ parentCapability: 'eth_accounts', invoker: origin }];
    }
    case 'wallet_revokePermissions':
      await revokePerm(origin);
      return null;
    case 'eth_sendRawTransaction': {
      // v0.3.6: a connected site could previously relay any pre-signed tx without the user
      // ever seeing it. The raw tx is now decoded, checked, shown in an approval window,
      // and broadcast only after Approve — exactly like eth_sendTransaction.
      await requirePerm(origin);
      const w = await requireWallet();
      const raw = params[0];
      if (typeof raw !== 'string' || !ethers.isHexString(raw)) throw E.invalid('eth_sendRawTransaction needs a raw signed transaction hex string.');
      let decoded;
      try { decoded = ethers.Transaction.from(raw); } catch (e) { throw E.invalid('Raw transaction could not be decoded: ' + String((e && (e.shortMessage || e.message)) || e).slice(0, 120)); }
      if (Number(decoded.chainId) !== chainId) throw E.invalid('Raw transaction chainId (' + decoded.chainId + ') does not match the active chain (' + chainId + ').'); // ethers decodes chainId as a bigint
      if (decoded.from && !sameAddress(decoded.from, w.address)) throw E.unauthorized('Raw transaction was not signed by the connected wallet.');
      const net = netFor(chainId);
      const txView = { to: decoded.to, value: decoded.value, gasLimit: decoded.gasLimit, gasPrice: decoded.gasPrice, maxFeePerGas: decoded.maxFeePerGas, maxPriorityFeePerGas: decoded.maxPriorityFeePerGas, nonce: decoded.nonce, data: decoded.data };
      const detail = 'This is a PRE-SIGNED transaction supplied by the site — the wallet did not create it. It will be broadcast exactly as-is. Only approve if you recognise it.\n' + describeTx(txView, net, chainId, w.address, origin, ['Raw transaction hash: ' + decoded.hash]);
      const approved = await requestApproval({ kind: 'send_raw', origin, method, chainId, address: w.address, detail, raw: JSON.stringify(txView, (k, v) => typeof v === 'bigint' ? v.toString() : v) });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the raw transaction broadcast.');
      stillActive(w);
      await touch();
      return providerFor(chainId).send(method, [raw]);
    }
    case 'eth_chainId':
      return '0x' + chainId.toString(16);
    case 'net_version':
      return String(chainId);
    case 'eth_coinbase': {
      if (!(await hasPerm(origin))) return null;
      const w = await getWallet();
      return w ? w.address : null;
    }
    case 'personal_ecRecover': {
      const [msg, sig] = params;
      try { return ethers.verifyMessage(messageBytes(msg), sig); } catch (e) { throw E.invalid('Invalid message or signature.'); }
    }
    case 'personal_sign':
    case 'eth_sign': {
      await requirePerm(origin);
      const w = await requireWallet();
      // personal_sign: [message, address]; eth_sign: [address, message]
      const isEthSign = method === 'eth_sign';
      const data = isEthSign ? params[1] : params[0];
      const signer = isEthSign ? params[0] : params[1];
      if (signer && !sameAddress(signer, w.address)) throw E.unauthorized('Signer does not match the connected wallet.');
      const bytes = messageBytes(data);
      const approved = await requestApproval({ kind: 'sign', origin, method, chainId, address: w.address, detail: describeBytes(bytes), raw: ethers.hexlify(bytes) });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the signature request.');
      stillActive(w);
      await touch();
      return w.signMessage(bytes); // EIP-191 over the exact bytes shown, never a re-encoded string
    }
    case 'eth_signTypedData':
    case 'eth_signTypedData_v3':
    case 'eth_signTypedData_v4': {
      await requirePerm(origin);
      const w = await requireWallet();
      if (method === 'eth_signTypedData' && Array.isArray(params[0])) throw E.unsupported('Legacy eth_signTypedData (v1) is not supported. Use eth_signTypedData_v4.');
      const [signer, raw] = params;
      if (signer && !sameAddress(signer, w.address)) throw E.unauthorized('Signer does not match the connected wallet.');
      const t = parseTypedData(raw);
      let warn = '';
      if (t.domain.chainId !== undefined && Number(t.domain.chainId) !== chainId) warn += 'WARNING: signature domain chainId (' + t.domain.chainId + ') differs from the active chain (' + chainId + ').\n';
      if (/permit|order|delegat/i.test(t.primaryType)) warn += 'WARNING: "' + t.primaryType + '" signatures can authorise token spending or trades without an on-chain transaction.\n';
      const detail = warn + 'Primary type: ' + t.primaryType + '\nDomain: ' + JSON.stringify(t.domain, null, 2) + '\nMessage: ' + JSON.stringify(t.message, null, 2);
      const approved = await requestApproval({ kind: 'sign_typed', origin, method, chainId, address: w.address, detail, raw: JSON.stringify(t) });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the signature request.');
      stillActive(w);
      await touch();
      return w.signTypedData(t.domain, t.types, t.message);
    }
    case 'eth_sendTransaction': {
      await requirePerm(origin);
      const w = await requireWallet();
      const net = netFor(chainId);
      const filled = await fillTx(normalizeTx(params[0], chainId, w), w, chainId);
      const tx = filled.tx;
      const approved = await requestApproval({ kind: 'send', origin, method, chainId, address: w.address, detail: describeTx(tx, net, chainId, w.address, origin, filled.notes), raw: JSON.stringify(tx, (k, v) => typeof v === 'bigint' ? v.toString() : v) });
      await logBridge(origin, method, approved ? 'approved' : 'rejected');
      if (!approved) throw E.rejected('User rejected the transaction.');
      stillActive(w);
      await touch();
      const sent = await w.connect(providerFor(chainId)).sendTransaction(tx); // exactly the fields that were displayed
      return sent.hash;
    }
    case 'wallet_switchEthereumChain':
    case 'wallet_addEthereumChain': {
      const hex = params[0] && params[0].chainId;
      if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) throw E.invalid('chainId must be a hex string.');
      await requirePerm(origin); // v0.3.2: unconnected sites cannot change the wallet's global network
      const target = parseInt(hex, 16);
      const targetNet = netFor(target);
      if (!targetNet) {
        if (method === 'wallet_switchEthereumChain') throw E.unrecognizedChain('Unrecognized chain ID ' + hex + '. Add it first with wallet_addEthereumChain.');
        return addCustomNetwork(origin, params, chainId); // v0.3.5: validated, approved, RPC-verified, then saved
      }
      if (isMainnet(target)) {
        const w = await getWallet();
        const custom = isCustom(target);
        const approved = await requestApproval({
          kind: 'switch_chain', origin, method, chainId: target, address: w ? w.address : null,
          detail: (custom ? 'CUSTOM NETWORK — treated as REAL VALUE. ' : 'MAINNET — REAL VALUE. ') + 'This site wants to ' + (method === 'wallet_addEthereumChain' ? 'add / ' : '') + 'switch the wallet to ' + targetNet.name + ' (' + target + ', gas in ' + targetNet.symbol + ')' + (custom ? ' using RPC ' + targetNet.rpc : '') + '. After switching, signs and sends on this chain spend real funds. Approve only if you chose this network for this task.' + (custom && method === 'wallet_addEthereumChain' ? '\nThe RPC and details this site supplied are ignored: the saved network is used unchanged.' : '')
        });
        await logBridge(origin, method, approved ? 'approved' : 'rejected');
        if (!approved) throw E.rejected('User rejected the network switch.');
      }
      await LOCAL.set({ dwif_chain_id: target });
      return null;
    }
    default:
      throw E.unsupported('Unsupported method: ' + method);
  }
}

// ---- internal (popup / approval window) messages ---------------------------
function isInternalSender(sender) {
  return !!sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
}
async function handleInternal(msg, sender) {
  await loadCustom();
  switch (msg.type) {
    case 'get_status': {
      const { dwif_encrypted_seed, dwif_chain_id, dwif_address, dwif_account_index, dwif_has_passphrase } = await LOCAL.get(['dwif_encrypted_seed', 'dwif_chain_id', 'dwif_address', 'dwif_account_index', 'dwif_has_passphrase']);
      const w = await getWallet();
      const cid = netFor(dwif_chain_id) ? dwif_chain_id : 11155111;
      const net = netFor(cid);
      return { hasWallet: !!dwif_encrypted_seed, unlocked: !!w, address: w ? w.address : null, storedAddress: dwif_address || null, chainId: cid, chainName: net.name, isMainnet: isMainnet(cid), isCustom: isCustom(cid), expectedEvm: EXPECTED_EVM, version: VERSION, compatMode: await getCompat(), accountIndex: dwif_account_index || 0, hasPassphrase: !!dwif_has_passphrase };
    }
    case 'import_wallet': {
      const { dwif_encrypted_seed } = await LOCAL.get('dwif_encrypted_seed');
      if (dwif_encrypted_seed) throw E.invalid('A wallet is already stored. Forget it first before importing another.');
      const seed = normalizeSeed(msg.seed);
      if (!ethers.Mnemonic.isValidMnemonic(seed)) throw E.invalid('That is not a valid BIP-39 seed phrase (12, 15, 18, 21 or 24 words).');
      if (typeof msg.password !== 'string' || msg.password.length < 8) throw E.invalid('Password must be at least 8 characters.');
      const pass = msg.passphrase === undefined || msg.passphrase === null ? '' : msg.passphrase;
      if (typeof pass !== 'string' || pass.length > 256) throw E.invalid('Passphrase must be a string of at most 256 characters.');
      const payload = { seed, pass };
      const wallet = deriveAccount(payload, 0);
      const { blob, keyB64 } = await encryptSeed(packPayload(seed, pass), msg.password);
      await LOCAL.set({ dwif_encrypted_seed: blob, dwif_address: wallet.address, dwif_account_index: 0, dwif_has_passphrase: !!pass });
      await setUnlocked(wallet, keyB64);
      return { address: wallet.address, matchesExpected: sameAddress(wallet.address, EXPECTED_EVM) };
    }
    case 'unlock_wallet': {
      const { dwif_encrypted_seed } = await LOCAL.get('dwif_encrypted_seed');
      if (!dwif_encrypted_seed) throw E.invalid('No wallet imported yet.');
      await checkThrottle();
      let res;
      try { res = await decryptSeed(dwif_encrypted_seed, String(msg.password || '')); }
      catch (e) { await recordUnlockFail(); throw E.invalid('Wrong password.'); }
      await LOCAL.remove('dwif_unlock_fail');
      const { dwif_account_index } = await LOCAL.get('dwif_account_index');
      const wallet = deriveAccount(unpackPayload(res.seed), dwif_account_index || 0);
      await LOCAL.set({ dwif_address: wallet.address });
      let keyB64 = res.keyB64;
      if ((dwif_encrypted_seed.iter || KDF_ITER_LEGACY) < KDF_ITER_NEW) { // upgrade a v0.3.0 blob to 600k iterations
        const up = await encryptSeed(res.seed, msg.password);
        await LOCAL.set({ dwif_encrypted_seed: up.blob });
        keyB64 = up.keyB64;
      }
      await setUnlocked(wallet, keyB64);
      return { address: wallet.address };
    }
    case 'lock_wallet':
      await clearUnlocked();
      return {};
    case 'forget_wallet':
      await clearUnlocked();
      // v0.3.6: also clear custom networks, the selected chain and the compat mode — a forgotten
      // wallet used to leave its custom RPCs configured.
      await LOCAL.remove(['dwif_encrypted_seed', 'dwif_address', 'dwif_bridge_log', 'dwif_permissions', 'dwif_unlock_fail', 'dwif_account_index', 'dwif_has_passphrase', CUSTOM_KEY, 'dwif_chain_id', 'dwif_compat_mode']);
      CUSTOM = {};
      return {};
    case 'set_chain': {
      await touch();
      // The popup confirms mainnet choices before sending this; dApp switches go through approval instead.
      if (!netFor(msg.chainId)) throw E.invalid('Unsupported chain: ' + msg.chainId);
      await LOCAL.set({ dwif_chain_id: msg.chainId });
      return { chainId: msg.chainId, isMainnet: isMainnet(msg.chainId) };
    }
    case 'get_balance': {
      const chainId = await currentChainId();
      if (!ethers.isAddress(msg.address)) throw E.invalid('Invalid address.');
      const hex = await providerFor(chainId).send('eth_getBalance', [msg.address, 'latest']);
      return { balance: ethers.formatEther(BigInt(hex)), chainId };
    }
    case 'get_bridge_log': {
      const { dwif_bridge_log = [] } = await LOCAL.get('dwif_bridge_log');
      return { entries: dwif_bridge_log };
    }
    case 'get_accounts': {
      const payload = await loadPayload();
      const { dwif_account_index } = await LOCAL.get('dwif_account_index');
      const base = ethers.HDNodeWallet.fromMnemonic(ethers.Mnemonic.fromPhrase(payload.seed, payload.pass || ''), ACCOUNT_BASE);
      const accounts = []; for (let i = 0; i < 10; i++) accounts.push({ index: i, address: base.deriveChild(i).address });
      return { active: dwif_account_index || 0, accounts };
    }
    case 'set_account': {
      const idx = msg.index;
      if (!Number.isInteger(idx) || idx < 0 || idx > MAX_ACCOUNT_INDEX) throw E.invalid('Account index must be an integer from 0 to ' + MAX_ACCOUNT_INDEX + '.');
      const cur = await requireWallet();
      const next = deriveAccount(await loadPayload(), idx);
      const perms = await getPerms();                       // migrate legacy grants to the account they were made for
      for (const o of Object.keys(perms)) if (!Array.isArray(perms[o].accounts)) perms[o].accounts = [cur.address];
      for (const e of pendingApprovals.values()) e.settle(false); // nothing pending may be answered for a different account
      unlockedWallet = next; unlockedAddress = next.address;
      await LOCAL.set({ dwif_account_index: idx, dwif_address: next.address, dwif_permissions: perms });
      await touch(); await bumpTick();
      return { address: next.address, index: idx };
    }
    case 'get_networks': {
      const list = (tbl, isMain, custom) => Object.keys(tbl).map((id) => { const o = { chainId: Number(id), name: tbl[id].name, symbol: tbl[id].symbol, isMainnet: isMain }; if (custom) { o.isCustom = true; o.rpc = tbl[id].rpc; o.origin = tbl[id].origin || ''; } return o; });
      return { networks: list(TESTNETS, false).concat(list(MAINNETS, true), list(CUSTOM, true, true)) };
    }
    case 'remove_custom_network': {
      const id = msg.chainId;
      if (!Number.isSafeInteger(id) || !CUSTOM[id] || TESTNETS[id] || MAINNETS[id]) throw E.invalid('Not a custom network.');
      delete CUSTOM[id];
      const { dwif_chain_id } = await LOCAL.get('dwif_chain_id');
      const set = { [CUSTOM_KEY]: CUSTOM };
      if (dwif_chain_id === id) set.dwif_chain_id = 11155111; // the active chain vanished: back to Sepolia
      await LOCAL.set(set); await touch();
      return { removed: id, activeChainId: set.dwif_chain_id || dwif_chain_id };
    }
    case 'get_compat': return { mode: await getCompat() };
    case 'set_compat': {
      if (!COMPAT_MODES.includes(msg.mode)) throw E.invalid('Unknown compatibility mode.');
      await LOCAL.set({ dwif_compat_mode: msg.mode });
      return { mode: msg.mode };
    }
    case 'get_permissions':
      return { origins: Object.keys(await getPerms()) };
    case 'revoke_permission':
      await revokePerm(String(msg.origin));
      return {};
    case 'get_pending': {
      const stored = await LOCAL.get('dwif_pending_' + msg.id);
      return { request: stored['dwif_pending_' + msg.id] || null };
    }
    case 'approval_response': {
      const entry = pendingApprovals.get(msg.id);
      // v0.3.6: the approval window that was opened is the ONLY page that may answer.
      // The old `windowId == null` fallback let any extension page answer when no id was recorded.
      const fromOwnWindow = entry && entry.windowId != null && sender.tab && sender.tab.windowId === entry.windowId;
      if (entry && fromOwnWindow) { await touch(); entry.settle(!!msg.approved); }
      return {};
    }
    default:
      throw E.invalid('Unknown message type: ' + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (!msg || typeof msg.type !== 'string') throw E.invalid('Bad message.');
      if (msg.type === 'provider_request') {
        // Only web pages (via our content script) may send these; origin comes from the browser, not the page.
        if (isInternalSender(sender) || !sender.tab || !/^https?:/.test(sender.url || '')) throw E.unauthorized('Bad sender.');
        const origin = sender.origin || new URL(sender.url).origin;
        const result = await handleProviderRequest(origin, msg.method, msg.params);
        sendResponse({ ok: true, result });
      } else {
        if (!isInternalSender(sender)) throw E.unauthorized('Only the wallet UI may send this message.');
        const res = await handleInternal(msg, sender);
        sendResponse({ ok: true, ...res });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e), code: (e && typeof e.code === 'number') ? e.code : -32603 });
    }
  })();
  return true; // async response
});

// Inactivity auto-lock: checked every minute; any dApp request resets the timer.
chrome.alarms.get('dwif_autolock').then((a) => { if (!a) chrome.alarms.create('dwif_autolock', { periodInMinutes: 1 }); }).catch(() => {});
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'dwif_autolock') idleCheck(); });
