#!/usr/bin/env node
// ============================================================================
//  NFSW GhostBird · Chain Scout (NCS)  v2.1.1
//  Read-only universal balance scanner + WalletConnect probe.
//    EVM  — every chain on chainlist.org (live sync, offline cache) + curated core
//    Non-EVM — Solana · Tron · Sui · Aptos · Cosmos family (+ Injective, any
//              chain-registry chain) · Bitcoin · XRP · NEAR · Stellar · TON
//  Zero npm dependencies for everything except `connect` (Node >= 18).
//  `connect` needs:  npm install @walletconnect/cli-sdk   (+ a Project ID)
//
//  🛠️ built with 🤍 by multi-ai-agent · 🦋 agnarez · 🐉 dra69on · 👾 aoxy
//     ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
//  Never asks for, stores, or transmits keys or seed phrases. No telemetry.
//  Only PUBLIC addresses are ever sent, and only to the RPC/REST endpoints of
//  the chains being scanned (see HELP → privacy).
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const APP = {
  name: 'NFSW GhostBird · Chain Scout',
  short: 'NCS',
  version: '2.1.1',
  credits: 'multi-ai-agent · agnarez · dra69on · aoxy · 0xindy · 0xfinu · zync · claude.ai research © 2026',
};

// ============================== CORE-START ==================================
const M64 = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];

function rotl(x, n) {
  const b = BigInt(n);
  return ((x << b) | (x >> (64n - b))) & M64;
}

function keccakF(s) {
  const C = new Array(5);
  for (let r = 0; r < 24; r++) {
    for (let x = 0; x < 5; x++) C[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) s[y + x] ^= d;
    }
    let t = s[1];
    for (let i = 0; i < 24; i++) {
      const j = PILN[i];
      const b = s[j];
      s[j] = rotl(t, ROTC[i]);
      t = b;
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) C[x] = s[y + x];
      for (let x = 0; x < 5; x++) s[y + x] = C[x] ^ ((~C[(x + 1) % 5] & M64) & C[(x + 2) % 5]);
    }
    s[0] ^= RC[r];
  }
}

// Keccak-256 (Ethereum variant, 0x01 padding — NOT NIST SHA3).
function keccak256(bytes) {
  const rate = 136;
  const padLen = rate - (bytes.length % rate);
  const m = new Uint8Array(bytes.length + padLen);
  m.set(bytes);
  m[bytes.length] ^= 0x01;
  m[m.length - 1] ^= 0x80;
  const s = new Array(25).fill(0n);
  for (let off = 0; off < m.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let v = 0n;
      for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(m[off + i * 8 + k]);
      s[i] ^= v;
    }
    keccakF(s);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let v = s[i];
    for (let k = 0; k < 8; k++) {
      out[i * 8 + k] = Number(v & 0xffn);
      v >>= 8n;
    }
  }
  return out;
}

const toHex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const utf8 = (s) => new TextEncoder().encode(s);
const hexToBytes = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
const concat = (...parts) => {
  const o = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of parts) { o.set(x, p); p += x.length; }
  return o;
};
const sha256 = (u8) => new Uint8Array(createHash('sha256').update(u8).digest());
const dsha256 = (u8) => sha256(sha256(u8));
const trim = (v) => String(v ?? '').trim();
const err = (m) => ({ ok: false, err: m });
// Third-party text (chain names, symbols…): strip control / bidi characters, cap length.
const safeText = (s, n = 48) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n);

// EIP-55 checksum
function toChecksum(addr) {
  const lo = addr.slice(2).toLowerCase();
  const h = toHex(keccak256(utf8(lo)));
  let o = '0x';
  for (let i = 0; i < 40; i++) o += parseInt(h[i], 16) >= 8 ? lo[i].toUpperCase() : lo[i];
  return o;
}

function parseEvm(input) {
  const s = trim(input);
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return err('EVM address must be 0x + 40 hex characters');
  const body = s.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && toChecksum(s) !== s) return err('EIP-55 checksum mismatch — check for typos');
  return { ok: true, addr: toChecksum(s), bytes: hexToBytes(body) };
}

// ------------------------------- Base58 / check -------------------------------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const XRP58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

function b58dec(s, alpha = B58) {
  let n = 0n;
  for (const ch of s) {
    const i = alpha.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.push(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch === alpha[0]) bytes.push(0); else break; }
  return Uint8Array.from(bytes.reverse());
}
function b58enc(u8, alpha = B58) {
  let n = 0n;
  for (const b of u8) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) { s = alpha[Number(n % 58n)] + s; n /= 58n; }
  for (const b of u8) { if (b === 0) s = alpha[0] + s; else break; }
  return s;
}
function b58checkDecode(s, alpha = B58) {
  const raw = b58dec(s, alpha);
  if (!raw || raw.length < 5) return null;
  const body = raw.slice(0, -4);
  const h = dsha256(body);
  for (let i = 0; i < 4; i++) if (h[i] !== raw[raw.length - 4 + i]) return null;
  return body;
}
function b58checkEncode(body, alpha = B58) {
  return b58enc(concat(body, dsha256(body).slice(0, 4)), alpha);
}

function parseSol(input) {
  const s = trim(input);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return err('Solana address must be 32–44 base58 characters');
  const b = b58dec(s);
  return b && b.length === 32 ? { ok: true, addr: s } : err('Not a 32-byte Solana public key');
}

// ----------------------------------- Tron -----------------------------------
const tronFromBytes20 = (b20) => b58checkEncode(concat(Uint8Array.of(0x41), b20));
function parseTron(input) {
  const s = trim(input);
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s)) return err('Tron address must be 34 base58 characters starting with T');
  const body = b58checkDecode(s);
  if (!body || body.length !== 21 || body[0] !== 0x41) return err('Tron address checksum mismatch');
  return { ok: true, addr: s, bytes: body.slice(1) };
}

// ----------------------------------- Bech32 ---------------------------------
const BECH_CS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const BECH_M = 0x2bc830a3;
function bech32Polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= BECH_GEN[i];
  }
  return chk >>> 0;
}
const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
function bech32Decode(str) {
  if (typeof str !== 'string' || str.length < 8 || str.length > 1023) return null;
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null;
  const s = str.toLowerCase();
  const pos = s.lastIndexOf('1');
  if (pos < 1 || pos + 7 > s.length) return null;
  const hrp = s.slice(0, pos);
  for (const ch of hrp) { const cc = ch.charCodeAt(0); if (cc < 33 || cc > 126) return null; }
  const data = [];
  for (const ch of s.slice(pos + 1)) { const i = BECH_CS.indexOf(ch); if (i < 0) return null; data.push(i); }
  const pm = bech32Polymod([...hrpExpand(hrp), ...data]);
  const spec = pm === 1 ? 'bech32' : pm === BECH_M ? 'bech32m' : null;
  return spec ? { hrp, words: data.slice(0, -6), spec } : null;
}
function bech32Encode(hrp, words, spec = 'bech32') {
  const pm = bech32Polymod([...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ (spec === 'bech32m' ? BECH_M : 1);
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((pm >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...words, ...chk].map((i) => BECH_CS[i]).join('');
}
function convertBits(data, from, to, pad) {
  let acc = 0, bits = 0;
  const ret = [];
  const maxv = (1 << to) - 1;
  const maxAcc = (1 << (from + to - 1)) - 1;
  for (const v of data) {
    if (v < 0 || (v >> from) !== 0) return null;
    acc = ((acc << from) | v) & maxAcc;
    bits += from;
    while (bits >= to) { bits -= to; ret.push((acc >> bits) & maxv); }
  }
  if (pad) { if (bits > 0) ret.push((acc << (to - bits)) & maxv); }
  else if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
  return ret;
}

// Cosmos-SDK account / Injective (bech32, 20-byte account or 32-byte contract)
function parseCosmos(input) {
  const s = trim(input);
  const d = bech32Decode(s);
  if (!d || d.spec !== 'bech32') return err('Cosmos address must be valid bech32 (prefix1…)');
  if (!/^[a-z0-9]{1,20}$/.test(d.hrp)) return err('Bad bech32 prefix');
  if (d.hrp === 'bc' || d.hrp === 'tb') return err('That is a Bitcoin address — use --btc');
  const bytes = convertBits(d.words, 5, 8, false);
  if (!bytes || (bytes.length !== 20 && bytes.length !== 32)) return err('Cosmos address must carry 20 or 32 bytes');
  return { ok: true, addr: s.toLowerCase(), hrp: d.hrp, bytes: Uint8Array.from(bytes) };
}
const cosmosAddr = (hrp, bytes) => bech32Encode(hrp, convertBits(Array.from(bytes), 8, 5, true));

// ---------------------------------- Bitcoin ---------------------------------
function parseBtc(input) {
  const s = trim(input);
  if (/^(bc|tb)1/i.test(s)) {
    const d = bech32Decode(s);
    if (!d || s.length > 90) return err('Invalid Bitcoin bech32 address');
    const ver = d.words[0];
    const prog = convertBits(d.words.slice(1), 5, 8, false);
    if (ver > 16 || !prog || prog.length < 2 || prog.length > 40) return err('Invalid witness program');
    if (ver === 0 && (d.spec !== 'bech32' || (prog.length !== 20 && prog.length !== 32))) return err('Invalid v0 witness program');
    if (ver > 0 && d.spec !== 'bech32m') return err('Witness v1+ must use bech32m');
    return { ok: true, addr: s.toLowerCase(), net: d.hrp === 'bc' ? 'main' : 'test' };
  }
  const body = b58checkDecode(s);
  if (body && body.length === 21) {
    if (body[0] === 0x00 || body[0] === 0x05) return { ok: true, addr: s, net: 'main' };
    if (body[0] === 0x6f || body[0] === 0xc4) return { ok: true, addr: s, net: 'test' };
  }
  return err('Not a valid Bitcoin address (P2PKH / P2SH / bech32 / bech32m)');
}

// ------------------------------------ XRP -----------------------------------
function parseXrp(input) {
  const s = trim(input);
  if (!new RegExp(`^r[${XRP58}]{24,34}$`).test(s)) return err('XRP address must start with r (25–35 characters)');
  const body = b58checkDecode(s, XRP58);
  return body && body.length === 21 && body[0] === 0 ? { ok: true, addr: s } : err('XRP address checksum mismatch');
}

// ---------------------------- Stellar / TON checksums -----------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32dec(s) {
  let bits = 0, val = 0;
  const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) return null;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
    val &= (1 << bits) - 1;
  }
  return Uint8Array.from(out);
}
function crc16xmodem(u8) {
  let crc = 0;
  for (const b of u8) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
function parseXlm(input) {
  const s = trim(input);
  if (!/^G[A-Z2-7]{55}$/.test(s)) return err('Stellar address must be 56 characters starting with G');
  const b = b32dec(s);
  if (!b || b.length !== 35 || b[0] !== 6 << 3) return err('Not a Stellar account (G…) address');
  const crc = crc16xmodem(b.slice(0, 33));
  return b[33] === (crc & 255) && b[34] === crc >> 8 ? { ok: true, addr: s } : err('Stellar address checksum mismatch');
}
function parseTon(input) {
  const s = trim(input);
  if (/^(-1|0):[0-9a-fA-F]{64}$/.test(s)) return { ok: true, addr: s.toLowerCase(), raw: true };
  if (!/^[A-Za-z0-9_\-+/]{48}$/.test(s)) return err('TON address must be 48 base64 characters or workchain:hex');
  const b = Uint8Array.from(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
  if (b.length !== 36) return err('Bad TON address length');
  const tag = b[0] & 0x7f;
  if ((tag !== 0x11 && tag !== 0x51) || (b[1] !== 0 && b[1] !== 0xff)) return err('Bad TON address flags');
  const crc = crc16xmodem(b.slice(0, 34));
  return b[34] === crc >> 8 && b[35] === (crc & 255) ? { ok: true, addr: s, testOnly: !!(b[0] & 0x80) } : err('TON address checksum mismatch');
}

// ------------------------------ Sui / Aptos / NEAR --------------------------
function parseHex32(input, label) {
  const s = trim(input);
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(s)) return err(`${label} address must be 0x + up to 64 hex characters`);
  return { ok: true, addr: '0x' + s.slice(2).toLowerCase().padStart(64, '0'), full: s.length === 66 };
}
const parseSui = (i) => parseHex32(i, 'Sui');
const parseApt = (i) => parseHex32(i, 'Aptos');
function parseNear(input) {
  const s = trim(input);
  if (/^[0-9a-f]{64}$/.test(s)) return { ok: true, addr: s, implicit: true };
  if (s.length < 2 || s.length > 64 || !/^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(s)) return err('Invalid NEAR account id');
  return { ok: true, addr: s };
}

// -------------------------------- number helpers ----------------------------
// Truncating (not rounding) fixed-point formatter.
function fmtUnits(v, dec, maxFrac = 6, group = true) {
  const neg = v < 0n;
  if (neg) v = -v;
  const base = 10n ** BigInt(dec);
  let whole = (v / base).toString();
  if (group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (dec === 0) return (neg ? '-' : '') + whole;
  const frac = (v % base).toString().padStart(dec, '0').slice(0, maxFrac).replace(/0+$/, '');
  if (v > 0n && whole === '0' && frac === '') return '<0.' + '0'.repeat(Math.max(maxFrac - 1, 0)) + '1';
  return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
}
// "123.4567890" (decimal string) -> raw integer units
function decToRaw(str, dec) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(str));
  if (!m) throw new Error('bad decimal amount');
  return BigInt(m[1] + (m[2] || '').padEnd(dec, '0').slice(0, dec));
}
// Exact integer from a JSON text when the parsed number lost precision (> 2^53).
function exactInt(text, key, parsed) {
  if (Number.isSafeInteger(parsed)) return BigInt(parsed);
  const m = new RegExp('"' + key + '"\\s*:\\s*(\\d+)').exec(text);
  if (m) return BigInt(m[1]);
  throw new Error('unparseable amount');
}

function decodeAbiString(hex) {
  hex = String(hex || '').replace(/^0x/, '');
  let raw = '';
  if (hex.length === 64) {
    for (let i = 0; i < 64; i += 2) { const c = parseInt(hex.slice(i, i + 2), 16); if (c) raw += String.fromCharCode(c); }
  } else if (hex.length >= 128) {
    const len = parseInt(hex.slice(64, 128), 16);
    const data = hex.slice(128, 128 + len * 2);
    const bytes = new Uint8Array(data.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);
    raw = new TextDecoder().decode(bytes);
  }
  // third-party text: strip control chars, cap length
  return raw.replace(/[^\x20-\x7e]/g, '').slice(0, 16);
}
// =============================== CORE-END ===================================

// ============================== NET-START ===================================
const CFG = { ms: 8000, maxRpcs: 4, concurrency: 24, perHost: 4, batch: true, maxBody: 4 * 1024 * 1024, retries429: 2 };
const DEFAULT_DEC = { evm: 18, sol: 9, tron: 6, sui: 9, apt: 8, cosmos: 6, btc: 8, xrp: 6, near: 24, xlm: 7, ton: 9 };

const evmC = (key, id, name, sym, rpcs) => ({ key, kind: 'evm', id, name, sym, rpcs });
const cosC = (key, name, sym, hrp, denom, dec, ct, cid, rpcs) => ({ key, kind: 'cosmos', name, sym, hrp, denom, dec, ct, cid, rpcs });

