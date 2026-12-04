// Shared wallet bootstrap for run.mjs and browser.mjs (v0.6.1). NFSW GhostBird crew | claude.ai research © 2026
import { GhostWallet } from './wallet.mjs';
import { DEFAULT_VAULT, readVault, unseal, vaultExists, getPassword } from './vaultlib.mjs';
const opt = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
export async function loadSecrets(A, E) {
  if (E.GHOSTBIRD_MNEMONIC || E.GHOSTBIRD_TESTNET_MNEMONIC) return { mnemonic: E.GHOSTBIRD_MNEMONIC || E.GHOSTBIRD_TESTNET_MNEMONIC };
  const vArg = A.find(a => a === '--vault' || a.startsWith('--vault=')); const vf = (vArg && vArg.includes('=') ? vArg.split('=').slice(1).join('=') : null) || E.GHOSTBIRD_VAULT || DEFAULT_VAULT;
  if (!vaultExists(vf)) throw new Error(`no wallet: set GHOSTBIRD_MNEMONIC, or create a vault: node vault.mjs init  (looked for ${vf})`);
  const s = unseal(readVault(vf), await getPassword({ label: `Vault password (${vf})` })); console.log('vault unlocked:', vf); return s;
}
export function networkModeOf(A, E) { return A.includes('--testnet-only') || E.GHOSTBIRD_NETWORK_MODE === 'testnet' ? 'testnet' : 'any'; }
export function buildWallet({ src, A, E, allowOrigins, approve }) {
  const networkMode = networkModeOf(A, E), tonNet = { mainnet: '-239', testnet: '-3' }[E.GHOSTBIRD_TON_NETWORK];
  const wallet = new GhostWallet({
    mnemonic: src.mnemonic, passphrase: src.passphrase || '', keys: src.keys || {}, networkMode, allowOrigins, approve, broadcast: !A.includes('--no-broadcast'), clusterCheck: networkMode === 'testnet',
    evm: opt({ defaultChain: E.GHOSTBIRD_EVM_CHAIN ? Number(E.GHOSTBIRD_EVM_CHAIN) : undefined, rpc: E.GHOSTBIRD_EVM_RPC ? Object.fromEntries(Object.entries(JSON.parse(E.GHOSTBIRD_EVM_RPC)).map(([k, v]) => [Number(k), v])) : undefined }),
    sol: opt({ cluster: E.GHOSTBIRD_SOL_CLUSTER, rpcUrl: E.GHOSTBIRD_SOL_RPC }),
    tron: opt({ network: E.GHOSTBIRD_TRON_NETWORK }), near: opt({ network: E.GHOSTBIRD_NEAR_NETWORK }),
    ton: opt({ network: tonNet, apiKey: E.GHOSTBIRD_TONCENTER_KEY }),
  });
  const cfg = { mode: networkMode, tronHost: { mainnet: 'https://api.trongrid.io', nile: 'https://nile.trongrid.io', shasta: 'https://api.shasta.trongrid.io' }[E.GHOSTBIRD_TRON_NETWORK || (networkMode === 'testnet' ? 'nile' : 'mainnet')], nearNetwork: E.GHOSTBIRD_NEAR_NETWORK || (networkMode === 'testnet' ? 'testnet' : 'mainnet') };
  return { wallet, cfg, networkMode, tonKey: E.GHOSTBIRD_TON_KEY || 'ghostbird' };
}
// Serialised y/N prompts (several tabs can ask at once; one question at a time on the terminal).
export function makePrompter(rl) {
  let chain = Promise.resolve();
  const q = text => { const r = chain.then(() => rl.question(text)); chain = r.catch(() => {}); return r; };
  return {
    q,
    approve: async (k, o, d) => /^y/i.test(await q(`\nSIGN? ${k} from ${o}\n${JSON.stringify(d, (_, v) => typeof v === 'bigint' ? v.toString() : v)}\n[y/N] `)),
    askOrigin: async o => /^y/i.test(await q(`\nWALLET ACCESS? The site ${o} wants to use your GhostBird wallet.\nAllow this origin for this session? [y/N] `)),
  };
}
