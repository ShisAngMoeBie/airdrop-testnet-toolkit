import { JSDOM } from 'jsdom'; import { readFileSync } from 'node:fs'; import assert from 'node:assert'; import { createHash } from 'node:crypto';
import nacl from 'tweetnacl'; import bs58 from 'bs58';
import { recoverAddress, Signature, keccak256, toUtf8Bytes, concat } from 'ethers';
import { Transaction, Inputs } from '@mysten/sui/transactions';
import { verifyPersonalMessageSignature, verifyTransactionSignature } from '@mysten/sui/verify';
import { Cell, loadMessage, loadStateInit, contractAddress } from '@ton/ton';
import { createTransaction, actionCreators, encodeTransaction } from '@near-js/transactions';
import { PublicKey } from '@near-js/crypto';
import { GhostWallet } from './wallet.mjs';
const MN = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const origin = 'https://mock-dapp.test'; let n = 0; const ok = s => { n++; console.log('PASS', s); };
const sha = b => createHash('sha256').update(b).digest();
const wallet = new GhostWallet({ mnemonic: MN, networkMode: 'testnet', allowOrigins: [origin], broadcast: false, log: () => {}, ton: { seqno: async () => 5 } });
const A = wallet.addresses;
// independent vectors: computed by a different library (python bip_utils), plus published EVM/Phantom values
const V = { sui: '0x5e93a736d04fbb25737aa40bee40171ef79f65fae833749e3c089fe7cc2161f1', tron: 'TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH',
  ton: 'UQAzWZa6nM5mJev91wGc7VCSfBoIsYRqKJpV78N8Add9-RKY', near: '5510e2b44cae6eb807e3e0e45d579dda058c274abcba15e5cb84636f5d1ee412' };
for (const k of Object.keys(V)) { assert.equal(A[k], V[k]); ok(`${k.toUpperCase()} address matches independent vector`); }
const dom = new JSDOM('<!doctype html><body></body>', { url: origin + '/', runScripts: 'outside-only' }); const w = dom.window;
w.__ghostbirdRpc = async raw => JSON.stringify(await wallet.handle(raw)); w.eval(readFileSync('./provider.js', 'utf8'));
const hub = []; w.dispatchEvent(new w.CustomEvent('wallet-standard:app-ready', { detail: { register: x => hub.push(x) } }));
const bh = bs58.encode(new Uint8Array(32).fill(9));

// ---------- SUI ----------
const sw = hub.find(x => x.name === 'GhostBird (Sui)'); assert(sw); ok('SUI wallet-standard registers');
const sacc = (await sw.features['standard:connect'].connect()).accounts[0]; assert.equal(sacc.address, A.sui); ok('SUI connect');
const msg = new TextEncoder().encode('sui sign-in nonce 1');
const pm = await sw.features['sui:signPersonalMessage'].signPersonalMessage({ message: new w.Uint8Array(msg), account: sacc });
assert.equal((await verifyPersonalMessageSignature(msg, pm.signature)).toSuiAddress(), A.sui); ok('SUI personal message verifies');
const mkTx = async sender => { const t = new Transaction(); t.setSender(sender); t.setGasPrice(1000); t.setGasBudget(10000000);
  t.setGasPayment([{ objectId: '0x' + '11'.repeat(32), version: '1', digest: bh }]);
  t.transferObjects([t.object(Inputs.ObjectRef({ objectId: '0x' + '22'.repeat(32), version: '5', digest: bh }))], '0x' + '33'.repeat(32)); return t.toJSON(); };
const stx = await sw.features['sui:signTransaction'].signTransaction({ transaction: { toJSON: async () => mkTx(A.sui) }, account: sacc, chain: 'sui:testnet' });
assert.equal((await verifyTransactionSignature(Buffer.from(stx.bytes, 'base64'), stx.signature)).toSuiAddress(), A.sui); ok('SUI tx signature verifies');
await assert.rejects(sw.features['sui:signTransaction'].signTransaction({ transaction: { toJSON: async () => mkTx(A.sui) }, account: sacc, chain: 'sui:mainnet' }), /testnet\/devnet only/); ok('SUI MAINNET blocked');
await assert.rejects(sw.features['sui:signTransaction'].signTransaction({ transaction: { toJSON: async () => mkTx('0x' + '44'.repeat(32)) }, account: sacc, chain: 'sui:testnet' }), /sender is not this wallet/); ok('SUI foreign-sender tx refused');

