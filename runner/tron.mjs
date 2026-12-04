// GhostBird TRON signer (v0.4: mainnet / nile / shasta label; the tx carries no chain id). Signs only after verifying txID == sha256(raw_data_hex) and the owner is this wallet.
import { SigningKey, keccak256, toUtf8Bytes, computeAddress, concat, getBytes } from 'ethers';
import { createHash } from 'node:crypto'; import bs58 from 'bs58';
import { Adapter, parse } from './common.mjs';
const sha256 = b => createHash('sha256').update(b).digest();
export function tronAddress(privHex) {
  const raw = Buffer.from('41' + computeAddress(privHex).slice(2).toLowerCase(), 'hex'); const chk = sha256(sha256(raw)).subarray(0, 4);
  return { hex: raw.toString('hex'), base58: bs58.encode(Buffer.concat([raw, chk])) };
}
function pb(buf) { // minimal protobuf reader
  let i = 0; const out = [];
  const varint = () => { let r = 0n, s = 0n; for (;;) { const b = buf[i++]; r |= BigInt(b & 0x7f) << s; if (!(b & 0x80)) break; s += 7n; } return r; };
  while (i < buf.length) { const k = varint(), f = Number(k >> 3n), w = Number(k & 7n);
    if (w === 0) out.push({ f, v: varint() }); else if (w === 2) { const l = Number(varint()); out.push({ f, b: buf.subarray(i, i + l) }); i += l; }
    else if (w === 1) { out.push({ f, b: buf.subarray(i, i + 8) }); i += 8; } else if (w === 5) { out.push({ f, b: buf.subarray(i, i + 4) }); i += 4; } else throw new Error('bad protobuf'); }
  return out;
}
export function summarize(rawHex) {
  const contracts = pb(Buffer.from(rawHex, 'hex')).filter(x => x.f === 11).map(c => {
    const any = pb(c.b).find(x => x.f === 2); const parts = pb(any.b); const url = parts.find(x => x.f === 1).b.toString(); const val = pb(parts.find(x => x.f === 2).b);
    const g = n => val.find(x => x.f === n); const s = { type: url.split('.').pop(), owner: g(1)?.b.toString('hex') };
    if (/TransferContract$/.test(url)) { s.to = g(2)?.b.toString('hex'); s.amountSun = g(3)?.v.toString(); }
    if (/TriggerSmartContract$/.test(url)) { s.contract = g(2)?.b.toString('hex'); s.dataBytes = g(4)?.b.length ?? 0; }
    return s; });
  return contracts;
}
export class TronSigner extends Adapter {
  constructor({ privateKey, networkMode = 'any', network = null, ...o }) { super('tron', o); network = network || (networkMode === 'testnet' ? 'nile' : 'mainnet'); this.key = new SigningKey(privateKey); this.addr = tronAddress(privateKey); this.network = network; }
  get address() { return this.addr.base58; }
  async handle(raw) {
    const { method, params = [], origin } = parse(raw); const b = this.originBlocked(origin, method); if (b) return b;
    try {
      switch (method) {
        case 'tron_connect': this.rec('connect', origin, { address: this.address, network: this.network }); return { result: { ...this.addr, network: this.network } };
        case 'tron_sign': {
          const tx = typeof params[0] === 'string' ? JSON.parse(params[0]) : params[0];
          if (!tx.txID || !tx.raw_data_hex) return this.err(1, 'need txID and raw_data_hex');
          if (sha256(Buffer.from(tx.raw_data_hex, 'hex')).toString('hex') !== tx.txID.toLowerCase()) { this.rec('blocked', origin, { reason: 'txID does not match raw_data_hex' }); return this.err(4001, 'txID mismatch (possible tamper)'); }
          const cs = summarize(tx.raw_data_hex);
          if (!cs.length || cs.some(c => c.owner !== this.addr.hex)) { this.rec('blocked', origin, { reason: 'owner is not this wallet', contracts: cs }); return this.err(4001, 'tx owner is not this wallet'); }
          if (!(await this.ok('signTransaction', origin, { network: this.network, contracts: cs }))) return this.err(4001, 'rejected');
          const s = this.key.sign(Buffer.from(tx.txID, 'hex')); const sig = s.r.slice(2) + s.s.slice(2) + (s.yParity ? '01' : '00');
          return { result: { ...tx, signature: [...(tx.signature || []), sig] } };
        }
        case 'tron_signMessage': {
          const m = String(params[0]); const bytes = /^0x[0-9a-fA-F]*$/.test(m) ? getBytes(m) : toUtf8Bytes(m);
          if (!(await this.ok('signMessage', origin, { message: /^0x/.test(m) ? m : m.slice(0, 300) }))) return this.err(4001, 'rejected');
          return { result: this.key.sign(keccak256(concat([toUtf8Bytes('\x19TRON Signed Message:\n' + bytes.length), bytes]))).serialized };
        }
        default: return this.err(-32601, 'unsupported tron method ' + method);
      }
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
}
