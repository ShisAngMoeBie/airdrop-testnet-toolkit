// v0.4 tests: networkMode 'any' (default) must SIGN on mainnet for every chain; 'testnet' mode must still block.
import assert from 'node:assert'; import nacl from 'tweetnacl'; import bs58 from 'bs58';
import { Transaction as EvmTx, verifyMessage } from 'ethers';
import { VersionedTransaction, SystemProgram, PublicKey, TransactionMessage } from '@solana/web3.js';
import { Transaction, Inputs } from '@mysten/sui/transactions'; import { verifyTransactionSignature } from '@mysten/sui/verify';
import { createTransaction, actionCreators, encodeTransaction } from '@near-js/transactions'; import { PublicKey as NPK } from '@near-js/crypto';
import { createHash } from 'node:crypto';
import { GhostWallet } from './wallet.mjs'; import { GhostSigner, ALL_CHAINS, MAINNETS } from './signer.mjs';
const MN = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const origin = 'https://mock-dapp.test'; let n = 0; const ok = s => { n++; console.log('PASS', s); };
const w = new GhostWallet({ mnemonic: MN, allowOrigins: [origin], broadcast: false, log: () => {}, ton: { seqno: async () => 7 } }); // default = any
assert.equal(w.networkMode, 'any'); ok('default networkMode is any');
const A = w.addresses, rpc = (method, params = []) => w.handle({ method, params, origin });

// EVM: mainnet switch + sign
assert.equal((await rpc('eth_chainId')).result, '0x1'); ok('EVM default chain = Ethereum mainnet');
for (const id of ['0x1', '0x2105', '0xa4b1', '0x89', '0xa', '0x38']) { assert.equal((await rpc('wallet_switchEthereumChain', [{ chainId: id }])).error, undefined); } ok('EVM switch to mainnets allowed');
const raw = await w.evm.wallet.signTransaction({ to: A.evm, value: 1n, nonce: 0, gasLimit: 21000, maxFeePerGas: 1000000000n, maxPriorityFeePerGas: 1n, chainId: 1, type: 2 });
assert.equal(EvmTx.from(raw).chainId, 1n); ok('EVM mainnet-chain tx signs (chainId 1)');
const mainTd = { types: { EIP712Domain: [], M: [{ name: 'a', type: 'string' }] }, primaryType: 'M', domain: { name: 'x', chainId: 1 }, message: { a: 'hi' } };
assert.match((await rpc('eth_signTypedData_v4', [A.evm, JSON.stringify(mainTd)])).result, /^0x/); ok('EVM typed-data on chain 1 allowed');
assert.equal((await rpc('wallet_switchEthereumChain', [{ chainId: '0x1234' }])).error.code, 4902); ok('unknown chain -> 4902 so dapp can add it');
assert.equal((await rpc('wallet_addEthereumChain', [{ chainId: '0x1234', rpcUrls: ['https://rpc.example'] }])).error, undefined);
assert.equal((await rpc('wallet_switchEthereumChain', [{ chainId: '0x1234' }])).error, undefined); ok('wallet_addEthereumChain then switch works');
assert.equal((await rpc('wallet_addEthereumChain', [{ chainId: '0x1235', rpcUrls: ['http://insecure'] }])).error.code, -32602); ok('add chain refuses non-https rpc');
assert(ALL_CHAINS[1] && ALL_CHAINS[11155111] && Object.keys(MAINNETS).length >= 10); ok('chain table has mainnets + testnets');

// Solana: mainnet chain signs
const kp = w.sol.kp, dest = new PublicKey(new Uint8Array(32).fill(5));
const msg = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: bs58.encode(new Uint8Array(32).fill(9)), instructions: [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: dest, lamports: 1 })] }).compileToV0Message();
const b64 = Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
const sr = await rpc('sol_signTransaction', [b64, 'solana:mainnet']); assert(sr.result); ok('Solana solana:mainnet signs');
const st = VersionedTransaction.deserialize(Buffer.from(sr.result, 'base64')); assert(nacl.sign.detached.verify(st.message.serialize(), st.signatures[0], kp.publicKey.toBytes())); ok('Solana mainnet signature verifies');
assert.equal((await rpc('sol_signTransaction', [b64, 'solana:bogus'])).error.code, 4001); ok('Solana unknown chain id still rejected');
assert((await rpc('sol_signTransaction', [b64])).result); ok('Solana chain-less (Phantom API) signs with no network call');

