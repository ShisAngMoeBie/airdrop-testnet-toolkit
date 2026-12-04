// GhostBird Bitcoin (BIP84 native SegWit, P2WPKH): address + WIF derivation only.
// No BTC transaction signing in the dapp runner. Uses ethers for BIP39 seed +
// secp256k1 derivation, Node crypto for SHA-256 / RIPEMD-160, bs58 for WIF.
// BIP84 paths: mainnet m/84'/0'/0'/0/0  (bc1q...), testnet m/84'/1'/0'/0/0 (tb1q...).
import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import { Mnemonic, HDNodeWallet } from 'ethers';

export const BTC_PATHS = {
  btc: "m/84'/0'/0'/0/0",
  btc_testnet: "m/84'/1'/0'/0/0",
};
export const BTC_HRP = { btc: 'bc', btc_testnet: 'tb' };
export const BTC_WIF_PREFIX = { btc: 0x80, btc_testnet: 0xef };

const sha256 = b => createHash('sha256').update(b).digest();
const hash160 = b => createHash('ripemd160').update(sha256(b)).digest();

// ---- bech32 (BIP173) ----
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
  }
  return chk;
}
function hrpExpand(hrp) {
  const out = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}
function convertBits(data, from, to, pad = true) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    if (v < 0 || (v >> from) !== 0) throw new Error('convertBits: value out of range');
    acc = (acc << from) | v; bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (pad) { if (bits) out.push((acc << (to - bits)) & maxv); }
  else if (bits >= from || ((acc << (to - bits)) & maxv)) throw new Error('convertBits: invalid padding');
  return out;
}
export function bech32Encode(hrp, version, program) {
  if (version < 0 || version > 16) throw new Error('bech32: bad witness version');
  if (version === 0 && program.length !== 20 && program.length !== 32) throw new Error('bech32: v0 program must be 20 or 32 bytes');
  const data = [version, ...convertBits(program, 8, 5)];
  const values = [...hrpExpand(hrp), ...data];
  const mod = polymod([...values, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >> (5 * (5 - i))) & 31);
  return hrp + '1' + [...data, ...checksum].map(v => CHARSET[v]).join('');
}
export function segwitAddress(pubkeyCompressed, hrp) {
  const pub = Buffer.isBuffer(pubkeyCompressed) ? pubkeyCompressed : Buffer.from(pubkeyCompressed, 'hex');
  if (pub.length !== 33 || (pub[0] !== 0x02 && pub[0] !== 0x03)) throw new Error('segwit: need a 33-byte compressed secp256k1 public key');
  return bech32Encode(hrp, 0, [...hash160(pub)]);
}

// ---- WIF (Base58Check, compressed) ----
export function wifEncode(privkey32, testnet = false) {
  const priv = Buffer.isBuffer(privkey32) ? privkey32 : Buffer.from(privkey32.replace(/^0x/i, ''), 'hex');
  if (priv.length !== 32) throw new Error('wif: need 32 bytes');
  const payload = Buffer.concat([Buffer.from([testnet ? 0xef : 0x80]), priv, Buffer.from([0x01])]);
  const check = sha256(sha256(payload)).subarray(0, 4);
  return bs58.encode(Buffer.concat([payload, check]));
}
export function wifDecode(wif) {
  const b = Buffer.from(bs58.decode(String(wif).trim()));
  if (b.length !== 38) throw new Error('wif: need 38 bytes after base58 decode');
  const payload = b.subarray(0, 34), check = b.subarray(34);
  if (!sha256(sha256(payload)).subarray(0, 4).equals(check)) throw new Error('wif: bad checksum');
  if (payload[33] !== 0x01) throw new Error('wif: only compressed WIF is supported');
  const testnet = payload[0] === 0xef;
  if (payload[0] !== 0x80 && !testnet) throw new Error('wif: bad version byte (need 0x80 mainnet or 0xef testnet)');
  return { privateKey: '0x' + payload.subarray(1, 33).toString('hex'), testnet };
}

// ---- derivation from a phrase, or from an imported per-chain key ----
import { SigningKey } from 'ethers';
export function bitcoinFromPrivateKey(privateKey, chain) {
  const testnet = chain === 'btc_testnet';
  const priv = String(privateKey).replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(priv)) throw new Error(chain + ': need 64 hex characters');
  const pub = SigningKey.computePublicKey('0x' + priv, true).replace(/^0x/i, '').toLowerCase(); // 33-byte compressed
  return {
    chain, testnet, path: BTC_PATHS[chain],
    privateKey: '0x' + priv, publicKey: pub,
    wif: wifEncode(priv, testnet),
    address: segwitAddress(Buffer.from(pub, 'hex'), BTC_HRP[chain]),
  };
}
export function deriveBitcoin({ mnemonic, passphrase = '', keys = {} } = {}) {
  const out = {};
  for (const chain of Object.keys(BTC_PATHS)) {
    const testnet = chain === 'btc_testnet';
    if (keys[chain]) {
      out[chain] = bitcoinFromPrivateKey(keys[chain], chain);
      continue;
    }
    if (!mnemonic) continue;
    const seed = Mnemonic.fromPhrase(mnemonic, passphrase).computeSeed();
    const w = HDNodeWallet.fromSeed(seed).derivePath(BTC_PATHS[chain]);
    const priv = w.privateKey.replace(/^0x/i, '').toLowerCase();
    out[chain] = {
      chain, testnet, path: BTC_PATHS[chain],
      privateKey: '0x' + priv,
      publicKey: w.publicKey.replace(/^0x/i, '').toLowerCase(), // 33-byte compressed, 0x02/0x03 prefix
      wif: wifEncode(priv, testnet),
      address: segwitAddress(Buffer.from(w.publicKey.slice(2), 'hex'), BTC_HRP[chain]),
    };
  }
  return out;
}
