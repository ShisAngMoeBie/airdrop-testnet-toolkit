// Approval window — dwif.muse Wallet v0.3.6. Shows the exact pending request and
// sends Approve/Reject to background.js. Never handles a seed or private key.
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
const id = new URLSearchParams(location.search).get('id');
function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r || { ok: false }); }));
}
function line(parent, label, value, strong) {
  const row = document.createElement('div');
  const b = document.createElement('b'); b.textContent = label + ': ';
  row.appendChild(b);
  const span = document.createElement(strong ? 'b' : 'span'); span.textContent = value;
  row.appendChild(span);
  parent.appendChild(row);
}
async function init() {
  const approveBtn = document.getElementById('approve-btn');
  approveBtn.disabled = true; // enabled only once the exact request is on screen
  const r = await send({ type: 'get_pending', id });
  const req = r.request;
  if (!req) {
    document.getElementById('summary').textContent = 'Request not found or already answered. You can close this window.';
    return;
  }
  const kindLabel = { connect: 'Connect wallet', sign: 'Sign a message', sign_typed: 'Sign typed data', send: 'Send a transaction', send_raw: 'Broadcast a signed transaction', switch_chain: 'Switch network', add_chain: 'Add a custom network' }[req.kind] || req.kind;
  const banner = document.getElementById('mainnet-banner');
  if (banner) {
    banner.hidden = !req.isMainnet;
    if (req.isCustom) { // custom network: the wallet cannot tell whether it is a testnet
      banner.textContent = '';
      const b = document.createElement('b'); b.textContent = 'CUSTOM NETWORK — REAL VALUE ASSUMED. ';
      banner.appendChild(b);
      banner.appendChild(document.createTextNode('This wallet cannot verify this network or its RPC. Names and symbols come from the site and can be misleading. Approve only if you trust both the site and the RPC address below.'));
    }
  }
  const chainText = (req.chainName ? req.chainName + ' (' + req.chainId + ')' : String(req.chainId || '')) + (req.siteNamed ? ' — name chosen by the site' : '');
  const summary = document.getElementById('summary');
  summary.textContent = '';
  line(summary, kindLabel, req.isCustom ? 'CUSTOM NETWORK — REAL VALUE ASSUMED' : req.isMainnet ? 'MAINNET — REAL VALUE' : 'testnet', true);
  line(summary, 'Site', req.origin || 'unknown');
  line(summary, 'Method', req.method || '');
  line(summary, 'Chain', chainText);
  line(summary, 'Wallet', req.address || '');
  document.getElementById('detail').textContent = req.detail || '(no details)';
  approveBtn.disabled = false;
}
async function answer(approved) {
  document.getElementById('approve-btn').disabled = true;
  document.getElementById('reject-btn').disabled = true;
  await send({ type: 'approval_response', id, approved });
  window.close();
}
document.getElementById('approve-btn').addEventListener('click', () => answer(true));
document.getElementById('reject-btn').addEventListener('click', () => answer(false));
init();