const TESTNETS = [
  evmC('sepolia', 11155111, 'Ethereum Sepolia', 'ETH', ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org']),
  evmC('hoodi', 560048, 'Ethereum Hoodi', 'ETH', ['https://ethereum-hoodi-rpc.publicnode.com', 'https://hoodi.drpc.org']),
  evmC('base-sepolia', 84532, 'Base Sepolia', 'ETH', ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com']),
  evmC('op-sepolia', 11155420, 'OP Sepolia', 'ETH', ['https://sepolia.optimism.io', 'https://optimism-sepolia-rpc.publicnode.com']),
  evmC('arb-sepolia', 421614, 'Arbitrum Sepolia', 'ETH', ['https://sepolia-rollup.arbitrum.io/rpc', 'https://arbitrum-sepolia-rpc.publicnode.com']),
  evmC('bnb-testnet', 97, 'BNB Testnet', 'tBNB', ['https://bsc-testnet-rpc.publicnode.com', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545']),
  evmC('amoy', 80002, 'Polygon Amoy', 'POL', ['https://rpc-amoy.polygon.technology', 'https://polygon-amoy-bor-rpc.publicnode.com']),
  evmC('fuji', 43113, 'Avalanche Fuji', 'AVAX', ['https://api.avax-test.network/ext/bc/C/rpc', 'https://avalanche-fuji-c-chain-rpc.publicnode.com']),
  evmC('linea-sepolia', 59141, 'Linea Sepolia', 'ETH', ['https://rpc.sepolia.linea.build']),
  evmC('scroll-sepolia', 534351, 'Scroll Sepolia', 'ETH', ['https://sepolia-rpc.scroll.io']),
  evmC('unichain-sepolia', 1301, 'Unichain Sepolia', 'ETH', ['https://sepolia.unichain.org']),
  evmC('monad-testnet', 10143, 'Monad Testnet', 'MON', ['https://testnet-rpc.monad.xyz']),
  { key: 'sol-devnet', kind: 'sol', name: 'Solana Devnet', sym: 'SOL', rpcs: ['https://api.devnet.solana.com'] },
  { key: 'sol-testnet', kind: 'sol', name: 'Solana Testnet', sym: 'SOL', rpcs: ['https://api.testnet.solana.com'] },
  { key: 'tron-nile', kind: 'tron', name: 'Tron Nile', sym: 'TRX', rpcs: ['https://nile.trongrid.io'] },
  { key: 'tron-shasta', kind: 'tron', name: 'Tron Shasta', sym: 'TRX', rpcs: ['https://api.shasta.trongrid.io'] },
  { key: 'sui-testnet', kind: 'sui', name: 'Sui Testnet', sym: 'SUI', rpcs: ['https://fullnode.testnet.sui.io:443', 'https://sui-testnet-rpc.publicnode.com'] },
  { key: 'sui-devnet', kind: 'sui', name: 'Sui Devnet', sym: 'SUI', rpcs: ['https://fullnode.devnet.sui.io:443'] },
  { key: 'aptos-testnet', kind: 'apt', name: 'Aptos Testnet', sym: 'APT', rpcs: ['https://fullnode.testnet.aptoslabs.com/v1'] },
  { key: 'aptos-devnet', kind: 'apt', name: 'Aptos Devnet', sym: 'APT', rpcs: ['https://fullnode.devnet.aptoslabs.com/v1'] },
  { key: 'bitcoin-testnet', kind: 'btc', name: 'Bitcoin Testnet3', sym: 'tBTC', rpcs: ['https://blockstream.info/testnet/api', 'https://mempool.space/testnet/api'] },
  { key: 'bitcoin-testnet4', kind: 'btc', name: 'Bitcoin Testnet4', sym: 'tBTC', rpcs: ['https://mempool.space/testnet4/api'] },
  { key: 'bitcoin-signet', kind: 'btc', name: 'Bitcoin Signet', sym: 'sBTC', rpcs: ['https://mempool.space/signet/api'] },
  { key: 'xrp-testnet', kind: 'xrp', name: 'XRP Ledger Testnet', sym: 'XRP', rpcs: ['https://s.altnet.rippletest.net:51234'] },
  { key: 'xrp-devnet', kind: 'xrp', name: 'XRP Ledger Devnet', sym: 'XRP', rpcs: ['https://s.devnet.rippletest.net:51234'] },
  { key: 'near-testnet', kind: 'near', name: 'NEAR Testnet', sym: 'NEAR', rpcs: ['https://test.rpc.fastnear.com', 'https://rpc.testnet.near.org'] },
  { key: 'stellar-testnet', kind: 'xlm', name: 'Stellar Testnet', sym: 'XLM', rpcs: ['https://horizon-testnet.stellar.org'] },
  { key: 'ton-testnet', kind: 'ton', name: 'TON Testnet', sym: 'TON', rpcs: ['https://testnet.toncenter.com/api/v2', 'https://testnet.tonapi.io'] },
  cosC('osmosis-testnet', 'Osmosis Testnet', 'OSMO', 'osmo', 'uosmo', 6, 118, 'osmo-test-5', ['https://lcd.testnet.osmosis.zone']),
  cosC('injective-testnet', 'Injective Testnet', 'INJ', 'inj', 'inj', 18, 60, 'injective-888', ['https://testnet.sentry.lcd.injective.network']),
  cosC('cosmoshub-theta', 'Cosmos Hub Theta Testnet', 'ATOM', 'cosmos', 'uatom', 6, 118, 'theta-testnet-001', ['https://rest.sentry-01.theta-testnet.polypore.xyz']),
];

// Mainnets are READ-ONLY here (balance + tx count). Every EVM RPC is verified against
// the expected chainId (and Cosmos LCDs against the chain-id) before use, so a
// wrong/hijacked endpoint is rejected, not trusted.
const MAINNETS = [
  evmC('ethereum', 1, 'Ethereum', 'ETH', ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org']),
  evmC('base', 8453, 'Base', 'ETH', ['https://mainnet.base.org', 'https://base-rpc.publicnode.com']),
  evmC('optimism', 10, 'Optimism', 'ETH', ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com']),
  evmC('arbitrum', 42161, 'Arbitrum One', 'ETH', ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com']),
  evmC('bnb', 56, 'BNB Chain', 'BNB', ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org']),
  evmC('polygon', 137, 'Polygon', 'POL', ['https://polygon-bor-rpc.publicnode.com', 'https://polygon-rpc.com']),
  evmC('avalanche', 43114, 'Avalanche C-Chain', 'AVAX', ['https://api.avax.network/ext/bc/C/rpc', 'https://avalanche-c-chain-rpc.publicnode.com']),
  evmC('gnosis', 100, 'Gnosis', 'xDAI', ['https://rpc.gnosischain.com', 'https://gnosis-rpc.publicnode.com']),
  evmC('linea', 59144, 'Linea', 'ETH', ['https://rpc.linea.build']),
  evmC('scroll', 534352, 'Scroll', 'ETH', ['https://rpc.scroll.io']),
  evmC('unichain', 130, 'Unichain', 'ETH', ['https://mainnet.unichain.org']),
  evmC('sonic', 146, 'Sonic', 'S', ['https://rpc.soniclabs.com']),
  evmC('mantle', 5000, 'Mantle', 'MNT', ['https://rpc.mantle.xyz']),
  evmC('celo', 42220, 'Celo', 'CELO', ['https://forno.celo.org']),
  evmC('berachain', 80094, 'Berachain', 'BERA', ['https://rpc.berachain.com']),
  evmC('zora', 7777777, 'Zora', 'ETH', ['https://rpc.zora.energy']),
  evmC('monad', 143, 'Monad', 'MON', ['https://rpc.monad.xyz']),
  { key: 'sol-mainnet', kind: 'sol', name: 'Solana Mainnet', sym: 'SOL', rpcs: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'] },
  { key: 'tron', kind: 'tron', name: 'Tron', sym: 'TRX', rpcs: ['https://api.trongrid.io', 'https://tron-rpc.publicnode.com'] },
  { key: 'sui', kind: 'sui', name: 'Sui', sym: 'SUI', rpcs: ['https://fullnode.mainnet.sui.io:443', 'https://sui-rpc.publicnode.com'] },
  { key: 'aptos', kind: 'apt', name: 'Aptos', sym: 'APT', rpcs: ['https://fullnode.mainnet.aptoslabs.com/v1', 'https://api.mainnet.aptoslabs.com/v1'] },
  { key: 'bitcoin', kind: 'btc', name: 'Bitcoin', sym: 'BTC', rpcs: ['https://blockstream.info/api', 'https://mempool.space/api'] },
  { key: 'xrp', kind: 'xrp', name: 'XRP Ledger', sym: 'XRP', rpcs: ['https://xrplcluster.com', 'https://s1.ripple.com:51234'] },
  { key: 'near', kind: 'near', name: 'NEAR', sym: 'NEAR', rpcs: ['https://free.rpc.fastnear.com', 'https://rpc.mainnet.near.org'] },
  { key: 'stellar', kind: 'xlm', name: 'Stellar', sym: 'XLM', rpcs: ['https://horizon.stellar.org'] },
  { key: 'ton', kind: 'ton', name: 'TON', sym: 'TON', rpcs: ['https://toncenter.com/api/v2', 'https://tonapi.io'] },
  // Cosmos family (LCD/REST). ct = SLIP-44 coin type (60 = eth_secp256k1 / Injective-style keys).
  cosC('cosmoshub', 'Cosmos Hub', 'ATOM', 'cosmos', 'uatom', 6, 118, 'cosmoshub-4', ['https://cosmos-rest.publicnode.com', 'https://rest.cosmos.directory/cosmoshub', 'https://cosmos-api.polkachu.com']),
  cosC('osmosis', 'Osmosis', 'OSMO', 'osmo', 'uosmo', 6, 118, 'osmosis-1', ['https://osmosis-rest.publicnode.com', 'https://lcd.osmosis.zone', 'https://rest.cosmos.directory/osmosis']),
  cosC('injective', 'Injective', 'INJ', 'inj', 'inj', 18, 60, 'injective-1', ['https://injective-rest.publicnode.com', 'https://sentry.lcd.injective.network', 'https://rest.cosmos.directory/injective']),
  cosC('celestia', 'Celestia', 'TIA', 'celestia', 'utia', 6, 118, 'celestia', ['https://celestia-rest.publicnode.com', 'https://rest.cosmos.directory/celestia', 'https://celestia-api.polkachu.com']),
  cosC('dydx', 'dYdX Chain', 'DYDX', 'dydx', 'adydx', 18, 118, 'dydx-mainnet-1', ['https://dydx-rest.publicnode.com', 'https://rest.cosmos.directory/dydx', 'https://dydx-api.polkachu.com']),
  cosC('sei', 'Sei', 'SEI', 'sei', 'usei', 6, 118, 'pacific-1', ['https://sei-rest.publicnode.com', 'https://rest.sei-apis.com', 'https://rest.cosmos.directory/sei']),
  cosC('akash', 'Akash', 'AKT', 'akash', 'uakt', 6, 118, 'akashnet-2', ['https://akash-rest.publicnode.com', 'https://rest.cosmos.directory/akash', 'https://akash-api.polkachu.com']),
  cosC('juno', 'Juno', 'JUNO', 'juno', 'ujuno', 6, 118, 'juno-1', ['https://juno-rest.publicnode.com', 'https://rest.cosmos.directory/juno', 'https://juno-api.polkachu.com']),
  cosC('stargaze', 'Stargaze', 'STARS', 'stars', 'ustars', 6, 118, 'stargaze-1', ['https://stargaze-rest.publicnode.com', 'https://rest.cosmos.directory/stargaze', 'https://stargaze-api.polkachu.com']),
  cosC('neutron', 'Neutron', 'NTRN', 'neutron', 'untrn', 6, 118, 'neutron-1', ['https://neutron-rest.publicnode.com', 'https://rest.cosmos.directory/neutron', 'https://neutron-api.polkachu.com']),
  cosC('noble', 'Noble (USDC)', 'USDC', 'noble', 'uusdc', 6, 118, 'noble-1', ['https://noble-rest.publicnode.com', 'https://rest.cosmos.directory/noble', 'https://noble-api.polkachu.com']),
  cosC('kava', 'Kava', 'KAVA', 'kava', 'ukava', 6, 459, 'kava_2222-10', ['https://kava-rest.publicnode.com', 'https://rest.cosmos.directory/kava', 'https://api.data.kava.io']),
  cosC('secret', 'Secret Network', 'SCRT', 'secret', 'uscrt', 6, 529, 'secret-4', ['https://secret-rest.publicnode.com', 'https://rest.cosmos.directory/secretnetwork', 'https://secret-api.polkachu.com']),
  cosC('terra', 'Terra', 'LUNA', 'terra', 'uluna', 6, 330, 'phoenix-1', ['https://terra-rest.publicnode.com', 'https://rest.cosmos.directory/terra2']),
  cosC('persistence', 'Persistence', 'XPRT', 'persistence', 'uxprt', 6, 118, 'core-1', ['https://rest.cosmos.directory/persistence', 'https://persistence-api.polkachu.com']),
  cosC('regen', 'Regen', 'REGEN', 'regen', 'uregen', 6, 118, 'regen-1', ['https://rest.cosmos.directory/regen', 'https://regen-api.polkachu.com']),
  cosC('axelar', 'Axelar', 'AXL', 'axelar', 'uaxl', 6, 118, 'axelar-dojo-1', ['https://axelar-rest.publicnode.com', 'https://rest.cosmos.directory/axelar', 'https://axelar-api.polkachu.com']),
  cosC('stride', 'Stride', 'STRD', 'stride', 'ustrd', 6, 118, 'stride-1', ['https://rest.cosmos.directory/stride', 'https://stride-api.polkachu.com']),
  cosC('kujira', 'Kujira', 'KUJI', 'kujira', 'ukuji', 6, 118, 'kaiyo-1', ['https://rest.cosmos.directory/kujira', 'https://kujira-api.polkachu.com']),
  cosC('band', 'Band Protocol', 'BAND', 'band', 'uband', 6, 494, 'laozi-mainnet', ['https://rest.cosmos.directory/bandchain', 'https://band-api.polkachu.com']),
];

const CHAINS = [
  ...MAINNETS.map((x) => ({ net: 'main', src: 'core', ...x })),
  ...TESTNETS.map((x) => ({ net: 'test', src: 'core', ...x })),
];
const EXTRA = []; // user-supplied via --custom (net: 'custom'); always selectable
const decOf = (ch) => ch.dec ?? DEFAULT_DEC[ch.kind] ?? 18;

const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };
const trimSlash = (u) => String(u).replace(/\/+$/, '');

// ------------------------------- HTTP / JSON-RPC ----------------------------
const HOST_GATES = new Map(); // per-host concurrency limiter (fix: global pool could hammer one provider)
async function hostAcquire(host) {
  let g = HOST_GATES.get(host);
  if (!g) { g = { n: 0, q: [] }; HOST_GATES.set(host, g); }
  if (g.n >= CFG.perHost) await new Promise((res) => g.q.push(res));
  else g.n++;
  return () => { const nx = g.q.shift(); if (nx) nx(); else g.n--; };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function readCapped(r, cap = CFG.maxBody) {
  const len = Number(r.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > cap) throw new Error('response too large');
  if (!r.body || typeof r.body.getReader !== 'function') {
    const t = await r.text();
    if (t.length > cap) throw new Error('response too large');
    return t;
  }
  const rd = r.body.getReader(), dec = new TextDecoder();
  let out = '', n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > cap) { try { await rd.cancel(); } catch {} throw new Error('response too large'); }
    out += dec.decode(value, { stream: true });
  }
  return out + dec.decode();
}
async function http(url, { method = 'GET', body, headers = {}, ms = CFG.ms } = {}) {
  const release = await hostAcquire(hostOf(url));
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const hasBody = body !== undefined;
        const r = await fetch(url, {
          method,
          headers: hasBody ? { 'content-type': 'application/json', ...headers } : headers,
          body: hasBody ? JSON.stringify(body) : undefined,
          redirect: 'error', // a redirect could bounce a request to an internal host (SSRF) — refuse
          signal: AbortSignal.timeout(ms),
        });
        if (r.status === 429 && attempt < CFG.retries429) {
          const ra = Number(r.headers?.get?.('retry-after'));
          await sleep(Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 500 * 2 ** attempt, 5000));
          continue;
        }
        return { ok: r.ok, status: r.status, text: await readCapped(r) };
      } catch (e) {
        if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new Error('timeout');
        const cause = e?.cause?.code || e?.cause?.message || '';
        if (/redirect/i.test(String(e?.message) + cause)) throw new Error('redirect refused');
        throw new Error(cause || e?.message || 'network error');
      }
    }
  } finally { release(); }
}
function parseJson(t) {
  try { return JSON.parse(t); } catch { throw new Error('bad JSON'); }
}
async function rpcCall(url, method, params = [], ms = CFG.ms) {
  const r = await http(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, ms });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = parseJson(r.text);
  if (j.error) { const e = new Error(safeText(j.error.message || 'RPC error', 120)); e.data = j.error; throw e; }
  return { result: j.result, text: r.text };
}
// JSON-RPC 2.0 batch: one HTTP request for several calls. Returns [{result}|{error}] in call order.
// Throws if the endpoint doesn't do batches properly (caller falls back to single calls).
async function rpcBatch(url, calls, ms = CFG.ms) {
  const r = await http(url, { method: 'POST', body: calls.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params })), ms });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = parseJson(r.text);
  if (!Array.isArray(j) || j.length !== calls.length) throw new Error('batch unsupported');
  const byId = new Map(j.map((x) => [x?.id, x]));
  return calls.map((_, i) => {
    const x = byId.get(i + 1);
    if (!x) throw new Error('batch reply missing id');
    return x.error ? { error: safeText(x.error.message || 'RPC error', 120) } : { result: x.result };
  });
}
async function rpc(url, method, params = [], ms = CFG.ms) {
  return (await rpcCall(url, method, params, ms)).result;
}
async function getJson(url, ms = CFG.ms) {
  const r = await http(url, { ms });
  return { status: r.status, ok: r.ok, text: r.text, json: r.ok ? parseJson(r.text) : null };
}

