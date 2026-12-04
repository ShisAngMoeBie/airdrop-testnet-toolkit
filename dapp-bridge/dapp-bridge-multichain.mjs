#!/usr/bin/env node
// dapp-bridge-multichain.mjs v3.0.0 — multichain dapp bridge for your VM sandbox wallet.
// EVM (any chain) · Solana · Sui · TRON · NEAR · Injective (Keplr/cosmos + EVM)
// 🛠️ built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
// EVM core, registry normalizer, SSRF-hardened fetch, keyless filter + balance scan from dapp-bridger.mjs / NFSW Chain Scout v2.1.1.
//
// Injects wallet providers into every page (EIP-1193 + EIP-6963 for EVM, Wallet Standard for Solana and Sui,
// tronLink/tronWeb for TRON, window.keplr for Injective cosmos, window.nearWallet for NEAR).
// ALL signing happens in Node through a Playwright binding. The private key never enters the page.
//
// Keys: one MNEMONIC (env / --key-file) derives every family:
//   EVM+Injective m/44'/60'/0'/0/0 · TRON same secp256k1 key · Solana m/44'/501'/0'/0' (SLIP-10)
//   Sui m/44'/784'/0'/0'/0' · NEAR m/44'/397'/0' (implicit account = hex pubkey)
// With a raw PRIVATE_KEY (hex), EVM/TRON/Injective use it as-is; ed25519 families get a deterministic derived key
// (HMAC-SHA512 of the key) — NOT identical to what an external wallet would show. Use a mnemonic for portability.
//
// Setup:  npm i playwright ethers && npx playwright install chromium
//         optional per family (lazy-loaded, only when used):  npm i @mysten/sui   (Sui)   npm i near-api-js@5 bn.js   (NEAR txs)
// Run:    MNEMONIC="..." node dapp-bridge-multichain.mjs --url https://dapp.example --chain 84532 --headed
// Test:   node dapp-bridge-multichain.mjs --selftest        (no browser / network needed)
//         node dapp-bridge-multichain.mjs --list-chains
//
// Options:
//   --url <dapp url>          page to open (required unless --cdp attaches to an open tab)
//   --families <list>         default evm,sol,sui,tron,near,inj (only those with keys / deps are enabled)
//   --chain <id>              EVM starting chain id (default 84532 Base Sepolia)
//   --rpc <url>               override RPC for the EVM starting chain
//   --sol-net devnet|testnet|mainnet   --sui-net testnet|devnet|mainnet   --tron-net nile|shasta|mainnet
//   --near-net testnet|mainnet         --inj-net injective-888|injective-1
//   --sol-rpc/--sui-rpc/--tron-rpc/--near-rpc/--inj-lcd <url>   override the endpoint of that family's active network
//   --chains-file <json>      extra/override EVM chains: [{id,name,symbol,rpc:[..],testnet:true}, ...]
//   --lock-chain              ignore dapp network switches (stay pinned) in every family
//   --offline / --no-chainlist  never fetch the public chain list (built-in + --chains-file only)
//   --chainlist-cache <path>  chain-list cache (default ~/.nfsw-chain-scout/registry.json — shared with Chain Scout)
//   --refresh-chains          force re-sync of the chain list now (otherwise refreshed after 7 days)
//   --no-tracking             only use keyless public EVM RPCs (your own --rpc / --chains-file RPCs are exempt)
//   --scan <spec>             EVM balance-scan the sandbox address: active | testnets | testnets-all | 1,84532,...
//   --scan-only               exit after --scan (no browser)
//   --skip-preflight          don't check balance at start / on chain switch / before sending
//   --all                     with --list-chains: include the full chainlist (every public EVM chain)
//   --allow-mainnet           permit non-testnet networks in ALL families (OFF by default)
//   --allow-private-rpc       permit dapp-supplied EVM RPCs on localhost/private IPs (OFF by default)
//   --cdp <endpoint>          attach to existing Chrome (--remote-debugging-port) instead of launching
//   --headed                  show browser window
//   --no-autoconnect          don't auto-click Connect / wallet option / Sign
//   --allow-origin <origin>   repeatable; origins allowed accounts/signing (default: --url origin)
//   --max-value <native>      per-tx native value cap, in whole coins (default 0.05). Enforced exactly for EVM; best-effort for
//                             TRON/NEAR (from tx JSON); NOT enforceable for Solana/Sui/Injective (opaque payloads) → testnet-only by default
//   --signer-module <path>    ESM exporting default/getSigner() -> ethers Signer (EVM only; other families disabled)
//   --key-file <path>         file with mnemonic (contains spaces) or hex private key
//   --log <path>              JSONL audit log (default ./dapp-bridge.log.jsonl)

import {
  Wallet, JsonRpcProvider, getBytes, isHexString, toUtf8String, parseEther, parseUnits, formatEther,
  verifyMessage, verifyTypedData, FetchRequest, formatUnits, Mnemonic, SigningKey, Signature, keccak256,
  recoverAddress, computeAddress,
} from 'ethers';
import { readFileSync, appendFileSync, writeFileSync, existsSync, statSync, mkdirSync, renameSync } from 'node:fs';
import { createHmac, createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const VERSION = 'dapp-bridge-multichain v3.0.0';
const CREDITS = '🛠️ built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026';

// ───────── hardened network layer (from Chain Scout): no redirects, capped bodies ─────────
async function readCappedBytes(r, cap) {
  const len = Number(r.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > cap) throw new Error('response too large');
  if (!r.body?.getReader) { const b = new Uint8Array(await r.arrayBuffer()); if (b.length > cap) throw new Error('response too large'); return b; }
  const rd = r.body.getReader(); const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    n += value.length; if (n > cap) { try { await rd.cancel(); } catch {} throw new Error('response too large'); }
    chunks.push(value);
  }
  const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out;
}
FetchRequest.registerGetUrl(async (req, signal) => {
  const ac = new AbortController(); signal?.addListener?.(() => ac.abort());
  const r = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body ?? undefined, redirect: 'error', signal: ac.signal });
  return { statusCode: r.status, statusMessage: r.statusText, headers: Object.fromEntries(r.headers.entries()), body: await readCappedBytes(r, 4 * 1024 * 1024) };
});
async function fetchJsonBig(url, ms = 90000) {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return JSON.parse(new TextDecoder().decode(await readCappedBytes(r, 64 * 1024 * 1024)));
}
async function postJson(url, body, ms = 30000) { // small capped JSON POST for non-EVM endpoints
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(ms) });
  const txt = new TextDecoder().decode(await readCappedBytes(r, 4 * 1024 * 1024));
  if (!r.ok) throw new Error(`HTTP ${r.status} ${txt.slice(0, 160)}`);
  return JSON.parse(txt);
}
async function rpcJson(url, method, params, ms) {
  const j = await postJson(url, { jsonrpc: '2.0', id: 1, method, params }, ms);
  if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
  return j.result;
}

// ───────── args ─────────
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const optAll = (n) => argv.flatMap((a, i) => (a === `--${n}` && argv[i + 1] ? [argv[i + 1]] : []));

const START_CHAIN = Number(opt('chain', 84532));
const MAX_STR = String(opt('max-value', '0.05'));
const MAX_VALUE = parseEther(MAX_STR);
const LOG = opt('log', './dapp-bridge.log.jsonl');
const ALLOW_MAINNET = flag('allow-mainnet');
const ALLOW_PRIVATE_RPC = flag('allow-private-rpc');
const LOCK_CHAIN = flag('lock-chain');
const URL_ = opt('url');
const allowedOrigins = new Set(optAll('allow-origin'));
if (URL_) allowedOrigins.add(new URL(URL_).origin);

const log = (kind, data) => { try { appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), kind, ...data }) + '\n'); } catch {} };
const say = (...a) => console.log('[bridge]', ...a);
const hex = (n) => '0x' + BigInt(n).toString(16);
const E = (code, message) => Object.assign(new Error(message), { code });

// ───────── EVM chain registry ─────────
// [id, name, symbol, rpc[], testnet]  — public RPCs drift over time; override with --chains-file.
const BUILTIN = [
  // testnets
  [11155111, 'Sepolia', 'ETH', ['https://ethereum-sepolia-rpc.publicnode.com'], true],
  [17000, 'Holesky', 'ETH', ['https://ethereum-holesky-rpc.publicnode.com'], true],
  [560048, 'Hoodi', 'ETH', ['https://rpc.hoodi.ethpandaops.io'], true],
  [84532, 'Base Sepolia', 'ETH', ['https://sepolia.base.org'], true],
  [11155420, 'OP Sepolia', 'ETH', ['https://sepolia.optimism.io'], true],
  [421614, 'Arbitrum Sepolia', 'ETH', ['https://sepolia-rollup.arbitrum.io/rpc'], true],
  [80002, 'Polygon Amoy', 'POL', ['https://rpc-amoy.polygon.technology'], true],
  [97, 'BNB Testnet', 'tBNB', ['https://data-seed-prebsc-1-s1.binance.org:8545'], true],
  [43113, 'Avalanche Fuji', 'AVAX', ['https://api.avax-test.network/ext/bc/C/rpc'], true],
  [59141, 'Linea Sepolia', 'ETH', ['https://rpc.sepolia.linea.build'], true],
  [534351, 'Scroll Sepolia', 'ETH', ['https://sepolia-rpc.scroll.io'], true],
  [300, 'zkSync Sepolia', 'ETH', ['https://sepolia.era.zksync.dev'], true],
  [5003, 'Mantle Sepolia', 'MNT', ['https://rpc.sepolia.mantle.xyz'], true],
  [168587773, 'Blast Sepolia', 'ETH', ['https://sepolia.blast.io'], true],
  [10200, 'Gnosis Chiado', 'xDAI', ['https://rpc.chiadochain.net'], true],
  [10143, 'Monad Testnet', 'MON', ['https://testnet-rpc.monad.xyz'], true],
  [1439, 'Injective EVM Testnet', 'INJ', ['https://k8s.testnet.json-rpc.injective.network'], true],
  // mainnets (blocked unless --allow-mainnet)
  [1, 'Ethereum', 'ETH', ['https://ethereum-rpc.publicnode.com'], false],
  [10, 'OP Mainnet', 'ETH', ['https://mainnet.optimism.io'], false],
  [56, 'BNB Chain', 'BNB', ['https://bsc-dataseed.binance.org'], false],
  [100, 'Gnosis', 'xDAI', ['https://rpc.gnosischain.com'], false],
  [137, 'Polygon', 'POL', ['https://polygon-rpc.com'], false],
  [324, 'zkSync Era', 'ETH', ['https://mainnet.era.zksync.io'], false],
  [8453, 'Base', 'ETH', ['https://mainnet.base.org'], false],
  [42161, 'Arbitrum One', 'ETH', ['https://arb1.arbitrum.io/rpc'], false],
  [43114, 'Avalanche C-Chain', 'AVAX', ['https://api.avax.network/ext/bc/C/rpc'], false],
  [59144, 'Linea', 'ETH', ['https://rpc.linea.build'], false],
  [534352, 'Scroll', 'ETH', ['https://rpc.scroll.io'], false],
  [1776, 'Injective EVM', 'INJ', ['https://sentry.evm-rpc.injective.network'], false],
];
const TESTNET_NAME = /\b(test|testnet|sepolia|goerli|holesky|hoodi|devnet|amoy|fuji|mumbai|ropsten|rinkeby|kovan|signet|alfajores|baklava|chiado|sandbox|dev|local|anvil|hardhat)\b/i;
const CHAINS = new Map(BUILTIN.map(([id, name, symbol, rpc, testnet]) => [id, { id, name, symbol, rpc, testnet }]));

