// GhostBird TON signer (TON Connect injected-wallet protocol; v0.4: mainnet -239 and testnet -3). Wallet contract: v4R2.
import { WalletContractV4, TonClient, beginCell, Cell, Address, internal, external, storeMessage, storeStateInit, loadStateInit, SendMode } from '@ton/ton';
import nacl from 'tweetnacl'; import { createHash } from 'node:crypto';
import { Adapter, parse } from './common.mjs';
const sha256 = b => createHash('sha256').update(b).digest();
export class TonSigner extends Adapter {
  constructor({ seed32, broadcast = true, seqno = null, endpoint = null, apiKey = null, network = null, networkMode = 'any', ...o }) {
    super('ton', o); this.networkMode = networkMode; this.network = network || (networkMode === 'testnet' ? '-3' : '-239'); this.apiKey = apiKey;
    this.endpoints = { '-3': 'https://testnet.toncenter.com/api/v2/jsonRPC', '-239': 'https://toncenter.com/api/v2/jsonRPC' }; if (endpoint) this.endpoints[this.network] = endpoint; const kp = nacl.sign.keyPair.fromSeed(seed32); this.pub = Buffer.from(kp.publicKey); this.sk = Buffer.from(kp.secretKey);
    this.wallet = WalletContractV4.create({ workchain: 0, publicKey: this.pub }); this.broadcast = broadcast;
    this.client = net => new TonClient({ endpoint: this.endpoints[net], apiKey: this.apiKey || undefined });
    this.seqnoFn = seqno || (async (w, net) => this.client(net).open(w).getSeqno());
  }
  get address() { return this.wallet.address.toString({ bounceable: false, testOnly: false, urlSafe: true }); }
  get raw() { return this.wallet.address.toRawString(); }
  stateInit() { return beginCell().store(storeStateInit(this.wallet.init)).endCell().toBoc().toString('base64'); }
  proof(origin, payload) {
    const domain = new URL(origin).host, ts = Math.floor(Date.now() / 1000);
    const wc = Buffer.alloc(4); wc.writeInt32BE(0); const dl = Buffer.alloc(4); dl.writeUInt32LE(Buffer.byteLength(domain)); const tb = Buffer.alloc(8); tb.writeBigUInt64LE(BigInt(ts));
    const msg = Buffer.concat([Buffer.from('ton-proof-item-v2/'), wc, this.wallet.address.hash, dl, Buffer.from(domain), tb, Buffer.from(payload)]);
    const full = Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect'), sha256(msg)]);
    return { timestamp: ts, domain: { lengthBytes: Buffer.byteLength(domain), value: domain }, payload, signature: Buffer.from(nacl.sign.detached(sha256(full), this.sk)).toString('base64') };
  }
  async handle(raw) {
    const { method, params = [], origin } = parse(raw); const b = this.originBlocked(origin, method); if (b) return b;
    try {
      if (method === 'ton_connect') {
        const items = JSON.parse(params[0] || '{}').items || []; this.rec('connect', origin, { address: this.raw });
        const out = [{ name: 'ton_addr', address: this.raw, network: this.network, publicKey: this.pub.toString('hex'), walletStateInit: this.stateInit() }];
        const p = items.find(i => i.name === 'ton_proof'); if (p) out.push({ name: 'ton_proof', proof: this.proof(origin, p.payload || '') });
        return { result: { items: out, device: { platform: 'browser', appName: 'ghostbird', appVersion: '0.5.0', maxProtocolVersion: 2, features: [{ name: 'SendTransaction', maxMessages: 4 }] } } };
      }
      if (method !== 'ton_send') return this.err(-32601, 'unsupported ton method ' + method);
      const req = JSON.parse(params[0]); const fail = (code, message) => ({ result: { error: { code, message }, id: req.id } });
      if (req.method === 'disconnect') return { result: { result: {}, id: req.id } };
      if (req.method !== 'sendTransaction') return fail(400, 'unsupported method ' + req.method);
      const tx = JSON.parse(req.params[0]);
      const net = tx.network || this.network;
      if (this.networkMode === 'testnet' && net !== '-3') { this.rec('blocked-chain', origin, { network: net }); return fail(1, 'ton network not allowed (testnet -3 only)'); }
      if (!this.endpoints[net]) { this.rec('blocked-chain', origin, { network: net }); return fail(1, 'unknown ton network ' + net); }
      if (tx.valid_until && tx.valid_until * 1000 < Date.now()) return fail(1, 'transaction expired');
      if (!tx.messages?.length || tx.messages.length > 4) return fail(1, 'need 1-4 messages');
      const msgs = tx.messages.map(m => internal({ to: Address.parse(m.address), value: BigInt(m.amount), bounce: true,
        body: m.payload ? Cell.fromBase64(m.payload) : undefined, init: m.stateInit ? loadStateInit(Cell.fromBase64(m.stateInit).beginParse()) : undefined }));
      if (!(await this.ok('sendTransaction', origin, { network: net, messages: tx.messages.map(m => ({ to: m.address, nano: m.amount, payload: !!m.payload, stateInit: !!m.stateInit })) }))) return fail(300, 'rejected');
      const seqno = await this.seqnoFn(this.wallet, net);
      const body = this.wallet.createTransfer({ seqno, secretKey: this.sk, messages: msgs, sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS, timeout: tx.valid_until });
      const boc = beginCell().store(storeMessage(external({ to: this.wallet.address, init: seqno === 0 ? this.wallet.init : undefined, body }))).endCell().toBoc();
      if (this.broadcast) { await this.client(net).sendFile(boc); this.rec('broadcast', origin, { seqno }); }
      return { result: { result: boc.toString('base64'), id: req.id } };
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
}
