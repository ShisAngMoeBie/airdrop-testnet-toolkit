// GhostBird Solana signer + SLIP-10 ed25519 derivation. v0.4: mainnet-beta + devnet + testnet (networkMode 'testnet' = legacy guard).
import { Keypair, VersionedTransaction, Connection } from '@solana/web3.js';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { createHmac } from 'node:crypto';
export function slip10Ed25519(seedHex, path) {
  const I = createHmac('sha512', 'ed25519 seed').update(Buffer.from(seedHex.replace(/^0x/, ''), 'hex')).digest();
  let k = I.subarray(0, 32), c = I.subarray(32);
  for (const seg of path.split('/').slice(1)) {
    if (!seg.endsWith("'")) throw new Error('ed25519 needs hardened path');
    const idx = (parseInt(seg, 10) | 0x80000000) >>> 0; const ib = Buffer.alloc(4); ib.writeUInt32BE(idx);
    const J = createHmac('sha512', c).update(Buffer.concat([Buffer.from([0]), k, ib])).digest(); k = J.subarray(0, 32); c = J.subarray(32);
  }
  return Uint8Array.from(k);
}
export const SOL_RPC = { 'mainnet-beta': 'https://api.mainnet-beta.solana.com', devnet: 'https://api.devnet.solana.com', testnet: 'https://api.testnet.solana.com', localnet: 'http://127.0.0.1:8899' };
const CLUSTER_OF = { 'solana:mainnet': 'mainnet-beta', 'solana:devnet': 'devnet', 'solana:testnet': 'testnet', 'solana:localnet': 'localnet' };
const OK_CHAINS = ['solana:devnet', 'solana:testnet', 'solana:localnet'];
const ALL_CHAINS = ['solana:mainnet', ...OK_CHAINS];
export class SolSigner {
  constructor({ seed32, networkMode = 'any', allowOrigins = null, cluster = null, rpcUrl = null, broadcast = true, clusterCheck = false, approve = null, log = console.log }) {
    this.networkMode = networkMode; this.rpcUrl = rpcUrl;
    this.kp = Keypair.fromSeed(seed32); this.cluster = cluster || (networkMode === 'testnet' ? 'devnet' : 'mainnet-beta'); this.allowOrigins = allowOrigins; this.broadcast = broadcast;
    this.clusterCheck = clusterCheck; this.approve = approve; this.log = log; this.audit = [];
  }
  get address() { return this.kp.publicKey.toBase58(); }
  rec(kind, origin, d) { const e = { t: new Date().toISOString(), chain: 'solana', kind, origin, ...d }; this.audit.push(e); this.log('[ghostbird]', JSON.stringify(e)); }
  err(code, message) { return { error: { code, message } }; }
  async ok(kind, origin, d) { this.rec(kind, origin, d); return this.approve ? !!(await this.approve(kind, origin, d)) : true; }
  conn(cluster) { return new Connection(this.rpcUrl || SOL_RPC[cluster], 'confirmed'); }
  // chain-less calls (Phantom API) in 'any' mode: find the cluster that knows this blockhash.
  async detect(bh) {
    const order = ['mainnet-beta', 'devnet', 'testnet'];
    const hits = await Promise.all(order.map(c => this.conn(c).isBlockhashValid(bh).then(r => !!r.value, () => false)));
    return order[hits.indexOf(true)] || this.cluster;
  }
  describe(tx) {
    const m = tx.message, keys = m.staticAccountKeys;
    return { version: tx.version, feePayer: keys[0].toBase58(), programs: m.compiledInstructions.map(i => keys[i.programIdIndex].toBase58()) };
  }
  async signBytes(b64, chain, origin, kind) {
    if (chain && !(this.networkMode === 'testnet' ? OK_CHAINS : ALL_CHAINS).includes(chain)) { this.rec('blocked-chain', origin, { chain }); return { e: this.err(4001, this.networkMode === 'testnet' ? 'solana chain not allowed (devnet/testnet only)' : 'unknown solana chain ' + chain) }; }
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'));
    const need = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map(k => k.toBase58());
    if (!need.includes(this.address)) return { e: this.err(4100, 'wallet is not a required signer') };
    if (this.clusterCheck) {
      const conn = this.conn(CLUSTER_OF[chain] || this.cluster);
      const bh = tx.message.recentBlockhash; const v = await conn.isBlockhashValid(bh);
      if (!v.value) { this.rec('blocked-cluster', origin, { reason: 'blockhash not valid on ' + this.cluster }); return { e: this.err(4001, 'blockhash not on ' + this.cluster + ' (mainnet tx?)') }; }
    }
    if (!(await this.ok(kind, origin, this.describe(tx)))) return { e: this.err(4001, 'rejected') };
    tx.sign([this.kp]); return { tx, cluster: CLUSTER_OF[chain] || null };
  }
  async handle(raw) {
    const { method, params = [], origin } = typeof raw === 'string' ? JSON.parse(raw) : raw;
    try {
      if (this.allowOrigins && !this.allowOrigins.includes(origin)) { this.rec('blocked-origin', origin, { method }); return this.err(4100, 'origin not allowed'); }
      switch (method) {
        case 'sol_connect': this.rec('connect', origin, { address: this.address }); return { result: { address: this.address, publicKey: Buffer.from(this.kp.publicKey.toBytes()).toString('base64') } };
        case 'sol_signMessage': {
          const msg = Buffer.from(params[0], 'base64');
          if (!(await this.ok('signMessage', origin, { message: printable(msg) }))) return this.err(4001, 'rejected');
          return { result: Buffer.from(nacl.sign.detached(msg, this.kp.secretKey)).toString('base64') };
        }
        case 'sol_signTransaction': { const r = await this.signBytes(params[0], params[1], origin, 'signTransaction'); return r.e || { result: Buffer.from(r.tx.serialize()).toString('base64') }; }
        case 'sol_signAndSendTransaction': {
          const r = await this.signBytes(params[0], params[1], origin, 'signAndSendTransaction'); if (r.e) return r.e;
          if (!this.broadcast) return this.err(4001, 'broadcast disabled');
          const cluster = r.cluster || (this.networkMode === 'testnet' ? this.cluster : await this.detect(r.tx.message.recentBlockhash));
          const sig = await this.conn(cluster).sendRawTransaction(r.tx.serialize()); this.rec('cluster', origin, { cluster });
          this.rec('broadcast', origin, { signature: sig }); return { result: { sig58: sig, sigB64: Buffer.from(bs58.decode(sig)).toString('base64') } };
        }
        default: return this.err(-32601, 'unsupported solana method ' + method);
      }
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
}
function printable(b) { const s = b.toString('utf8'); return /^[\x09\x0a\x0d\x20-\x7e]*$/.test(s) ? s : '0x' + b.toString('hex'); }