const HEX_RE = /^0x[0-9a-fA-F]+$/;
const CID_CACHE = new Map(); // `${url}|${id}` -> Promise (one chainId probe per endpoint per run)
function checkChainId(url, id) {
  const k = url + '|' + id;
  let p = CID_CACHE.get(k);
  if (!p) {
    p = rpc(url, 'eth_chainId').then((r) => {
      if (typeof r !== 'string' || !HEX_RE.test(r)) throw new Error('bad eth_chainId reply');
      const cid = parseInt(r, 16);
      if (cid !== id) throw new Error(`chainId mismatch (got ${cid}, want ${id})`);
    });
    CID_CACHE.set(k, p);
    p.catch(() => CID_CACHE.delete(k)); // never cache failures (transient timeouts)
  }
  return p;
}
// Try each RPC of a chain until fn(url) succeeds; verifies chainId on EVM.
// NOTE: the chainId check catches MISCONFIGURED endpoints, not malicious ones — a lying RPC can
// report the right chainId and a fake balance. Cross-check any important hit with a second provider.
async function withRpc(ch, fn, { all = false } = {}) {
  const errs = [];
  for (const url of (all ? ch.rpcs : ch.rpcs.slice(0, CFG.maxRpcs))) {
    const t0 = performance.now();
    try {
      if (ch.kind === 'evm') await checkChainId(url, ch.id);
      const out = await fn(url);
      return { ok: true, url, ms: Math.round(performance.now() - t0), ...out };
    } catch (e) {
      errs.push(`${hostOf(url)}: ${e.message}`);
    }
  }
  return { ok: false, errs: errs.length ? errs : ['no usable endpoint'] };
}

// ---------------------------------- scanners --------------------------------
const balanceOfData = (addr) => '0x70a08231' + addr.slice(2).toLowerCase().padStart(64, '0');

async function resolveToken(ch, contract) {
  const p = parseEvm(contract);
  if (!p.ok) throw new Error(p.err);
  const r = await withRpc(ch, async (url) => {
    const [d, s] = await Promise.all([
      rpc(url, 'eth_call', [{ to: p.addr, data: '0x313ce567' }, 'latest']),
      rpc(url, 'eth_call', [{ to: p.addr, data: '0x95d89b41' }, 'latest']).catch(() => '0x'),
    ]);
    return { decimals: parseInt(d, 16), symbol: decodeAbiString(s) || 'TOKEN' };
  });
  if (!r.ok) throw new Error(r.errs.join('; '));
  if (!Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 36) throw new Error('not an ERC-20 (bad decimals)');
  return { address: p.addr, symbol: r.symbol, decimals: r.decimals };
}

async function scanEvm(ch, addr, tokens = []) {
  return withRpc(ch, async (url) => {
    const tokCall = (tk) => ['eth_call', [{ to: tk.address, data: balanceOfData(addr) }, 'latest']];
    let bal, nonce, tokRes;
    if (CFG.batch) {
      try { // 2 + N calls in ONE request
        const b = await rpcBatch(url, [['eth_getBalance', [addr, 'latest']], ['eth_getTransactionCount', [addr, 'latest']], ...tokens.map(tokCall)]);
        if (b[0].error) throw new Error(b[0].error);
        bal = b[0].result; nonce = b[1].error ? null : b[1].result; tokRes = b.slice(2);
      } catch { bal = undefined; }
    }
    if (bal === undefined) { // fallback: individual calls (endpoint without batch support)
      [bal, nonce] = await Promise.all([
        rpc(url, 'eth_getBalance', [addr, 'latest']),
        rpc(url, 'eth_getTransactionCount', [addr, 'latest']).catch(() => null),
      ]);
      tokRes = await Promise.all(tokens.map((tk) => rpc(url, ...tokCall(tk)).then((result) => ({ result }), (e) => ({ error: e.message }))));
    }
    const toks = tokens.map((tk, i) => {
      const r = tokRes[i];
      if (r.error) return { ...tk, err: r.error };
      try { return { ...tk, raw: BigInt(r.result && r.result !== '0x' ? r.result : '0x0') }; } catch { return { ...tk, err: 'bad token reply' }; }
    });
    if (typeof bal !== 'string' || !HEX_RE.test(bal)) throw new Error('bad eth_getBalance reply');
    return { raw: BigInt(bal), nonce: typeof nonce === 'string' && HEX_RE.test(nonce) ? parseInt(nonce, 16) : null, tokens: toks };
  });
}

async function scanSol(ch, addr) {
  return withRpc(ch, async (url) => {
    const { result, text } = await rpcCall(url, 'getBalance', [addr, { commitment: 'confirmed' }]);
    // Auto-discover SPL tokens (classic + Token-2022). Best effort: a failure never loses the SOL balance.
    const tokens = [];
    let notes;
    for (const programId of ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']) {
      try {
        const r = await rpc(url, 'getTokenAccountsByOwner', [addr, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
        for (const a of Array.isArray(r?.value) ? r.value : []) {
          const info = a?.account?.data?.parsed?.info;
          const ta = info?.tokenAmount;
          const mint = String(info?.mint || '');
          if (!ta || !/^\d+$/.test(String(ta.amount)) || !Number.isInteger(ta.decimals) || ta.decimals < 0 || ta.decimals > 36 || !parseSol(mint).ok) continue;
          if (BigInt(ta.amount) === 0n) continue;
          tokens.push({ address: mint, symbol: 'SPL:' + short(mint), decimals: ta.decimals, raw: BigInt(ta.amount) });
        }
      } catch (e) { (notes ||= []).push('SPL scan failed: ' + safeText(e.message, 60)); }
    }
    if (tokens.length > 25) { (notes ||= []).push(`+${tokens.length - 25} more SPL tokens not shown`); tokens.length = 25; }
    return { raw: exactInt(text, 'value', result?.value), nonce: null, tokens, ...(notes ? { notes } : {}) };
  });
}

async function scanTron(ch, addr) {
  return withRpc(ch, async (url) => {
    const r = await http(trimSlash(url) + '/wallet/getaccount', { method: 'POST', body: { address: addr, visible: true } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = parseJson(r.text);
    if (j.Error) throw new Error(safeText(j.Error, 80));
    // an account that was never activated returns {} -> balance 0
    // TRC-20 (best effort, TronGrid REST only): [{contract: rawBalance}] pairs.
    const tokens = [];
    if (/(^|\.)trongrid\.io$/i.test(hostOf(url))) {
      try {
        const g = await getJson(trimSlash(url) + '/v1/accounts/' + addr);
        for (const o of Array.isArray(g.json?.data?.[0]?.trc20) ? g.json.data[0].trc20.slice(0, 25) : []) {
          for (const [contract, bal] of Object.entries(o || {})) {
            if (parseTron(contract).ok && /^\d+$/.test(String(bal)) && BigInt(bal) > 0n) tokens.push({ address: contract, symbol: 'TRC20:' + short(contract), decimals: 0, raw: BigInt(bal) });
          }
        }
      } catch {}
    }
    return { raw: j.balance === undefined ? 0n : exactInt(r.text, 'balance', j.balance), nonce: null, tokens, ...(tokens.length ? { notes: ['TRC-20 amounts are raw units (token decimals not queried)'] } : {}) };
  });
}

async function scanSui(ch, addr) {
  return withRpc(ch, async (url) => {
    const res = await rpc(url, 'suix_getBalance', [addr, '0x2::sui::SUI']);
    if (!/^\d+$/.test(String(res?.totalBalance))) throw new Error('unexpected balance format');
    return { raw: BigInt(res.totalBalance), nonce: null, tokens: [] };
  });
}

async function scanApt(ch, addr) {
  return withRpc(ch, async (url) => {
    const base = trimSlash(url);
    const b = await http(`${base}/accounts/${addr}/balance/0x1::aptos_coin::AptosCoin`);
    let raw = 0n;
    if (b.ok) {
      const t = b.text.trim();
      if (!/^\d+$/.test(t)) throw new Error('unexpected balance format');
      raw = BigInt(t);
    } else if (b.status !== 404) throw new Error('HTTP ' + b.status);
    let nonce = null;
    try {
      const a = await getJson(`${base}/accounts/${addr}`);
      if (a.ok && /^\d+$/.test(String(a.json?.sequence_number))) nonce = Number(a.json.sequence_number);
    } catch { /* sequence number is best-effort */ }
    return { raw, nonce, tokens: [] };
  });
}

async function scanCosmos(ch, addr) {
  return withRpc(ch, async (url) => {
    const base = trimSlash(url);
    if (ch.cid) {
      // verify the endpoint really serves this chain (best-effort: a mismatch is fatal, an outage is not)
      let net = null;
      try { net = (await getJson(base + '/cosmos/base/tendermint/v1beta1/node_info')).json?.default_node_info?.network; } catch { /* ignore */ }
      if (net && net !== ch.cid) throw new Error(`chain-id mismatch (got ${safeText(net, 32)}, want ${ch.cid})`);
    }
    const b = await getJson(`${base}/cosmos/bank/v1beta1/balances/${addr}/by_denom?denom=${encodeURIComponent(ch.denom)}`);
    if (!b.ok) throw new Error('HTTP ' + b.status);
    const amt = String(b.json?.balance?.amount ?? '0');
    if (!/^\d+$/.test(amt)) throw new Error('unexpected balance format');
    const notes = [];
    try {
      const all = await getJson(`${base}/cosmos/bank/v1beta1/balances/${addr}`);
      const others = (all.json?.balances || []).filter((x) => x.denom !== ch.denom && /^\d+$/.test(String(x.amount)) && x.amount !== '0').length;
      if (others) notes.push(`+${others} other denom${others > 1 ? 's' : ''} (IBC/factory tokens)`);
    } catch { /* extras are best-effort */ }
    return { raw: BigInt(amt), nonce: null, tokens: [], notes };
  });
}

async function scanBtc(ch, addr) {
  return withRpc(ch, async (url) => {
    const r = await getJson(`${trimSlash(url)}/address/${addr}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const cs = r.json?.chain_stats, ms = r.json?.mempool_stats;
    if (!cs) throw new Error('unexpected response');
    const net = (s) => BigInt(s?.funded_txo_sum ?? 0) - BigInt(s?.spent_txo_sum ?? 0);
    const pending = net(ms);
    return {
      raw: net(cs), nonce: Number(cs.tx_count ?? 0) + Number(ms?.tx_count ?? 0), tokens: [],
      notes: pending !== 0n ? [`unconfirmed: ${pending > 0n ? '+' : ''}${fmtUnits(pending, 8, 8)} ${ch.sym}`] : [],
    };
  });
}

async function scanXrp(ch, addr) {
  return withRpc(ch, async (url) => {
    const r = await http(url, { method: 'POST', body: { method: 'account_info', params: [{ account: addr, ledger_index: 'validated', strict: true }] } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const res = parseJson(r.text).result || {};
    if (res.status === 'success' && /^\d+$/.test(String(res.account_data?.Balance))) {
      return { raw: BigInt(res.account_data.Balance), nonce: Number(res.account_data.Sequence ?? 0), tokens: [] };
    }
    if (res.error === 'actNotFound') return { raw: 0n, nonce: null, tokens: [] };
    throw new Error(safeText(res.error_message || res.error || 'unexpected response', 80));
  });
}

async function scanNear(ch, addr) {
  const notFound = (x) => /UNKNOWN_ACCOUNT|does not exist/i.test(typeof x === 'string' ? x : JSON.stringify(x ?? '').slice(0, 600));
  return withRpc(ch, async (url) => {
    let res;
    try {
      res = await rpc(url, 'query', { request_type: 'view_account', finality: 'final', account_id: addr });
    } catch (e) {
      if (notFound(e.data) || notFound(e.message)) return { raw: 0n, nonce: null, tokens: [] };
      throw e;
    }
    if (typeof res?.error === 'string') {
      if (notFound(res.error)) return { raw: 0n, nonce: null, tokens: [] };
      throw new Error(safeText(res.error, 80));
    }
    if (!/^\d+$/.test(String(res?.amount))) throw new Error('unexpected balance format');
    return { raw: BigInt(res.amount), nonce: null, tokens: [] };
  });
}

async function scanXlm(ch, addr) {
  return withRpc(ch, async (url) => {
    const r = await getJson(`${trimSlash(url)}/accounts/${addr}`);
    if (r.status === 404) return { raw: 0n, nonce: null, tokens: [] }; // never funded
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const bals = Array.isArray(r.json?.balances) ? r.json.balances : [];
    const nat = bals.find((b) => b.asset_type === 'native');
    const others = bals.length - (nat ? 1 : 0);
    return { raw: nat ? decToRaw(nat.balance, 7) : 0n, nonce: null, tokens: [], notes: others > 0 ? [`+${others} other asset${others > 1 ? 's' : ''} / trustlines`] : [] };
  });
}

async function scanTon(ch, addr) {
  return withRpc(ch, async (url) => {
    const base = trimSlash(url);
    if (/tonapi\.io/.test(base)) {
      const r = await getJson(`${base}/v2/accounts/${encodeURIComponent(addr)}`);
      if (r.status === 404) return { raw: 0n, nonce: null, tokens: [] };
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { raw: exactInt(r.text, 'balance', r.json?.balance), nonce: null, tokens: [] };
    }
    const r = await getJson(`${base}/getAddressBalance?address=${encodeURIComponent(addr)}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (!r.json?.ok || !/^\d+$/.test(String(r.json.result))) throw new Error(safeText(r.json?.error || 'unexpected response', 80));
    return { raw: BigInt(r.json.result), nonce: null, tokens: [] };
  });
}

// kind registry: label, flag (CLI), parse, scan
const KINDS = {
  evm: { label: 'EVM', parse: parseEvm, scan: (ch, a, ctx) => scanEvm(ch, a, ctx?.tokens || []) },
  sol: { label: 'Solana', parse: parseSol, scan: scanSol },
  tron: { label: 'Tron', parse: parseTron, scan: scanTron },
  sui: { label: 'Sui', parse: parseSui, scan: scanSui },
  apt: { label: 'Aptos', parse: parseApt, scan: scanApt },
  cosmos: { label: 'Cosmos', parse: parseCosmos, scan: scanCosmos },
  btc: { label: 'Bitcoin', parse: parseBtc, scan: scanBtc },
  xrp: { label: 'XRP', parse: parseXrp, scan: scanXrp },
  near: { label: 'NEAR', parse: parseNear, scan: scanNear },
  xlm: { label: 'Stellar', parse: parseXlm, scan: scanXlm },
  ton: { label: 'TON', parse: parseTon, scan: scanTon },
};
const KIND_KEYS = Object.keys(KINDS);

async function scanAny(ch, addr, ctx) {
  try { return await KINDS[ch.kind].scan(ch, addr, ctx); } catch (e) { return { ok: false, errs: [safeText(e.message, 120)] }; }
}

// Auto-detect which chain families an address could belong to (strict checksum parsers only).
function detectKinds(input) {
  const s = trim(input);
  const hits = [];
  for (const k of ['evm', 'tron', 'btc', 'xrp', 'xlm', 'ton', 'cosmos', 'sol']) { const p = KINDS[k].parse(s); if (p.ok) hits.push({ kind: k, parsed: p }); }
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) { hits.push({ kind: 'sui', parsed: parseSui(s) }, { kind: 'apt', parsed: parseApt(s) }); }
  if (/^[0-9a-f]{64}$/.test(s) || /\.(near|testnet)$/.test(s)) { const p = parseNear(s); if (p.ok) hits.push({ kind: 'near', parsed: p }); }
  return hits;
}

// Same 20-byte account hash -> EVM / Tron / eth_secp256k1-Cosmos (Injective…) addresses.
const isEthCosmos = (ch) => ch.kind === 'cosmos' && ch.ct === 60;
const isCt118 = (ch) => ch.kind === 'cosmos' && ch.ct === 118;

// ----------------------- chainlist.org / chain-registry sync ----------------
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
const sameUrl = (a, b) => trimSlash(a).toLowerCase() === trimSlash(b).toLowerCase();
function cleanRpcs(list, cap = 12) {
  const out = [];
  for (const it of Array.isArray(list) ? list : []) {
    const u = typeof it === 'string' ? it.trim() : typeof it?.url === 'string' ? it.url.trim() : '';
    if (!u || /[\s<>{}$]|api_?key|your[-_]?|<|>/i.test(u) || !publicHttps(u)) continue;
    if (out.some((x) => sameUrl(x, u))) continue;
    out.push(u);
    if (out.length >= cap) break;
  }
  return out;
}
const TEST_RE = /\b(test|testnet|sepolia|goerli|holesky|hoodi|devnet|amoy|fuji|mumbai|ropsten|rinkeby|kovan|signet|alfajores|baklava|chiado|sandbox|dev)\b/i;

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
    const dec = Number.isInteger(Number(e.nativeCurrency?.decimals)) && Number(e.nativeCurrency.decimals) >= 0 && Number(e.nativeCurrency.decimals) <= 36 ? Number(e.nativeCurrency.decimals) : 18;
    const test = e.isTestnet === true || TEST_RE.test(`${e.name || ''} ${e.shortName || ''} ${e.chain || ''}`);
    byId.set(id, { id, name, sym, dec, rpcs, test, dep: e.status === 'deprecated' });
  }
  return [...byId.values()].filter((x) => x.rpcs.length);
}
const evmToRaw = (x) => ({ chainId: x.id, name: x.name, rpc: x.rpcs, nativeCurrency: { symbol: x.sym, decimals: x.dec }, isTestnet: x.test, status: x.dep ? 'deprecated' : 'active' });

// chains.cosmos.directory (aggregated cosmos/chain-registry).
function normalizeCosmosEntries(obj) {
  const arr = Array.isArray(obj?.chains) ? obj.chains : Array.isArray(obj) ? obj : [];
  const out = [];
  const seen = new Set();
  for (const e of arr) {
    const name = String(e?.name ?? e?.chain_name ?? '');
    const cid = String(e?.chain_id ?? '');
    const hrp = String(e?.bech32_prefix ?? '');
    const denom = String(e?.denom ?? e?.staking?.staking_tokens?.[0]?.denom ?? '');
    if (!/^[a-z0-9-]{2,40}$/.test(name) || !/^[A-Za-z0-9._:-]{1,64}$/.test(cid) || !/^[a-z0-9]{1,20}$/.test(hrp) || !/^[A-Za-z0-9/:._-]{1,128}$/.test(denom)) continue;
    if (e.status === 'killed' || seen.has(cid)) continue;
    seen.add(cid);
    const decN = Number(e.decimals);
    const slip = Number(e.slip44 ?? 118);
    const restList = [...(e.best_apis?.rest || []), ...(e.apis?.rest || []), ...(Array.isArray(e.rest) ? e.rest : [])].map((x) => (typeof x === 'string' ? x : x?.address));
    const rest = cleanRpcs(restList, 6);
    const dir = 'https://rest.cosmos.directory/' + name;
    if (!rest.some((u) => sameUrl(u, dir))) rest.push(dir);
    out.push({
      name, cid, hrp, denom,
      pretty: safeText(e.pretty_name || name, 40),
      sym: safeText(e.symbol, 12).replace(/[^A-Za-z0-9$._ -]/g, '') || 'TOKEN',
      dec: Number.isInteger(decN) && decN >= 0 && decN <= 36 ? decN : 6,
      slip: Number.isInteger(slip) && slip >= 0 ? slip : 118,
      test: e.network_type === 'testnet' || e.network_type === 'devnet',
      rest,
    });
  }
  return out;
}
const cosmosToRaw = (x) => ({ name: x.name, chain_id: x.cid, bech32_prefix: x.hrp, denom: x.denom, pretty_name: x.pretty, symbol: x.sym, decimals: x.dec, slip44: x.slip, network_type: x.test ? 'testnet' : 'mainnet', rest: x.rest });

const CACHE_FILE = path.join(os.homedir(), '.nfsw-chain-scout', 'registry.json');
function readCache(file = CACHE_FILE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && j.version === 1) return { version: 1, fetchedAt: String(j.fetchedAt || ''), evm: normalizeEvmEntries(j.evm), cosmos: normalizeCosmosEntries(j.cosmos) };
  } catch { /* no / bad cache */ }
  return null;
}
function writeCache(reg, file = CACHE_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, fetchedAt: reg.fetchedAt, evm: reg.evm.map(evmToRaw), cosmos: reg.cosmos.map(cosmosToRaw) }));
  fs.renameSync(tmp, file);
}
async function fetchJsonBig(url) {
  const r = await http(url, { ms: 90000 });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return parseJson(r.text);
}
const EVM_SOURCES = ['https://chainlist.org/rpcs.json', 'https://chainid.network/chains.json'];
const COSMOS_SOURCE = 'https://chains.cosmos.directory/';
async function fetchRegistry({ evm = true, cosmos = true, evmFile, cosmosFile } = {}) {
  const reg = { version: 1, fetchedAt: new Date().toISOString(), evm: [], cosmos: [], warnings: [] };
  if (evm) {
    const srcs = evmFile ? [evmFile] : EVM_SOURCES;
    for (const s of srcs) {
      try {
        const raw = evmFile ? JSON.parse(fs.readFileSync(s, 'utf8')) : await fetchJsonBig(s);
        const n = normalizeEvmEntries(Array.isArray(raw) ? raw : raw?.chains);
        if (n.length >= (evmFile ? 1 : 50)) { reg.evm = n; reg.evmSource = s; break; }
        reg.warnings.push(`${s}: only ${n.length} usable chains`);
      } catch (e) { reg.warnings.push(`${s}: ${e.message}`); }
    }
  }
  if (cosmos) {
    const s = cosmosFile || COSMOS_SOURCE;
    try {
      const raw = cosmosFile ? JSON.parse(fs.readFileSync(s, 'utf8')) : await fetchJsonBig(s);
      reg.cosmos = normalizeCosmosEntries(raw);
      reg.cosmosSource = s;
      if (!reg.cosmos.length) reg.warnings.push(`${s}: no usable Cosmos chains`);
    } catch (e) { reg.warnings.push(`${s}: ${e.message}`); }
  }
  return reg;
}