const cf = opt('chains-file');
if (cf) {
  const list = JSON.parse(readFileSync(cf, 'utf8'));
  for (const c of Array.isArray(list) ? list : Object.values(list)) {
    CHAINS.set(Number(c.id), {
      id: Number(c.id), name: c.name || `chain ${c.id}`, symbol: c.symbol || 'ETH',
      rpc: [].concat(c.rpc || c.rpcUrls || []), own: [].concat(c.rpc || c.rpcUrls || []), testnet: c.testnet ?? TESTNET_NAME.test(c.name || ''),
    });
  }
}
if (opt('rpc')) {
  const c = CHAINS.get(START_CHAIN) ?? { id: START_CHAIN, name: `chain ${START_CHAIN}`, symbol: 'ETH', testnet: true };
  CHAINS.set(START_CHAIN, { ...c, rpc: [opt('rpc'), ...(c.rpc || [])], own: [opt('rpc')] });
}

// ── auto-resolve ANY public EVM chain (registry logic ported from Chain Scout v2.1.1) ──
const safeText = (x, n) => String(x ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const trimSlash = (u) => String(u).replace(/\/+$/, '');
const sameUrl = (a, b) => trimSlash(a).toLowerCase() === trimSlash(b).toLowerCase();
function publicHttps(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' || x.username || x.password) return false;
    const h = x.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.includes(':')) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
      const [a, b] = h.split('.').map(Number);
      if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
    }
    return true;
  } catch { return false; }
}
function cleanRpcs(list, cap = 12) {
  const out = [];
  for (const it of Array.isArray(list) ? list : []) {
    const u = typeof it === 'string' ? it.trim() : typeof it?.url === 'string' ? it.url.trim() : '';
    if (!u || /[\s<>{}$]|api_?key|your[-_]?/i.test(u) || !publicHttps(u)) continue;
    if (out.some((x) => sameUrl(x, u))) continue;
    out.push(u); if (out.length >= cap) break;
  }
  return out;
}
// chainlist.org/rpcs.json and chainid.network/chains.json share this shape.
function normalizeEvmEntries(arr) {
  const byId = new Map();
  for (const e of Array.isArray(arr) ? arr : []) {
    const id = Number(e?.chainId);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const rpcs = cleanRpcs(e.rpc);
    if (byId.has(id)) { const cur = byId.get(id); for (const u of rpcs) if (!cur.rpcs.some((x) => sameUrl(x, u))) cur.rpcs.push(u); continue; }
    const name = safeText(e.name || e.title || e.chain, 48) || `Chain ${id}`;
    const sym = safeText(e.nativeCurrency?.symbol, 12).replace(/[^A-Za-z0-9$._ -]/g, '') || 'NATIVE';
    const d = Number(e.nativeCurrency?.decimals);
    const dec = Number.isInteger(d) && d >= 0 && d <= 36 ? d : 18;
    const test = e.isTestnet === true || (e.tags || []).includes?.('testnet') || TESTNET_NAME.test(`${e.name || ''} ${e.shortName || ''} ${e.chain || ''}`);
    byId.set(id, { id, name, sym, dec, rpcs, test, dep: e.status === 'deprecated' });
  }
  return [...byId.values()].filter((x) => x.rpcs.length);
}
const evmToRaw = (x) => ({ chainId: x.id, name: x.name, rpc: x.rpcs, nativeCurrency: { symbol: x.sym, decimals: x.dec }, isTestnet: x.test, status: x.dep ? 'deprecated' : 'active' });
// no query string / token-looking path segment → no per-user key ties your queries together
function isKeyless(u) {
  try {
    const x = new URL(u);
    if (x.search || x.hash || x.username || x.password) return false;
    return !x.pathname.split('/').some((seg) => seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg));
  } catch { return false; }
}

const REG_FILE = opt('chainlist-cache', path.join(os.homedir(), '.nfsw-chain-scout', 'registry.json')); // same file Chain Scout uses
const EVM_SOURCES = ['https://chainlist.org/rpcs.json', 'https://chainid.network/chains.json'];
function readRegCache() {
  try {
    const j = JSON.parse(readFileSync(REG_FILE, 'utf8'));
    if (j && j.version === 1) return { evm: normalizeEvmEntries(j.evm), mtime: statSync(REG_FILE).mtimeMs };
  } catch { /* none / bad */ }
  return null;
}
function writeRegCache(evm) {
  let old = {}; try { old = JSON.parse(readFileSync(REG_FILE, 'utf8')); } catch {}
  mkdirSync(path.dirname(REG_FILE), { recursive: true });
  const tmp = `${REG_FILE}.${process.pid}.tmp`; // atomic write; preserves Chain Scout's cosmos section
  writeFileSync(tmp, JSON.stringify({ version: 1, fetchedAt: new Date().toISOString(), evm: evm.map(evmToRaw), cosmos: old.cosmos ?? [] }));
  renameSync(tmp, REG_FILE);
}
let chainlistP = null;
function loadChainlist() {
  if (flag('offline') || flag('no-chainlist') || flag('selftest')) return Promise.resolve([]);
  chainlistP ??= (async () => {
    const cached = readRegCache();
    if (cached && !flag('refresh-chains') && Date.now() - cached.mtime < 7 * 864e5) return cached.evm;
    for (const src of EVM_SOURCES) {
      try {
        const raw = await fetchJsonBig(src);
        const n = normalizeEvmEntries(Array.isArray(raw) ? raw : raw?.chains);
        if (n.length >= 50) { try { writeRegCache(n); } catch (e) { say('could not write chain cache:', e.message); } return n; }
      } catch (e) { say(`chain list ${src}: ${e.message}`); }
    }
    say('chain list sync failed —', cached ? 'using older cache' : 'built-in chains only');
    return cached?.evm ?? [];
  })();
  return chainlistP;
}
// Merge normalized entries: new chains are added; known chains keep their curated RPCs first (extras appended).
function ingestEvm(entries) {
  let added = 0;
  for (const e of entries) {
    const have = CHAINS.get(e.id);
    if (have) { for (const u of e.rpcs) if (!have.rpc.some((r) => sameUrl(r, u))) have.rpc.push(u); continue; }
    CHAINS.set(e.id, { id: e.id, name: e.name, symbol: e.sym, decimals: e.dec, rpc: [...e.rpcs], testnet: e.test, deprecated: e.dep });
    added++;
  }
  return added;
}
const ingestChainlist = (raw) => ingestEvm(normalizeEvmEntries(raw));
async function resolveChain(id) {
  if (CHAINS.has(id)) return CHAINS.get(id);
  const n = ingestEvm(await loadChainlist());
  if (n) say(`chainlist: +${n} chains`);
  return CHAINS.get(id);
}

if (flag('list-chains')) {
  if (flag('all')) ingestEvm(await loadChainlist());
  for (const c of CHAINS.values()) console.log(String(c.id).padEnd(10), c.testnet ? 'test' : 'MAIN', c.name.padEnd(22), c.rpc[0] ?? '(no rpc)');
  process.exit(0);
}

function isPrivateHost(h) {
  h = h.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || h === '0.0.0.0' ||
    /^(0\.|127\.|10\.|192\.168\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}
function checkRpcUrl(u) {
  let url; try { url = new URL(u); } catch { throw new Error(`bad rpc url ${u}`); }
  if (!['https:', 'wss:'].includes(url.protocol) && !(ALLOW_PRIVATE_RPC && url.protocol === 'http:')) throw new Error(`rpc must be https: ${u}`);
  if (!ALLOW_PRIVATE_RPC && isPrivateHost(url.hostname)) throw new Error(`private/local rpc blocked: ${url.hostname}`);
  return u;
}
const chainAllowed = (c) => c.testnet || ALLOW_MAINNET;

const rpcCandidates = (c) => (flag('no-tracking') ? c.rpc.filter((u) => c.own?.includes(u) || isKeyless(u)) : c.rpc);
// per-chain providers (lazy, chainId verified against the endpoint, falls through the rpc list)
const providers = new Map();
async function getProvider(id) {
  if (providers.has(id)) return providers.get(id);
  const c = CHAINS.get(id);
  if (!c) throw Object.assign(new Error(`unknown chain ${id}`), { code: 4902 });
  const p = (async () => {
    if (flag('selftest')) return new JsonRpcProvider(c.rpc[0], id, { staticNetwork: true }); // offline test: no verify
    let lastErr;
    for (const url of rpcCandidates(c)) {
      try {
        if (!url.startsWith('http')) continue;
        const pr = new JsonRpcProvider(url, id, { staticNetwork: true });
        const got = Number(await pr.send('eth_chainId', []));
        if (got !== id) throw new Error(`rpc ${url} reports chain ${got}, expected ${id}`);
        return pr;
      } catch (e) { lastErr = e; }
    }
    providers.delete(id);
    throw new Error(`no working rpc for chain ${id}: ${lastErr?.message ?? 'none configured'}`);
  })();
  providers.set(id, p);
  return p;
}

// ───────── encoding / crypto primitives (no external deps) ─────────
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58enc(buf) {
  buf = Buffer.from(buf); let z = 0; while (z < buf.length && buf[z] === 0) z++;
  let n = BigInt('0x' + (buf.toString('hex') || '0')); let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  return '1'.repeat(z) + s;
}
function b58dec(s) {
  let n = 0n;
  for (const ch of s) { const i = B58.indexOf(ch); if (i < 0) throw new Error('bad base58'); n = n * 58n + BigInt(i); }
  let h = n.toString(16); if (h.length % 2) h = '0' + h;
  const b = n === 0n ? Buffer.alloc(0) : Buffer.from(h, 'hex');
  let z = 0; while (z < s.length && s[z] === '1') z++;
  return Buffer.concat([Buffer.alloc(z), b]);
}
const sha256 = (b) => createHash('sha256').update(b).digest();
const b64 = (b) => Buffer.from(b).toString('base64');

const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32Polymod(v) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let c = 1;
  for (const x of v) { const b = c >>> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >>> i) & 1) c ^= G[i]; }
  return c >>> 0;
}
function bech32(hrp, bytes) {
  let acc = 0, bits = 0; const d = [];
  for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; d.push((acc >>> bits) & 31); } acc &= (1 << bits) - 1; }
  if (bits) d.push((acc << (5 - bits)) & 31);
  const hv = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const m = (bech32Polymod([...hv, ...d, 0, 0, 0, 0, 0, 0]) ^ 1) >>> 0;
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (m >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...d, ...chk].map((x) => BECH[x]).join('');
}

// SLIP-0010 ed25519 (hardened-only) from a BIP-39 seed
function slip10(seed, pathIdx) {
  let I = createHmac('sha512', 'ed25519 seed').update(seed).digest(); let k = I.subarray(0, 32), c = I.subarray(32);
  for (const idx of pathIdx) {
    const d = Buffer.alloc(37); k.copy(d, 1); d.writeUInt32BE((idx | 0x80000000) >>> 0, 33);
    I = createHmac('sha512', c).update(d).digest(); k = I.subarray(0, 32); c = I.subarray(32);
  }
  return Buffer.from(k);
}
const PKCS8_ED = Buffer.from('302e020100300506032b657004220420', 'hex');
function edKey(seed) {
  seed = Buffer.from(seed);
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8_ED, seed]), format: 'der', type: 'pkcs8' });
  const pubKey = createPublicKey(priv); const spki = pubKey.export({ format: 'der', type: 'spki' });
  return { seed, pub: Buffer.from(spki.subarray(spki.length - 32)), sign: (m) => edSign(null, Buffer.from(m), priv), verify: (m, sig) => edVerify(null, Buffer.from(m), pubKey, Buffer.from(sig)) };
}