// SUI: mainnet
const t = new Transaction(); t.setSender(A.sui); t.setGasPrice(1000); t.setGasBudget(10000000); t.setGasPayment([{ objectId: '0x' + '11'.repeat(32), version: '1', digest: bs58.encode(new Uint8Array(32).fill(2)) }]);
t.transferObjects([t.object(Inputs.ObjectRef({ objectId: '0x' + '22'.repeat(32), version: '5', digest: bs58.encode(new Uint8Array(32).fill(2)) }))], '0x' + '33'.repeat(32));
const su = await rpc('sui_signTransaction', [await t.toJSON(), 'sui:mainnet']);
assert(su.result?.signature, JSON.stringify(su)); assert.equal((await verifyTransactionSignature(Buffer.from(su.result.bytes, 'base64'), su.result.signature)).toSuiAddress(), A.sui); ok('SUI sui:mainnet signs + verifies');

// TRON: label + mainnet default
assert.equal((await rpc('tron_connect')).result.network, 'mainnet'); ok('TRON network label = mainnet');

// TON: mainnet -239 accepted, endpoint chosen per network
assert.equal((await rpc('ton_connect', [JSON.stringify({ items: [{ name: 'ton_addr' }] })])).result.items[0].network, '-239'); ok('TON connect reports mainnet -239');
const dest2 = w.s.ton.address; const mk = net => ({ method: 'sendTransaction', id: '1', params: [JSON.stringify({ valid_until: Math.floor(Date.now() / 1000) + 300, ...(net ? { network: net } : {}), messages: [{ address: dest2, amount: '1000' }] })] });
for (const net of ['-239', '-3', undefined]) { const r = await rpc('ton_send', [JSON.stringify(mk(net))]); assert(typeof r.result.result === 'string', JSON.stringify(r)); } ok('TON sendTransaction signs on -239, -3 and unspecified');
assert.match((await rpc('ton_send', [JSON.stringify(mk('-1'))])).result.error.message, /unknown ton network/); ok('TON unknown network id rejected');

// NEAR: mainnet label
assert.equal((await rpc('near_connect')).result.network, 'mainnet'); ok('NEAR network label = mainnet');
const nb = encodeTransaction(createTransaction(A.near, NPK.fromString('ed25519:' + bs58.encode(Buffer.from(A.near, 'hex'))), 'receiver.near', 7n, [actionCreators.transfer(1000n)], new Uint8Array(32).fill(3)));
const nr = await rpc('near_signTransaction', [Buffer.from(nb).toString('base64')]); assert(nr.result?.signature, JSON.stringify(nr)); ok('NEAR tx to receiver.near (mainnet-style) signs');

// guards that must STAY in any mode (not network blockers)
assert.equal((await w.handle({ method: 'eth_requestAccounts', params: [], origin: 'https://evil.test' })).error.code, 4100); ok('origin allowlist still enforced in any mode');
assert.equal((await rpc('eth_sign', [A.evm, '0x00'])).error.code, 4001); ok('eth_sign (blind signing) still blocked');
const gated = new GhostWallet({ mnemonic: MN, approve: async () => false, log: () => {} });
assert.equal((await gated.handle({ method: 'personal_sign', params: ['hi', A.evm], origin })).error.code, 4001); ok('--approve rejection still honoured in any mode');

// legacy guard still reachable
const legacy = new GhostSigner({ privateKey: w.evm.wallet.privateKey, networkMode: 'testnet', log: () => {} });
assert.equal((await legacy.handle({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }], origin })).error.code, 4902); ok('networkMode "testnet" still blocks mainnet (opt-in guard)');
console.log(`\n${n} v0.4 tests passed`);