// Merge a registry into CHAINS. Core chains keep their curated RPCs first; extra RPCs are appended.
let REGISTRY_MERGED = false;
function mergeRegistry(reg) {
  const stat = { evmAdded: 0, evmEnriched: 0, cosmosAdded: 0, cosmosEnriched: 0 };
  const byId = new Map(CHAINS.filter((x) => x.kind === 'evm').map((x) => [x.id, x]));
  for (const e of reg.evm || []) {
    const have = byId.get(e.id);
    if (have) { for (const u of e.rpcs) if (!have.rpcs.some((r) => sameUrl(r, u))) have.rpcs.push(u); stat.evmEnriched++; continue; }
    const ch = { net: e.test ? 'test' : 'main', src: 'chainlist', key: 'evm-' + e.id, kind: 'evm', id: e.id, name: e.name, sym: e.sym, dec: e.dec, rpcs: [...e.rpcs], deprecated: !!e.dep };
    CHAINS.push(ch);
    byId.set(e.id, ch);
    stat.evmAdded++;
  }
  const byCid = new Map(CHAINS.filter((x) => x.kind === 'cosmos').map((x) => [x.cid, x]));
  for (const e of reg.cosmos || []) {
    const have = byCid.get(e.cid);
    if (have) { for (const u of e.rest) if (!have.rpcs.some((r) => sameUrl(r, u))) have.rpcs.push(u); stat.cosmosEnriched++; continue; }
    const ch = { net: e.test ? 'test' : 'main', src: 'chainlist', key: 'cosmos-' + e.name, kind: 'cosmos', cid: e.cid, name: e.pretty, sym: e.sym, hrp: e.hrp, denom: e.denom, dec: e.dec, ct: e.slip, rpcs: [...e.rest] };
    if (CHAINS.some((x) => x.key === ch.key)) continue;
    CHAINS.push(ch);
    byCid.set(e.cid, ch);
    stat.cosmosAdded++;
  }
  return stat;
}

// Load the cache (or sync online once if none exists), then merge. Idempotent.
async function ensureRegistry({ refresh = false, quiet = false } = {}) {
  if (REGISTRY_MERGED) return null;
  let reg = refresh ? null : readCache();
  if (!reg) {
    if (!quiet) console.error(dim('Syncing chain lists (chainlist.org + cosmos chain-registry)… one-time, cached in ~/.nfsw-chain-scout/'));
    const fresh = await fetchRegistry();
    if (fresh.evm.length || fresh.cosmos.length) {
      const old = readCache();
      reg = { ...fresh, evm: fresh.evm.length ? fresh.evm : old?.evm || [], cosmos: fresh.cosmos.length ? fresh.cosmos : old?.cosmos || [] };
      try { writeCache(reg); } catch (e) { if (!quiet) console.error(yellow('! could not write cache: ' + e.message)); }
    } else {
      reg = readCache();
      if (!quiet) console.error(yellow('! chain-list sync failed (' + (fresh.warnings[0] || 'offline') + ') — ' + (reg ? 'using older cache' : 'using built-in chains only. Offline? Import a saved copy: sync --from chains.json')));
    }
  }
  REGISTRY_MERGED = true;
  return reg ? mergeRegistry(reg) : null;
}

// Bounded-concurrency map that keeps result order.
async function pool(items, limit, worker, onTick) {
  const out = new Array(items.length);
  let next = 0, done = 0;
  const run = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await worker(items[i], i);
      if (onTick) onTick(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, run));
  return out;
}
// ================================ NET-END ===================================

// ------------------------------ CLI plumbing --------------------------------
const tty = process.stdout.isTTY;
const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s) => c(2, s), green = (s) => c(32, s), red = (s) => c(31, s), yellow = (s) => c(33, s), bold = (s) => c(1, s);

const MULTI = new Set([...KIND_KEYS, 'addr', 'token', 'rpc', 'custom']);
const BOOL = new Set(['json', 'csv', 'hide-empty', 'all-rows', 'chainlist', 'refresh', 'scan', 'help', 'version', 'include-deprecated', 'no-derive', 'no-env', 'no-evm', 'no-cosmos', 'no-batch', 'no-tracking']);

function parseArgs(argv) {
  const out = { _: [] };
  for (const k of MULTI) out[k] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    let [k, v] = a.slice(2).split(/=(.*)/s, 2);
    if (BOOL.has(k)) v = v === undefined ? true : !/^(false|0|no)$/i.test(v);
    else if (v === undefined) {
      const nxt = argv[i + 1];
      if (nxt !== undefined && !nxt.startsWith('--')) { v = nxt; i++; } else v = true;
    }
    if (MULTI.has(k)) out[k].push(v); else out[k] = v;
  }
  return out;
}

function intOpt(v, name, lo, hi, dflt) {
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`--${name} must be an integer ${lo}–${hi}`);
  return n;
}
function applyCfg(args) {
  CFG.ms = intOpt(args.timeout, 'timeout', 500, 120000, 8000);
  CFG.maxRpcs = intOpt(args['max-rpcs'], 'max-rpcs', 1, 20, 4);
  CFG.concurrency = intOpt(args.concurrency, 'concurrency', 1, 256, 24);
  CFG.batch = !args['no-batch'];
}