// Solana wire-format helpers (legacy + v0 messages) — we only need the header and account keys
function readShortvec(b, o) {
  let v = 0, sh = 0, n = 0;
  for (;;) { const x = b[o + n]; if (x === undefined) throw new Error('bad shortvec'); v |= (x & 0x7f) << sh; n++; if (!(x & 0x80)) break; sh += 7; if (n > 3) throw new Error('bad shortvec'); }
  return [v, n];
}
function parseSolMessage(m) {
  let o = 0;
  if (m[0] & 0x80) { if ((m[0] & 0x7f) !== 0) throw new Error(`unsupported message version ${m[0] & 0x7f}`); o = 1; }
  const numReq = m[o]; if (!numReq) throw new Error('no required signers'); o += 3;
  const [cnt, n] = readShortvec(m, o); o += n;
  if (cnt < numReq || o + cnt * 32 + 32 > m.length) throw new Error('truncated message');
  const keys = []; for (let i = 0; i < cnt; i++) keys.push(m.subarray(o + i * 32, o + i * 32 + 32));
  return { numReq, keys };
}
function solSignTx(tx, k) {
  const [ns, n] = readShortvec(tx, 0); const msg = tx.subarray(n + 64 * ns);
  const p = parseSolMessage(msg);
  if (p.numReq !== ns) throw new Error('signature slot count != required signers');
  const idx = p.keys.slice(0, p.numReq).findIndex((x) => x.equals(k.pub));
  if (idx < 0) throw new Error('sandbox wallet is not a required signer of this transaction');
  const sig = k.sign(msg); const out = Buffer.from(tx); sig.copy(out, n + 64 * idx);
  return { signed: out, sig };
}
function looksLikeSolTx(bytes, pub) { // signMessage must not be a tx-signing backdoor
  try { const p = parseSolMessage(Buffer.from(bytes)); return p.keys.slice(0, p.numReq).some((x) => x.equals(pub)); } catch { return false; }
}

// protobuf SignDoc for Cosmos SDK direct signing
const pbVarint = (n) => { n = BigInt(n); const o = []; while (n > 0x7fn) { o.push(Number(n & 0x7fn) | 0x80); n >>= 7n; } o.push(Number(n)); return Buffer.from(o); };
const pbBytes = (f, b) => Buffer.concat([pbVarint((f << 3) | 2), pbVarint(b.length), Buffer.from(b)]);
function signDocBytes(body, auth, chainId, accountNumber) {
  const acc = BigInt(accountNumber || 0);
  return Buffer.concat([pbBytes(1, body), pbBytes(2, auth), pbBytes(3, Buffer.from(chainId)), acc ? Buffer.concat([pbVarint(4 << 3), pbVarint(acc)]) : Buffer.alloc(0)]);
}
const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;

// ───────── keys (derive every family; secrets stay in Node) ─────────
async function loadKeys() {
  const mod = opt('signer-module');
  if (mod) {
    const m = await import(pathToFileURL(resolve(mod)).href);
    const s = await (m.getSigner ?? m.default)();
    return { baseSigner: s, secp: s.privateKey ?? null, phrase: null, privHex: null };
  }
  let phrase = null, privHex = null;
  if (flag('selftest')) phrase = Wallet.createRandom().mnemonic.phrase;
  else {
    const kf = opt('key-file'); const raw = kf ? readFileSync(kf, 'utf8').trim() : null;
    if (raw) { if (/\s/.test(raw)) phrase = raw; else privHex = raw; }
    else if (process.env.PRIVATE_KEY) privHex = process.env.PRIVATE_KEY.trim();
    else if (process.env.MNEMONIC) phrase = process.env.MNEMONIC.trim();
    else throw new Error('no signer: set PRIVATE_KEY / MNEMONIC, --key-file or --signer-module');
  }
  if (privHex) privHex = privHex.startsWith('0x') ? privHex : '0x' + privHex;
  const baseSigner = phrase ? Wallet.fromPhrase(phrase) : new Wallet(privHex);
  return { baseSigner, secp: baseSigner.privateKey, phrase, privHex };
}
const BASE = await loadKeys();
const baseSigner = BASE.baseSigner;
const ADDRESS = (await baseSigner.getAddress()).toLowerCase();
const signerFor = async (id) => { const p = await getProvider(id); return baseSigner.connect ? baseSigner.connect(p) : baseSigner; };

const WANT = new Set(String(opt('families', 'evm,sol,sui,tron,near,inj')).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
const secpSign = (digestHex, keyHex) => { const s = new SigningKey(keyHex).sign(digestHex); return { r: s.r, s, rs: Buffer.from(s.r.slice(2) + s.s.slice(2), 'hex'), yParity: s.yParity }; };
function tronAddress(secpHex) {
  const evm = computeAddress(secpHex); const hex41 = '41' + evm.slice(2).toLowerCase(); const payload = Buffer.from(hex41, 'hex');
  return { hex: hex41, base58: b58enc(Buffer.concat([payload, sha256(sha256(payload)).subarray(0, 4)])), evm };
}
async function deriveFamilies() {
  const out = {}; const mseed = BASE.phrase ? getBytes(Mnemonic.fromPhrase(BASE.phrase).computeSeed()) : null;
  const ed = (fam, p) => mseed ? edKey(slip10(mseed, p)) : BASE.privHex ? edKey(createHmac('sha512', 'bridge-ed25519/' + fam).update(Buffer.from(BASE.privHex.slice(2), 'hex')).digest().subarray(0, 32)) : null;
  if (WANT.has('sol')) { const e = ed('sol', [44, 501, 0, 0]); if (e) out.sol = { ...e, address: b58enc(e.pub) }; }
  if (WANT.has('near')) {
    const e = ed('near', [44, 397, 0]);
    if (e) out.near = { ...e, accountId: e.pub.toString('hex'), publicKey: 'ed25519:' + b58enc(e.pub), secret: 'ed25519:' + b58enc(Buffer.concat([e.seed, e.pub])) };
  }
  if (WANT.has('sui')) {
    const e = ed('sui', [44, 784, 0, 0, 0]);
    const sm = e ? await import('@mysten/sui/keypairs/ed25519').catch(() => null) : null;
    if (e && sm) { const kp = sm.Ed25519Keypair.fromSecretKey(e.seed); out.sui = { ...e, kp, address: kp.toSuiAddress() }; }
    else if (e) say('sui: disabled — npm i @mysten/sui to enable');
  }
  if (BASE.secp) {
    if (WANT.has('tron')) out.tron = { key: BASE.secp, ...tronAddress(BASE.secp) };
    if (WANT.has('inj')) {
      const evm = computeAddress(BASE.secp).toLowerCase();
      out.inj = { key: BASE.secp, evm, addr: Buffer.from(evm.slice(2), 'hex'), bech32: bech32('inj', Buffer.from(evm.slice(2), 'hex')), pub: Buffer.from(SigningKey.computePublicKey(BASE.secp, true).slice(2), 'hex') };
    }
  } else if (WANT.has('tron') || WANT.has('inj')) say('tron/inj: disabled — --signer-module exposes no raw secp256k1 key');
  return out;
}
const KEYS = await deriveFamilies();

// ───────── non-EVM networks ─────────
const NETS = {
  sol: { devnet: { id: 'solana:devnet', rpc: 'https://api.devnet.solana.com', test: true }, testnet: { id: 'solana:testnet', rpc: 'https://api.testnet.solana.com', test: true }, mainnet: { id: 'solana:mainnet', rpc: 'https://api.mainnet-beta.solana.com', test: false } },
  sui: { testnet: { id: 'sui:testnet', rpc: 'https://fullnode.testnet.sui.io:443', test: true }, devnet: { id: 'sui:devnet', rpc: 'https://fullnode.devnet.sui.io:443', test: true }, mainnet: { id: 'sui:mainnet', rpc: 'https://fullnode.mainnet.sui.io:443', test: false } },
  tron: { nile: { id: 'nile', rpc: 'https://nile.trongrid.io', test: true }, shasta: { id: 'shasta', rpc: 'https://api.shasta.trongrid.io', test: true }, mainnet: { id: 'mainnet', rpc: 'https://api.trongrid.io', test: false } },
  near: { testnet: { id: 'near:testnet', rpc: 'https://test.rpc.fastnear.com', test: true, networkId: 'testnet' }, mainnet: { id: 'near:mainnet', rpc: 'https://free.rpc.fastnear.com', test: false, networkId: 'mainnet' } },
  inj: { 'injective-888': { id: 'injective-888', rpc: 'https://testnet.sentry.lcd.injective.network', test: true }, 'injective-1': { id: 'injective-1', rpc: 'https://sentry.lcd.injective.network', test: false } },
};
const DEFAULT_NET = { sol: 'devnet', sui: 'testnet', tron: 'nile', near: 'testnet', inj: 'injective-888' };
const RPC_OPT = { sol: 'sol-rpc', sui: 'sui-rpc', tron: 'tron-rpc', near: 'near-rpc', inj: 'inj-lcd' };
const netAllowed = (n) => n.test || ALLOW_MAINNET;
const active = {};
for (const fam of Object.keys(NETS)) {
  const name = opt(`${fam}-net`, DEFAULT_NET[fam]);
  if (!NETS[fam][name]) { console.error(`unknown --${fam}-net ${name}; choose: ${Object.keys(NETS[fam]).join(', ')}`); process.exit(1); }
  if (opt(RPC_OPT[fam])) NETS[fam][name] = { ...NETS[fam][name], rpc: opt(RPC_OPT[fam]) };
  active[fam] = NETS[fam][name];
  if (KEYS[fam] && !netAllowed(active[fam])) { console.error(`${fam} network ${active[fam].id} is not a testnet; use --allow-mainnet`); process.exit(1); }
}
function pickNet(fam, req) { // resolve + gate + (optionally) follow the dapp's requested network
  let n = active[fam];
  if (req) { n = Object.entries(NETS[fam]).find(([k, v]) => k === req || v.id === req)?.[1]; if (!n) throw E(4902, `unknown ${fam} network ${req}`); }
  if (!netAllowed(n)) throw E(4001, `${fam} ${n.id} blocked: not a testnet (use --allow-mainnet)`);
  if (n !== active[fam]) {
    if (LOCK_CHAIN) throw E(4001, `bridge locked to ${fam} ${active[fam].id}`);
    active[fam] = n; say(`${fam} network →`, n.id); log('switchNet', { fam, id: n.id });
  }
  return n;
}

let chainId = START_CHAIN;
if (!CHAINS.has(chainId)) await resolveChain(chainId);
if (!CHAINS.has(chainId)) { console.error(`unknown start chain ${chainId}; add it via --chains-file or --rpc`); process.exit(1); }
if (!chainAllowed(CHAINS.get(chainId))) { console.error(`chain ${chainId} (${CHAINS.get(chainId).name}) is not a testnet; use --allow-mainnet`); process.exit(1); }
say(`${VERSION}`);
say(`evm  ${ADDRESS}  chain ${chainId} (${CHAINS.get(chainId).name})`);
if (KEYS.sol) say(`sol  ${KEYS.sol.address}  ${active.sol.id}`);
if (KEYS.sui) say(`sui  ${KEYS.sui.address}  ${active.sui.id}`);
if (KEYS.tron) say(`tron ${KEYS.tron.base58}  ${active.tron.id}`);
if (KEYS.near) say(`near ${KEYS.near.accountId}  ${active.near.id}`);
if (KEYS.inj) say(`inj  ${KEYS.inj.bech32}  ${active.inj.id}  (+ EVM ${KEYS.inj.evm})`);
log('start', { version: VERSION, credits: CREDITS, families: ['evm', ...Object.keys(KEYS)] });

// ───────── balance pre-flight + scan (from Chain Scout) ─────────
const withTimeout = (p, ms, what = 'timeout') => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what)), ms))]);
async function balanceOf(id, ms = 8000) { return withTimeout((await getProvider(id)).getBalance(ADDRESS), ms); }
async function fundsCheck(value) { // returns an error reply, or null when OK / can't tell
  if (flag('skip-preflight')) return null;
  let bal; try { bal = await balanceOf(chainId, 6000); } catch { return null; } // unknown ≠ blocked
  const sym = CHAINS.get(chainId)?.symbol ?? 'native';
  if (bal === 0n) return err(-32000, `sandbox wallet has 0 ${sym} on chain ${chainId} — fund ${ADDRESS} first`);
  if (bal < value) return err(-32000, `insufficient funds: have ${formatEther(bal)} ${sym}, need ≥ ${formatEther(value)}`);
  return null;
}
async function preflightLog(id) {
  if (flag('skip-preflight') || flag('selftest')) return;
  const c = CHAINS.get(id);
  try {
    const b = await balanceOf(id);
    say(`balance [${id} ${c.name}]: ${formatUnits(b, c.decimals ?? 18)} ${c.symbol}${b === 0n ? '  ⚠ ZERO — fund this address (faucet) before dapp txs' : ''}`);
  } catch (e) { say(`balance [${id}]: unavailable (${e.message})`); }
}
async function scanBalances(spec) {
  let ids;
  if (spec === 'active') ids = [chainId];
  else if (spec === 'testnets' || spec === 'testnets-all') {
    if (spec === 'testnets-all') ingestEvm(await loadChainlist());
    ids = [...CHAINS.values()].filter((c) => c.testnet && !c.deprecated).map((c) => c.id);
  } else ids = spec.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  for (const id of ids) if (!CHAINS.has(id)) await resolveChain(id);
  ids = ids.filter((id) => CHAINS.has(id));
  say(`scanning ${ids.length} chains for ${ADDRESS} …`);
  const rows = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, async () => {
    while (i < ids.length) {
      const id = ids[i++]; const c = CHAINS.get(id);
      try { const b = await balanceOf(id); rows.push({ id, name: c.name, sym: c.symbol, bal: formatUnits(b, c.decimals ?? 18), raw: b }); }
      catch (e) { rows.push({ id, name: c.name, sym: c.symbol, err: e.message.slice(0, 50) }); }
    }
  }));
  rows.sort((a, b) => (b.raw ?? -1n) > (a.raw ?? -1n) ? 1 : -1);
  for (const r of rows.filter((r) => r.raw > 0n)) console.log(`  ${String(r.id).padEnd(10)} ${r.name.padEnd(22)} ${r.bal} ${r.sym}`);
  const zero = rows.filter((r) => r.raw === 0n).length, bad = rows.filter((r) => r.err).length;
  say(`funded: ${rows.filter((r) => r.raw > 0n).length} · empty: ${zero} · unreachable: ${bad}`);
  return rows;
}