// ---------- TRON ----------
const vi = x => { x = BigInt(x); const o = []; do { let b = Number(x & 0x7fn); x >>= 7n; if (x) b |= 0x80; o.push(b); } while (x); return Buffer.from(o); };
const ld = (f, b) => Buffer.concat([vi(f << 3 | 2), vi(b.length), b]); const vf = (f, x) => Buffer.concat([vi(f << 3), vi(x)]);
const mkTron = ownerHex => { const val = Buffer.concat([ld(1, Buffer.from(ownerHex, 'hex')), ld(2, Buffer.from('41' + '55'.repeat(20), 'hex')), vf(3, 1000000)]);
  const any = Buffer.concat([ld(1, Buffer.from('type.googleapis.com/protocol.TransferContract')), ld(2, val)]);
  const raw = Buffer.concat([ld(1, Buffer.from('abcd', 'hex')), ld(4, Buffer.alloc(8, 1)), vf(8, 1900000000000), ld(11, Buffer.concat([vf(1, 1), ld(2, any)])), vf(14, 1800000000000)]);
  return { txID: sha(raw).toString('hex'), raw_data_hex: raw.toString('hex'), raw_data: {}, visible: false }; };
const r = await w.tronLink.request({ method: 'tron_requestAccounts' }); assert.equal(r.code, 200); assert.equal(w.tronWeb.defaultAddress.base58, A.tron); ok('TRON connect (tronLink + tronWeb)');
const ttx = mkTron(wallet.s.tron.addr.hex); const signed = await w.tronWeb.trx.sign(ttx); const sg = signed.signature[0];
const rec = recoverAddress('0x' + ttx.txID, Signature.from({ r: '0x' + sg.slice(0, 64), s: '0x' + sg.slice(64, 128), v: 27 + parseInt(sg.slice(128), 16) }));
assert.equal('41' + rec.slice(2).toLowerCase(), wallet.s.tron.addr.hex); ok('TRON tx signature recovers to wallet');
await assert.rejects(w.tronWeb.trx.sign({ ...ttx, txID: '00'.repeat(32) }), /txID mismatch/); ok('TRON tampered txID refused');
await assert.rejects(w.tronWeb.trx.sign(mkTron('41' + '66'.repeat(20))), /owner is not this wallet/); ok('TRON foreign-owner tx refused');
const tm = 'hello tron', ms = await w.tronWeb.trx.signMessageV2(tm);
const dg = keccak256(concat([toUtf8Bytes('\x19TRON Signed Message:\n' + tm.length), toUtf8Bytes(tm)]));
assert.equal('41' + recoverAddress(dg, ms).slice(2).toLowerCase(), wallet.s.tron.addr.hex); ok('TRON signMessageV2 recovers to wallet');

