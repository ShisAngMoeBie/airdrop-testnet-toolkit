// GhostBird encrypted vault: scrypt + AES-256-GCM. File holds only ciphertext (no addresses, no hints).
import { scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { Writable } from 'node:stream'; import readline from 'node:readline/promises';
export const DEFAULT_VAULT = 'ghostbird.vault.json';
const AAD = Buffer.from('ghostbird-vault-v1'), P = { N: 1 << 16, r: 8, p: 1 };
const kdf = (pw, salt, { N, r, p }) => scryptSync(String(pw).normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * 1024 * 1024 });
export function seal(secrets, password) {
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', kdf(password, salt, P), iv); c.setAAD(AAD);
  const ct = Buffer.concat([c.update(JSON.stringify(secrets), 'utf8'), c.final()]);
  return { format: 'ghostbird-vault', v: 1, kdf: { name: 'scrypt', ...P, salt: salt.toString('base64') }, cipher: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}
export function unseal(obj, password) {
  if (obj?.format !== 'ghostbird-vault' || obj.v !== 1 || obj.kdf?.name !== 'scrypt') throw new Error('not a GhostBird vault (v1)');
  const { N, r, p } = obj.kdf; if (!(N >= 1 << 14 && N <= 1 << 20 && r >= 1 && r <= 16 && p >= 1 && p <= 4)) throw new Error('vault kdf parameters out of range');
  try {
    const d = createDecipheriv('aes-256-gcm', kdf(password, Buffer.from(obj.kdf.salt, 'base64'), { N, r, p }), Buffer.from(obj.iv, 'base64')); d.setAAD(AAD); d.setAuthTag(Buffer.from(obj.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(obj.ct, 'base64')), d.final()]).toString('utf8'));
  } catch { throw new Error('wrong password or corrupted vault'); }
}
export const readVault = f => JSON.parse(readFileSync(f, 'utf8'));
export function writeVault(f, obj) { const t = f + '.tmp'; writeFileSync(t, JSON.stringify(obj, null, 2), { mode: 0o600 }); renameSync(t, f); } // atomic, owner-only
export const vaultExists = f => existsSync(f);
export function checkPassword(pw) { if (!pw || pw.length < 8) throw new Error('password must be at least 8 characters'); return pw; }

// ---- prompts: hidden input on a TTY, line queue when piped ----
let queue = null;
async function pipedLine() { if (!queue) { let d = ''; for await (const c of process.stdin) d += c; queue = d.split(/\r?\n/); if (queue.at(-1) === '') queue.pop(); } return queue.shift() ?? ''; }
export async function ask(q, { hidden = false } = {}) {
  if (!process.stdin.isTTY) { process.stderr.write(q); return pipedLine(); }
  let muted = false; const out = new Writable({ write(ch, enc, cb) { if (!muted) process.stdout.write(ch, enc); cb(); } });
  const rl = readline.createInterface({ input: process.stdin, output: out, terminal: true }); const pr = rl.question(q); muted = hidden;
  const a = await pr; rl.close(); if (hidden) process.stdout.write('\n'); return a;
}
export async function getPassword({ confirm = false, label = 'Vault password' } = {}) {
  if (process.env.GHOSTBIRD_VAULT_PASSWORD) return process.env.GHOSTBIRD_VAULT_PASSWORD;
  const a = await ask(label + ': ', { hidden: true }); if (!confirm) return a;
  if (a !== await ask('Repeat password: ', { hidden: true })) throw new Error('passwords do not match'); return a;
}
