// GhostBird signer: policy-gated EVM signing bridge. Key comes from env only.
// v0.4: networkMode 'any' (default: testnet + mainnet) or 'testnet' (legacy allowlist guard).
import { Wallet, JsonRpcProvider, TypedDataEncoder, getBytes, isHexString, toUtf8String } from 'ethers';
export const TESTNETS = {
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
  84532: 'https://sepolia.base.org',
  421614: 'https://sepolia-rollup.arbitrum.io/rpc',
  11155420: 'https://sepolia.optimism.io',
  80002: 'https://rpc-amoy.polygon.technology',
  97: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
};
export const MAINNETS = {
  1: 'https://ethereum-rpc.publicnode.com',
  10: 'https://mainnet.optimism.io',
  56: 'https://bsc-dataseed.bnbchain.org',
  100: 'https://rpc.gnosischain.com',
  137: 'https://polygon-rpc.com',
  324: 'https://mainnet.era.zksync.io',
  8453: 'https://mainnet.base.org',
  42161: 'https://arb1.arbitrum.io/rpc',
  42220: 'https://forno.celo.org',
  43114: 'https://api.avax.network/ext/bc/C/rpc',
  59144: 'https://rpc.linea.build',
  534352: 'https://rpc.scroll.io',
};
export const ALL_CHAINS = { ...MAINNETS, ...TESTNETS };
const hex = n => '0x' + Number(n).toString(16);
export class GhostSigner {
  constructor({ privateKey, networkMode = 'any', chains = null, rpc = {}, allowOrigins = null, defaultChain = null, broadcast = true, approve = null, log = console.log }) {
    this.networkMode = networkMode; this.wallet = new Wallet(privateKey);
    this.chains = { ...(chains || (networkMode === 'testnet' ? TESTNETS : ALL_CHAINS)), ...rpc };
    this.chainId = defaultChain ?? (networkMode === 'testnet' ? 11155111 : 1);
    this.allowOrigins = allowOrigins; this.broadcast = broadcast; this.approve = approve; this.log = log; this.audit = [];
  }
  get address() { return this.wallet.address; }
  rec(kind, origin, detail) { const e = { t: new Date().toISOString(), kind, origin, ...detail }; this.audit.push(e); this.log('[ghostbird]', JSON.stringify(e)); }
  err(code, message) { return { error: { code, message } }; }
  async handle(raw) {
    const { method, params, origin } = typeof raw === 'string' ? JSON.parse(raw) : raw;
    try {
      if (this.allowOrigins && !this.allowOrigins.includes(origin)) { this.rec('blocked-origin', origin, { method }); return this.err(4100, 'origin not allowed'); }
      switch (method) {
        case 'eth_chainId': return { result: hex(this.chainId) };
        case 'net_version': return { result: String(this.chainId) };
        case 'eth_accounts': case 'eth_requestAccounts': this.rec('connect', origin, { address: this.address, chainId: this.chainId }); return { result: [this.address] };
        case 'wallet_switchEthereumChain': {
          const id = parseInt(params[0].chainId, 16);
          if (!this.chains[id]) { this.rec('blocked-chain', origin, { id }); return this.err(4902, this.networkMode === 'testnet' ? 'chain not allowed (testnet only)' : 'unrecognized chain: dapp should call wallet_addEthereumChain'); }
          this.chainId = id; return { result: null };
        }
        case 'wallet_addEthereumChain': {
          if (this.networkMode === 'testnet') return this.err(4001, 'adding chains disabled (testnet-only mode)');
          const p = params[0] || {}; const id = parseInt(p.chainId, 16); const url = (p.rpcUrls || []).find(u => /^https:\/\//.test(u));
          if (!Number.isSafeInteger(id) || id <= 0) return this.err(-32602, 'bad chainId');
          if (!this.chains[id]) {
            if (!url) return this.err(-32602, 'need an https rpcUrl');
            if (!(await this.ok('addChain', origin, { chainId: id, name: p.chainName, rpc: url }))) return this.err(4001, 'rejected');
            this.chains[id] = url;
          }
          return { result: null };
        }
        case 'personal_sign': {
          const [msg, addr] = params; if (addr && addr.toLowerCase() !== this.address.toLowerCase()) return this.err(4100, 'wrong account');
          const text = isHexString(msg) ? safeUtf8(msg) : msg;
          if (!(await this.ok('personal_sign', origin, { message: text }))) return this.err(4001, 'rejected');
          return { result: await this.wallet.signMessage(isHexString(msg) ? getBytes(msg) : msg) };
        }
        case 'eth_signTypedData_v4': {
          const td = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
          const { EIP712Domain, ...types } = td.types;
          const flag = /permit|approval|setApprovalForAll/i.test(td.primaryType) ? 'APPROVAL-LIKE' : '';
          if (this.networkMode === 'testnet' && td.domain?.chainId && !this.chains[Number(td.domain.chainId)]) return this.err(4001, 'typed-data chain not allowed');
          if (!(await this.ok('signTypedData', origin, { primaryType: td.primaryType, domain: td.domain, flag }))) return this.err(4001, 'rejected');
          return { result: await this.wallet.signTypedData(td.domain, types, td.message) };
        }
        case 'eth_sendTransaction': case 'eth_signTransaction': {
          const tx = { ...params[0] }; delete tx.from;
          if (!this.chains[this.chainId]) return this.err(4901, 'chain not allowed');
          if (!(await this.ok(method, origin, { to: tx.to, value: tx.value, data: tx.data ? tx.data.slice(0, 10) + '…' : '0x', chainId: this.chainId }))) return this.err(4001, 'rejected');
          const prov = new JsonRpcProvider(this.chains[this.chainId], this.chainId, { staticNetwork: true });
          const w = this.wallet.connect(prov);
          const req = await w.populateTransaction({ ...tx, chainId: this.chainId });
          if (method === 'eth_signTransaction' || !this.broadcast) return { result: await w.signTransaction(req) };
          const sent = await w.sendTransaction(req); this.rec('broadcast', origin, { hash: sent.hash }); return { result: sent.hash };
        }
        case 'eth_sign': this.rec('blocked', origin, { method }); return this.err(4001, 'eth_sign blocked (blind signing)');
        default: { // read-only passthrough to the active chain's RPC
          const prov = new JsonRpcProvider(this.chains[this.chainId], this.chainId, { staticNetwork: true });
          return { result: await prov.send(method, params) };
        }
      }
    } catch (e) { this.rec('error', origin, { method, message: String(e.message || e).slice(0, 200) }); return this.err(-32603, String(e.message || e)); }
  }
  async ok(kind, origin, detail) { this.rec(kind, origin, detail); return this.approve ? !!(await this.approve(kind, origin, detail)) : true; }
}
function safeUtf8(h) { try { return toUtf8String(h); } catch { return h; } }