// ───────── RPC handlers ─────────
const callBatches = new Map(); // EIP-5792 batch id → {chainId, hashes}
const ok = (result, events = []) => ({ result, events });
const err = (code, message) => ({ error: { code, message } });
const chainEvents = (id) => [['chainChanged', hex(id)]];

function decodeMessage(m) {
  if (isHexString(m)) { const b = getBytes(m); try { return toUtf8String(b); } catch { return b; } }
  return m;
}

async function addChain(p) {
  const id = Number(p.chainId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('bad chainId');
  const rpcs = (p.rpcUrls || []).map(checkRpcUrl);
  const known = CHAINS.get(id);
  if (known) { // never let a dapp replace RPCs of a chain we already know; just accept
    return known;
  }
  if (!rpcs.length) throw new Error('no rpcUrls');
  const name = String(p.chainName || `chain ${id}`).slice(0, 60);
  const c = { id, name, symbol: p.nativeCurrency?.symbol || 'ETH', rpc: rpcs, testnet: TESTNET_NAME.test(name) };
  CHAINS.set(id, c);
  await getProvider(id); // verifies the endpoint really is that chain
  log('addChain', c);
  return c;
}

// ── EVM ──
async function evmHandle(method, params = [], origin) {
  const trusted = allowedOrigins.has(origin);
  switch (method) {
    case 'eth_chainId': return ok(hex(chainId));
    case 'net_version': return ok(String(chainId));
    case 'eth_accounts': return ok(trusted ? [ADDRESS] : []);
    case 'eth_requestAccounts':
      if (!trusted) return err(4001, `origin not allowed: ${origin}`);
      return ok([ADDRESS]);
    case 'wallet_requestPermissions':
    case 'wallet_getPermissions':
      return ok([{ parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [ADDRESS] }] }]);
    case 'wallet_revokePermissions': return ok(null);
    case 'wallet_watchAsset': return ok(true);
    case 'wallet_getCapabilities': return ok({});

    case 'wallet_switchEthereumChain': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const id = Number(params[0]?.chainId);
      const c = CHAINS.get(id) ?? await resolveChain(id);
      if (!c) return err(4902, `unrecognized chain ${id}; call wallet_addEthereumChain first`);
      if (id === chainId) return ok(null);
      if (LOCK_CHAIN) return err(4001, `bridge locked to chain ${chainId}`);
      if (!chainAllowed(c)) return err(4001, `${c.name} (${id}) blocked: not a testnet (use --allow-mainnet)`);
      await getProvider(id);
      chainId = id; say('chain →', id, c.name); log('switchChain', { origin, id }); preflightLog(id);
      return ok(null, chainEvents(id));
    }
    case 'wallet_addEthereumChain': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const c = await addChain(params[0] || {});
      if (c.id === chainId) return ok(null);
      if (LOCK_CHAIN) return err(4001, `bridge locked to chain ${chainId}`);
      if (!chainAllowed(c)) { return err(4001, `${c.name} (${c.id}) blocked: not a testnet (use --allow-mainnet)`); }
      chainId = c.id; say('chain →', c.id, c.name); log('switchChain', { origin, id: c.id, added: true }); preflightLog(c.id);
      return ok(null, chainEvents(c.id));
    }

    case 'wallet_sendCalls': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const b = params[0] || {};
      if (b.chainId && Number(b.chainId) !== chainId) return err(4901, `calls chainId ${Number(b.chainId)} != active ${chainId}`);
      if (b.from && b.from.toLowerCase() !== ADDRESS) return err(4100, 'from mismatch');
      const calls = b.calls || [];
      const total = calls.reduce((a, c) => a + BigInt(c.value || 0), 0n);
      if (total > MAX_VALUE) return err(4001, `batch value ${formatEther(total)} exceeds cap ${formatEther(MAX_VALUE)}`);
      log('wallet_sendCalls', { origin, chainId, n: calls.length, value: formatEther(total) });
      const fe = await fundsCheck(total); if (fe) return fe;
      const s = await signerFor(chainId); const hashes = [];
      for (const c of calls) {
        const tx = await s.sendTransaction({ to: c.to, data: c.data, value: c.value ? BigInt(c.value) : 0n, chainId });
        hashes.push(tx.hash); say(`tx [${chainId}]`, tx.hash); await tx.wait();
      }
      const id = hashes.at(-1) ?? '0x';
      callBatches.set(id, { chainId, hashes });
      return ok({ id });
    }
    case 'wallet_getCallsStatus': {
      const id = typeof params[0] === 'string' ? params[0] : params[0]?.id;
      const b = callBatches.get(id);
      if (!b) return err(-32602, 'unknown batch id');
      const pr = await getProvider(b.chainId);
      const rc = await Promise.all(b.hashes.map((h) => pr.getTransactionReceipt(h)));
      const done = rc.every(Boolean);
      return ok({
        version: '2.0.0', id, chainId: hex(b.chainId), atomic: false,
        status: !done ? 100 : rc.every((r) => r.status === 1) ? 200 : 500,
        receipts: rc.filter(Boolean).map((r) => ({
          logs: r.logs.map((l) => ({ address: l.address, data: l.data, topics: [...l.topics] })),
          status: hex(r.status), blockHash: r.blockHash, blockNumber: hex(r.blockNumber),
          gasUsed: hex(r.gasUsed), transactionHash: r.hash,
        })),
      });
    }

    case 'personal_sign': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const [msg, addr] = params;
      if (addr && addr.toLowerCase() !== ADDRESS) return err(4100, 'address mismatch');
      const m = decodeMessage(msg);
      log('personal_sign', { origin, chainId, preview: typeof m === 'string' ? m.slice(0, 500) : '[binary]' });
      return ok(await baseSigner.signMessage(m));
    }
    case 'eth_signTypedData_v4':
    case 'eth_signTypedData_v3':
    case 'eth_signTypedData': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const [addr, raw] = params;
      if (addr && addr.toLowerCase() !== ADDRESS) return err(4100, 'address mismatch');
      const td = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const { EIP712Domain, ...types } = td.types;
      if (td.domain?.chainId != null && Number(td.domain.chainId) !== chainId) return err(4901, `typed-data chainId ${td.domain.chainId} != active ${chainId}`);
      log('signTypedData', { origin, chainId, domain: td.domain, primaryType: td.primaryType });
      return ok(await baseSigner.signTypedData(td.domain, types, td.message));
    }
    case 'eth_sign': return err(4200, 'eth_sign disabled (blind signing)');

    case 'eth_sendTransaction':
    case 'eth_signTransaction': {
      if (!trusted) return err(4100, 'unauthorized origin');
      const t = params[0] || {};
      if (t.from && t.from.toLowerCase() !== ADDRESS) return err(4100, 'from mismatch');
      if (t.chainId && Number(t.chainId) !== chainId) return err(4901, `tx chainId ${Number(t.chainId)} != active ${chainId}`);
      const value = t.value ? BigInt(t.value) : 0n;
      if (value > MAX_VALUE) return err(4001, `value ${formatEther(value)} exceeds cap ${formatEther(MAX_VALUE)} ${CHAINS.get(chainId).symbol}`);
      const req = { to: t.to, data: t.data ?? t.input, value, chainId };
      if (t.gas ?? t.gasLimit) req.gasLimit = BigInt(t.gas ?? t.gasLimit);
      if (t.maxFeePerGas) req.maxFeePerGas = BigInt(t.maxFeePerGas);
      if (t.maxPriorityFeePerGas) req.maxPriorityFeePerGas = BigInt(t.maxPriorityFeePerGas);
      if (t.gasPrice && !req.maxFeePerGas) req.gasPrice = BigInt(t.gasPrice);
      if (t.nonce != null) req.nonce = Number(t.nonce);
      log(method, { origin, chainId, to: t.to, value: formatEther(value), data: (req.data || '').slice(0, 74) });
      if (method === 'eth_sendTransaction') { const fe = await fundsCheck(value); if (fe) return fe; }
      const s = await signerFor(chainId);
      if (method === 'eth_signTransaction') return ok(await s.signTransaction(await s.populateTransaction(req)));
      const sent = await s.sendTransaction(req);
      say(`tx [${chainId}]`, sent.hash);
      return ok(sent.hash);
    }

    default: // read-only passthrough to the ACTIVE chain's RPC
      if (/^(eth_|net_|web3_)/.test(method)) {
        if (method === 'eth_sendRawTransaction' && !trusted) return err(4100, 'unauthorized origin');
        try { return ok(await (await getProvider(chainId)).send(method, params)); }
        catch (e) { return err(Number.isInteger(e.code) ? e.code : -32603, e.shortMessage || e.message); }
      }
      return err(4200, `unsupported method ${method}`);
  }
}

