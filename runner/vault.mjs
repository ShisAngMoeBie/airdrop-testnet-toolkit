#!/usr/bin/env node
// GhostBird vault CLI: import / export wallets. (NFSW GhostBird crew | claude.ai research © 2026)
//   node vault.mjs init [--words 12|24]                 create a NEW wallet (phrase shown once for backup)
//   node vault.mjs import phrase                        import a 12/15/18/21/24-word BIP39 phrase (+ optional 25th-word passphrase)
//   node vault.mjs import key <evm|solana|sui|tron|ton|near|btc|btc_testnet>   import one chain's private key (overrides the phrase for that chain)
//   node vault.mjs import vault <backup.json>           restore an encrypted backup
//   node vault.mjs addresses                            show all addresses (six chains + BTC SegWit mainnet + BTC SegWit testnet)
//   node vault.mjs export phrase                        print the phrase (asks password + typed EXPORT)
//   node vault.mjs export keys [chain|all]              print private keys in wallet-app formats (asks password + typed EXPORT)
//   node vault.mjs export wallet --out <file>           write a complete wallet file: every address + private key, owner-only (asks password + typed EXPORT)
//   node vault.mjs backup --out <file>                  copy the ENCRYPTED vault (safe to store anywhere)
//   node vault.mjs passwd                               change the vault password
// Common: --file <path> (default ./ghostbird.vault.json). Env: GHOSTBIRD_VAULT_PASSWORD, GHOSTBIRD_NEW_PASSWORD (passwd), GHOSTBIRD_CONFIRM=yes (non-interactive confirmations).
import { Mnemonic } from 'ethers'; import { copyFileSync, writeFileSync } from 'node:fs'; import { randomBytes } from 'node:crypto';
import { GhostWallet, CHAINS, deriveKeys } from './wallet.mjs'; import { parseKey, formatKey } from './keyformat.mjs';
import { deriveBitcoin, BTC_PATHS } from './bitcoin.mjs';
import { DEFAULT_VAULT, seal, unseal, readVault, writeVault, vaultExists, checkPassword, ask, getPassword } from './vaultlib.mjs';
const BTC_CHAINS = Object.keys(BTC_PATHS); const ALL_KEY_CHAINS = [...CHAINS, ...BTC_CHAINS];
const A = process.argv.slice(2); const flag = n => { const i = A.indexOf(n); if (i < 0) return null; const v = A[i + 1]; A.splice(i, v === undefined ? 1 : 2); return v ?? true; };
const file = flag('--file') || process.env.GHOSTBIRD_VAULT || DEFAULT_VAULT, out = flag('--out'), words = flag('--words'); const [cmd, sub, arg] = A;
const log = (...a) => console.error(...a), die = m => { console.error('ERROR: ' + m); process.exit(1); };
const confirm = async (word, why) => { if (process.env.GHOSTBIRD_CONFIRM === 'yes') return; log(why); if ((await ask(`Type ${word} to continue: `)) !== word) die('cancelled'); };
const load = async () => { if (!vaultExists(file)) die(`no vault at ${file} (try: node vault.mjs init)`); const pw = await getPassword(); return { pw, s: unseal(readVault(file), pw) }; };
const addrs = s => { const w = new GhostWallet({ mnemonic: s.mnemonic, passphrase: s.passphrase || '', keys: s.keys || {}, log: () => {} }); return { ...w.addresses, ...w.bitcoinAddresses }; };
const allKeys = s => { const K = deriveKeys({ mnemonic: s.mnemonic, passphrase: s.passphrase || '', keys: s.keys || {} }); const B = deriveBitcoin({ mnemonic: s.mnemonic, passphrase: s.passphrase || '', keys: s.keys || {} }); return { ...K, ...Object.fromEntries(Object.entries(B).map(([k, v]) => [k, v.privateKey])) }; };
const allPaths = s => { const w = new GhostWallet({ mnemonic: s.mnemonic, passphrase: s.passphrase || '', keys: s.keys || {}, log: () => {} }); return { evm: "m/44'/60'/0'/0/0", solana: "m/44'/501'/0'/0'", sui: "m/44'/784'/0'/0'/0'", tron: "m/44'/195'/0'/0/0", ton: "m/44'/607'/0'", near: "m/44'/397'/0'", ...Object.fromEntries(Object.entries(w.bitcoin).map(([k, v]) => [k, v.path])) }; };
const show = a => { for (const [k, v] of Object.entries(a)) console.log(k.padEnd(11), v); };
const save = (s, pw) => { writeVault(file, seal(s, pw)); log('saved ' + file + ' (encrypted, owner-only)'); };
const askPhrase = async () => { const p = (await ask('Recovery phrase: ', { hidden: true })).trim().toLowerCase().split(/\s+/).join(' '); if (!Mnemonic.isValidMnemonic(p)) die('invalid BIP39 phrase (check words and spelling)'); return p; };
try {
  if (cmd === 'init') {
    if (vaultExists(file)) die(file + ' already exists (use another --file or remove it deliberately)');
    if (words && words !== '12' && words !== '24') die('--words must be 12 or 24'); const m = Mnemonic.fromEntropy(randomBytes(words === '24' ? 32 : 16)).phrase;
    const pw = checkPassword(await getPassword({ confirm: true, label: 'New vault password' })); save({ mnemonic: m, passphrase: '' }, pw);
    log('\nWRITE THIS PHRASE DOWN OFFLINE. It is the only recovery. It is shown once:\n'); console.log(m + '\n'); show(addrs({ mnemonic: m }));
  } else if (cmd === 'import' && sub === 'phrase') {
    if (vaultExists(file)) await confirm('REPLACE', `${file} exists: its contents (phrase and imported keys) will be replaced.`);
    const mnemonic = await askPhrase(); const passphrase = await ask('BIP39 passphrase / 25th word (Enter for none): ', { hidden: true });
    const pw = checkPassword(await getPassword({ confirm: true, label: 'New vault password' })); save({ mnemonic, passphrase }, pw); show(addrs({ mnemonic, passphrase }));
  } else if (cmd === 'import' && sub === 'key') {
    if (!ALL_KEY_CHAINS.includes(arg)) die('chain must be one of: ' + ALL_KEY_CHAINS.join(', '));
    const key = parseKey(arg, await ask(`${arg} private key: `, { hidden: true }));
    let s = {}, pw; if (vaultExists(file)) ({ s, pw } = await load()); else pw = checkPassword(await getPassword({ confirm: true, label: 'New vault password' }));
    s.keys = { ...(s.keys || {}), [arg]: key }; save(s, pw);
    if (!s.mnemonic && CHAINS.some(c => !s.keys[c])) log(`note: no phrase in this vault; the runner needs all six chains (missing: ${CHAINS.filter(c => !s.keys[c]).join(', ')}).`);
    else show(addrs(s));
  } else if (cmd === 'import' && sub === 'vault') {
    if (!arg) die('usage: import vault <backup.json>'); const pw = await getPassword(); const s = unseal(readVault(arg), pw);
    if (vaultExists(file)) await confirm('REPLACE', `${file} exists and will be replaced by ${arg}.`); writeVault(file, readVault(arg)); log('restored ' + file); show(addrs(s));
  } else if (cmd === 'addresses') { show(addrs((await load()).s));
  } else if (cmd === 'export' && sub === 'phrase') {
    const { s } = await load(); if (!s.mnemonic) die('this vault has no phrase (only per-chain keys): use export keys');
    await confirm('EXPORT', 'About to PRINT your recovery phrase. Anyone who sees it controls every chain.'); console.log(s.mnemonic); if (s.passphrase) log('(a BIP39 passphrase is also set: the phrase alone will NOT restore these addresses; you must remember the passphrase)');
  } else if (cmd === 'export' && sub === 'keys') {
    const { s } = await load(); const want = !arg || arg === 'all' ? ALL_KEY_CHAINS : [arg]; if (want.some(c => !ALL_KEY_CHAINS.includes(c))) die('chain must be one of: all, ' + ALL_KEY_CHAINS.join(', '));
    await confirm('EXPORT', 'About to PRINT private keys. Anyone who sees them controls those accounts.'); const K = allKeys(s);
    for (const c of want) for (const f of formatKey(c, K[c])) console.log(`${c.padEnd(11)} ${f.label}\n        ${f.value}`);
  } else if (cmd === 'export' && sub === 'wallet') {
    const { s } = await load(); if (!out || out === true) die('usage: export wallet --out <file>');
    await confirm('EXPORT', 'About to WRITE a file with every private key. Anyone who reads it controls every chain.');
    const A2 = addrs(s), K = allKeys(s), P = allPaths(s);
    const lines = ['GhostBird complete wallet — ' + new Date().toISOString(), 'WARNING: this file holds private keys. Anyone who reads it controls every chain. Store it offline, owner-only, and never share it.', 'Recovery phrase is NOT in this file; it is in the separate recovery file / the encrypted vault.', ''];
    for (const c of ALL_KEY_CHAINS) {
      lines.push(`${c}  (path ${P[c]})`, `  address: ${A2[c]}`);
      for (const f of formatKey(c, K[c])) lines.push(`  ${f.label}: ${f.value}`);
      lines.push('');
    }
    writeFileSync(out, lines.join('\n'), { mode: 0o600 }); log(`wrote complete wallet to ${out} (owner-only)`);
    show(A2);
  } else if (cmd === 'backup') {
    if (!out || out === true) die('usage: backup --out <file>'); if (!vaultExists(file)) die('no vault at ' + file); copyFileSync(file, out); log(`copied encrypted vault to ${out} (still needs the password to open)`);
  } else if (cmd === 'passwd') {
    const { s } = await load(); delete process.env.GHOSTBIRD_VAULT_PASSWORD; const pw = checkPassword(process.env.GHOSTBIRD_NEW_PASSWORD || await getPassword({ confirm: true, label: 'NEW password' })); save(s, pw);
  } else { console.error(readHelp()); process.exit(cmd ? 1 : 0); }
} catch (e) { die(e.message || String(e)); }
function readHelp() { return 'usage: node vault.mjs <init | import phrase | import key <chain> | import vault <file> | addresses | export phrase | export keys [chain|all] | export wallet --out <file> | backup --out <file> | passwd> [--file <path>]'; }
