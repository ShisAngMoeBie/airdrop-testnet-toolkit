// GhostWallet v0.5: one mnemonic (optional BIP39 passphrase) OR per-chain imported keys -> EVM, Solana, SUI, TRON, TON, NEAR. Routes bridge calls by method prefix.
// Bitcoin (BIP84 SegWit, mainnet + testnet) is address + WIF derivation only, via ./bitcoin.mjs — no BTC signer, no BTC tx signing.
import { Mnemonic, HDNodeWallet } from 'ethers';
import { GhostSigner } from './signer.mjs';
import { SolSigner, slip10Ed25519 } from './solana.mjs';
import { SuiSigner } from './sui.mjs'; import { TronSigner } from './tron.mjs'; import { TonSigner } from './ton.mjs'; import { NearSigner } from './near.mjs';
import { deriveBitcoin, BTC_PATHS } from './bitcoin.mjs';
export { BTC_PATHS };
export const PATHS = { evm: "m/44'/60'/0'/0/0", solana: "m/44'/501'/0'/0'", sui: "m/44'/784'/0'/0'/0'", tron: "m/44'/195'/0'/0/0", ton: "m/44'/607'/0'", near: "m/44'/397'/0'" };
export const CHAINS = Object.keys(PATHS);
// Normalised secrets per chain: evm/tron = 0x + 64 hex (secp256k1 key); solana/sui/ton/near = 64 hex (ed25519 seed).
// `keys` (imported per-chain secrets) override the phrase-derived one for that chain.
export function deriveKeys({ mnemonic, passphrase = '', keys = {} }) {
  const seed = mnemonic ? Mnemonic.fromPhrase(mnemonic, passphrase).computeSeed() : null; const out = {};
  for (const c of CHAINS) {
    if (keys[c]) { out[c] = keys[c]; continue; }
    if (!seed) throw new Error('no phrase and no imported key for ' + c);
    out[c] = c === 'evm' || c === 'tron' ? HDNodeWallet.fromSeed(seed).derivePath(PATHS[c]).privateKey : Buffer.from(slip10Ed25519(seed, PATHS[c])).toString('hex');
  }
  return out;
}
const u8 = h => Uint8Array.from(Buffer.from(h, 'hex'));
export class GhostWallet {
  constructor({ mnemonic = null, passphrase = '', keys = {}, ton = {}, evm = {}, sol = {}, tron = {}, near = {}, networkMode = 'any', ...opts }) {
    opts = { ...opts, networkMode }; this.networkMode = networkMode;
    const K = deriveKeys({ mnemonic, passphrase, keys });
    this.s = {
      evm: new GhostSigner({ privateKey: K.evm, ...opts, ...evm }), solana: new SolSigner({ seed32: u8(K.solana), ...opts, ...sol }),
      sui: new SuiSigner({ seed32: u8(K.sui), ...opts }), tron: new TronSigner({ privateKey: K.tron, ...opts, ...tron }),
      ton: new TonSigner({ seed32: u8(K.ton), ...opts, ...ton }), near: new NearSigner({ seed32: u8(K.near), ...opts, ...near }),
    };
    this.evm = this.s.evm; this.sol = this.s.solana;
    // Bitcoin: derived from the same phrase (or imported btc keys); address + WIF only, no signer.
    this.bitcoin = deriveBitcoin({ mnemonic, passphrase, keys });
  }
  get addresses() { return Object.fromEntries(Object.entries(this.s).map(([k, v]) => [k, k === 'ton' ? v.address : v.address])); }
  get bitcoinAddresses() { return Object.fromEntries(Object.entries(this.bitcoin).map(([k, v]) => [k, v.address])); }
  get audit() { return Object.values(this.s).flatMap(x => x.audit).sort((a, b) => a.t < b.t ? -1 : 1); }
  handle(raw) { const m = (typeof raw === 'string' ? JSON.parse(raw) : raw).method; const p = m.split('_')[0]; return ({ sol: this.s.solana, sui: this.s.sui, tron: this.s.tron, ton: this.s.ton, near: this.s.near }[p] || this.s.evm).handle(raw); }
}
