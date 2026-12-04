// v0.6 tests: browser mode helpers (extensions, launch options, Node-side origin, per-origin consent). Offline, no dependencies.
import assert from 'node:assert'; import { mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { readExtension, collectExtensionDirs, chromiumArgs, launchOptions, ensureProfile, originOfUrl, parseOrigins, makeOriginGate, makeBindingHandler } from './browserlib.mjs';
let n = 0; const ok = s => { n++; console.log('PASS', s); };
const dir = mkdtempSync(join(tmpdir(), 'gbx-')); const mk = (name, mf) => { const d = join(dir, name); mkdirSync(d); if (mf !== undefined) writeFileSync(join(d, 'manifest.json'), mf); return d; };

// extensions
const e3 = mk('good3', JSON.stringify({ manifest_version: 3, name: 'Demo', version: '1.2.3' })); const x = readExtension(e3);
assert.equal(x.name, 'Demo'); assert.equal(x.mv, 3); assert.equal(x.mv2, false); ok('reads an MV3 unpacked extension');
assert.equal(readExtension(mk('good2', '\uFEFF' + JSON.stringify({ manifest_version: 2, name: 'Old', version: '1' }))).mv2, true); ok('MV2 flagged, BOM in manifest tolerated');
assert.throws(() => readExtension(join(dir, 'nope')), /not found/); assert.throws(() => readExtension(mk('nomf')), /no manifest\.json/); ok('missing folder / manifest rejected with clear errors');
assert.throws(() => readExtension(mk('badjson', '{oops')), /not valid JSON/); assert.throws(() => readExtension(mk('mv9', JSON.stringify({ manifest_version: 9 }))), /manifest_version/); ok('bad JSON and bad manifest_version rejected');
assert.throws(() => readExtension(mk('a,b', JSON.stringify({ manifest_version: 3 }))), /comma/); ok('comma in path refused (Chromium flag is comma-separated)');
assert.deepEqual(collectExtensionDirs(['--ext', e3, '--ext=' + e3, 'https://x'], { GHOSTBIRD_EXTENSIONS: e3 + ';' + join(dir, 'good2') }), [e3, join(dir, 'good2')]); ok('--ext (both forms) + env collected and de-duplicated');
assert.throws(() => collectExtensionDirs(['--ext']), /needs a folder/); assert.throws(() => collectExtensionDirs(['--ext', '--approve']), /needs a folder/); ok('--ext without a folder errors');

// chromium launch args
assert.deepEqual(chromiumArgs([]), []); assert.deepEqual(chromiumArgs(['/a', '/b']), ['--disable-extensions-except=/a,/b', '--load-extension=/a,/b']); ok('chromium extension flags built');
let lo = launchOptions({ extDirs: ['/a'], headless: true }); assert.equal(lo.headless, false); assert.deepEqual(lo.ignoreDefaultArgs, ['--disable-extensions']); ok('extensions force a visible window and drop Playwright --disable-extensions');
lo = launchOptions({ headless: true }); assert.equal(lo.headless, true); assert.equal(lo.ignoreDefaultArgs, undefined); ok('no extensions: options untouched');
const prof = ensureProfile(join(dir, 'prof', 'deep')); assert.equal(statSync(prof).mode & 0o077, 0); ok('profile folder created owner-only (0700)');

// origins
assert.equal(originOfUrl('https://app.uniswap.org/swap?x=1#y'), 'https://app.uniswap.org'); assert.equal(originOfUrl('http://localhost:3000/a'), 'http://localhost:3000'); ok('origin derived from URL (scheme+host+port)');
for (const u of ['about:blank', 'chrome-extension://abc/popup.html', 'file:///etc/passwd', 'data:text/html,hi', 'javascript:1', '', 'not a url', undefined]) assert.equal(originOfUrl(u), null); ok('non-http(s) frames (about:, extension pages, file:, data:) never get an origin');
assert.deepEqual(parseOrigins('https://a.io/x, http://b.io:81 ;ftp://z, junk'), ['https://a.io', 'http://b.io:81']); ok('--allow-origin list parsed, junk dropped');

// gate
const allow = ['https://good.dapp']; let asked = []; const gate = makeOriginGate({ allow, ask: async o => { asked.push(o); return o.includes('yes'); } });
assert.equal(await gate('https://good.dapp'), true); assert.equal(asked.length, 0); ok('allow-listed origin passes without asking');
assert.equal(await gate('https://yes.site'), true); assert(allow.includes('https://yes.site')); ok('approved origin joins the live allow-list the signers hold');
assert.equal(await gate('https://no.site'), false); assert.equal(await gate('https://no.site'), false); assert.equal(asked.filter(o => o === 'https://no.site').length, 1); assert(!allow.includes('https://no.site')); ok('denied origin is cached: asked once, never added');
const slow = []; const g2 = makeOriginGate({ allow: [], ask: async o => { slow.push(o); await new Promise(r => setTimeout(r, 20)); return true; } });
const rs = await Promise.all([g2('https://c.io'), g2('https://c.io'), g2('https://c.io')]); assert.deepEqual(rs, [true, true, true]); assert.equal(slow.length, 1); ok('concurrent requests from one origin share a single prompt');
const g3 = makeOriginGate({ allow: [] }); assert.equal(await g3('https://q.io'), false); assert.equal(await g3(null), false); ok('no way to ask (no prompt function) = deny; null origin = deny');

// binding handler: real frame origin wins over a spoofed one; wallet sees the Node-side origin
const seen = []; const fake = { handle: async m => { seen.push(m); return { result: 'ok' }; } }; const al = ['https://real.dapp'];
const h = makeBindingHandler({ wallet: fake, gate: makeOriginGate({ allow: al }), log: () => {} }); const frame = u => ({ frame: { url: () => u } });
let r = JSON.parse(await h(frame('https://real.dapp/page'), JSON.stringify({ method: 'eth_accounts', origin: 'https://evil.site' }))); assert.equal(r.result, 'ok'); assert.equal(seen.at(-1).origin, 'https://real.dapp'); ok('page-claimed origin is overwritten with the real frame origin');
const before = seen.length; r = JSON.parse(await h(frame('https://evil.site/x'), JSON.stringify({ method: 'eth_accounts', origin: 'https://real.dapp' }))); assert.equal(r.error.code, 4100); assert.equal(seen.length, before); ok('SPOOF BLOCKED: evil frame claiming the allowed origin never reaches the wallet');
for (const u of ['about:blank', 'chrome-extension://x/p.html', '']) { r = JSON.parse(await h(frame(u), JSON.stringify({ method: 'eth_accounts' }))); assert.equal(r.error.code, 4100); } assert.equal(seen.length, before); ok('about:blank / extension / unknown frames refused before the wallet');
r = JSON.parse(await h(frame('https://real.dapp'), 'not json')); assert.equal(r.error.code, -32600); r = JSON.parse(await h(frame('https://real.dapp'), JSON.stringify({ nomethod: 1 }))); assert.equal(r.error.code, -32600); r = JSON.parse(await h(null, JSON.stringify({ method: 'x' }))); assert.equal(r.error.code, 4100); ok('malformed requests and a missing frame are rejected safely');
const dyn = ['https://a.dapp']; const hy = makeBindingHandler({ wallet: fake, gate: makeOriginGate({ allow: dyn, ask: async () => true }), log: () => {} });
r = JSON.parse(await hy(frame('https://new.dapp/'), JSON.stringify({ method: 'eth_chainId' }))); assert.equal(r.result, 'ok'); assert.equal(seen.at(-1).origin, 'https://new.dapp'); assert(dyn.includes('https://new.dapp')); ok('browser mode: a new site asks, then is served with its own origin');

rmSync(dir, { recursive: true });
console.log(`\n${n} v0.6 tests passed`);