// --custom key=chainId:SYMBOL:https://rpc  (EVM only, repeatable)
function applyCustom(specs = []) {
  EXTRA.length = 0;
  for (const spec of specs) {
    const s = String(spec);
    const eq = s.indexOf('=');
    const m = eq > 0 && /^(\d{1,12}):([A-Za-z0-9]{1,8}):(https?:\/\/.+)$/.exec(s.slice(eq + 1));
    const key = eq > 0 ? s.slice(0, eq) : '';
    if (!m || !/^[a-z0-9-]{1,32}$/.test(key)) throw new Error(`Bad --custom "${s}" (use key=chainId:SYMBOL:https://rpc)`);
    if (CHAINS.some((x) => x.key === key) || EXTRA.some((x) => x.key === key)) throw new Error(`--custom key "${key}" already exists`);
    const id = Number(m[1]);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Bad chain id in --custom "${s}"`);
    EXTRA.push({ net: 'custom', src: 'custom', key, kind: 'evm', id, name: key, sym: m[2], rpcs: [m[3]] });
  }
}

const needsRegistry = (spec) => {
  if (!spec || spec === true) return false;
  const known = new Set([...CHAINS, ...EXTRA].flatMap((x) => [x.key, String(x.id), String(x.cid || '').toLowerCase()]));
  return String(spec).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).some((w) => !known.has(w));
};

function pickChains(spec, { kinds, net, all, deprecated } = {}) {
  const explicit = spec && spec !== true;
  let list = [...CHAINS, ...EXTRA]
    .filter((x) => explicit || all || x.src !== 'chainlist')
    .filter((x) => explicit || deprecated || !x.deprecated)
    .map((x) => ({ ...x, rpcs: [...x.rpcs] }));
  if (kinds && kinds.length) list = list.filter((x) => kinds.includes(x.kind));
  if (!explicit && net && net !== 'all') {
    if (net !== 'main' && net !== 'test') throw new Error('--net must be main, test or all');
    list = list.filter((x) => x.net === net || x.net === 'custom');
  }
  if (explicit) {
    const want = String(spec).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const sel = list.filter((x) => want.includes(x.key) || (x.id && want.includes(String(x.id))) || (x.cid && want.includes(String(x.cid).toLowerCase())));
    const known = new Set(sel.flatMap((x) => [x.key, String(x.id), String(x.cid || '').toLowerCase()]));
    const unknown = want.filter((w) => !known.has(w));
    if (unknown.length) throw new Error('Unknown chain(s): ' + unknown.join(', ') + '. Run: chains (add --chainlist for every chainlist.org chain)');
    list = sel;
  }
  return list;
}

function parseKinds(v) {
  if (!v || v === true) return null;
  const ks = String(v).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ks.filter((k) => !KINDS[k]);
  if (bad.length) throw new Error(`Unknown --kind "${bad.join(',')}". Valid: ${KIND_KEYS.join(', ')}`);
  return ks;
}

// --no-tracking: use only KEYLESS public endpoints (no query string / token-looking path segment),
// so no per-user API key or session id ties your queries together. Your own --rpc URLs are exempt.
function isKeyless(u) {
  try {
    const x = new URL(u);
    if (x.search || x.hash || x.username || x.password) return false;
    return !x.pathname.split('/').some((seg) => seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg));
  } catch { return false; }
}
function applyNoTracking(chains, args) {
  if (!args['no-tracking']) return;
  for (const ch of chains) ch.rpcs = ch.rpcs.filter(isKeyless);
}
function applyRpcOverrides(chains, overrides) {
  for (const o of overrides) {
    const [k, ...rest] = String(o).split('=');
    const url = rest.join('=');
    const ch = chains.find((x) => x.key === k || (x.id && String(x.id) === k));
    if (!ch || !/^https?:\/\//.test(url)) throw new Error(`Bad --rpc "${o}" (use key=https://url, chain must be selected)`);
    ch.rpcs.unshift(url);
  }
}

const short = (a) => (String(a).length > 20 ? String(a).slice(0, 8) + '…' + String(a).slice(-6) : String(a));
const splitList = (v) => String(v).split(/[\s,;]+/).filter(Boolean);

// Collect + validate every address given by flags, env, --addr (auto-detect) and --file.
function gatherInputs(args) {
  const inputs = Object.fromEntries(KIND_KEYS.map((k) => [k, []]));
  const add = (kind, parsed) => { if (!inputs[kind].some((x) => x.addr === parsed.addr)) inputs[kind].push(parsed); };
  for (const k of KIND_KEYS) {
    const vals = [...(args[k] || [])];
    if (!vals.length && !args['no-env']) {
      const env = process.env['NCS_' + k.toUpperCase()] || (k === 'evm' ? process.env.TBS_EVM : k === 'sol' ? process.env.TBS_SOL : undefined); // TBS_* = legacy Testnet Scout
      if (env) vals.push(env);
    }
    for (const v of vals) {
      if (v === true) throw new Error(`--${k} needs an address`);
      for (const s of splitList(v)) {
        const p = KINDS[k].parse(s);
        if (!p.ok) throw new Error(`--${k} ${short(s)}: ${p.err}`);
        add(k, p);
      }
    }
  }
  const auto = (s, where) => {
    const hits = detectKinds(s);
    if (!hits.length) throw new Error(`${where}: unrecognized address "${safeText(s, 60)}"`);
    for (const h of hits) add(h.kind, h.parsed);
  };
  for (const v of args.addr || []) {
    if (v === true) throw new Error('--addr needs an address');
    for (const s of splitList(v)) auto(s, '--addr');
  }
  if (args.file) {
    if (args.file === true) throw new Error('--file needs a path');
    const st = fs.statSync(args.file);
    if (st.size > 5 * 1024 * 1024) throw new Error('--file is larger than 5 MB');
    fs.readFileSync(args.file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      for (const s of splitList(line.replace(/#.*$/, ''))) auto(s, `${path.basename(args.file)}:${i + 1}`);
    });
  }
  return inputs;
}

// Expand the address inputs into (chain, address) scan targets, deriving same-key addresses
// (EVM <-> Tron <-> Injective-style Cosmos, and Cosmos coin-type-118 prefixes) unless disabled.
function buildTargets(chains, inputs, derive = true) {
  const targets = [];
  const seen = new Set();
  const add = (ch, addr, derived) => { const k = ch.key + '|' + addr; if (!seen.has(k)) { seen.add(k); targets.push({ ch, addr, derived }); } };
  const ethHrps = new Set(CHAINS.filter(isEthCosmos).map((x) => x.hrp));
  const ct118Hrps = new Set(CHAINS.filter(isCt118).map((x) => x.hrp));
  const hashes = new Map(); // 20-byte account hash (hex) -> bytes
  const addHash = (b) => { if (b && b.length === 20) hashes.set(toHex(b), b); };
  inputs.evm.forEach((p) => addHash(p.bytes));
  if (derive) {
    inputs.tron.forEach((p) => addHash(p.bytes));
    inputs.cosmos.forEach((p) => { if (ethHrps.has(p.hrp)) addHash(p.bytes); });
  }
  const direct = { evm: new Set(inputs.evm.map((p) => p.addr)), tron: new Set(inputs.tron.map((p) => p.addr)) };
  for (const ch of chains) {
    if (ch.kind === 'evm') {
      inputs.evm.forEach((p) => add(ch, p.addr, false));
      if (derive) for (const b of hashes.values()) { const a = toChecksum('0x' + toHex(b)); add(ch, a, !direct.evm.has(a)); }
    } else if (ch.kind === 'tron') {
      inputs.tron.forEach((p) => add(ch, p.addr, false));
      if (derive) for (const b of hashes.values()) { const a = tronFromBytes20(b); add(ch, a, !direct.tron.has(a)); }
    } else if (ch.kind === 'cosmos') {
      inputs.cosmos.filter((p) => p.hrp === ch.hrp).forEach((p) => add(ch, p.addr, false));
      if (derive && isEthCosmos(ch)) for (const b of hashes.values()) add(ch, cosmosAddr(ch.hrp, b), true);
      if (derive && isCt118(ch)) {
        for (const p of inputs.cosmos) if (p.bytes.length === 20 && p.hrp !== ch.hrp && ct118Hrps.has(p.hrp)) add(ch, cosmosAddr(ch.hrp, p.bytes), true);
      }
    } else if (ch.kind === 'btc') {
      inputs.btc.filter((p) => p.net === (ch.net === 'main' ? 'main' : 'test')).forEach((p) => add(ch, p.addr, false));
    } else {
      (inputs[ch.kind] || []).forEach((p) => add(ch, p.addr, false));
    }
  }
  return targets;
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const isEmpty = (r) => r.res.ok && r.res.raw === 0n && r.res.tokens.every((t) => t.err || t.raw === 0n) && !(r.res.notes && r.res.notes.length);
// What the TX/SEQ number means per chain family (it is NOT comparable across families).
const TX_MEANING = { evm: 'sent-tx nonce', btc: 'total txs (chain+mempool)', apt: 'sequence number', xrp: 'sequence number' };
function rowsToTable(rows, head) {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r.cols[i].length)));
  const line = (cols) => cols.map((x, i) => x.padEnd(w[i])).join('  ');
  const out = [bold(line(head)), dim(w.map((n) => '─'.repeat(n)).join('  '))];
  for (const r of rows) {
    out.push(r.paint ? r.paint(line(r.cols)) : line(r.cols));
    for (const extra of r.extra || []) out.push('  ' + extra);
  }
  return out.join('\n');
}

async function runBalances(args) {
  applyCfg(args);
  const inputs = gatherInputs(args);
  if (!KIND_KEYS.some((k) => inputs[k].length)) {
    throw new Error('Give at least one address: --evm 0x… --sol … --tron T… --sui 0x… --apt 0x… --cosmos cosmos1… --btc … --xrp r… --near … --xlm G… --ton …  or  --addr <any address> / --file list.txt  (env: NCS_EVM, NCS_SOL, …)');
  }
  applyCustom(args.custom);
  const kinds = parseKinds(args.kind);
  if (args.chainlist || needsRegistry(args.chains)) await ensureRegistry({ refresh: !!args.refresh });

  let chains = pickChains(args.chains, { kinds, net: args.net || 'main', all: !!args.chainlist, deprecated: !!args['include-deprecated'] });
  applyNoTracking(chains, args);
  applyRpcOverrides(chains, args.rpc);
  const derive = !args['no-derive'];
  const targets = buildTargets(chains, inputs, derive);
  if (!targets.length) throw new Error('No chains selected for the address kinds provided (try --net all, --chainlist, or --chains …)');
  for (const p of inputs.cosmos) {
    if (!CHAINS.some((x) => x.kind === 'cosmos' && x.hrp === p.hrp)) console.error(yellow(`! no known Cosmos chain uses prefix "${p.hrp}" — try --chainlist (syncs the full chain-registry)`));
  }
  chains = [...new Map(targets.map((t) => [t.ch.key, t.ch])).values()];

  // tokens: --token chainkey|chainid:0xcontract   (EVM chains that are selected)
  const tokenByChain = new Map();
  for (const spec of args.token) {
    const [k, contract] = String(spec).split(':');
    const ch = chains.find((x) => (x.key === k || String(x.id) === k) && x.kind === 'evm');
    if (!ch || !contract) throw new Error(`Bad --token "${spec}" (use chainkey:0xContract, chain must be a selected EVM chain)`);
    try {
      const tk = await resolveToken(ch, contract);
      tokenByChain.set(ch.key, [...(tokenByChain.get(ch.key) || []), tk]);
    } catch (e) {
      console.error(yellow(`! token ${spec}: ${e.message}`));
    }
  }

  const t0 = performance.now();
  const progress = process.stderr.isTTY && targets.length > 40;
  const results = await pool(
    targets, CFG.concurrency,
    async (t) => ({ ...t, res: await scanAny(t.ch, t.addr, { tokens: tokenByChain.get(t.ch.key) || [] }) }),
    progress ? (d, n) => process.stderr.write(`\r${dim(`scanning ${d}/${n}…`)}`) : undefined,
  );
  if (progress) process.stderr.write('\r' + ' '.repeat(36) + '\r');
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);

  const big = results.length > 60 && !args['all-rows'];
  const shown = results.filter((r) => {
    if (args['all-rows']) return true;
    if (!r.res.ok) return !big;
    return !(args['hide-empty'] || big) || !isEmpty(r);
  });

  const data = {
    generator: `${APP.name} v${APP.version}`,
    scannedAt: new Date().toISOString(),
    addresses: Object.fromEntries(KIND_KEYS.filter((k) => inputs[k].length).map((k) => [k, inputs[k].map((p) => p.addr)])),
    networks: results.map(({ ch, addr, derived, res }) => ({
      key: ch.key, name: ch.name, kind: ch.kind, chainId: ch.id ?? ch.cid ?? null, symbol: ch.sym, ok: res.ok,
      address: addr, derived,
      balance: res.ok ? fmtUnits(res.raw, decOf(ch), decOf(ch), false) : null,
      balanceRaw: res.ok ? res.raw.toString() : null,
      txCount: res.ok ? res.nonce : null,
      txCountMeaning: res.ok && res.nonce != null ? (TX_MEANING[ch.kind] || 'tx count') : null,
      rpc: res.ok ? res.url : null, ms: res.ok ? res.ms : null,
      notes: res.ok ? res.notes || [] : [],
      tokens: res.ok ? res.tokens.map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals, balance: t.err ? null : fmtUnits(t.raw, t.decimals, t.decimals, false), balanceRaw: t.err ? null : t.raw.toString(), error: t.err || null })) : [],
      errors: res.ok ? [] : res.errs,
    })),
  };

  if (args.json) { console.log(JSON.stringify(data, null, 2)); }
  else if (args.csv) {
    const head = 'network,kind,chainId,address,derived,balance,symbol,balanceRaw,txCount,status,rpc';
    console.log([head, ...data.networks.map((n) => [n.name, n.kind, n.chainId, n.address, n.derived, n.balance, n.symbol, n.balanceRaw, n.txCount, n.ok ? 'ok' : 'error', n.rpc].map(csvCell).join(','))].join('\n'));
  } else {
    console.log(`${bold(APP.name)} ${dim('v' + APP.version)}`);
    for (const k of KIND_KEYS) for (const p of inputs[k]) console.log(dim(KINDS[k].label.padEnd(8)) + p.addr);
    const der = [...new Map(results.filter((r) => r.derived).map((r) => [r.addr, r])).values()];
    if (der.length) {
      console.log(dim('\nDerived from the same key (assumes your wallet used the default derivation for each chain):'));
      for (const r of der) console.log(dim(`  ${KINDS[r.ch.kind].label.padEnd(8)}`) + r.addr);
    }
    console.log('');
    const multi = new Set(results.map((r) => r.addr)).size > 1;
    const head = multi ? ['NETWORK', 'ADDRESS', 'BALANCE', 'TX/SEQ', 'MS', 'RPC'] : ['NETWORK', 'BALANCE', 'TX/SEQ', 'MS', 'RPC'];
    const rows = shown.map(({ ch, addr, res }) => {
      const pre = multi ? [short(addr)] : [];
      if (!res.ok) return { cols: [safeText(ch.name, 40), ...pre, 'unreachable', '-', '-', res.errs[0] || ''], paint: red, extra: res.errs.slice(1, 3).map(dim) };
      const funded = res.raw > 0n || res.tokens.some((t) => !t.err && t.raw > 0n);
      const hasNotes = !funded && res.notes && res.notes.length > 0; // e.g. IBC/trustline/unconfirmed-only
      return {
        cols: [safeText(ch.name, 40), ...pre, `${fmtUnits(res.raw, decOf(ch))} ${ch.sym}`, res.nonce == null ? '-' : String(res.nonce), String(res.ms), hostOf(res.url)],
        paint: funded ? green : hasNotes ? yellow : undefined,
        extra: [...res.tokens.map((t) => (t.err ? yellow(`${t.symbol}: ${t.err}`) : `${fmtUnits(t.raw, t.decimals)} ${t.symbol}`)), ...(res.notes || []).map(dim)],
      };
    });
    console.log(rows.length ? rowsToTable(rows, head) : dim('(nothing to show — all scanned networks are empty)'));
    const reach = results.filter((r) => r.res.ok).length;
    const funded = results.filter((r) => r.res.ok && !isEmpty(r)).length;
    console.log('\n' + dim(`${reach}/${results.length} scans reachable · ${funded} with balance · ${elapsed}s`));
    if (big) console.log(dim(`(large scan: showing funded rows only — ${results.length - reach} unreachable, ${reach - funded} empty hidden; add --all-rows to list everything)`));
  }
  return results.some((r) => r.res.ok) ? 0 : 2;
}

// ------------------------------- health probe -------------------------------
// Probes EVERY curated RPC (not just the first few) with a known public address.
const HEALTH_ADDR = {
  evm: '0x000000000000000000000000000000000000dEaD', sol: '11111111111111111111111111111111',
  tron: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', sui: '0x2', apt: '0x1',
  btc: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', xrp: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
  near: 'near', xlm: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
  ton: 'EQD__________________________________________0vo',
};
async function runHealth(args) {
  applyCfg(args);
  applyCustom(args.custom);
  if (args.chainlist) await ensureRegistry({ refresh: !!args.refresh });
  const chains = pickChains(args.chains, { kinds: parseKinds(args.kind), net: args.net || 'all', all: !!args.chainlist });
  applyNoTracking(chains, args);
  const jobs = [];
  for (const ch of chains) for (const url of ch.rpcs) jobs.push({ ch, url });
  const res = await pool(jobs, CFG.concurrency, async ({ ch, url }) => {
    const addr = ch.kind === 'evm' ? HEALTH_ADDR.evm : HEALTH_ADDR[ch.kind];
    if (!addr) return { ch, url, status: 'skip', ms: 0 };
    const t0 = performance.now();
    const one = { ...ch, rpcs: [url] };
    const r = await scanAny(one, addr, {});
    return { ch, url, status: r.ok ? 'ok' : 'fail', ms: Math.round(performance.now() - t0), err: r.ok ? '' : (r.errs || [])[0] || '' };
  });
  if (args.json) { console.log(JSON.stringify(res.map((x) => ({ chain: x.ch.key, rpc: x.url, status: x.status, ms: x.ms, error: x.err || null })), null, 2)); }
  else {
    const rows = res.map((x) => ({ cols: [safeText(x.ch.name, 30), x.status.toUpperCase(), String(x.ms), hostOf(x.url)], paint: x.status === 'ok' ? green : x.status === 'fail' ? red : dim, extra: x.err ? [dim(x.err)] : [] }));
    console.log(rowsToTable(rows, ['NETWORK', 'STATUS', 'MS', 'RPC']));
  }
  const ok = res.filter((x) => x.status === 'ok').length, bad = res.filter((x) => x.status === 'fail').length;
  const dead = chains.filter((ch) => !res.some((x) => x.ch === ch && x.status === 'ok') && res.some((x) => x.ch === ch && x.status === 'fail'));
  console.error(dim(`${ok} ok · ${bad} failing · ${res.length - ok - bad} skipped (no sample address) · chains with NO working endpoint: ${dead.length ? dead.map((x) => x.key).join(', ') : 'none'}`));
  return ok ? 0 : 2;
}