// ── Solana (Wallet Standard + legacy window.solana) ──
async function solHandle(m, params, origin) {
  const k = KEYS.sol; const p = params[0] || {};
  switch (m) {
    case 'connect': return ok({ address: k.address, pub: b64(k.pub) });
    case 'signMessage': {
      const msg = Buffer.from(p.message, 'base64');
      if (looksLikeSolTx(msg, k.pub)) return err(4100, 'refused: message parses as a Solana transaction (use signTransaction)');
      log('sol.signMessage', { origin, len: msg.length, preview: /^[\x20-\x7e\s]*$/.test(msg.toString('latin1')) ? msg.toString('utf8').slice(0, 300) : '[binary]' });
      return ok({ signature: b64(k.sign(msg)) });
    }
    case 'signTransaction':
    case 'signAndSendTransaction': {
      const net = pickNet('sol', p.chain);
      const { signed, sig } = solSignTx(Buffer.from(p.tx, 'base64'), k);
      log(`sol.${m}`, { origin, net: net.id, bytes: signed.length, sha256: sha256(signed).toString('hex').slice(0, 16) });
      if (m === 'signTransaction') return ok({ signedTx: b64(signed), signature: b64(sig), signatureB58: b58enc(sig) });
      if (!flag('skip-preflight')) {
        try { const bal = await rpcJson(net.rpc, 'getBalance', [k.address], 6000); if (bal?.value === 0) return err(-32000, `sandbox wallet has 0 SOL on ${net.id} — fund ${k.address} first`); } catch { /* unknown ≠ blocked */ }
      }
      const id = await rpcJson(net.rpc, 'sendTransaction', [b64(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      say(`sol tx [${net.id}]`, id);
      return ok({ signature: b64(b58dec(id)), signatureB58: id });
    }
    default: return err(4200, `unsupported sol method ${m}`);
  }
}

// ── Sui (Wallet Standard; needs @mysten/sui) ──
const suiClients = new Map();
async function suiClient(net) {
  if (suiClients.has(net.id)) return suiClients.get(net.id);
  const m = await import('@mysten/sui/client').catch(() => import('@mysten/sui/jsonRpc')).catch(() => { throw E(-32000, 'npm i @mysten/sui'); });
  const C = m.SuiClient ?? m.SuiJsonRpcClient; const c = new C({ url: net.rpc, network: net.id.split(':')[1] });
  suiClients.set(net.id, c); return c;
}
async function suiHandle(m, params, origin) {
  const k = KEYS.sui; const p = params[0] || {};
  switch (m) {
    case 'connect': return ok({ address: k.address, pub: b64(k.pub) });
    case 'signPersonalMessage': {
      const msg = Buffer.from(p.message, 'base64'); log('sui.signPersonalMessage', { origin, len: msg.length });
      const r = await k.kp.signPersonalMessage(msg); return ok({ bytes: r.bytes, signature: r.signature });
    }
    case 'signTransaction':
    case 'signAndExecuteTransaction': {
      const net = pickNet('sui', p.chain); const client = await suiClient(net);
      const { Transaction } = await import('@mysten/sui/transactions');
      const tx = Transaction.from(p.txJson); tx.setSenderIfNotSet(k.address);
      const bytes = await tx.build({ client });
      log(`sui.${m}`, { origin, net: net.id, bytes: bytes.length });
      const s = await k.kp.signTransaction(bytes);
      if (m === 'signTransaction') return ok({ bytes: s.bytes, signature: s.signature });
      const res = await client.executeTransactionBlock({ transactionBlock: bytes, signature: s.signature, options: { showRawEffects: true } });
      say(`sui tx [${net.id}]`, res.digest);
      return ok({ digest: res.digest, bytes: s.bytes, signature: s.signature, effects: res.rawEffects ? b64(res.rawEffects) : '' });
    }
    default: return err(4200, `unsupported sui method ${m}`);
  }
}

// ── TRON (tronLink / tronWeb shim; signing done natively, no tronweb needed) ──
const tronMsgHash = (msg) => { const b = typeof msg === 'string' && isHexString(msg) ? Buffer.from(getBytes(msg)) : Buffer.from(String(msg)); return keccak256(Buffer.concat([Buffer.from(`\x19TRON Signed Message:\n${b.length}`), b])); };
async function tronHandle(m, params, origin) {
  const k = KEYS.tron; const p = params[0];
  switch (m) {
    case 'tron_requestAccounts': return ok({ code: 200, message: 'ok' });
    case 'tron_accounts': return ok([k.base58]);
    case 'trx_signMessageV2': {
      log('tron.signMessageV2', { origin, preview: String(p).slice(0, 300) });
      const s = secpSign(tronMsgHash(p), k.key);
      return ok('0x' + s.rs.toString('hex') + (27 + s.yParity).toString(16));
    }
    case 'trx_sign': {
      const tx = p; if (!tx?.raw_data_hex || !tx?.txID) return err(4100, 'refused: transaction lacks raw_data_hex/txID (cannot verify what is being signed)');
      if (sha256(Buffer.from(tx.raw_data_hex, 'hex')).toString('hex') !== String(tx.txID).toLowerCase()) return err(4100, 'refused: txID does not match sha256(raw_data_hex)');
      const net = pickNet('tron');
      const v = tx.raw_data?.contract?.[0]?.parameter?.value || {}; const sun = BigInt(v.amount ?? v.call_value ?? 0);
      if (sun > parseUnits(MAX_STR, 6)) return err(4001, `value ${formatUnits(sun, 6)} TRX exceeds cap ${MAX_STR} (checked against raw_data JSON)`);
      log('tron.sign', { origin, net: net.id, txID: tx.txID, contract: tx.raw_data?.contract?.[0]?.type, trx: formatUnits(sun, 6) });
      const s = secpSign('0x' + tx.txID, k.key);
      return ok({ ...tx, signature: [s.rs.toString('hex') + (s.yParity ? '01' : '00')] });
    }
    default: return err(4200, `unsupported tron method ${m}`);
  }
}

// ── NEAR (window.nearWallet; NEP-413 signMessage native, txs via near-api-js v5) ──
const u32le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const borshStr = (s) => { const b = Buffer.from(s); return Buffer.concat([u32le(b.length), b]); };
function nep413Hash(message, nonce, recipient, callbackUrl) {
  if (nonce.length !== 32) throw E(-32602, 'NEP-413 nonce must be 32 bytes');
  const payload = Buffer.concat([borshStr(message), nonce, borshStr(recipient), callbackUrl ? Buffer.concat([Buffer.from([1]), borshStr(callbackUrl)]) : Buffer.from([0])]);
  return sha256(Buffer.concat([u32le(2147484061), payload])); // 2^31 + 413
}
async function nearSend(receiverId, actions, net) {
  const nj = await import('near-api-js').catch(() => { throw E(-32000, 'npm i near-api-js@5 bn.js'); });
  const { providers, transactions, utils, KeyPair } = nj;
  if (!providers || !transactions || !utils?.serialize) throw E(-32000, 'near-api-js v5 API required (npm i near-api-js@5 bn.js)');
  const BNc = (await import('bn.js').catch(() => null))?.default; const num = (v) => (BNc ? new BNc(String(v)) : BigInt(v));
  const acts = actions.map((a) => {
    const pr = a.params || {};
    if (a.type === 'Transfer') return transactions.transfer(num(pr.deposit ?? 0));
    if (a.type === 'FunctionCall') return transactions.functionCall(pr.methodName, pr.args ?? {}, num(pr.gas ?? '30000000000000'), num(pr.deposit ?? 0));
    throw E(-32601, `unsupported NEAR action ${a.type} (only Transfer / FunctionCall)`);
  });
  const k = KEYS.near; const kp = KeyPair.fromString(k.secret); const provider = new providers.JsonRpcProvider({ url: net.rpc });
  const ak = await provider.query({ request_type: 'view_access_key', finality: 'optimistic', account_id: k.accountId, public_key: k.publicKey });
  const block = await provider.block({ finality: 'final' });
  const tx = transactions.createTransaction(k.accountId, utils.PublicKey.from(k.publicKey), receiverId, Number(ak.nonce) + 1, acts, utils.serialize.base_decode(block.header.hash));
  const hash = sha256(utils.serialize.serialize(transactions.SCHEMA.Transaction, tx));
  const signed = new transactions.SignedTransaction({ transaction: tx, signature: new transactions.Signature({ keyType: tx.publicKey.keyType, data: kp.sign(hash).signature }) });
  return provider.sendTransaction(signed);
}
function nearCap(actions) {
  let tot = 0n; for (const a of actions || []) tot += BigInt(a.params?.deposit ?? 0);
  if (tot > parseUnits(MAX_STR, 24)) throw E(4001, `deposit ${formatUnits(tot, 24)} NEAR exceeds cap ${MAX_STR}`);
}
async function nearHandle(m, params, origin) {
  const k = KEYS.near; const p = params[0] || {};
  const acct = { accountId: k.accountId, publicKey: k.publicKey };
  switch (m) {
    case 'signIn': return ok([acct]);
    case 'getAccounts': return ok([acct]);
    case 'signOut': return ok(null);
    case 'signMessage': {
      const h = nep413Hash(String(p.message), Buffer.isBuffer(p.nonce) ? p.nonce : Buffer.from(p.nonce, 'base64'), String(p.recipient), p.callbackUrl);
      log('near.signMessage', { origin, recipient: p.recipient, preview: String(p.message).slice(0, 300) });
      return ok({ accountId: k.accountId, publicKey: k.publicKey, signature: b64(k.sign(h)) });
    }
    case 'signAndSendTransaction': {
      const net = pickNet('near'); nearCap(p.actions);
      log('near.signAndSend', { origin, net: net.id, receiverId: p.receiverId, actions: (p.actions || []).map((a) => a.type) });
      return ok(await nearSend(p.receiverId, p.actions || [], net));
    }
    case 'signAndSendTransactions': {
      const net = pickNet('near'); const out = [];
      for (const t of p.transactions || []) nearCap(t.actions);
      for (const t of p.transactions || []) { log('near.signAndSend', { origin, net: net.id, receiverId: t.receiverId }); out.push(await nearSend(t.receiverId, t.actions || [], net)); }
      return ok(out);
    }
    default: return err(4200, `unsupported near method ${m}`);
  }
}

// ── Injective cosmos (window.keplr; EVM side is served by the EVM provider on chain 1439/1776) ──
async function injHandle(m, params, origin) {
  const k = KEYS.inj; const p = params[0];
  switch (m) {
    case 'enable': { for (const id of [].concat(p)) pickNet('inj', id); return ok(null); }
    case 'signDirect': {
      const net = pickNet('inj', p.chainId);
      if (p.signer !== k.bech32) return err(4100, `signer mismatch (${p.signer} != ${k.bech32})`);
      if (p.doc.chainId !== net.id) return err(4901, `doc chainId ${p.doc.chainId} != ${net.id}`);
      const body = Buffer.isBuffer(p.doc.bodyBytes) ? p.doc.bodyBytes : Buffer.from(p.doc.bodyBytes, 'base64');
      const auth = Buffer.isBuffer(p.doc.authInfoBytes) ? p.doc.authInfoBytes : Buffer.from(p.doc.authInfoBytes, 'base64');
      const sb = signDocBytes(body, auth, p.doc.chainId, p.doc.accountNumber);
      log('inj.signDirect', { origin, net: net.id, body: sha256(body).toString('hex').slice(0, 16), bytes: sb.length, note: 'msgs not decoded; value cap not enforced' });
      return ok({ signature: b64(secpSign(keccak256(sb), k.key).rs), pub: b64(k.pub) });
    }
    case 'signArbitrary': { // ADR-36
      const [chainIdArg, signer, data] = params; pickNet('inj', chainIdArg);
      if (signer !== k.bech32) return err(4100, 'signer mismatch');
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
      const doc = sortKeys({ chain_id: '', account_number: '0', sequence: '0', fee: { gas: '0', amount: [] }, msgs: [{ type: 'sign/MsgSignData', value: { signer, data: b64(bytes) } }], memo: '' });
      log('inj.signArbitrary', { origin, preview: bytes.toString('utf8').slice(0, 200) });
      return ok({ signature: b64(secpSign(keccak256(Buffer.from(JSON.stringify(doc))), k.key).rs), pub: b64(k.pub) });
    }
    case 'sendTx': {
      const net = pickNet('inj', p.chainId); const mode = String(p.mode || 'sync').toLowerCase() === 'async' ? 'BROADCAST_MODE_ASYNC' : 'BROADCAST_MODE_SYNC';
      const tx = Buffer.isBuffer(p.tx) ? p.tx : Buffer.from(p.tx, 'base64');
      const r = await postJson(`${net.rpc}/cosmos/tx/v1beta1/txs`, { tx_bytes: b64(tx), mode });
      const tr = r.tx_response || {};
      if (tr.code) return err(-32000, `broadcast failed (code ${tr.code}): ${String(tr.raw_log || '').slice(0, 200)}`);
      log('inj.sendTx', { origin, net: net.id, txhash: tr.txhash }); say(`inj tx [${net.id}]`, tr.txhash);
      return ok({ txhash: tr.txhash });
    }
    default: return err(4200, `unsupported inj method ${m}`);
  }
}

// ── router ──
const FAM_HANDLERS = { sol: solHandle, sui: suiHandle, tron: tronHandle, near: nearHandle, inj: injHandle };
async function route(fam, method, params, origin) {
  try {
    if (fam === 'evm' || !fam) return await evmHandle(method, params, origin);
    const h = FAM_HANDLERS[fam];
    if (!h || !KEYS[fam]) return err(4200, `family ${fam} not enabled`);
    if (!allowedOrigins.has(origin)) return err(fam === 'tron' && method === 'tron_requestAccounts' ? 4001 : 4100, `unauthorized origin ${origin}`);
    return await h(method, params ?? [], origin);
  } catch (e) { return err(e.code === 'ACTION_REJECTED' ? 4001 : Number.isInteger(e.code) ? e.code : -32603, e.shortMessage || e.message); }
}

// ───────── selftest ─────────
if (flag('selftest')) {
  let fails = 0;
  const t = (name, cond) => { console.log(cond ? 'PASS' : 'FAIL', name); if (!cond) fails++; };
  const handle = (m, p, o) => route('evm', m, p, o);
  const O = 'https://test.dapp'; allowedOrigins.add(O);
  t('accounts (trusted)', (await handle('eth_requestAccounts', [], O)).result?.[0] === ADDRESS);
  t('accounts (untrusted)', (await handle('eth_accounts', [], 'https://evil.x')).result.length === 0);
  const ps = await handle('personal_sign', ['0x68656c6c6f', ADDRESS], O);
  t('personal_sign recovers', verifyMessage('hello', ps.result).toLowerCase() === ADDRESS);
  t('personal_sign untrusted refused', (await handle('personal_sign', ['0x00', ADDRESS], 'https://evil.x')).error?.code === 4100);
  const td = { domain: { name: 'X', chainId, version: '1' }, types: { EIP712Domain: [], Msg: [{ name: 'a', type: 'string' }] }, primaryType: 'Msg', message: { a: 'hi' } };
  const sg = await handle('eth_signTypedData_v4', [ADDRESS, JSON.stringify(td)], O);
  t('typedData recovers', verifyTypedData(td.domain, { Msg: td.types.Msg }, td.message, sg.result).toLowerCase() === ADDRESS);
  t('typedData wrong chain refused', (await handle('eth_signTypedData_v4', [ADDRESS, JSON.stringify({ ...td, domain: { ...td.domain, chainId: 999 } })], O)).error?.code === 4901);
  t('eth_sign refused', (await handle('eth_sign', [ADDRESS, '0x00'], O)).error?.code === 4200);
  t('value cap', (await handle('eth_sendTransaction', [{ to: ADDRESS, value: '0xde0b6b3a7640000' }], O)).error?.code === 4001);
  t('tx wrong chainId refused', (await handle('eth_sendTransaction', [{ to: ADDRESS, chainId: '0x1' }], O)).error?.code === 4901);
  const sw = await handle('wallet_switchEthereumChain', [{ chainId: hex(11155111) }], O);
  t('switch testnet ok + event', sw.result === null && sw.events?.[0]?.[0] === 'chainChanged' && chainId === 11155111);
  t('switch mainnet refused', (await handle('wallet_switchEthereumChain', [{ chainId: '0x1' }], O)).error?.code === 4001 && chainId === 11155111);
  t('switch Injective EVM mainnet refused', (await handle('wallet_switchEthereumChain', [{ chainId: hex(1776) }], O)).error?.code === 4001);
  t('switch unknown → 4902', (await handle('wallet_switchEthereumChain', [{ chainId: '0x1d4c1' }], O)).error?.code === 4902);
  let blocked = false; try { await evmHandle('wallet_addEthereumChain', [{ chainId: '0x1d4c1', rpcUrls: ['http://169.254.169.254/'] }], O); } catch { blocked = true; }
  t('addChain private/metadata rpc blocked', blocked);
  t('net_version/chainId track', (await handle('eth_chainId', [], O)).result === hex(11155111));
  chainId = 11155111;
  ingestChainlist([
    { chainId: 123456, name: 'Foo Testnet', rpc: ['https://rpc.foo.io', 'https://x.io/${KEY}', 'http://insecure.io', 'https://127.0.0.1/rpc'], nativeCurrency: { symbol: 'FOO' } },
    { chainId: 123457, name: 'Bar Mainnet', rpc: ['https://rpc.bar.io'], nativeCurrency: { symbol: 'BAR' } },
  ]);
  t('chainlist ingest filters rpcs', CHAINS.get(123456)?.rpc.length === 1 && CHAINS.get(123456).testnet === true);
  t('chainlist never overrides builtin', ingestChainlist([{ chainId: 1, name: 'Evil', rpc: ['https://evil.io'] }]) === 0 && CHAINS.get(1).name === 'Ethereum');
  t('switch to auto-resolved chain', (await handle('wallet_switchEthereumChain', [{ chainId: hex(123456) }], O)).result === null && chainId === 123456);
  t('ingested non-testnet blocked', (await handle('wallet_switchEthereumChain', [{ chainId: hex(123457) }], O)).error?.code === 4001);
  t('sendCalls value cap', (await handle('wallet_sendCalls', [{ chainId: hex(chainId), calls: [{ to: ADDRESS, value: '0xde0b6b3a7640000' }] }], O)).error?.code === 4001);
  t('sendCalls wrong chain', (await handle('wallet_sendCalls', [{ chainId: '0x1', calls: [] }], O)).error?.code === 4901);
  t('getCallsStatus unknown id', (await handle('wallet_getCallsStatus', ['0xabc'], O)).error?.code === -32602);
  // — registry normalizer / keyless / hardening (ported from Chain Scout) —
  const norm = normalizeEvmEntries([
    { chainId: 777, name: 'Dup Net', rpc: ['https://a.io/rpc', 'https://A.io/rpc/'], nativeCurrency: { symbol: 'DUP', decimals: 6 } },
    { chainId: 777, name: 'Dup Net', rpc: ['https://b.io', 'https://c.io/?apikey=1', 'https://10.0.0.5/x', 'https://[::1]/x'] },
    { chainId: 778, name: 'Old Chain', rpc: ['https://old.io'], status: 'deprecated' },
    { chainId: -1, name: 'bad', rpc: ['https://x.io'] }, { chainId: 779, name: 'NoRpc', rpc: [] },
  ]);
  t('normalize merges dupes + filters rpcs', norm.length === 2 && norm[0].rpcs.length === 2 && norm[0].dec === 6 && norm[1].dep === true);
  t('isKeyless', isKeyless('https://rpc.x.io') && !isKeyless('https://rpc.x.io/v2/abcdefghijklmnopqrstuvwxyz123') && !isKeyless('https://rpc.x.io/?key=1'));
  t('private host blocks CGNAT/0.x', isPrivateHost('100.64.1.1') && isPrivateHost('0.0.0.0') && !isPrivateHost('8.8.8.8'));
  // — local mock RPC: balance pre-flight + redirect refusal —
  let BAL = '0x0';
  const srv = http.createServer((rq, rs) => {
    if (rq.url === '/redir') { rs.writeHead(302, { Location: '/' }); return rs.end(); }
    let body = ''; rq.on('data', (d) => (body += d)); rq.on('end', () => {
      const one = (m) => ({ jsonrpc: '2.0', id: m.id, result: m.method === 'eth_getBalance' ? BAL : m.method === 'eth_chainId' ? '0x7a69' : '0x1' });
      const j = JSON.parse(body); rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j)));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  CHAINS.set(31337, { id: 31337, name: 'Mock Testnet', symbol: 'MCK', rpc: [`http://127.0.0.1:${port}/`], testnet: true });
  chainId = 31337;
  BAL = '0x10';
  t('balanceOf reads mock rpc', (await balanceOf(31337)) === 16n);
  const z = await handle('eth_sendTransaction', [{ to: ADDRESS, value: '0x20' }], O);
  t('preflight: insufficient funds refused', z.error?.code === -32000 && /insufficient/.test(z.error.message));
  BAL = '0x0'; await new Promise((r) => setTimeout(r, 400)); // ethers caches 'latest' reads ~250ms
  t('preflight: zero balance refused', /0 MCK/.test((await handle('eth_sendTransaction', [{ to: ADDRESS, value: '0x1' }], O)).error?.message ?? ''));
  t('preflight: sendCalls zero balance refused', (await handle('wallet_sendCalls', [{ chainId: hex(31337), calls: [{ to: ADDRESS, value: '0x1' }] }], O)).error?.code === -32000);
  let redirected = false;
  try { await new JsonRpcProvider(`http://127.0.0.1:${port}/redir`, 31337, { staticNetwork: true }).send('eth_chainId', []); } catch { redirected = true; }
  t('hardened fetch refuses redirects', redirected);
  srv.close();

  // — multichain primitives —
  t('base58 known vector', b58enc(Buffer.from('hello world')) === 'StV1DL6CwTryKyV' && b58dec('StV1DL6CwTryKyV').toString() === 'hello world');
  t('base58 leading zeros roundtrip', b58dec(b58enc(Buffer.from([0, 0, 1, 2]))).equals(Buffer.from([0, 0, 1, 2])));
  t('bech32 known vector', bech32('a', []) === 'a12uel5l');
  const s10 = slip10(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'), [0]);
  t('SLIP-10 ed25519 vector m/0H', s10.toString('hex') === '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3');
  t('route: unknown family refused', (await route('nope', 'x', [], O)).error?.code === 4200);

  // Solana
  const S = KEYS.sol; const solMsg = (kp) => Buffer.concat([Buffer.from([1, 0, 1, 2]), kp, Buffer.alloc(32, 7), Buffer.alloc(32, 9), Buffer.from([0])]);
  const solTx = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), solMsg(S.pub)]);
  const so = await route('sol', 'signTransaction', [{ tx: b64(solTx), chain: 'solana:devnet' }], O);
  const sgn = Buffer.from(so.result?.signedTx ?? '', 'base64');
  t('sol signTransaction verifies', sgn.length === solTx.length && S.verify(solMsg(S.pub), sgn.subarray(1, 65)));
  t('sol v0 message parses', (() => { try { const m0 = Buffer.concat([Buffer.from([0x80]), solMsg(S.pub).subarray(0)]); return parseSolMessage(m0).numReq === 1; } catch { return false; } })());
  const other = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), solMsg(Buffer.alloc(32, 5))]);
  t('sol not-a-signer refused', /not a required signer/.test((await route('sol', 'signTransaction', [{ tx: b64(other), chain: 'solana:devnet' }], O)).error?.message ?? ''));
  t('sol mainnet refused', (await route('sol', 'signTransaction', [{ tx: b64(solTx), chain: 'solana:mainnet' }], O)).error?.code === 4001);
  t('sol signMessage refuses tx-shaped bytes', (await route('sol', 'signMessage', [{ message: b64(solMsg(S.pub)) }], O)).error?.code === 4100);
  const sm = await route('sol', 'signMessage', [{ message: b64(Buffer.from('hello sol')) }], O);
  t('sol signMessage verifies', S.verify(Buffer.from('hello sol'), Buffer.from(sm.result.signature, 'base64')));
  t('sol untrusted origin refused', (await route('sol', 'connect', [], 'https://evil.x')).error?.code === 4100);

  // NEAR (NEP-413)
  const N = KEYS.near; const nonce = Buffer.alloc(32, 3);
  const nm = await route('near', 'signMessage', [{ message: 'hi', recipient: 'x.near', nonce: b64(nonce) }], O);
  t('near NEP-413 verifies', N.verify(nep413Hash('hi', nonce, 'x.near'), Buffer.from(nm.result.signature, 'base64')) && N.accountId.length === 64);
  t('near bad nonce refused', (await route('near', 'signMessage', [{ message: 'hi', recipient: 'x.near', nonce: b64(Buffer.alloc(5)) }], O)).error?.code === -32602);
  t('near deposit cap', (await route('near', 'signAndSendTransaction', [{ receiverId: 'a.near', actions: [{ type: 'Transfer', params: { deposit: '1000000000000000000000000' } }] }], O)).error?.code === 4001);

  // TRON
  const T = KEYS.tron; const raw = '0a02aabb'; const tid = sha256(Buffer.from(raw, 'hex')).toString('hex');
  const mkTx = (amt, id = tid) => ({ txID: id, raw_data_hex: raw, raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { amount: amt } } }] } });
  const tr = await route('tron', 'trx_sign', [mkTx(1000)], O);
  const sigHex = tr.result?.signature?.[0] ?? '';
  t('tron address shape', T.base58.length === 34 && T.base58[0] === 'T' && b58dec(T.base58).subarray(0, 21).toString('hex') === T.hex);
  t('tron tx signature recovers', sigHex.length === 130 && recoverAddress('0x' + tid, Signature.from({ r: '0x' + sigHex.slice(0, 64), s: '0x' + sigHex.slice(64, 128), yParity: Number('0x' + sigHex.slice(128)) })) === T.evm);
  t('tron txID mismatch refused', (await route('tron', 'trx_sign', [mkTx(1000, '00'.repeat(32))], O)).error?.code === 4100);
  t('tron value cap', (await route('tron', 'trx_sign', [mkTx(100000000)], O)).error?.code === 4001);
  t('tron missing raw_data_hex refused', (await route('tron', 'trx_sign', [{ txID: tid, raw_data: {} }], O)).error?.code === 4100);
  const tm = (await route('tron', 'trx_signMessageV2', ['hello'], O)).result;
  t('tron signMessageV2 recovers', recoverAddress(tronMsgHash('hello'), Signature.from({ r: '0x' + tm.slice(2, 66), s: '0x' + tm.slice(66, 130), v: parseInt(tm.slice(130), 16) })) === T.evm);
  t('tron requestAccounts untrusted → 4001', (await route('tron', 'tron_requestAccounts', [], 'https://evil.x')).error?.code === 4001);

  // Injective cosmos
  const J = KEYS.inj; const body = Buffer.from('body'), auth = Buffer.from('auth');
  const doc = { chainId: 'injective-888', bodyBytes: b64(body), authInfoBytes: b64(auth), accountNumber: '12' };
  const jd = await route('inj', 'signDirect', [{ chainId: 'injective-888', signer: J.bech32, doc }], O);
  const sb = signDocBytes(body, auth, 'injective-888', '12'); const js = Buffer.from(jd.result?.signature ?? '', 'base64');
  t('inj bech32 prefix', J.bech32.startsWith('inj1') && J.addr.length === 20);
  t('inj signDirect recovers (ethsecp256k1)', js.length === 64 && [0, 1].some((yp) => SigningKey.recoverPublicKey(keccak256(sb), Signature.from({ r: '0x' + js.subarray(0, 32).toString('hex'), s: '0x' + js.subarray(32).toString('hex'), yParity: yp })) === SigningKey.computePublicKey(J.key, false)));
  t('inj signer mismatch refused', (await route('inj', 'signDirect', [{ chainId: 'injective-888', signer: 'inj1xxx', doc }], O)).error?.code === 4100);
  t('inj mainnet refused', (await route('inj', 'signDirect', [{ chainId: 'injective-1', signer: J.bech32, doc: { ...doc, chainId: 'injective-1' } }], O)).error?.code === 4001);
  t('inj doc chainId mismatch refused', (await route('inj', 'signDirect', [{ chainId: 'injective-888', signer: J.bech32, doc: { ...doc, chainId: 'other-1' } }], O)).error?.code === 4901);
  t('inj ADR-36 signs', (await route('inj', 'signArbitrary', ['injective-888', J.bech32, 'hello'], O)).result?.signature?.length > 80);
  t('protobuf varint', pbVarint(300).equals(Buffer.from([0xac, 0x02])));

  // Sui (only when @mysten/sui is installed)
  if (KEYS.sui) {
    const pm = await route('sui', 'signPersonalMessage', [{ message: b64(Buffer.from('hi sui')) }], O);
    t('sui personal message signs', !!pm.result?.signature && /^0x[0-9a-f]{64}$/.test(KEYS.sui.address));
  } else console.log('SKIP sui (npm i @mysten/sui to enable)');
  console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
}

