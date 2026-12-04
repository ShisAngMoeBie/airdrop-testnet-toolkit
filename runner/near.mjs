// GhostBird NEAR signer (v0.4: mainnet or testnet label; tx are signed, never broadcast). Implicit account (hex pubkey). NEP-413 signMessage + raw borsh signTransaction.
import nacl from 'tweetnacl'; import bs58 from 'bs58'; import { createHash } from 'node:crypto';
import { Adapter, parse } from './common.mjs';
const sha256 = b => createHash('sha256').update(b).digest();
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const str = s => { const b = Buffer.from(s); return Buffer.concat([u32(b.length), b]); };
export function nep413Hash({ message, nonce, recipient, callbackUrl }) {
  const payload = Buffer.concat([str(message), Buffer.from(nonce), str(recipient), callbackUrl ? Buffer.concat([Buffer.from([1]), str(callbackUrl)]) : Buffer.from([0])]);
  return sha256(Buffer.concat([u32(2147484061), payload]));
}
function readTx(buf) { // borsh Transaction header: signerId, publicKey, nonce, receiverId, blockHash, #actions
  let i = 0; const rs = () => { const l = buf.readUInt32LE(i); i += 4; const s = buf.subarray(i, i + l).toString(); i += l; return s; };
  const signerId = rs(); const kt = buf[i++]; const pk = buf.subarray(i, i + 32); i += 32; const nonce = buf.readBigUInt64LE(i); i += 8; const receiverId = rs(); i += 32; const actions = buf.readUInt32LE(i);
  return { signerId, keyType: kt, publicKey: pk, nonce, receiverId, actions };
}
export class NearSigner extends Adapter {
  constructor({ seed32, networkMode = 'any', network = null, ...o }) { super('near', o); network = network || (networkMode === 'testnet' ? 'testnet' : 'mainnet'); const kp = nacl.sign.keyPair.fromSeed(seed32); this.pub = Buffer.from(kp.publicKey); this.sk = kp.secretKey; this.network = network; }
  get address() { return this.pub.toString('hex'); }
  get publicKeyStr() { return 'ed25519:' + bs58.encode(this.pub); }
  async handle(raw) {
    const { method, params = [], origin } = parse(raw); const b = this.originBlocked(origin, method); if (b) return b;
    try {
      switch (method) {
        case 'near_connect': this.rec('connect', origin, { accountId: this.address, network: this.network }); return { result: { accountId: this.address, publicKey: this.publicKeyStr, network: this.network } };
        case 'near_signMessage': { // NEP-413
          const p = params[0]; const nonce = Buffer.from(p.nonce, 'base64'); if (nonce.length !== 32) return this.err(1, 'nonce must be 32 bytes');
          if (!(await this.ok('signMessage', origin, { message: String(p.message).slice(0, 300), recipient: p.recipient }))) return this.err(4001, 'rejected');
          const sig = nacl.sign.detached(nep413Hash({ message: p.message, nonce, recipient: p.recipient, callbackUrl: p.callbackUrl }), this.sk);
          return { result: { accountId: this.address, publicKey: this.publicKeyStr, signature: Buffer.from(sig).toString('base64') } };
        }
        case 'near_signTransaction': {
          const bytes = Buffer.from(params[0], 'base64'); const t = readTx(bytes);
          if (t.keyType !== 0 || !t.publicKey.equals(this.pub) || t.signerId !== this.address) { this.rec('blocked', origin, { reason: 'signer is not this wallet', signerId: t.signerId }); return this.err(4001, 'tx signer is not this wallet'); }
          if (!(await this.ok('signTransaction', origin, { network: this.network, receiverId: t.receiverId, nonce: t.nonce, actions: t.actions }))) return this.err(4001, 'rejected');
          const hash = sha256(bytes); return { result: { hash: hash.toString('hex'), signature: Buffer.from(nacl.sign.detached(hash, this.sk)).toString('base64'), publicKey: this.publicKeyStr } };
        }
        default: return this.err(-32601, 'unsupported near method ' + method);
      }
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
}