// ---------- TON ----------
const tc = w.ghostbird.tonconnect; const pay = 'proof-payload-1';
const conn = await tc.connect(2, { manifestUrl: origin + '/m.json', items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: pay }] }); assert.equal(conn.event, 'connect');
const [ia, ip] = conn.payload.items; assert.equal(ia.network, '-3'); ok('TON connect (testnet -3)');
const si = loadStateInit(Cell.fromBase64(ia.walletStateInit).beginParse()); assert.equal(contractAddress(0, si).toRawString(), ia.address); ok('TON walletStateInit derives the same address');
{ const pr = ip.proof, d = Buffer.from(pr.domain.value); const wc = Buffer.alloc(4), dl = Buffer.alloc(4), tb = Buffer.alloc(8); dl.writeUInt32LE(d.length); tb.writeBigUInt64LE(BigInt(pr.timestamp));
  const m = Buffer.concat([Buffer.from('ton-proof-item-v2/'), wc, Buffer.from(ia.address.slice(2), 'hex'), dl, d, tb, Buffer.from(pay)]);
  assert(nacl.sign.detached.verify(sha(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect'), sha(m)])), Buffer.from(pr.signature, 'base64'), Buffer.from(ia.publicKey, 'hex'))); ok('TON ton_proof signature verifies'); }
const dest = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
const sendReq = { method: 'sendTransaction', id: '1', params: [JSON.stringify({ valid_until: Math.floor(Date.now() / 1000) + 300, network: '-3', messages: [{ address: dest, amount: '1000000' }] })] };
const sres = await tc.send(sendReq); assert(sres.result, JSON.stringify(sres));
const ext = loadMessage(Cell.fromBase64(sres.result).beginParse()); assert.equal(ext.info.dest.toRawString(), ia.address);
{ const s = ext.body.beginParse(); const sig = s.loadBuffer(64); const payload = (await import('@ton/ton')).beginCell().storeSlice(s).endCell();
  assert(nacl.sign.detached.verify(payload.hash(), sig, Buffer.from(ia.publicKey, 'hex'))); } ok('TON external message signature verifies');
const mn = await tc.send({ ...sendReq, params: [JSON.stringify({ valid_until: Math.floor(Date.now() / 1000) + 300, network: '-239', messages: [{ address: dest, amount: '1' }] })] });
assert.match(mn.error.message, /testnet/); ok('TON MAINNET (-239) blocked');
const ex = await tc.send({ ...sendReq, params: [JSON.stringify({ valid_until: 1000, network: '-3', messages: [{ address: dest, amount: '1' }] })] }); assert.match(ex.error.message, /expired/); ok('TON expired request refused');

// ---------- NEAR ----------
const nr = w.ghostbird.near; const [acct] = await nr.signIn(); assert.equal(acct.accountId, A.near); ok('NEAR connect (implicit account)');
const nonce = new Uint8Array(32).fill(4); const sm = await nr.signMessage({ message: 'hello near', recipient: 'app.testnet', nonce });
{ const u32 = x => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; }; const s = t => Buffer.concat([u32(Buffer.byteLength(t)), Buffer.from(t)]);
  const h = sha(Buffer.concat([u32(2 ** 31 + 413), s('hello near'), Buffer.from(nonce), s('app.testnet'), Buffer.from([0])]));
  assert(nacl.sign.detached.verify(h, Buffer.from(sm.signature, 'base64'), Buffer.from(A.near, 'hex'))); } ok('NEAR NEP-413 signature verifies');
const pk = PublicKey.fromString(wallet.s.near.publicKeyStr);
const nbytes = encodeTransaction(createTransaction(A.near, pk, 'receiver.testnet', 7n, [actionCreators.transfer(1000n)], new Uint8Array(32).fill(3)));
const nsig = await nr.signTransaction(nbytes); assert(nacl.sign.detached.verify(sha(nbytes), Buffer.from(nsig.signature, 'base64'), Buffer.from(A.near, 'hex'))); ok('NEAR tx (borsh, @near-js encoded) signature verifies');
const fpk = PublicKey.fromString('ed25519:' + bs58.encode(nacl.sign.keyPair().publicKey));
await assert.rejects(nr.signTransaction(encodeTransaction(createTransaction('other.testnet', fpk, 'r.testnet', 1n, [actionCreators.transfer(1n)], new Uint8Array(32)))), /signer is not this wallet/); ok('NEAR foreign-signer tx refused');

// ---------- cross-cutting ----------
for (const m of ['sui_connect', 'tron_connect', 'ton_connect', 'near_connect']) { assert.equal((await wallet.handle({ method: m, params: [], origin: 'https://evil.test' })).error.code, 4100); } ok('unlisted origin blocked on all four new chains');
const gated = new GhostWallet({ mnemonic: MN, approve: async () => false, log: () => {} });
assert.equal((await gated.handle({ method: 'near_signMessage', params: [{ message: 'x', recipient: 'a', nonce: Buffer.alloc(32).toString('base64') }], origin })).error.code, 4001);
assert.equal((await gated.handle({ method: 'tron_signMessage', params: ['x'], origin })).error.code, 4001); ok('approval gate rejects (NEAR, TRON)');
console.log(`\n${n} v0.3 tests passed`);
