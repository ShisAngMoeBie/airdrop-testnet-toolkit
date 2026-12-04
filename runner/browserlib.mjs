// GhostBird browser helpers v0.6.1 (NFSW GhostBird crew | claude.ai research © 2026). Pure Node, no dependencies: unit-testable offline.
// Extension loading, Chromium launch args, Node-side origin resolution and per-origin wallet consent.
import { existsSync, readFileSync, statSync, mkdirSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';

// ---- extensions: unpacked folders only (Chromium --load-extension does not take .crx/.zip) ----
export function readExtension(dir) {
  const d = resolve(dir), mf = join(d, 'manifest.json');
  if (!existsSync(d) || !statSync(d).isDirectory()) throw new Error(`extension folder not found: ${dir}`);
  if (!existsSync(mf)) throw new Error(`no manifest.json in ${dir} (unzip the extension first; .crx/.zip files are not loadable directly)`);
  let m; try { m = JSON.parse(readFileSync(mf, 'utf8').replace(/^\uFEFF/, '')); } catch { throw new Error(`manifest.json in ${dir} is not valid JSON`); }
  if (![2, 3].includes(m.manifest_version)) throw new Error(`manifest.json in ${dir}: manifest_version must be 2 or 3`);
  if (/[,\n\r]/.test(d)) throw new Error(`extension path must not contain a comma or newline: ${d}`); // Chromium flag is comma-separated
  return { dir: d, name: String(m.name || '(unnamed)'), version: String(m.version || '?'), mv: m.manifest_version, mv2: m.manifest_version === 2 };
}
export function parseList(v) { return String(v || '').split(/[;,]/).map(s => s.trim()).filter(Boolean); }
// flags: --ext=<dir> (repeatable) | --ext <dir>; env GHOSTBIRD_EXTENSIONS=dir1;dir2
export function collectExtensionDirs(argv, env = {}) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ext') { if (argv[i + 1] && !argv[i + 1].startsWith('--')) out.push(argv[++i]); else throw new Error('--ext needs a folder'); }
    else if (a.startsWith('--ext=')) out.push(a.slice(6));
  }
  for (const d of parseList(env.GHOSTBIRD_EXTENSIONS)) out.push(d);
  return [...new Set(out.map(d => resolve(d)))];
}
export function chromiumArgs(extDirs) {
  if (!extDirs.length) return [];
  const j = extDirs.join(','); return [`--disable-extensions-except=${j}`, `--load-extension=${j}`];
}
// Persistent-context options. Extensions need a headed Chromium and Playwright's default --disable-extensions removed.
export function launchOptions({ extDirs = [], headless = false, viewport = null, extraArgs = [] } = {}) {
  const o = { headless: extDirs.length ? false : headless, args: [...chromiumArgs(extDirs), ...extraArgs], viewport, acceptDownloads: true };
  if (extDirs.length) o.ignoreDefaultArgs = ['--disable-extensions'];
  return o;
}
export function ensureProfile(dir) { const d = resolve(dir); mkdirSync(d, { recursive: true, mode: 0o700 }); try { chmodSync(d, 0o700); } catch {} return d; }

// ---- origins: derived by Node from the frame that made the call; the page-supplied origin is never trusted ----
export function originOfUrl(u) {
  try { const x = new URL(u); return (x.protocol === 'https:' || x.protocol === 'http:') ? x.origin : null; } catch { return null; }
}
export function parseOrigins(list) { return parseList(list).map(originOfUrl).filter(Boolean); }

// gate: first wallet request from an unknown http(s) origin asks the human once (cached per session). allow is the SAME array the signers hold.
export function makeOriginGate({ allow, ask = null, log = () => {} }) {
  const denied = new Set(), pending = new Map();
  return async function gate(origin) {
    if (!origin) return false;
    if (allow.includes(origin)) return true;
    if (denied.has(origin)) return false;
    if (!ask) { denied.add(origin); log('[ghostbird]', JSON.stringify({ kind: 'origin-denied-no-prompt', origin })); return false; }
    if (!pending.has(origin)) pending.set(origin, (async () => {
      const yes = !!(await ask(origin)); if (yes) { if (!allow.includes(origin)) allow.push(origin); } else denied.add(origin);
      log('[ghostbird]', JSON.stringify({ kind: yes ? 'origin-allowed' : 'origin-denied', origin })); pending.delete(origin); return yes;
    })());
    return pending.get(origin);
  };
}

// Binding handler: overwrite the page-claimed origin with the real frame origin, run the consent gate, then the wallet.
export function makeBindingHandler({ wallet, gate, log = () => {} }) {
  return async (source, raw) => {
    let msg; try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; if (!msg || typeof msg.method !== 'string') throw 0; } catch { return JSON.stringify({ error: { code: -32600, message: 'invalid request' } }); }
    let url = ''; try { url = source?.frame?.url?.() || ''; } catch {}
    const origin = originOfUrl(url);
    if (!origin) { log('[ghostbird]', JSON.stringify({ kind: 'blocked-origin', origin: url || null, method: msg.method })); return JSON.stringify({ error: { code: 4100, message: 'origin not allowed' } }); }
    if (!(await gate(origin))) { log('[ghostbird]', JSON.stringify({ kind: 'blocked-origin', origin, method: msg.method })); return JSON.stringify({ error: { code: 4100, message: 'origin not allowed' } }); } // approved origins join the allow-list; signers re-check it
    return JSON.stringify(await wallet.handle({ ...msg, origin }));
  };
}

// ---- VM / server use (v0.6.1): extra Chromium flags, all opt-in except --no-sandbox when running as root (Chromium refuses to start as root otherwise) ----
// --vm or GHOSTBIRD_VM=1: --disable-gpu --disable-dev-shm-usage (small /dev/shm, no GPU on most VMs). --no-sandbox or GHOSTBIRD_NO_SANDBOX=1: weaker isolation, prefer a normal user.
// GHOSTBIRD_WINDOW=1280x800 sets the window size. GHOSTBIRD_CHROMIUM_ARGS="--flag1;--flag2" adds more (only flags starting with --).
export function vmArgs(argv = [], env = {}, uid = null) {
  const out = [], vm = argv.includes('--vm') || env.GHOSTBIRD_VM === '1';
  const noSandbox = argv.includes('--no-sandbox') || env.GHOSTBIRD_NO_SANDBOX === '1' || uid === 0;
  if (vm) out.push('--disable-gpu', '--disable-dev-shm-usage');
  if (noSandbox) out.push('--no-sandbox');
  const w = /^(\d{3,5})x(\d{3,5})$/.exec(String(env.GHOSTBIRD_WINDOW || '').trim());
  if (w) out.push(`--window-size=${w[1]},${w[2]}`, '--window-position=0,0');
  for (const f of parseList(env.GHOSTBIRD_CHROMIUM_ARGS)) if (/^--[a-z0-9-]+(=.*)?$/i.test(f) && !/^--(remote-debugging|disable-web-security|load-extension|disable-extensions-except)/i.test(f)) out.push(f);
  return { args: [...new Set(out)], noSandbox, vm };
}