async function runChains(args) {
  applyCustom(args.custom);
  if (args.chainlist) await ensureRegistry({ refresh: !!args.refresh });
  let list = pickChains(args.chains, { kinds: parseKinds(args.kind), net: args.net || 'all', all: !!args.chainlist, deprecated: true });
  if (typeof args.search === 'string') {
    const q = args.search.toLowerCase();
    list = list.filter((x) => `${x.key} ${x.name} ${x.sym} ${x.id ?? ''} ${x.cid ?? ''}`.toLowerCase().includes(q));
  }
  if (args.json) { console.log(JSON.stringify(list.map((x) => ({ net: x.net, kind: x.kind, key: x.key, chainId: x.id ?? x.cid ?? null, name: x.name, symbol: x.sym, rpcs: x.rpcs, src: x.src, deprecated: !!x.deprecated })), null, 2)); return 0; }
  for (const x of list) console.log(`${x.net.padEnd(6)} ${x.kind.padEnd(6)} ${x.key.padEnd(22)} ${String(x.id ?? x.cid ?? '-').padEnd(18)} ${safeText(x.name, 40).padEnd(30)} ${x.sym}${x.deprecated ? '  (deprecated)' : ''}`);
  console.error(dim(`${list.length} chains${args.chainlist ? '' : ' (built-in; add --chainlist for every chainlist.org + chain-registry chain)'}`));
  return 0;
}

async function runSync(args) {
  const fromEvm = typeof args.from === 'string' ? args.from : undefined;
  const fromCos = typeof args['cosmos-from'] === 'string' ? args['cosmos-from'] : undefined;
  const offline = !!(fromEvm || fromCos);
  const reg = await fetchRegistry({
    evm: offline ? !!fromEvm : !args['no-evm'],
    cosmos: offline ? !!fromCos : !args['no-cosmos'],
    evmFile: fromEvm, cosmosFile: fromCos,
  });
  const old = readCache();
  const out = { ...reg, evm: reg.evm.length ? reg.evm : old?.evm || [], cosmos: reg.cosmos.length ? reg.cosmos : old?.cosmos || [] };
  for (const w of reg.warnings) console.error(yellow('! ' + w));
  if (!reg.evm.length && !reg.cosmos.length) { console.error(red('Nothing synced. Offline? Save https://chainid.network/chains.json elsewhere and run: sync --from chains.json')); return 1; }
  writeCache(out);
  console.log(`${green('Synced')} → ${CACHE_FILE}`);
  console.log(`  EVM chains    ${String(out.evm.length).padStart(5)}  (${out.evm.filter((x) => !x.test).length} mainnet-like · ${out.evm.filter((x) => x.test).length} testnet-like)${reg.evm.length ? '' : dim('  [kept previous]')}`);
  console.log(`  Cosmos chains ${String(out.cosmos.length).padStart(5)}${reg.cosmos.length ? '' : dim('  [kept previous]')}`);
  console.log(dim('Use --chainlist on balances / chains to include them.'));
  return 0;
}

// ------------------------- WalletConnect probe -----------------------
function readProjectId() {
  if (process.env.WALLETCONNECT_PROJECT_ID) return process.env.WALLETCONNECT_PROJECT_ID.trim();
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.walletconnect-cli', 'config.json'), 'utf8'));
    return String(cfg['project-id'] ?? cfg.projectId ?? cfg.project_id ?? '').trim();
  } catch { return ''; }
}

async function runConnect(args) {
  applyCfg(args);
  const projectId = (typeof args['project-id'] === 'string' && args['project-id']) || readProjectId();
  if (!projectId) throw new Error('No Project ID. Set WALLETCONNECT_PROJECT_ID or run: walletconnect config set project-id <id>  (free at cloud.walletconnect.com)');
  let sdk;
  try { sdk = await import('@walletconnect/cli-sdk'); }
  catch { throw new Error('Package missing. In this folder run: npm install @walletconnect/cli-sdk'); }

  applyCustom(args.custom);
  const defaultSet = args.net === 'test' ? 'sepolia,base-sepolia,op-sepolia,arb-sepolia' : 'ethereum,base,optimism,arbitrum';
  const spec = args.chains || defaultSet;
  if (needsRegistry(spec)) await ensureRegistry({ refresh: !!args.refresh });
  const wanted = pickChains(spec, { kinds: ['evm'] });
  const caip = wanted.map((x) => `eip155:${x.id}`);
  console.log(`${bold(APP.name)} ${dim('v' + APP.version)} — WalletConnect probe`);
  console.log(dim('Requesting: ') + caip.join(', '));
  console.log(dim('Tip: if the wallet rejects, retry with fewer chains (--chains sepolia). Wallets often hide testnets until enabled in their settings.\n'));

  const wallet = new sdk.WalletConnectCLI({
    projectId,
    metadata: { name: APP.name, description: 'Read-only chain probe', url: 'https://linktr.ee/agnarez', icons: [] },
    chains: caip,
    ui: args.ui === 'browser' ? 'browser' : 'terminal',
  });
  let code = 0;
  try {
    const { accounts } = await wallet.connect();
    const byChain = new Map();
    for (const a of accounts) { const [ns, ref, ...addr] = String(a).split(':'); byChain.set(`${ns}:${ref}`, addr.join(':')); }
    console.log(green('Connected.') + ' Accounts shared by the wallet:');
    for (const [k, v] of byChain) console.log(`  ${k.padEnd(22)} ${v}`);
    const missing = caip.filter((k) => !byChain.has(k));
    console.log(missing.length ? yellow('\nNot shared: ' + missing.join(', ')) : green('\nAll requested chains were approved.'));
    if (args.scan) {
      const evmAddr = [...byChain].find(([k]) => k.startsWith('eip155:'))?.[1];
      if (evmAddr) {
        code = await runBalances({
          _: [], ...Object.fromEntries(KIND_KEYS.map((k) => [k, []])), addr: [], evm: [evmAddr], 'no-env': true, 'no-derive': true,
          token: args.token || [], rpc: args.rpc || [], custom: args.custom || [], chains: wanted.map((x) => x.key).join(','),
          json: args.json, csv: args.csv, 'hide-empty': args['hide-empty'], timeout: args.timeout, 'max-rpcs': args['max-rpcs'], concurrency: args.concurrency,
        });
      }
    }
  } finally {
    try { await wallet.disconnect(); } catch {}
    try { await wallet.destroy(); } catch {}
  }
  return code;
}