// ───────── startup: balance pre-flight / optional scan ─────────
if (opt('scan')) { await scanBalances(opt('scan')); if (flag('scan-only')) process.exit(0); }
else if (flag('scan-only')) { await scanBalances('active'); process.exit(0); }
await preflightLog(chainId);

// ───────── injected providers (run in page, no secrets) ─────────
const injected = (cfg) => {
  if (window.__sandboxWallet) return;
  const B = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const U = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const H = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
  const enc = (k, v) => (v instanceof Uint8Array ? { __u8: B(v) } : typeof v === 'bigint' ? v.toString() : v);
  const call = async (fam, method, params) => {
    const r = JSON.parse(await window.__bridgeRpc(JSON.stringify({ fam, method, params: params ?? [] }, enc)));
    if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
    return r;
  };
  const emitter = () => { const l = {}; return { on(e, f) { (l[e] ||= []).push(f); return () => { l[e] = (l[e] || []).filter((x) => x !== f); }; }, emit(e, d) { (l[e] || []).slice().forEach((f) => { try { f(d); } catch {} }); } }; };
  const regStd = (wallet) => { // Wallet Standard registration (both directions)
    const reg = (api) => { try { api.register(wallet); } catch {} };
    try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: reg })); } catch {}
    window.addEventListener('wallet-standard:app-ready', (e) => reg(e.detail));
  };

  // ── EVM: EIP-1193 + EIP-6963 ──
  const listeners = {};
  const emit = (e, d) => (listeners[e] || []).slice().forEach((f) => { try { f(d); } catch {} });
  const provider = {
    isMetaMask: true, isSandboxWallet: true, chainId: null, selectedAddress: null, networkVersion: null,
    async request({ method, params }) {
      const r = await call('evm', method, params);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        const prev = provider.selectedAddress; provider.selectedAddress = r.result[0] ?? null;
        if (provider.selectedAddress !== prev) emit('accountsChanged', r.result);
      }
      if (method === 'eth_chainId') { provider.chainId = r.result; provider.networkVersion = String(parseInt(r.result, 16)); }
      for (const [ev, d] of r.events || []) { if (ev === 'chainChanged') { provider.chainId = d; provider.networkVersion = String(parseInt(d, 16)); } emit(ev, d); }
      return r.result;
    },
    enable() { return this.request({ method: 'eth_requestAccounts' }); },
    send(a, b) { return typeof a === 'string' ? this.request({ method: a, params: b }) : this.request(a); },
    sendAsync(p, cb) { this.request(p).then((result) => cb(null, { id: p.id, jsonrpc: '2.0', result }), cb); },
    isConnected: () => true,
    on(e, f) { (listeners[e] ||= []).push(f); return provider; },
    addListener(e, f) { return provider.on(e, f); },
    once(e, f) { const g = (d) => { provider.removeListener(e, g); f(d); }; return provider.on(e, g); },
    removeListener(e, f) { listeners[e] = (listeners[e] || []).filter((x) => x !== f); return provider; },
    off(e, f) { return provider.removeListener(e, f); },
    removeAllListeners() { for (const k in listeners) delete listeners[k]; return provider; },
    emit,
  };
  window.__sandboxWallet = provider;
  try { Object.defineProperty(window, 'ethereum', { value: provider, writable: true, configurable: true }); } catch { window.ethereum = provider; }
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: cfg.info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  provider.request({ method: 'eth_chainId' }).then((id) => emit('connect', { chainId: id })).catch(() => {});

  // ── Solana: Wallet Standard + legacy window.solana / window.phantom.solana ──
  if (cfg.sol) {
    const S = cfg.sol, pub = U(S.pub), ev = emitter(); let connected = false;
    const chains = ['solana:mainnet', 'solana:devnet', 'solana:testnet'];
    const account = { address: S.address, publicKey: pub, chains, features: ['solana:signTransaction', 'solana:signMessage', 'solana:signAndSendTransaction'], label: 'Sandbox Wallet' };
    const connect = async () => { await call('sol', 'connect'); connected = true; ev.emit('change', { accounts: [account] }); return { accounts: [account] }; };
    const each = async (inputs, fn) => { const out = []; for (const i of inputs) out.push(await fn(i)); return out; };
    regStd({
      version: '1.0.0', name: 'Sandbox Wallet', icon: cfg.icon, chains, get accounts() { return connected ? [account] : []; },
      features: {
        'standard:connect': { version: '1.0.0', connect },
        'standard:disconnect': { version: '1.0.0', disconnect: async () => { connected = false; ev.emit('change', { accounts: [] }); } },
        'standard:events': { version: '1.0.0', on: (e, f) => ev.on(e, f) },
        'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: (...ins) => each(ins, async (i) => ({ signedTransaction: U((await call('sol', 'signTransaction', [{ tx: B(i.transaction), chain: i.chain }])).result.signedTx) })) },
        'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: (...ins) => each(ins, async (i) => ({ signature: U((await call('sol', 'signAndSendTransaction', [{ tx: B(i.transaction), chain: i.chain }])).result.signature) })) },
        'solana:signMessage': { version: '1.0.0', signMessage: (...ins) => each(ins, async (i) => ({ signedMessage: i.message, signature: U((await call('sol', 'signMessage', [{ message: B(i.message) }])).result.signature) })) },
      },
    });
    // legacy Phantom-style provider (best effort: web3.js Transaction / VersionedTransaction objects)
    const pk = { toString: () => S.address, toBase58: () => S.address, toBytes: () => pub, toBuffer: () => pub, equals: (o) => o?.toString?.() === S.address };
    const ser = (tx) => (tx.version !== undefined ? tx.serialize() : tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
    const attach = (tx, r) => {
      const sig = U(r.signature);
      if (tx.version !== undefined) { const i = tx.message.staticAccountKeys.findIndex((k) => k.toBase58() === S.address); if (i >= 0) tx.signatures[i] = sig; }
      else { const e = tx.signatures.find((s) => s.publicKey.toBase58() === S.address); if (e) tx.addSignature(e.publicKey, sig); }
      return tx;
    };
    const lev = emitter();
    const sol = {
      isPhantom: true, isSandboxWallet: true, publicKey: null, isConnected: false,
      connect: async () => { await call('sol', 'connect'); connected = true; sol.publicKey = pk; sol.isConnected = true; lev.emit('connect', pk); return { publicKey: pk }; },
      disconnect: async () => { sol.publicKey = null; sol.isConnected = false; lev.emit('disconnect'); },
      signMessage: async (m) => ({ signature: U((await call('sol', 'signMessage', [{ message: B(m) }])).result.signature), publicKey: pk }),
      signTransaction: async (tx) => attach(tx, (await call('sol', 'signTransaction', [{ tx: B(ser(tx)) }])).result),
      signAllTransactions: async (txs) => { const o = []; for (const tx of txs) o.push(await sol.signTransaction(tx)); return o; },
      signAndSendTransaction: async (tx) => ({ signature: (await call('sol', 'signAndSendTransaction', [{ tx: B(ser(tx)) }])).result.signatureB58 }),
      on: (e, f) => lev.on(e, f), off: () => {}, removeListener: () => {},
    };
    try { window.solana = sol; window.phantom = { solana: sol }; } catch {}
  }

  // ── Sui: Wallet Standard ──
  if (cfg.sui) {
    const S = cfg.sui, pub = U(S.pub), ev = emitter(); let connected = false;
    const chains = ['sui:mainnet', 'sui:testnet', 'sui:devnet'];
    const fts = ['sui:signTransaction', 'sui:signAndExecuteTransaction', 'sui:signPersonalMessage'];
    const account = { address: S.address, publicKey: pub, chains, features: fts, label: 'Sandbox Wallet' };
    regStd({
      version: '1.0.0', name: 'Sandbox Wallet', icon: cfg.icon, chains, get accounts() { return connected ? [account] : []; },
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => { await call('sui', 'connect'); connected = true; ev.emit('change', { accounts: [account] }); return { accounts: [account] }; } },
        'standard:disconnect': { version: '1.0.0', disconnect: async () => { connected = false; ev.emit('change', { accounts: [] }); } },
        'standard:events': { version: '1.0.0', on: (e, f) => ev.on(e, f) },
        'sui:signTransaction': { version: '2.0.0', signTransaction: async (i) => (await call('sui', 'signTransaction', [{ txJson: await i.transaction.toJSON(), chain: i.chain }])).result },
        'sui:signAndExecuteTransaction': { version: '2.0.0', signAndExecuteTransaction: async (i) => (await call('sui', 'signAndExecuteTransaction', [{ txJson: await i.transaction.toJSON(), chain: i.chain }])).result },
        'sui:signPersonalMessage': { version: '1.1.0', signPersonalMessage: async (i) => (await call('sui', 'signPersonalMessage', [{ message: B(i.message) }])).result },
      },
    });
  }

  // ── TRON: tronLink / tronWeb shim (best effort — dapps needing a full TronWeb instance still bring their own) ──
  if (cfg.tron) {
    const T = cfg.tron;
    const tw = {
      ready: true, defaultAddress: { hex: T.hex, base58: T.base58, name: 'Sandbox Wallet', type: 0 },
      trx: {
        sign: async (tx) => (await call('tron', 'trx_sign', [tx])).result,
        signTransaction: async (tx) => (await call('tron', 'trx_sign', [tx])).result,
        signMessageV2: async (m) => (await call('tron', 'trx_signMessageV2', [typeof m === 'string' ? m : B(Uint8Array.from(m))])).result,
      },
    };
    const tl = {
      isTronLink: true, isSandboxWallet: true, ready: false, tronWeb: tw,
      request: async ({ method, params }) => {
        try {
          if (method === 'tron_requestAccounts') {
            const r = await call('tron', 'tron_requestAccounts'); tl.ready = true;
            window.postMessage({ isTronLink: true, message: { action: 'setAccount', data: { address: T.base58 } } }, '*');
            return r.result;
          }
          return (await call('tron', method, params)).result;
        } catch (e) { if (method === 'tron_requestAccounts') return { code: e.code || 4001, message: e.message }; throw e; }
      },
    };
    try { window.tronLink = tl; window.tronWeb = tw; } catch {}
  }

  // ── NEAR: wallet-selector-style injected wallet (best effort; NEAR has no universal injected standard) ──
  if (cfg.near) {
    const f = (m) => async (p) => (await call('near', m, [p])).result;
    window.nearWallet = { id: 'sandbox-wallet', type: 'injected', isSandboxWallet: true, signIn: f('signIn'), signOut: f('signOut'), getAccounts: f('getAccounts'), signMessage: f('signMessage'), signAndSendTransaction: f('signAndSendTransaction'), signAndSendTransactions: f('signAndSendTransactions') };
  }

  // ── Injective cosmos: window.keplr (EVM side is the EIP-1193 provider above on chain 1439 / 1776) ──
  if (cfg.inj) {
    const J = cfg.inj, pubk = U(J.pub), addr = U(J.addr);
    const keyObj = { name: 'Sandbox Wallet', algo: 'ethsecp256k1', pubKey: pubk, address: addr, bech32Address: J.bech32, ethereumHexAddress: J.evm, isNanoLedger: false, isKeystone: false };
    const stdSig = (r) => ({ pub_key: { type: 'tendermint/PubKeySecp256k1', value: r.pub }, signature: r.signature });
    const signer = (cid) => ({ getAccounts: async () => [{ address: J.bech32, algo: 'ethsecp256k1', pubkey: pubk }], signDirect: (a, d) => keplr.signDirect(cid, a, d), signAmino: (a, d) => keplr.signAmino(cid, a, d) });
    const keplr = {
      version: '0.12.0', mode: 'extension', isSandboxWallet: true, defaultOptions: {},
      enable: async (ids) => { await call('inj', 'enable', [ids]); },
      getKey: async (cid) => { await call('inj', 'enable', [cid]); return keyObj; },
      getOfflineSigner: signer, getOfflineSignerOnlyAmino: signer, getOfflineSignerAuto: async (cid) => signer(cid),
      experimentalSuggestChain: async () => {},
      signDirect: async (cid, s, d) => {
        const doc = { bodyBytes: d.bodyBytes, authInfoBytes: d.authInfoBytes, chainId: d.chainId, accountNumber: String(d.accountNumber) };
        const r = (await call('inj', 'signDirect', [{ chainId: cid, signer: s, doc }])).result;
        return { signed: { bodyBytes: d.bodyBytes, authInfoBytes: d.authInfoBytes, chainId: d.chainId, accountNumber: d.accountNumber }, signature: stdSig(r) };
      },
      signAmino: async () => { throw new Error('signAmino unsupported by sandbox wallet (use signDirect / signArbitrary)'); },
      signArbitrary: async (cid, s, data) => stdSig((await call('inj', 'signArbitrary', [cid, s, typeof data === 'string' ? data : data])).result),
      sendTx: async (cid, tx, mode) => H((await call('inj', 'sendTx', [{ chainId: cid, tx, mode }])).result.txhash),
    };
    try { window.keplr = keplr; window.getOfflineSigner = signer; } catch {}
  }
};

