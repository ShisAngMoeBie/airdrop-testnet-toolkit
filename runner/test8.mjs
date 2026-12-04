// v0.6.2 tests: Bitcoin BIP84 native SegWit (P2WPKH) — address + WIF derivation only, no BTC signing.
// Vectors cross-checked against bitcoinjs-lib in /tmp/btc-check (independent library, same seed):
//   abandon x11 + about, m/84'/0'/0'/0/0 -> bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu, WIF KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d
//   abandon x11 + about, m/84'/1'/0'/0/0 -> tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl, WIF cTGhosGriPpuGA586jemcuH9pE9spwUmneMBmYYzrQEbY92DJrbo
//   key 1, compressed pubkey 0279be66... -> bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4 (BIP173), WIF KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn
import assert from 'node:assert'; import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { segwitAddress, wifEncode, wifDecode, deriveBitcoin, bitcoinFromPrivateKey, BTC_PATHS } from './bitcoin.mjs';
import { GhostWallet, CHAINS } from './wallet.mjs'; import { parseKey, formatKey } from './keyformat.mjs';
const MN = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'; let n = 0; const ok = s => { n++; console.log('PASS', s); };

// BIP173 bech32 vector (key 1)
const pub1 = Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex');
assert.equal(segwitAddress(pub1, 'bc'), 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'); ok('BIP173: key-1 program -> bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
assert.equal(segwitAddress(pub1, 'tb'), 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'); ok('BIP173 testnet: same program -> tb1q... (tb hrp)');
assert.equal(wifEncode('01'.padStart(64, '0')), 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn'); ok('WIF key 1 mainnet matches NFSW-verified WIF');
assert.equal(wifEncode('01'.padStart(64, '0'), true), 'cMahea7zqjxrtgAbB7LSGbcQUr1uX1ojuat9jZodMN87JcbXMTcA'); ok('WIF key 1 testnet starts with c (0xef)');
assert.deepEqual(wifDecode('KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn'), { privateKey: '0x' + '01'.padStart(64, '0'), testnet: false }); ok('WIF decode roundtrip (mainnet)');
assert.throws(() => wifDecode('KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoX'), /checksum/); ok('WIF with bad checksum rejected');

// BIP84 vectors (cross-checked with bitcoinjs-lib)
const B = deriveBitcoin({ mnemonic: MN });
assert.equal(B.btc.address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'); assert.equal(B.btc.path, BTC_PATHS.btc); assert.equal(B.btc.wif, 'KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d'); ok('BIP84 mainnet matches bitcoinjs-lib');
assert.equal(B.btc_testnet.address, 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl'); assert.equal(B.btc_testnet.path, BTC_PATHS.btc_testnet); assert.equal(B.btc_testnet.wif, 'cTGhosGriPpuGA586jemcuH9pE9spwUmneMBmYYzrQEbY92DJrbo'); ok('BIP84 testnet matches bitcoinjs-lib');
assert.match(B.btc.address, /^bc1q/); assert.match(B.btc_testnet.address, /^tb1q/); ok('SegWit addresses use bc1q / tb1q prefixes');
assert.equal(bitcoinFromPrivateKey(B.btc.privateKey, 'btc').address, B.btc.address); ok('bitcoinFromPrivateKey re-derives the same address');
assert.equal(bitcoinFromPrivateKey(B.btc_testnet.privateKey, 'btc_testnet').address, B.btc_testnet.address); ok('bitcoinFromPrivateKey (testnet) re-derives the same address');
assert.deepEqual(deriveBitcoin({}), {}); ok('no phrase and no btc keys -> no bitcoin entries (keys-only six-chain wallets still work)');

// key formats roundtrip
for (const c of ['btc', 'btc_testnet']) for (const f of formatKey(c, B[c].privateKey)) assert.equal(parseKey(c, f.value), B[c].privateKey, `${c} ${f.label}`); ok('BTC WIF and hex both re-import to the same key');
assert.match(formatKey('btc', B.btc.privateKey)[0].value, /^[KL]/); assert.match(formatKey('btc_testnet', B.btc_testnet.privateKey)[0].value, /^c/); ok('BTC WIF prefixes look right (K/L mainnet, c testnet)');
assert.throws(() => parseKey('btc', B.btc_testnet.wif), /testnet/); ok('testnet WIF rejected for mainnet btc (and vice versa)');

// wallet wiring: six signer chains unchanged, bitcoin added separately
const w = new GhostWallet({ mnemonic: MN, log: () => {} });
assert.deepEqual(Object.keys(w.addresses), CHAINS); assert.equal(w.addresses.evm, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'); ok('GhostWallet.addresses still has exactly the six signer chains, EVM unchanged');
assert.equal(w.bitcoinAddresses.btc, B.btc.address); assert.equal(w.bitcoinAddresses.btc_testnet, B.btc_testnet.address); ok('GhostWallet.bitcoinAddresses has bc1q + tb1q');
const keysOnly = new GhostWallet({ keys: { evm: '0x' + '11'.repeat(32), solana: '11'.repeat(32), sui: '11'.repeat(32), tron: '0x' + '11'.repeat(32), ton: '11'.repeat(32), near: '11'.repeat(32) }, log: () => {} });
assert.deepEqual(keysOnly.bitcoin, {}); ok('keys-only wallet without btc keys has no bitcoin entries and does not throw');
const pp = new GhostWallet({ mnemonic: MN, passphrase: 'TREZOR', log: () => {} }); assert.notEqual(pp.bitcoinAddresses.btc, B.btc.address); ok('BIP39 passphrase changes the BTC address too');

// CLI: addresses + export keys + export wallet (temp vault, test phrase only)
const dir = mkdtempSync(join(tmpdir(), 'gbb-')), f = join(dir, 'v.json'); const run = (args, input = '', env = {}) => spawnSync('node', ['vault.mjs', ...args, '--file', f], { input, encoding: 'utf8', env: { ...process.env, GHOSTBIRD_VAULT_PASSWORD: 'pw-pw-pw-1', GHOSTBIRD_CONFIRM: 'yes', ...env } });
let r = run(['import', 'phrase'], MN + '\n\n'); assert.equal(r.status, 0, r.stderr); assert(r.stdout.includes(B.btc.address)); assert(r.stdout.includes(B.btc_testnet.address)); ok('CLI import phrase prints bc1q + tb1q addresses');
r = run(['addresses']); assert(r.stdout.includes(B.btc.address)); ok('CLI addresses includes BTC');
r = run(['export', 'keys', 'btc']); assert(r.stdout.includes(B.btc.wif)); ok('CLI export keys btc prints the WIF');
r = run(['export', 'keys', 'all']); assert(r.stdout.includes(B.btc.wif) && r.stdout.includes(B.btc_testnet.wif)); ok('CLI export keys all includes both BTC WIFs');
const wf = join(dir, 'wallet.txt'); r = run(['export', 'wallet', '--out', wf]); assert.equal(r.status, 0, r.stderr); assert.equal(statSync(wf).mode & 0o077, 0);
const wt = readFileSync(wf, 'utf8'); for (const a of [B.btc.address, B.btc_testnet.address, B.btc.wif, B.btc_testnet.wif]) assert(wt.includes(a), a); assert(!wt.includes('abandon')); ok('CLI export wallet writes all BTC addresses + WIFs, owner-only, no phrase in file');
const wf2 = join(dir, 'wallet2.txt'); r = run(['export', 'wallet', '--out', wf2], '', { GHOSTBIRD_CONFIRM: '' }); assert.notEqual(r.status, 0); ok('export wallet without typed EXPORT is refused');
rmSync(dir, { recursive: true });
console.log(`\n${n} v0.6.2 Bitcoin tests passed`);
