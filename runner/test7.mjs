// v0.6.1 tests: VM / server flags (offline, no dependencies). NFSW GhostBird crew | claude.ai research © 2026
import assert from 'node:assert';
import { vmArgs, launchOptions, chromiumArgs } from './browserlib.mjs';
let n = 0; const ok = s => { n++; console.log('PASS', s); };

let v = vmArgs([], {}, 1000); assert.deepEqual(v.args, []); assert.equal(v.noSandbox, false); assert.equal(v.vm, false); ok('normal user, no flags: nothing added');
v = vmArgs(['--vm'], {}, 1000); assert.deepEqual(v.args, ['--disable-gpu', '--disable-dev-shm-usage']); ok('--vm adds GPU/shm flags only');
v = vmArgs([], { GHOSTBIRD_VM: '1' }, 1000); assert.equal(v.vm, true); ok('GHOSTBIRD_VM=1 works like --vm');
v = vmArgs([], {}, 0); assert.ok(v.args.includes('--no-sandbox') && v.noSandbox); ok('root gets --no-sandbox (Chromium refuses to start otherwise) and the caller can warn');
v = vmArgs(['--no-sandbox'], {}, 1000); assert.ok(v.args.includes('--no-sandbox')); v = vmArgs([], { GHOSTBIRD_NO_SANDBOX: '1' }, 1000); assert.ok(v.noSandbox); ok('--no-sandbox is explicit opt-in for normal users');
v = vmArgs([], { GHOSTBIRD_WINDOW: '1280x800' }, 1000); assert.deepEqual(v.args, ['--window-size=1280,800', '--window-position=0,0']); ok('window size parsed');
v = vmArgs([], { GHOSTBIRD_WINDOW: '1280;--remote-debugging-port=9222' }, 1000); assert.deepEqual(v.args, []); ok('malformed window value ignored');
v = vmArgs([], { GHOSTBIRD_CHROMIUM_ARGS: '--force-device-scale-factor=1.25;--remote-debugging-port=9222;--disable-web-security;--load-extension=/x;rm -rf;--lang=en-US' }, 1000);
assert.deepEqual(v.args, ['--force-device-scale-factor=1.25', '--lang=en-US']); ok('extra args: only safe --flags; remote debugging, web-security off, extension loading and junk are refused');
v = vmArgs(['--vm', '--vm'], { GHOSTBIRD_VM: '1' }, 0); assert.equal(v.args.length, new Set(v.args).size); ok('no duplicate flags');
let lo = launchOptions({ extDirs: ['/a'], extraArgs: ['--no-sandbox'] }); assert.deepEqual(lo.args, [...chromiumArgs(['/a']), '--no-sandbox']); assert.equal(lo.headless, false); ok('extraArgs merged after extension flags, headed window kept');
lo = launchOptions({}); assert.deepEqual(lo.args, []); ok('launchOptions backward compatible');
console.log(`\n${n} v0.6.1 tests passed`);