const ICON = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="#ff6a1a"/><text x="32" y="43" font-size="34" text-anchor="middle">🦞</text></svg>').toString('base64');
const CFG = { // public info only — no secrets cross into the page
  icon: ICON, info: { uuid: randomUUID(), name: 'Sandbox Wallet', icon: ICON, rdns: 'io.sandbox.wallet' },
  sol: KEYS.sol ? { address: KEYS.sol.address, pub: b64(KEYS.sol.pub) } : null,
  sui: KEYS.sui ? { address: KEYS.sui.address, pub: b64(KEYS.sui.pub) } : null,
  tron: KEYS.tron ? { base58: KEYS.tron.base58, hex: KEYS.tron.hex } : null,
  near: KEYS.near ? { accountId: KEYS.near.accountId, publicKey: KEYS.near.publicKey } : null,
  inj: KEYS.inj ? { bech32: KEYS.inj.bech32, evm: KEYS.inj.evm, pub: b64(KEYS.inj.pub), addr: b64(KEYS.inj.addr) } : null,
};

// ───────── auto-detect + connect (persistent; covers RainbowKit / wagmi / Web3Modal / wallet-adapter / Privy-style modals) ─────────
const AC = {
  wallet: /(sandbox wallet|metamask|browser wallet|injected|ethereum wallet|detected|installed|other wallets?|phantom|solflare|backpack|slush|sui wallet|tronlink|keplr|leap)/i,
  network: /^(switch( network| chain)?|change network|wrong network|switch to .*)$/i,
  connect: /^(connect( wallet)?|log ?in|launch app|enter app|get started)$/i,
  sign: /^(sign( in| message| and continue)?|verify( wallet| signature)?|accept( and sign)?|send message)$/i,
};
async function autoConnect(page) {
  const clicks = new Map();
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) clicks.clear(); });
  const tryClick = async (key, re) => {
    if ((clicks.get(key) || 0) >= 6) return false; // never hammer one control
    const el = page.getByRole('button', { name: re }).or(page.getByRole('link', { name: re })).first();
    if (!(await el.isVisible({ timeout: 80 }).catch(() => false))) return false;
    await el.click({ timeout: 1500 });
    clicks.set(key, (clicks.get(key) || 0) + 1); say(`auto: clicked ${key}`);
    return true;
  };
  while (!page.isClosed()) {
    await page.waitForTimeout(900);
    try {
      const acc = await page.evaluate(() => window.__sandboxWallet?.selectedAddress || window.solana?.isConnected || window.tronLink?.ready).catch(() => null);
      const w = page.getByText(AC.wallet).first();
      if (!acc && await w.isVisible({ timeout: 80 }).catch(() => false)) {
        const k = 'wallet-option'; if ((clicks.get(k) || 0) < 6) { await w.click({ timeout: 1500 }); clicks.set(k, (clicks.get(k) || 0) + 1); say('auto: picked wallet option'); continue; }
      }
      if (await tryClick('switch-network', AC.network)) continue;
      if (!acc && await tryClick('connect', AC.connect)) continue;
      if (acc && await tryClick('sign-in', AC.sign)) continue;
    } catch { /* keep going */ }
  }
}

