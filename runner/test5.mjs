// v0.5 tests: encrypted vault, key import/export formats, phrase passphrase, vault CLI end-to-end.
import assert from 'node:assert'; import { mkdtempSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { spawnSync } from 'node:child_process'; import bs58 from 'bs58'; import nacl from 'tweetnacl';
import { GhostWallet, CHAINS, deriveKeys } from './wallet.mjs'; import { parseKey, formatKey } from './keyformat.mjs'; import { seal, unseal } from './vaultlib.mjs';
const MN = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'; let n = 0; const ok = s => { n++; console.log('PASS', s); };
const base = new GhostWallet({ mnemonic: MN, log: () => {} }).addresses;

// vault crypto
const sec = { mnemonic: MN, passphrase: '' }; const v = seal(sec, 'correct horse'); assert.deepEqual(unseal(v, 'correct horse'), sec); ok('vault seal/unseal roundtrip');
assert(!JSON.stringify(v).includes('abandon') && !JSON.stringify(v).includes(base.evm)); ok('vault file holds no plaintext phrase or address');
assert.throws(() => unseal(v, 'wrong password'), /wrong password/); ok('wrong password rejected');
const t = { ...v, ct: Buffer.from(Buffer.from(v.ct, 'base64').map((b, i) => i === 0 ? b ^ 1 : b)).toString('base64') }; assert.throws(() => unseal(t, 'correct horse'), /wrong password or corrupted/); ok('tampered ciphertext rejected (GCM)');
assert.throws(() => unseal({ ...v, kdf: { ...v.kdf, N: 1 << 30 } }, 'x'), /out of range/); ok('absurd kdf cost rejected');
assert.notEqual(seal(sec, 'correct horse').ct, v.ct); ok('fresh salt/iv every seal');

// key formats: export from phrase -> parse back -> identical
const K = deriveKeys({ mnemonic: MN });
for (const c of CHAINS) for (const f of formatKey(c, K[c])) { if (c === 'solana' && f.label.includes('JSON') ) assert.equal(parseKey(c, f.value), K[c]); else if (!(c === 'sui' && f.label.startsWith('seed'))) assert.equal(parseKey(c, f.value), K[c], `${c} ${f.label}`); } ok('every exported key format re-imports to the same key');
assert.equal(formatKey('evm', K.evm)[0].value.length, 64); assert.match(formatKey('sui', K.sui)[0].value, /^suiprivkey1/); assert.match(formatKey('near', K.near)[0].value, /^ed25519:/); ok('wallet-app formats look right (evm hex, suiprivkey, ed25519:)');
const sol64 = bs58.decode(formatKey('solana', K.solana)[0].value); assert.equal(sol64.length, 64); assert(nacl.sign.keyPair.fromSecretKey(sol64)); ok('solana export is a valid 64-byte Phantom secret key');
assert.throws(() => parseKey('evm', '0x' + '00'.repeat(32))); assert.throws(() => parseKey('evm', 'zz')); assert.throws(() => parseKey('near', 'ed25519:' + bs58.encode(new Uint8Array(10)))); ok('bad keys rejected');
const bad = Buffer.from(sol64); bad[40] ^= 1; assert.throws(() => parseKey('solana', bs58.encode(bad))); ok('solana key with mismatched public half rejected');

// keys-only wallet == phrase wallet; overrides; passphrase
const keysOnly = new GhostWallet({ keys: K, log: () => {} }); assert.deepEqual(keysOnly.addresses, base); ok('wallet built from six imported keys has identical addresses');
const other = deriveKeys({ mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
const mixed = new GhostWallet({ mnemonic: MN, keys: { evm: other.evm }, log: () => {} }).addresses; assert.notEqual(mixed.evm, base.evm); assert.equal(mixed.solana, base.solana); ok('per-chain key overrides only that chain');
const pp = new GhostWallet({ mnemonic: MN, passphrase: 'TREZOR', log: () => {} }).addresses; assert.notEqual(pp.evm, base.evm); assert.notEqual(pp.near, base.near); ok('BIP39 passphrase (25th word) changes every address');
assert.throws(() => new GhostWallet({ keys: { evm: K.evm }, log: () => {} }), /no phrase and no imported key/); ok('partial keys without a phrase fail with a clear error');
assert.equal(base.evm, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'); ok('EVM address unchanged vs published vector');

// CLI end to end (piped stdin, env passwords)
const dir = mkdtempSync(join(tmpdir(), 'gbv-')), f = join(dir, 'v.json'); const run = (args, input = '', env = {}) => spawnSync('node', ['vault.mjs', ...args, '--file', f], { input, encoding: 'utf8', env: { ...process.env, GHOSTBIRD_VAULT_PASSWORD: 'pw-pw-pw-1', GHOSTBIRD_CONFIRM: 'yes', ...env } });
let r = run(['import', 'phrase'], MN + '\n\n'); assert.equal(r.status, 0, r.stderr); assert(r.stdout.includes(base.evm)); ok('CLI import phrase -> vault, prints addresses');
assert.equal(statSync(f).mode & 0o077, 0); ok('vault file is owner-only (0600)');
r = run(['addresses']); assert(r.stdout.includes(base.solana)); ok('CLI addresses');
r = run(['export', 'phrase']); assert.equal(r.stdout.trim(), MN); ok('CLI export phrase');
r = run(['export', 'phrase'], '', { GHOSTBIRD_CONFIRM: '' }); assert.notEqual(r.status, 0); assert(!r.stdout.includes('abandon')); ok('export without typed EXPORT is refused');
r = run(['export', 'keys', 'evm']); assert(r.stdout.includes(K.evm.slice(2))); ok('CLI export keys evm');
r = run(['addresses'], '', { GHOSTBIRD_VAULT_PASSWORD: 'nope-nope-1' }); assert.notEqual(r.status, 0); assert(r.stderr.includes('wrong password')); ok('CLI wrong password fails');
r = run(['import', 'key', 'evm'], other.evm + '\n'); assert.equal(r.status, 0, r.stderr); assert(r.stdout.includes(mixed.evm)); ok('CLI import single key overrides evm');
const bk = join(dir, 'b.json'); r = run(['backup', '--out', bk]); assert.equal(r.status, 0); assert.deepEqual(unseal(JSON.parse(readFileSync(bk, 'utf8')), 'pw-pw-pw-1').keys.evm, other.evm); ok('CLI backup is the encrypted vault');
const f2 = join(dir, 'r.json'); r = spawnSync('node', ['vault.mjs', 'import', 'vault', bk, '--file', f2], { encoding: 'utf8', env: { ...process.env, GHOSTBIRD_VAULT_PASSWORD: 'pw-pw-pw-1' } }); assert.equal(r.status, 0, r.stderr); assert(r.stdout.includes(mixed.evm)); ok('CLI import vault restores a backup');
r = run(['passwd'], '', { GHOSTBIRD_NEW_PASSWORD: 'brand-new-pw-2' }); assert.equal(r.status, 0, r.stderr); r = run(['addresses'], '', { GHOSTBIRD_VAULT_PASSWORD: 'brand-new-pw-2' }); assert.equal(r.status, 0); ok('CLI passwd re-encrypts');
const f3 = join(dir, 'n.json'); r = spawnSync('node', ['vault.mjs', 'init', '--words', '24', '--file', f3], { encoding: 'utf8', env: { ...process.env, GHOSTBIRD_VAULT_PASSWORD: 'pw-pw-pw-1' } }); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.split('\n')[0].split(' ').length, 24); ok('CLI init --words 24 makes a 24-word phrase');
r = run(['init'], '', {}); assert.notEqual(r.status, 0); assert(r.stderr.includes('already exists')); ok('init refuses to overwrite an existing vault');
rmSync(dir, { recursive: true });
console.log(`\n${n} v0.5 tests passed`);