// --------------------------------- selftest ---------------------------------
async function runSelfTest() {
  const results = [];
  const t = (name, ok) => results.push([name, !!ok]);
  const hex = (s) => toHex(keccak256(utf8(s)));

  t('keccak256("")', hex('') === 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  t('keccak256("abc")', hex('abc') === '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  t('keccak256 multi-block (200 x "a") deterministic & 32 bytes', keccak256(utf8('a'.repeat(200))).length === 32 && hex('a'.repeat(200)) === hex('a'.repeat(200)) && hex('a'.repeat(200)) !== hex('a'.repeat(199)));
  for (const a of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb']) {
    t('EIP-55 valid ' + a.slice(0, 10) + '…', parseEvm(a).ok && toChecksum(a.toLowerCase()) === a);
  }
  t('EIP-55 rejects flipped case', !parseEvm('0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed').ok);
  t('EVM accepts all-lowercase', parseEvm('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed').ok);
  t('EVM rejects short', !parseEvm('0x1234').ok);
  t('Solana system program (32 zero bytes)', parseSol('11111111111111111111111111111111').ok);
  t('Solana rejects 0/O/I/l chars', !parseSol('0OIl1111111111111111111111111111').ok);
  t('Solana rejects wrong length', !parseSol('1111111111111111111111111111111').ok);
  t('fmtUnits 1.5 ETH', fmtUnits(1500000000000000000n, 18) === '1.5');
  t('fmtUnits zero', fmtUnits(0n, 18) === '0');
  t('fmtUnits tiny', fmtUnits(1n, 18) === '<0.000001');
  t('fmtUnits thousands', fmtUnits(1234567890000000000000n, 18) === '1,234.56789');
  t('fmtUnits 6-dec token', fmtUnits(2500000n, 6) === '2.5');
  t('decodeAbiString bytes32 "USDC"', decodeAbiString('0x' + '55534443'.padEnd(64, '0')) === 'USDC');
  t('decodeAbiString dynamic "tUSD"', decodeAbiString('0x' + '20'.padStart(64, '0') + '4'.padStart(64, '0') + '74555344'.padEnd(64, '0')) === 'tUSD');

  // ---- address parsers / checksums (known public test vectors) ----
  t('Tron zero address (0x41 + 20 zero bytes)', tronFromBytes20(new Uint8Array(20)) === 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb');
  t('Tron USDT contract <-> EVM hash', tronFromBytes20(hexToBytes('a614f803b6fd780986a42c78ec9c7f77e6ded13c')) === 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' && toHex(parseTron('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t').bytes) === 'a614f803b6fd780986a42c78ec9c7f77e6ded13c');
  t('Tron rejects bad checksum', !parseTron('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u').ok && !parseTron('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed').ok);
  t('Bitcoin P2PKH / P2SH / testnet', parseBtc('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').net === 'main' && parseBtc('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy').net === 'main' && parseBtc('mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn').net === 'test');
  t('Bitcoin bech32 (BIP173) v0 + testnet', parseBtc('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4').ok && parseBtc('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx').net === 'test');
  t('Bitcoin bech32m (BIP350) taproot', parseBtc('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0').ok);
  t('Bitcoin rejects bad checksums', !parseBtc('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb').ok && !parseBtc('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5').ok);
  t('BIP173 witness program decode', toHex(Uint8Array.from(convertBits(bech32Decode('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4').words.slice(1), 5, 8, false))) === '751e76e8199196d454941c45d1b3a323f1433bd6');
  t('bech32 rejects mixed case', bech32Decode('Bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4') === null);
  t('XRP genesis account', parseXrp('rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh').ok && !parseXrp('rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTi').ok);
  t('Stellar account (strkey crc16)', parseXlm('GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7').ok && !parseXlm('GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN6').ok);
  t('TON friendly + raw', parseTon('EQD__________________________________________0vo').ok && parseTon('UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ').ok && parseTon('0:' + 'ab'.repeat(32)).ok && !parseTon('EQD__________________________________________0vp').ok);
  t('Sui/Aptos hex normalisation', parseSui('0x2').addr === '0x' + '0'.repeat(63) + '2' && parseApt('0xABC').addr.length === 66 && !parseSui('0xzz').ok);
  t('NEAR account ids', parseNear('alice.near').ok && parseNear('a'.repeat(64)).implicit === true && !parseNear('Bad!').ok && !parseNear('a').ok);
  const EV = parseEvm('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  const injAddr = cosmosAddr('inj', EV.bytes);
  t('Injective bech32 round-trip from EVM hash', /^inj1[a-z0-9]{38}$/.test(injAddr) && toHex(parseCosmos(injAddr).bytes) === toHex(EV.bytes));
  t('Cosmos parser rejects Bitcoin bech32 & bad checksum', !parseCosmos('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4').ok && !parseCosmos(injAddr.slice(0, -1) + (injAddr.endsWith('q') ? 'p' : 'q')).ok);
  t('convertBits 8<->5 round-trip', toHex(Uint8Array.from(convertBits(convertBits(Array.from(EV.bytes), 8, 5, true), 5, 8, false))) === toHex(EV.bytes));
  t('base58 round-trip with leading zeros', toHex(b58dec(b58enc(Uint8Array.of(0, 0, 1, 2, 255)))) === '000001' + '02ff');
  t('decToRaw / exactInt', decToRaw('12.3456789', 7) === 123456789n && decToRaw('5', 7) === 50000000n && exactInt('{"v":9007199254740993}', 'v', 9007199254740992) === 9007199254740993n);
  t('detectKinds routes each format', (() => {
    const k = (s) => detectKinds(s).map((x) => x.kind).sort().join('+');
    return k('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed') === 'evm' && k('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t') === 'tron' && k('0x' + 'ab'.repeat(32)) === 'apt+sui'
      && k('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0') === 'btc' && k('rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh') === 'xrp'
      && k('11111111111111111111111111111111') === 'sol' && k('alice.near') === 'near' && k(injAddr) === 'cosmos' && k('not an address') === '';
  })());
  t('csv formula-injection guard', csvCell('=HYPERLINK("x")') === '"\'=HYPERLINK(""x"")"' && csvCell('-1.5') === '-1.5' && csvCell('a,b') === '"a,b"');
  t('safeText strips control/bidi chars', safeText('A\u202eB\u001b[31mC') === 'AB[31mC');

  // ---- mocked network: every scanner, fallbacks, precision ----
  const realFetch = globalThis.fetch;
  const ADDR = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
  const R = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)) });
  const rr = (result) => R({ jsonrpc: '2.0', id: 1, result });
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    seen.push({ url, body });
    const { method, params } = body || {};
    if (url.includes('bad-rpc') && method === 'eth_chainId') return rr('0x1');
    if (url.includes('down-rpc')) return R({}, 503);
    if (url.includes('tron-big.test')) return R('{"balance":9007199254740993}');
    if (url.includes('tron-new.test')) return R({});
    if (url.includes('tron.test')) return body.address === 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' && body.visible === true ? R({ balance: 2500000 }) : R({ Error: 'bad request' });
    if (url.includes('sui.test')) return method === 'suix_getBalance' && params[0] === '0x' + '0'.repeat(63) + '2' ? rr({ coinType: '0x2::sui::SUI', totalBalance: '2500000000' }) : R({ jsonrpc: '2.0', id: 1, error: { message: 'bad' } });
    if (url.includes('apt-new.test')) return R({ error_code: 'account_not_found' }, 404);
    if (url.includes('apt.test') && url.endsWith('/balance/0x1::aptos_coin::AptosCoin')) return R('150000000');
    if (url.includes('apt.test/v1/accounts/')) return R({ sequence_number: '12' });
    if (url.includes('cos.test/cosmos/base/tendermint/v1beta1/node_info')) return R({ default_node_info: { network: 'osmosis-1' } });
    if (url.includes('cos.test') && url.includes('/by_denom?denom=uosmo')) return R({ balance: { denom: 'uosmo', amount: '3500000' } });
    if (url.includes('cos.test')) return R({ balances: [{ denom: 'uosmo', amount: '3500000' }, { denom: 'ibc/ABC', amount: '5' }] });
    if (url.includes('btc.test/address/')) return R({ chain_stats: { funded_txo_sum: 150000000, spent_txo_sum: 50000000, tx_count: 3 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 10000, tx_count: 1 } });
    if (url.includes('xrp-new.test')) return R({ result: { status: 'error', error: 'actNotFound' } });
    if (url.includes('xrp.test')) return body.method === 'account_info' ? R({ result: { status: 'success', account_data: { Balance: '25000000', Sequence: 5 } } }) : R({}, 400);
    if (url.includes('near-new.test')) return R({ jsonrpc: '2.0', id: 1, error: { name: 'HANDLER_ERROR', cause: { name: 'UNKNOWN_ACCOUNT' }, code: -32000, message: 'Server error' } });
    if (url.includes('near.test')) return method === 'query' && params.request_type === 'view_account' && params.account_id === 'alice.near' ? rr({ amount: '3000000000000000000000000', locked: '0' }) : R({}, 400);
    if (url.includes('xlm-new.test')) return R({ status: 404 }, 404);
    if (url.includes('xlm.test')) return R({ balances: [{ asset_type: 'credit_alphanum4', balance: '5.0000000' }, { asset_type: 'native', balance: '12.3456789' }] });
    if (url.includes('mock.tonapi.io')) return R({ balance: 5000000000 });
    if (url.includes('ton.test/api/v2/getAddressBalance')) return R({ ok: true, result: '4200000000' });
    if (method === 'eth_chainId') return rr('0x' + (11155111).toString(16));
    if (method === 'eth_getBalance') return rr('0x' + (2n * 10n ** 18n).toString(16));
    if (method === 'eth_getTransactionCount') return url.includes('no-nonce') ? R({ jsonrpc: '2.0', id: 1, error: { message: 'nope' } }) : rr('0x7');
    if (method === 'eth_call') return rr('0x' + (1500000n).toString(16).padStart(64, '0'));
    if (method === 'getBalance') return R('{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":1},"value":9007199254740993}}');
    throw new Error('unexpected ' + url + ' ' + method + JSON.stringify(params));
  };
  try {
    const evmChain = { kind: 'evm', id: 11155111, rpcs: ['https://bad-rpc.test', 'https://down-rpc.test', 'https://good-rpc.test'] };
    const r = await scanEvm(evmChain, ADDR, [{ address: ADDR, symbol: 'TST', decimals: 6 }]);
    t('mock EVM: falls back past bad chainId + HTTP 503', r.ok && r.url === 'https://good-rpc.test');
    t('mock EVM: balance 2 ETH, nonce 7', r.ok && fmtUnits(r.raw, 18) === '2' && r.nonce === 7);
    t('mock EVM: token balance 1.5', r.ok && r.tokens[0].raw === 1500000n && fmtUnits(r.tokens[0].raw, 6) === '1.5');
    const dead = await scanEvm({ kind: 'evm', id: 11155111, rpcs: ['https://down-rpc.test'] }, ADDR);
    t('mock EVM: all RPCs failing reports errors', !dead.ok && dead.errs.length === 1);
    const nn = await scanEvm({ kind: 'evm', id: 11155111, rpcs: ['https://no-nonce.test'] }, ADDR);
    t('mock EVM: missing nonce does not lose the balance', nn.ok && nn.nonce === null && nn.raw === 2n * 10n ** 18n);
    const s = await scanSol({ kind: 'sol', rpcs: ['https://sol.test'] }, '11111111111111111111111111111111');
    t('mock Solana: exact lamports beyond 2^53', s.ok && s.raw === 9007199254740993n);
    const tr = await scanTron({ kind: 'tron', rpcs: ['https://tron.test'] }, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
    t('mock Tron: 2.5 TRX', tr.ok && fmtUnits(tr.raw, 6) === '2.5');
    t('mock Tron: unactivated account = 0, big value exact', (await scanTron({ kind: 'tron', rpcs: ['https://tron-new.test'] }, 'x')).raw === 0n && (await scanTron({ kind: 'tron', rpcs: ['https://tron-big.test'] }, 'x')).raw === 9007199254740993n);
    const su = await scanSui({ kind: 'sui', rpcs: ['https://sui.test'] }, parseSui('0x2').addr);
    t('mock Sui: 2.5 SUI', su.ok && fmtUnits(su.raw, 9) === '2.5');
    const ap = await scanApt({ kind: 'apt', rpcs: ['https://apt.test/v1'] }, '0x' + '0'.repeat(63) + '1');
    t('mock Aptos: 1.5 APT, sequence 12', ap.ok && fmtUnits(ap.raw, 8) === '1.5' && ap.nonce === 12);
    t('mock Aptos: unknown account = 0', (await scanApt({ kind: 'apt', rpcs: ['https://apt-new.test/v1'] }, '0x1')).raw === 0n);
    const co = await scanCosmos({ kind: 'cosmos', cid: 'osmosis-1', denom: 'uosmo', rpcs: ['https://cos.test'] }, 'osmo1x');
    t('mock Cosmos: 3.5 OSMO + other-denom note', co.ok && fmtUnits(co.raw, 6) === '3.5' && co.notes.length === 1);
    t('mock Cosmos: wrong chain-id endpoint rejected', !(await scanCosmos({ kind: 'cosmos', cid: 'other-1', denom: 'uosmo', rpcs: ['https://cos.test'] }, 'osmo1x')).ok);
    const bt = await scanBtc({ kind: 'btc', sym: 'BTC', rpcs: ['https://btc.test'] }, '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa');
    t('mock Bitcoin: 1 BTC confirmed, 4 txs, pending note', bt.ok && bt.raw === 100000000n && bt.nonce === 4 && bt.notes.length === 1);
    const xr = await scanXrp({ kind: 'xrp', rpcs: ['https://xrp.test'] }, 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh');
    t('mock XRP: 25 XRP, sequence 5; actNotFound = 0', xr.ok && fmtUnits(xr.raw, 6) === '25' && xr.nonce === 5 && (await scanXrp({ kind: 'xrp', rpcs: ['https://xrp-new.test'] }, 'x')).raw === 0n);
    const ne = await scanNear({ kind: 'near', rpcs: ['https://near.test'] }, 'alice.near');
    t('mock NEAR: 3 NEAR; unknown account = 0', ne.ok && fmtUnits(ne.raw, 24) === '3' && (await scanNear({ kind: 'near', rpcs: ['https://near-new.test'] }, 'bob.near')).raw === 0n);
    const xl = await scanXlm({ kind: 'xlm', rpcs: ['https://xlm.test'] }, 'G');
    t('mock Stellar: 12.3456789 XLM + trustline note; unfunded = 0', xl.ok && fmtUnits(xl.raw, 7, 7) === '12.3456789' && xl.notes.length === 1 && (await scanXlm({ kind: 'xlm', rpcs: ['https://xlm-new.test'] }, 'G')).raw === 0n);
    t('mock TON: toncenter 4.2 TON, tonapi 5 TON', (await scanTon({ kind: 'ton', rpcs: ['https://ton.test/api/v2'] }, 'x')).raw === 4200000000n && (await scanTon({ kind: 'ton', rpcs: ['https://mock.tonapi.io'] }, 'x')).raw === 5000000000n);
    const viaAny = await scanAny({ kind: 'sui', rpcs: ['https://sui.test'] }, parseSui('0x2').addr, {});
    t('scanAny dispatches by kind', viaAny.ok && viaAny.raw === 2500000000n);
    const maxBefore = CFG.maxRpcs;
    CFG.maxRpcs = 1;
    t('--max-rpcs limits endpoints tried', !(await scanEvm({ kind: 'evm', id: 11155111, rpcs: ['https://down-rpc.test', 'https://good-rpc.test'] }, ADDR)).ok);
    CFG.maxRpcs = maxBefore;
  } finally {
    globalThis.fetch = realFetch;
  }

  // ---- pool ----
  let live = 0, peak = 0;
  const pooled = await pool([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5 * (9 - n))); live--; return n * 2; });
  t('pool: bounded concurrency + ordered results', peak <= 3 && pooled.join() === '2,4,6,8,10,12,14,16');

  // ---- chainlist / chain-registry normalisation + merge ----
  const sample = [
    { name: 'Foo Mainnet', chainId: 424242, rpc: ['https://rpc.foo.test', 'http://insecure.test', 'wss://ws.foo.test', 'https://x.test/v3/${INFURA_API_KEY}', 'https://127.0.0.1:8545', 'https://u:p@evil.test', 'https://rpc.foo.test/', 'https://10.0.0.5/rpc', 'https://[::1]/rpc'], nativeCurrency: { symbol: 'FOO', decimals: 18 } },
    { name: 'Foo Sepolia', chainId: 424243, rpc: [{ url: 'https://rpc.fooseph.test', tracking: 'none' }], nativeCurrency: { symbol: 'tFOO', decimals: 18 } },
    { name: 'Old Chain', chainId: 424244, rpc: ['https://old.test'], status: 'deprecated', nativeCurrency: { symbol: 'OLD', decimals: 6 } },
    { name: 'No Https', chainId: 424245, rpc: ['http://only-http.test'] },
    { name: 'Bad\u202eName\u001b[31m', chainId: 424246, rpc: ['https://bad.test'], nativeCurrency: { symbol: 'X<s>', decimals: 99 } },
    { chainId: 'abc', rpc: ['https://x.test'] },
    { name: 'Dup of Ethereum', chainId: 1, rpc: ['https://extra-eth.test', 'https://ethereum-rpc.publicnode.com'], nativeCurrency: { symbol: 'ETH', decimals: 18 } },
  ];
  const norm = normalizeEvmEntries(sample);
  const nf = (id) => norm.find((x) => x.id === id);
  t('chainlist: https-only, no key placeholders / private hosts / credentials, deduped', nf(424242).rpcs.join() === 'https://rpc.foo.test' && !nf(424245));
  t('chainlist: testnet heuristic + deprecated flag + decimals', nf(424243).test === true && nf(424242).test === false && nf(424244).dep === true && nf(424244).dec === 6);
  t('chainlist: names/symbols sanitised, bad decimals defaulted', !/[\u202e\u001b]/.test(nf(424246).name) && /^[A-Za-z0-9$._ -]+$/.test(nf(424246).sym) && nf(424246).dec === 18);
  const snap = CHAINS.map((x) => ({ ...x, rpcs: [...x.rpcs] }));
  const stat = mergeRegistry({ evm: norm, cosmos: [] });
  t('merge: adds new chains as evm-<id>, enriches core chains without duplicating RPCs', stat.evmAdded === 4 && CHAINS.some((x) => x.key === 'evm-424242' && x.src === 'chainlist') && CHAINS.find((x) => x.key === 'ethereum').rpcs.filter((u) => /publicnode/.test(u)).length === 1 && CHAINS.find((x) => x.key === 'ethereum').rpcs.includes('https://extra-eth.test'));
  t('chainlist chains hidden by default, shown with all / explicit id', !pickChains(undefined, { net: 'all' }).some((x) => x.src === 'chainlist') && pickChains(undefined, { net: 'all', all: true }).some((x) => x.key === 'evm-424242') && pickChains('424242').length === 1);
  t('deprecated chains skipped unless asked', !pickChains(undefined, { net: 'all', all: true }).some((x) => x.key === 'evm-424244') && pickChains(undefined, { net: 'all', all: true, deprecated: true }).some((x) => x.key === 'evm-424244'));
  t('needsRegistry only for unknown explicit chains', needsRegistry('999999999') === true && needsRegistry('ethereum,8453') === false && needsRegistry('424242') === false);
  const cn = normalizeCosmosEntries({ chains: [
    { name: 'testchain', chain_id: 'test-1', bech32_prefix: 'tst', denom: 'utst', decimals: 6, symbol: 'TST', slip44: 118, network_type: 'mainnet', best_apis: { rest: [{ address: 'https://rest.tst.test' }, { address: 'http://plain.test' }] } },
    { name: 'Bad Name', chain_id: 'x-1', bech32_prefix: 'x', denom: 'ux' },
    { name: 'ethy', chain_id: 'ethy_1-1', bech32_prefix: 'ethy', denom: 'aeth', decimals: 18, symbol: 'ETHY', slip44: 60, network_type: 'testnet' },
    { name: 'testchain-dup', chain_id: 'test-1', bech32_prefix: 'tst', denom: 'utst' },
  ] });
  t('cosmos registry: validates, dedupes by chain-id, https only, adds cosmos.directory fallback', cn.length === 2 && cn[0].rest.join() === 'https://rest.tst.test,https://rest.cosmos.directory/testchain' && cn[1].test === true && cn[1].slip === 60);
  mergeRegistry({ evm: [], cosmos: cn });
  const ethy = CHAINS.find((x) => x.key === 'cosmos-ethy');
  t('merge: registry cosmos chain keeps coin type (derivation class)', ethy && isEthCosmos(ethy) && isCt118(CHAINS.find((x) => x.key === 'cosmos-testchain')));
  const tmpCache = path.join(os.tmpdir(), `ncs-cache-${process.pid}.json`);
  writeCache({ fetchedAt: 'now', evm: norm, cosmos: cn }, tmpCache);
  const back = readCache(tmpCache);
  fs.rmSync(tmpCache, { force: true });
  t('cache round-trips through the sanitiser', back && back.evm.length === norm.length && back.cosmos.length === cn.length && back.evm.find((x) => x.id === 424243).test === true);
  CHAINS.splice(0, CHAINS.length, ...snap);

  // ---- CLI args, inputs, derivation ----
  const pa = parseArgs(['balances', '--evm', ADDR, '--evm=0xabc', '--json', 'extra', '--chains', 'a,b', '--hide-empty']);
  t('parseArgs: repeatable flags, booleans do not eat positionals', pa._.join() === 'balances,extra' && pa.evm.length === 2 && pa.json === true && pa['hide-empty'] === true && pa.chains === 'a,b');
  const gi = gatherInputs({ ...parseArgs(['--addr', `${ADDR},TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`, '--btc', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0', '--no-env']) });
  t('gatherInputs: --addr auto-detects, per-kind flags validated', gi.evm.length === 1 && gi.tron.length === 1 && gi.btc.length === 1 && gi.btc[0].net === 'main');
  t('gatherInputs: bad address names the flag', (() => { try { gatherInputs(parseArgs(['--tron', 'nope', '--no-env'])); return false; } catch (e) { return /--tron/.test(e.message); } })());
  const tf = path.join(os.tmpdir(), `ncs-addrs-${process.pid}.txt`);
  fs.writeFileSync(tf, `# my wallets\n${ADDR}   # main\nrHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh\n`);
  const gf = gatherInputs(parseArgs(['--file', tf, '--no-env']));
  fs.writeFileSync(tf, 'definitely-not-an-address!\n');
  t('--file: comments ignored, addresses detected, bad line reported with line number', gf.evm.length === 1 && gf.xrp.length === 1 && (() => { try { gatherInputs(parseArgs(['--file', tf, '--no-env'])); return false; } catch (e) { return /:1:/.test(e.message); } })());
  fs.rmSync(tf, { force: true });
  const evmOnly = gatherInputs(parseArgs(['--evm', ADDR, '--no-env']));
  const tg = buildTargets(pickChains('ethereum,tron,injective,osmosis,cosmoshub'), evmOnly, true);
  const tgKey = (k) => tg.filter((x) => x.ch.key === k);
  t('derive: EVM hash -> Tron + Injective, none for coin-type-118 chains', tgKey('ethereum')[0].addr === ADDR && tgKey('tron')[0].derived === true && tgKey('tron')[0].addr === tronFromBytes20(EV.bytes) && tgKey('injective')[0].addr === injAddr && !tgKey('osmosis').length);
  t('--no-derive keeps direct addresses only', buildTargets(pickChains('ethereum,tron,injective'), evmOnly, false).length === 1);
  const cosIn = gatherInputs(parseArgs(['--cosmos', cosmosAddr('cosmos', EV.bytes), '--no-env']));
  const tg2 = buildTargets(pickChains('cosmoshub,osmosis,celestia,injective,kava'), cosIn, true);
  t('derive: Cosmos Hub address -> osmo/celestia prefixes (coin type 118 only)', tg2.find((x) => x.ch.key === 'cosmoshub').derived === false && tg2.find((x) => x.ch.key === 'osmosis').addr === cosmosAddr('osmo', EV.bytes) && !tg2.some((x) => x.ch.key === 'kava' || x.ch.key === 'injective'));
  const injIn = gatherInputs(parseArgs(['--cosmos', injAddr, '--no-env']));
  const tg3 = buildTargets(pickChains('ethereum,tron,injective,osmosis'), injIn, true);
  t('derive: inj1… address -> same-key EVM + Tron, and not to coin-type-118 chains', tg3.some((x) => x.ch.key === 'ethereum' && x.addr === ADDR && x.derived) && tg3.some((x) => x.ch.key === 'tron') && !tg3.some((x) => x.ch.key === 'osmosis'));
  const btcIn = gatherInputs(parseArgs(['--btc', 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn', '--no-env']));
  t('Bitcoin testnet address only scans test networks', buildTargets(pickChains(undefined, { net: 'all' }), btcIn, true).every((x) => x.ch.kind === 'btc' && x.ch.net === 'test'));
  t('kind filter', pickChains(undefined, { net: 'all', kinds: ['tron', 'sui'] }).every((x) => x.kind === 'tron' || x.kind === 'sui') && (() => { try { parseKinds('nope'); return false; } catch { return true; } })());
  t('Cosmos chain table: unique chain-ids, valid hrp/denom, eth-style only for coin type 60', (() => { const cs = CHAINS.filter((x) => x.kind === 'cosmos'); return new Set(cs.map((x) => x.cid)).size === cs.length && cs.every((x) => /^[a-z0-9]+$/.test(x.hrp) && x.denom && Number.isInteger(x.dec)) && cs.filter(isEthCosmos).every((x) => x.hrp === 'inj'); })());
  t('version string consistent', /^\d+\.\d+\.\d+$/.test(APP.version) && HELP.includes('v' + APP.version) && APP.name.includes('Chain Scout'));
  t('chain table: unique keys', new Set(CHAINS.map((x) => x.key)).size === CHAINS.length);
  t('chain table: unique EVM chain IDs', new Set(CHAINS.filter((x) => x.kind === 'evm').map((x) => x.id)).size === CHAINS.filter((x) => x.kind === 'evm').length);
  t('chain table: every chain has an https RPC', CHAINS.every((x) => x.rpcs.length && x.rpcs.every((u) => u.startsWith('https://'))));

  const keysOf = (l) => l.map((x) => x.key);
  t('pickChains default = mainnets only', pickChains(undefined, { net: 'main' }).every((x) => x.net === 'main') && keysOf(pickChains(undefined, { net: 'main' })).includes('ethereum') && keysOf(pickChains(undefined, { net: 'main' })).includes('sol-mainnet'));
  t('pickChains net=test = testnets only', pickChains(undefined, { net: 'test' }).every((x) => x.net === 'test'));
  t('pickChains net=all = everything', pickChains(undefined, { net: 'all' }).length === CHAINS.length);
  t('pickChains explicit key ignores net filter', keysOf(pickChains('sepolia,base', { net: 'main' })).join() === 'base,sepolia' || keysOf(pickChains('sepolia,base', { net: 'main' })).sort().join() === 'base,sepolia');
  t('pickChains explicit chain id works', keysOf(pickChains('8453')).join() === 'base');
  t('pickChains rejects unknown chain', (() => { try { pickChains('nope'); return false; } catch { return true; } })());
  t('pickChains rejects bad --net', (() => { try { pickChains(undefined, { net: 'x' }); return false; } catch { return true; } })());
  applyCustom(['robinhood=4663:ETH:https://rpc.example.test']);
  t('--custom chain is selectable under any --net', keysOf(pickChains(undefined, { net: 'main' })).includes('robinhood') && keysOf(pickChains(undefined, { net: 'test' })).includes('robinhood'));
  t('--custom rejects duplicate key / bad format', (() => { let n = 0; for (const bad of ['base=1:ETH:https://x.test', 'x=abc:ETH:https://x.test', 'x=1:ETH:ftp://x', 'nokey']) { try { applyCustom([bad]); } catch { n++; } } return n === 4; })());
  EXTRA.length = 0;
  t('mainnet table: has Ethereum id 1 and Base id 8453', CHAINS.some((x) => x.key === 'ethereum' && x.id === 1) && CHAINS.some((x) => x.key === 'base' && x.id === 8453));
  t('mainnet table: no testnet id collides with a mainnet id', (() => { const m = new Set(CHAINS.filter((x) => x.net === 'main' && x.id).map((x) => x.id)); return CHAINS.filter((x) => x.net === 'test' && x.id).every((x) => !m.has(x.id)); })());

  t('fmtUnits group=false (machine output)', fmtUnits(1234567890000000000000n, 18, 18, false) === '1234.56789' && fmtUnits(1234567890000000000000n, 18) === '1,234.56789');
  t('TEST_RE: word boundaries (Fastest/Contest not testnets)', !TEST_RE.test('Fastest Chain') && !TEST_RE.test('Contest Net') && TEST_RE.test('Foo Testnet') && TEST_RE.test('Arbitrum Sepolia') && TEST_RE.test('Dev Chain'));
  t('hex validator', HEX_RE.test('0x0') && HEX_RE.test('0xAbC1') && !HEX_RE.test('0x') && !HEX_RE.test('12') && !HEX_RE.test('0xzz'));
  {
    const rf = globalThis.fetch;
    try {
      globalThis.fetch = async () => { const e = new TypeError('fetch failed'); e.cause = { message: 'unexpected redirect' }; throw e; };
      let m = ''; try { await http('https://redir.test/x'); } catch (e) { m = e.message; }
      t('http: redirects refused', m === 'redirect refused');
      globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => String(CFG.maxBody + 1) }, text: async () => 'x' });
      m = ''; try { await http('https://big.test/x'); } catch (e) { m = e.message; }
      t('http: oversize body refused', m === 'response too large');
      let n = 0;
      globalThis.fetch = async () => (++n < 3 ? { ok: false, status: 429, headers: { get: () => '0.01' }, text: async () => '' } : { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' });
      const r429 = await http('https://rate.test/x');
      t('http: 429 backoff then success', r429.ok && n === 3);
      let cur = 0, peak = 0;
      globalThis.fetch = async () => { cur++; peak = Math.max(peak, cur); await sleep(5); cur--; return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' }; };
      await Promise.all(Array.from({ length: 20 }, () => http('https://same-host.test/x')));
      t('http: per-host concurrency cap', peak <= CFG.perHost && peak > 1);
    } finally { globalThis.fetch = rf; }
  }
  {
    const rf = globalThis.fetch; let calls = 0;
    globalThis.fetch = async (url, init) => { const { method } = JSON.parse(init.body); if (method === 'eth_chainId') { calls++; return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }) }; } return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x5' }) }; };
    try {
      const chx = { kind: 'evm', id: 1, rpcs: ['https://cid-cache.test'] };
      await scanEvm(chx, '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'); await scanEvm(chx, '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359');
      t('chainId probed once per endpoint (cache)', calls === 1);
    } finally { globalThis.fetch = rf; }
  }
  t('isEmpty keeps notes-only addresses visible', !isEmpty({ res: { ok: true, raw: 0n, tokens: [], notes: ['x'] } }) && isEmpty({ res: { ok: true, raw: 0n, tokens: [] } }));

  {
    const rf = globalThis.fetch;
    const J = (o) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(o) });
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/v1/accounts/')) return J({ data: [{ trc20: [{ TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: '5000000' }] }] });
      const b = init?.body ? JSON.parse(init.body) : {};
      if (b.method === 'getBalance') return J({ jsonrpc: '2.0', id: 1, result: { value: 1000000000 } });
      if (b.method === 'getTokenAccountsByOwner') return J({ jsonrpc: '2.0', id: 1, result: { value: b.params[1].programId.startsWith('Tokenkeg') ? [{ account: { data: { parsed: { info: { mint, tokenAmount: { amount: '2500000', decimals: 6 } } } } } }, { account: { data: { parsed: { info: { mint, tokenAmount: { amount: '0', decimals: 6 } } } } } }] : [] } });
      if (b.address) return J({ balance: 1000000 });
      throw new Error('unexpected');
    };
    try {
      const sp = await scanSol({ kind: 'sol', rpcs: ['https://spl.test'] }, '11111111111111111111111111111111');
      t('mock SPL: 1 SOL + 2.5 token, zero-balance account skipped', sp.ok && sp.raw === 1000000000n && sp.tokens.length === 1 && sp.tokens[0].raw === 2500000n && !sp.notes);
      const tr = await scanTron({ kind: 'tron', rpcs: ['https://api.other.test'] }, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
      t('mock TRC-20: skipped on non-TronGrid host, balance intact', tr.ok && tr.raw === 1000000n && tr.tokens.length === 0);
      const tg = await scanTron({ kind: 'tron', rpcs: ['https://api.trongrid.io'] }, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
      t('mock TRC-20: TronGrid host lists token, SUN balance intact', tg.ok && tg.raw === 1000000n && tg.tokens.length === 1 && tg.tokens[0].raw === 5000000n);
    } finally { globalThis.fetch = rf; }
  }

  {
    const rf = globalThis.fetch; let reqs = 0;
    const H = { get: () => null };
    const addrE = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    globalThis.fetch = async (url, init) => {
      const b = JSON.parse(init.body); reqs++;
      const one = (x) => ({ jsonrpc: '2.0', id: x.id, result: x.method === 'eth_getBalance' ? '0x10' : x.method === 'eth_getTransactionCount' ? '0x2' : x.method === 'eth_chainId' ? '0x1' : '0x' + (7).toString(16) });
      if (Array.isArray(b)) {
        if (String(url).includes('nobatch')) return { ok: true, status: 200, headers: H, text: async () => JSON.stringify({ jsonrpc: '2.0', id: null, error: { message: 'batch not supported' } }) };
        return { ok: true, status: 200, headers: H, text: async () => JSON.stringify(b.slice().reverse().map(one)) }; // out-of-order ids on purpose
      }
      return { ok: true, status: 200, headers: H, text: async () => JSON.stringify(one(b)) };
    };
    try {
      const tk = [{ address: addrE, symbol: 'T', decimals: 0 }];
      const bt = await scanEvm({ kind: 'evm', id: 1, rpcs: ['https://batch-ok.test'] }, addrE, tk);
      t('batch: balance+nonce+token in 1 request (+1 chainId), ids matched out of order', bt.ok && bt.raw === 16n && bt.nonce === 2 && bt.tokens[0].raw === 7n && reqs === 2);
      const nb = await scanEvm({ kind: 'evm', id: 1, rpcs: ['https://nobatch.test'] }, addrE, tk);
      t('batch: falls back to single calls when unsupported', nb.ok && nb.raw === 16n && nb.nonce === 2 && nb.tokens[0].raw === 7n);
      CFG.batch = false; reqs = 0;
      await scanEvm({ kind: 'evm', id: 1, rpcs: ['https://single.test'] }, addrE, []);
      CFG.batch = true;
      t('--no-batch sends individual calls', reqs === 3);
    } finally { globalThis.fetch = rf; CFG.batch = true; }
  }
  t('isKeyless: rejects API-key URLs, accepts plain', isKeyless('https://rpc.ankr.com/eth') && isKeyless('https://ethereum-rpc.publicnode.com') && !isKeyless('https://x.test/rpc?apikey=abc') && !isKeyless('https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef') && !isKeyless('https://u:p@x.test'));
  t('--no-tracking filters chain RPC lists', (() => { const c = [{ rpcs: ['https://a.test/k/0123456789abcdef0123456789', 'https://b.test'] }]; applyNoTracking(c, { 'no-tracking': true }); return c[0].rpcs.length === 1 && c[0].rpcs[0] === 'https://b.test'; })());

  let failed = 0;
  for (const [name, ok] of results) { if (!ok) failed++; console.log(`${ok ? green('PASS') : red('FAIL')}  ${name}`); }
  console.log('\n' + (failed ? red(`${failed} of ${results.length} failed`) : green(`All ${results.length} self-tests passed`)));
  return failed ? 1 : 0;
}

// ----------------------------------- main -----------------------------------
const BIN = (process.argv[1] && path.basename(process.argv[1])) || 'nfsw_chain_scout.mjs';
const HELP = `${APP.name} v${APP.version}
Read-only universal balance scanner + WalletConnect probe. No keys, no telemetry.
EVM (every chainlist.org chain) · Solana · Tron · Sui · Aptos · Cosmos family (+ Injective,
any chain-registry chain) · Bitcoin · XRP · NEAR · Stellar · TON

Usage:
  node ${BIN} balances [addresses] [options]
  node ${BIN} chains   [--chainlist] [--net main|test|all] [--kind evm,tron…] [--search text]
  node ${BIN} sync     [--from chains.json] [--cosmos-from cosmos.json]
  node ${BIN} connect  [--chains sepolia,base-sepolia] [--scan] [--ui browser]
  node ${BIN} health   [--chains …] [--kind …] [--net …] [--chainlist] [--json]   (probe every RPC with a known address)
  node ${BIN} selftest

Addresses (all repeatable; also comma/space separated; env: NCS_EVM, NCS_SOL, NCS_TRON, …):
  --evm 0x…   --sol …   --tron T…   --sui 0x…   --apt 0x…   --cosmos cosmos1…/inj1…/osmo1…
  --btc …     --xrp r…  --near name.near  --xlm G…  --ton …
  --addr <any>         auto-detect the chain family from the address format
  --file list.txt      one or more addresses per line (# comments allowed), auto-detected
  Same-key addresses are derived automatically: an EVM 0x… address also scans its Tron (T…) and
  Injective (inj1…) twins, and a Cosmos address is re-prefixed for other coin-type-118 chains
  (osmo1…, celestia1…). Assumes default wallet derivation; disable with --no-derive.

balances options:
  --net main|test|all  Network set (default: main — real mainnets, read-only)
  --chainlist          Include EVERY chain from chainlist.org + the Cosmos chain-registry
                       (first use syncs and caches them in ~/.nfsw-chain-scout/; works offline after)
  --chains a,b,c       Chain keys, EVM chain IDs or Cosmos chain-ids; overrides --net.
                       Any chainlist chain works by ID, e.g. --chains 324,59144 (auto-syncs if needed)
  --kind evm,tron,…    Only these chain families (evm sol tron sui apt cosmos btc xrp near xlm ton)
  --custom k=id:SYM:https://rpc   Add your own EVM chain, repeatable
  --token key|id:0x…   ERC-20 to include, repeatable (e.g. --token base:0x8335…)
  --rpc key=https://…  Prefer your own RPC/REST endpoint for a chain, repeatable
  --hide-empty         Hide networks with zero balance
  --all-rows           Never hide rows (large scans > 60 show funded rows only by default)
  --include-deprecated Also scan chains chainlist marks deprecated
  --timeout <ms>       Per-request timeout (default 8000)
  --max-rpcs <n>       Endpoints tried per chain before giving up (default 4)
  --concurrency <n>    Parallel scans (default 24)
  --no-batch           Send EVM calls one by one instead of one JSON-RPC batch (for fussy endpoints)
  --no-tracking        Use only keyless public RPC URLs (no API-key/query-string endpoints); your own --rpc is exempt
  --refresh            Re-download the chain lists now
  --json | --csv       Machine-readable output

sync: downloads chainlist.org/rpcs.json (fallback chainid.network/chains.json) and
  chains.cosmos.directory into the cache. Offline? Save those files elsewhere and import with
  --from / --cosmos-from. Chain testnet/mainnet labels from chainlist are heuristic (name-based).

connect options (needs: npm install @walletconnect/cli-sdk + a Project ID):
  --project-id <id>    or env WALLETCONNECT_PROJECT_ID, or ~/.walletconnect-cli/config.json
  --chains …           EVM chains to request (default: ethereum,base,optimism,arbitrum;
                       with --net test: sepolia,base-sepolia,op-sepolia,arb-sepolia)
  --scan               After connecting, scan the shared EVM address on those chains
  --ui browser         Show the QR in a browser page instead of the terminal

Privacy: only PUBLIC addresses are sent, and only to the RPC/REST endpoints of the chains you scan.
  Those providers can see your IP + address. A --chainlist scan contacts hundreds of third-party
  endpoints; prefer a VPN/own RPC (--rpc) if you want to keep an address private. Every EVM RPC is
  checked against its expected chainId (Cosmos LCDs against chain-id) to catch MISCONFIGURED endpoints.
  This does not stop a malicious endpoint from lying — cross-check any important balance with a second provider.
  TX/SEQ is not comparable across chains: EVM = sent-tx nonce, Bitcoin = total txs, Aptos/XRP = sequence number.

Exit codes: 0 ok · 1 error / failed self-test · 2 no network reachable
${dim('🛠️ ' + APP.credits)}`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || args.help || cmd === 'help') { console.log(HELP); return 0; }
  if (args.version || cmd === 'version') { console.log(`${APP.name} v${APP.version}`); return 0; }
  if (cmd === 'chains') return runChains(args);
  if (cmd === 'balances') return runBalances(args);
  if (cmd === 'sync') return runSync(args);
  if (cmd === 'health') return runHealth(args);
  if (cmd === 'connect') return runConnect(args);
  if (cmd === 'selftest') return runSelfTest();
  console.error(red(`Unknown command "${cmd}"`) + '\n\n' + HELP);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error(red('Error: ' + e.message)); process.exitCode = 1; });
}

export {
  keccak256, toChecksum, parseEvm, parseSol, parseTron, parseSui, parseApt, parseCosmos, parseBtc, parseXrp, parseNear, parseXlm, parseTon,
  fmtUnits, scanEvm, scanSol, scanTron, scanSui, scanApt, scanCosmos, scanBtc, scanXrp, scanNear, scanXlm, scanTon,
  detectKinds, buildTargets, normalizeEvmEntries, normalizeCosmosEntries, CHAINS, KINDS, APP,
};