// ───────── launch / attach ─────────
const { chromium } = await import('playwright').catch(() => { console.error('playwright missing: npm i playwright && npx playwright install chromium'); process.exit(1); });
if (!URL_ && !opt('cdp')) { console.error('need --url (or --cdp to attach)'); process.exit(1); }
const cdp = opt('cdp');
const browser = cdp ? await chromium.connectOverCDP(cdp) : await chromium.launch({ headless: !flag('headed') });
const context = cdp ? browser.contexts()[0] : await browser.newContext({ viewport: { width: 420, height: 900 } });

const QUIET = /^(eth_(chainId|call|getBalance|blockNumber|estimateGas|getCode|gasPrice|feeHistory|getTransactionCount|getBlockByNumber|getLogs|getTransactionReceipt|getTransactionByHash|maxPriorityFeePerGas)|net_version|connect|enable|getAccounts|tron_accounts)$/;
const revive = (k, v) => (v && typeof v === 'object' && typeof v.__u8 === 'string' && Object.keys(v).length === 1 ? Buffer.from(v.__u8, 'base64') : v);
await context.exposeBinding('__bridgeRpc', async (source, payload) => {
  const { fam, method, params } = JSON.parse(payload, revive);
  let origin = ''; try { origin = new URL(source.frame.url()).origin; } catch {}
  const out = await route(fam || 'evm', method, params, origin);
  if (out.error) log('error', { fam, method, origin, code: out.error.code, message: out.error.message });
  if (!QUIET.test(method)) say(`${fam}.${method}`, '←', origin, out.error ? `✗ ${out.error.message}` : '✓');
  return JSON.stringify(out);
});
await context.addInitScript(injected, CFG);

const page = cdp ? (context.pages()[0] ?? await context.newPage()) : await context.newPage();
page.on('pageerror', (e) => log('pageerror', { message: String(e) }));
if (cdp) for (const p of context.pages()) await p.evaluate(injected, CFG).catch(() => {});
if (URL_) await page.goto(URL_, { waitUntil: 'domcontentloaded' });
say('page open:', page.url());
if (!flag('no-autoconnect')) {
  context.on('page', (p) => autoConnect(p).catch(() => {})); // popups / new tabs
  for (const p of (cdp ? context.pages() : [page])) autoConnect(p).catch(() => {});
}

const shutdown = async () => { say('closing'); await browser.close().catch(() => {}); process.exit(0); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
say('bridge live — Ctrl+C to stop. Audit log:', LOG);
