// GhostBird key import/export formats (NFSW GhostBird crew | claude.ai research © 2026).
// Normalised form: evm/tron = '0x' + 64 hex; solana/sui/ton/near = 64 hex (ed25519 seed).
import bs58 from 'bs58'; import nacl from 'tweetnacl'; import { SigningKey } from 'ethers'; import { Keypair } from '@solana/web3.js';
import { decodeSuiPrivateKey, encodeSuiPrivateKey } from '@mysten/sui/cryptography';
import { wifEncode, wifDecode } from './bitcoin.mjs';
const SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const hex = u => Buffer.from(u).toString('hex');
const isHex = (s, n) => new RegExp(`^[0-9a-fA-F]{${n}}$`).test(s);
const seedFromSecret64 = b => { const kp = nacl.sign.keyPair.fromSecretKey(Uint8Array.from(b)); return hex(kp.secretKey.slice(0, 32)); }; // throws if pub half is inconsistent
const edBytes = (b, what) => { if (b.length === 32) return hex(b); if (b.length === 64) return seedFromSecret64(b); throw new Error(`${what}: expected 32 or 64 bytes, got ${b.length}`); };
export function parseKey(chain, raw) {
  const s = String(raw).trim(); if (!s) throw new Error('empty key');
  switch (chain) {
    case 'evm': case 'tron': {
      const h = s.replace(/^0x/i, ''); if (!isHex(h, 64)) throw new Error(`${chain}: need 64 hex characters (optional 0x)`);
      const d = BigInt('0x' + h); if (d === 0n || d >= SECP_N) throw new Error(`${chain}: key is out of range for secp256k1`);
      new SigningKey('0x' + h); return '0x' + h.toLowerCase();
    }
    case 'solana': {
      if (s.startsWith('[')) return edBytes(Uint8Array.from(JSON.parse(s)), 'solana'); // solana-keygen JSON array
      if (isHex(s, 64) || isHex(s, 128)) return edBytes(Buffer.from(s, 'hex'), 'solana');
      const b = bs58.decode(s); if (b.length === 64) Keypair.fromSecretKey(b); return edBytes(b, 'solana'); // Phantom export (base58, 64 bytes)
    }
    case 'sui': {
      if (/^suiprivkey/.test(s)) { const d = decodeSuiPrivateKey(s); if (d.schema !== 'ED25519') throw new Error('sui: only ED25519 keys are supported'); return hex(d.secretKey); }
      const h = s.replace(/^0x/i, ''); if (isHex(h, 64)) return h.toLowerCase(); throw new Error('sui: need suiprivkey1… or 64 hex');
    }
    case 'ton': { const h = s.replace(/^0x/i, ''); if (isHex(h, 64) || isHex(h, 128)) return edBytes(Buffer.from(h, 'hex'), 'ton'); throw new Error('ton: need 64 hex (seed) or 128 hex (secret key)'); }
    case 'near': { const t = s.replace(/^ed25519:/, ''); return edBytes(bs58.decode(t), 'near'); }
    case 'btc': case 'btc_testnet': {
      const testnet = chain === 'btc_testnet';
      if (/^[KLc][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) { // WIF (compressed)
        const d = wifDecode(s); if (d.testnet !== testnet) throw new Error(`${chain}: WIF is for the ${d.testnet ? 'testnet' : 'mainnet'} network`);
        return d.privateKey;
      }
      const h = s.replace(/^0x/i, ''); if (isHex(h, 64)) return '0x' + h.toLowerCase(); throw new Error(`${chain}: need a compressed WIF or 64 hex`);
    }
    default: throw new Error('unknown chain ' + chain);
  }
}
export function formatKey(chain, k) { // -> [{ label, value }]
  if (chain === 'btc' || chain === 'btc_testnet') return [{ label: 'WIF (compressed, Bitcoin Core / Electrum import)', value: wifEncode(k, chain === 'btc_testnet') }, { label: 'private key (hex)', value: String(k).replace(/^0x/i, '') }];
  if (chain === 'evm') return [{ label: 'private key (hex, MetaMask import)', value: k.slice(2) }];
  if (chain === 'tron') return [{ label: 'private key (hex, TronLink import)', value: k.slice(2) }];
  const seed = Uint8Array.from(Buffer.from(k, 'hex')); const kp = nacl.sign.keyPair.fromSeed(seed);
  if (chain === 'solana') return [{ label: 'secret key (base58, Phantom import)', value: bs58.encode(kp.secretKey) }, { label: 'solana-keygen JSON array', value: JSON.stringify([...kp.secretKey]) }];
  if (chain === 'sui') return [{ label: 'suiprivkey (Sui wallets / CLI)', value: encodeSuiPrivateKey(seed, 'ED25519') }, { label: 'seed (hex)', value: k }];
  if (chain === 'ton') return [{ label: 'seed (hex, 32 bytes)', value: k }, { label: 'secret key (hex, 64 bytes)', value: hex(kp.secretKey) }];
  if (chain === 'near') return [{ label: 'secret key (ed25519:base58)', value: 'ed25519:' + bs58.encode(kp.secretKey) }];
  throw new Error('unknown chain ' + chain);
}
