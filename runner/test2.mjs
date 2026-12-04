import { JSDOM } from 'jsdom'; import { readFileSync } from 'node:fs'; import assert from 'node:assert';
import nacl from 'tweetnacl'; import bs58 from 'bs58';
import { verifyMessage } from 'ethers';
import { Transaction, VersionedTransaction, SystemProgram, PublicKey, Keypair, TransactionMessage } from '@solana/web3.js';
import { GhostWallet } from './wallet.mjs';
const MN = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const origin = 'https://mock-dapp.test'; let n = 0; const ok = s => { n++; console.log('PASS', s); };
const wallet = new GhostWallet({ mnemonic: MN, networkMode: 'testnet', allowOrigins: [origin], broadcast: false, log: () => {} });
// independent published vectors (BIP39 "abandon...about"): EVM and Phantom-style Solana path
assert.equal(wallet.addresses.evm, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'); ok('EVM address matches published vector');
assert.equal(wallet.addresses.solana, 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk'); ok('Solana address matches published Phantom vector');
const dom = new JSDOM('<!doctype html><body></body>', { url: origin + '/', runScripts: 'outside-only' }); const w = dom.window;
w.__ghostbirdRpc = async raw => JSON.stringify(await wallet.handle(raw)); w.eval(readFileSync('./provider.js', 'utf8'));
// ---- EVM still works through the same bridge
const [a] = await w.ethereum.request({ method: 'eth_requestAccounts' }); assert.equal(a, wallet.addresses.evm);
const sg = await w.ethereum.request({ method: 'personal_sign', params: ['hello', a] }); assert.equal(verifyMessage('hello', sg), a); ok('EVM personal_sign via multichain bridge');
// ---- Phantom-style API
const sol = w.solana; assert(sol.isPhantom);
const { publicKey } = await sol.connect(); assert.equal(publicKey.toString(), wallet.addresses.solana); ok('window.solana.connect');
const m = new TextEncoder().encode('Sign in to mock-dapp (SIWS) nonce 42');
const { signature } = await sol.signMessage(new w.Uint8Array(m)); assert(nacl.sign.detached.verify(m, Uint8Array.from(signature), Uint8Array.from(publicKey.toBytes()))); ok('signMessage verifies against wallet pubkey');
const me = new PublicKey(wallet.addresses.solana), to = Keypair.generate().publicKey, bh = bs58.encode(new Uint8Array(32).fill(7));
const legacy = new Transaction({ feePayer: me, recentBlockhash: bh }).add(SystemProgram.transfer({ fromPubkey: me, toPubkey: to, lamports: 1000 }));
class FakeTx { constructor(b) { this.b = b; } serialize() { return this.b; } static from(b) { return new FakeTx(b); } }
const out = await sol.signTransaction(new FakeTx(legacy.serialize({ requireAllSignatures: false, verifySignatures: false })));
assert(Transaction.from(Buffer.from(out.b)).verifySignatures()); ok('legacy tx signed; signature verifies');
// ---- wallet-standard discovery + features
const reg = []; w.addEventListener('wallet-standard:register-wallet', () => {}); 
w.dispatchEvent(new w.CustomEvent('wallet-standard:app-ready', { detail: { register: x => reg.push(x) } }));
assert.equal(reg[0].name, 'GhostBird'); ok('wallet-standard registers on app-ready');
const ws = reg[0]; const conn = await ws.features['standard:connect'].connect(); assert.equal(conn.accounts[0].address, wallet.addresses.solana); ok('standard:connect');
const v0 = new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: bh, instructions: [SystemProgram.transfer({ fromPubkey: me, toPubkey: to, lamports: 5 })] }).compileToV0Message());
const [st] = await ws.features['solana:signTransaction'].signTransaction({ transaction: new w.Uint8Array(v0.serialize()), account: ws.accounts[0], chain: 'solana:devnet' });
const sv = VersionedTransaction.deserialize(Buffer.from(st.signedTransaction));
assert(nacl.sign.detached.verify(sv.message.serialize(), sv.signatures[0], me.toBytes())); ok('v0 tx via wallet-standard; signature verifies');
await assert.rejects(ws.features['solana:signTransaction'].signTransaction({ transaction: new w.Uint8Array(v0.serialize()), account: ws.accounts[0], chain: 'solana:mainnet' }), /devnet\/testnet only/); ok('Solana MAINNET chain blocked');
await assert.rejects(ws.features['solana:signAndSendTransaction'].signAndSendTransaction({ transaction: new w.Uint8Array(v0.serialize()), account: ws.accounts[0], chain: 'solana:mainnet' }), /devnet\/testnet only/); ok('signAndSend on mainnet blocked');
const other = Keypair.generate().publicKey;
const foreign = new VersionedTransaction(new TransactionMessage({ payerKey: other, recentBlockhash: bh, instructions: [SystemProgram.transfer({ fromPubkey: other, toPubkey: to, lamports: 1 })] }).compileToV0Message());
await assert.rejects(ws.features['solana:signTransaction'].signTransaction({ transaction: new w.Uint8Array(foreign.serialize()), account: ws.accounts[0], chain: 'solana:devnet' }), /not a required signer/); ok('tx not requiring our key is refused');
const bad = await wallet.handle({ method: 'sol_connect', params: [], origin: 'https://evil.test' }); assert.equal(bad.error.code, 4100); ok('Solana unlisted origin blocked');
const gated = new GhostWallet({ mnemonic: MN, approve: async () => false, log: () => {} });
assert.equal((await gated.handle({ method: 'sol_signMessage', params: [Buffer.from('x').toString('base64')], origin })).error.code, 4001); ok('Solana approval gate rejects');
console.log(`\n${n} multichain tests passed`);
