// GhostBird SUI signer (v0.4: mainnet + testnet + devnet; networkMode 'testnet' = legacy guard). wallet-standard features: signPersonalMessage, signTransaction, signAndExecuteTransaction.
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Adapter, parse } from './common.mjs';
const OK = ['sui:testnet', 'sui:devnet', 'sui:localnet'];
const ALL = ['sui:mainnet', ...OK];
export class SuiSigner extends Adapter {
  constructor({ seed32, broadcast = true, networkMode = 'any', ...o }) { super('sui', o); this.networkMode = networkMode; this.kp = Ed25519Keypair.fromSecretKey(seed32); this.broadcast = broadcast; }
  get address() { return this.kp.toSuiAddress(); }
  async prepare(json, chain, origin, kind) {
    if (!(this.networkMode === 'testnet' ? OK : ALL).includes(chain)) { this.rec('blocked-chain', origin, { chain }); return { e: this.err(4001, this.networkMode === 'testnet' ? 'sui chain not allowed (testnet/devnet only)' : 'unknown sui chain ' + chain) }; }
    const tx = Transaction.from(json); tx.setSenderIfNotSet(this.address);
    if (tx.getData().sender !== this.address) return { e: this.err(4100, 'tx sender is not this wallet') };
    let bytes; try { bytes = await tx.build(); } catch { bytes = await tx.build({ client: new SuiClient({ url: getFullnodeUrl(chain.split(':')[1]) }) }); }
    if (!(await this.ok(kind, origin, { chain, commands: tx.getData().commands.map(c => c.$kind), sender: this.address }))) return { e: this.err(4001, 'rejected') };
    return { bytes, chain };
  }
  async handle(raw) {
    const { method, params = [], origin } = parse(raw); const b = this.originBlocked(origin, method); if (b) return b;
    try {
      switch (method) {
        case 'sui_connect': this.rec('connect', origin, { address: this.address }); return { result: { address: this.address, publicKey: Buffer.from(this.kp.getPublicKey().toRawBytes()).toString('base64') } };
        case 'sui_signPersonalMessage': {
          const msg = Buffer.from(params[0], 'base64'); if (!(await this.ok('signPersonalMessage', origin, { message: printable(msg) }))) return this.err(4001, 'rejected');
          const r = await this.kp.signPersonalMessage(msg); return { result: { bytes: r.bytes, signature: r.signature } };
        }
        case 'sui_signTransaction': { const p = await this.prepare(params[0], params[1], origin, 'signTransaction'); if (p.e) return p.e; const r = await this.kp.signTransaction(p.bytes); return { result: { bytes: r.bytes, signature: r.signature } }; }
        case 'sui_signAndExecute': {
          const p = await this.prepare(params[0], params[1], origin, 'signAndExecuteTransaction'); if (p.e) return p.e; if (!this.broadcast) return this.err(4001, 'broadcast disabled');
          const r = await this.kp.signTransaction(p.bytes); const client = new SuiClient({ url: getFullnodeUrl(p.chain.split(':')[1]) });
          const out = await client.executeTransactionBlock({ transactionBlock: r.bytes, signature: r.signature, options: { showRawEffects: true } });
          this.rec('broadcast', origin, { digest: out.digest }); return { result: { digest: out.digest, bytes: r.bytes, signature: r.signature, effects: out.rawEffects ? Buffer.from(out.rawEffects).toString('base64') : '' } };
        }
        default: return this.err(-32601, 'unsupported sui method ' + method);
      }
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
}
function printable(b) { const s = b.toString('utf8'); return /^[\x09\x0a\x0d\x20-\x7e]*$/.test(s) ? s : '0x' + b.toString('hex'); }
