// Popup UI for dwif.muse Wallet v0.3.6 — testnet-first, mainnet opt-in.
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
// Never logs or stores a seed phrase / private key. All crypto work is in background.js.
// Default network is Sepolia testnet. Mainnet chains are listed below, but
// selecting one shows a MAINNET — REAL VALUE warning and needs a confirm.
// v0.3.4: the chain table lives only in background.js; the popup asks for it (get_networks).
// v0.3.5: custom networks (added by a site through wallet_addEthereumChain + approval) are listed, always real-value, removable here.
let NETWORKS = [];
const EXPECTED_EVM = '0xE3da2F9545d560873646E6C5CbD9f2cb9a5863D1';

function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: 'no response' })));
}
function el(id) { return document.getElementById(id); }
function showMsg(text, isErr) {
  const m = el('import-message');
  m.textContent = text;
  m.className = isErr ? 'bad' : 'ok';
}

async function refresh() {
  const status = await send({ type: 'get_status' });
  const has = !!status.hasWallet;
  const unlocked = !!status.unlocked;
  el('wallet-status').textContent = !has
    ? 'No wallet imported yet.'
    : unlocked
      ? 'Wallet imported and unlocked. Address: ' + (status.address || '')
      : 'Wallet imported, locked. Unlock to sign.';
  el('import-form').hidden = has;
  el('unlock-form').hidden = !has || unlocked;
  el('lock-btn').hidden = !has || !unlocked;
  el('forget-btn').hidden = !has;
  const shownAddress = status.address || status.storedAddress;
  if (shownAddress && shownAddress.toLowerCase() !== EXPECTED_EVM.toLowerCase()) {
    showMsg('Note: the active address differs from the reference dwif EVM address' + ((status.accountIndex || status.hasPassphrase) ? ' (expected: ' + (status.accountIndex ? 'account #' + status.accountIndex : '') + (status.accountIndex && status.hasPassphrase ? ', ' : '') + (status.hasPassphrase ? 'passphrase wallet' : '') + ').' : '. Check the seed you typed.'), true);
  }
  el('connected-address').textContent = 'Wallet EVM address: ' + (shownAddress || '—') + (has ? '  (account #' + (status.accountIndex || 0) + (status.hasPassphrase ? ', passphrase' : '') + ')' : '');
  const accSec = el('accounts-section'); accSec.hidden = !(has && unlocked);
  if (has && unlocked) {
    const ar = await send({ type: 'get_accounts' });
    const asel = el('account-select');
    if (ar.ok && document.activeElement !== asel) {
      asel.textContent = '';
      for (const a of ar.accounts) { const o = document.createElement('option'); o.value = String(a.index); o.textContent = '#' + a.index + '  ' + a.address; asel.appendChild(o); }
      if (ar.active >= ar.accounts.length) { const o = document.createElement('option'); o.value = String(ar.active); o.textContent = '#' + ar.active + '  ' + (status.address || ''); asel.appendChild(o); }
      asel.value = String(ar.active);
    }
  }

  const nr = await send({ type: 'get_networks' });
  const nextNets = (nr && nr.networks) || [];
  const sig = (l) => l.map((n) => n.chainId + ':' + n.name).join('|');
  const rebuild = sig(nextNets) !== sig(NETWORKS);
  NETWORKS = nextNets;
  const sel = el('network-select');
  if ((rebuild || !sel.options.length) && NETWORKS.length) {
    sel.textContent = '';
    const testGroup = document.createElement('optgroup');
    testGroup.label = 'Testnets (default — Sepolia)';
    const mainGroup = document.createElement('optgroup');
    mainGroup.label = 'Mainnets — REAL VALUE, opt-in only';
    const customGroup = document.createElement('optgroup');
    customGroup.label = 'Custom networks — treated as REAL VALUE';
    for (const n of NETWORKS) {
      const o = document.createElement('option');
      o.value = String(n.chainId);
      o.textContent = (n.isCustom ? 'CUSTOM — ' : n.isMainnet ? 'MAINNET — ' : '') + n.name + ' (' + n.chainId + ') — ' + n.symbol;
      (n.isCustom ? customGroup : n.isMainnet ? mainGroup : testGroup).appendChild(o);
    }
    sel.appendChild(testGroup);
    sel.appendChild(mainGroup);
    if (customGroup.children.length) sel.appendChild(customGroup);
  }
  const customs = NETWORKS.filter((n) => n.isCustom);
  el('custom-section').hidden = !customs.length;
  const cl = el('custom-list'); cl.textContent = '';
  for (const n of customs) {
    const row = document.createElement('div'); row.className = 'site-row';
    const label = document.createElement('span'); label.textContent = n.name + ' (' + n.chainId + ', ' + n.symbol + ')\n' + n.rpc + (n.origin ? '\nadded via ' + n.origin : '');
    label.style.whiteSpace = 'pre-wrap';
    const btn = document.createElement('button'); btn.className = 'secondary'; btn.textContent = 'Remove';
    btn.addEventListener('click', async () => {
      if (!confirm('Remove the custom network ' + n.name + ' (' + n.chainId + ')? Sites must ask again (and you must approve) to add it back.')) return;
      const r = await send({ type: 'remove_custom_network', chainId: n.chainId });
      el('custom-note').textContent = r.ok ? 'Removed ' + n.name + '.' : 'Could not remove: ' + (r.error || 'error');
      refresh();
    });
    row.appendChild(label); row.appendChild(btn); cl.appendChild(row);
  }
  if (document.activeElement !== sel) sel.value = String(status.chainId || 11155111); // don't fight an open dropdown
  const cm = el('compat-select');
  if (cm && document.activeElement !== cm && status.compatMode) cm.value = status.compatMode;
  const current = NETWORKS.find((n) => n.chainId === (status.chainId || 11155111));
  const warnEl = el('mainnet-warning');
  if (warnEl) warnEl.hidden = !(current && current.isMainnet);
  if (shownAddress) {
    const bal = await send({ type: 'get_balance', address: shownAddress });
    el('balance').textContent = bal.ok
      ? 'Balance: ' + bal.balance + ' ' + (NETWORKS.find((n) => n.chainId === (status.chainId || 11155111)) || {}).symbol
      : 'Balance: unavailable (' + (bal.error || 'error') + ')';
  } else {
    el('balance').textContent = 'Balance: — (import a wallet first)';
  }

  const perms = await send({ type: 'get_permissions' });
  const sites = el('sites-list');
  sites.textContent = '';
  if (perms.origins && perms.origins.length) {
    for (const origin of perms.origins) {
      const row = document.createElement('div'); row.className = 'site-row';
      const label = document.createElement('span'); label.textContent = origin;
      const btn = document.createElement('button'); btn.className = 'secondary'; btn.textContent = 'Disconnect';
      btn.addEventListener('click', async () => { await send({ type: 'revoke_permission', origin }); refresh(); });
      row.appendChild(label); row.appendChild(btn); sites.appendChild(row);
    }
  } else { sites.textContent = 'No sites connected.'; }

  const log = await send({ type: 'get_bridge_log' });
  el('bridge-log').textContent = (log.entries && log.entries.length)
    ? log.entries.map((e) => e.time + '  ' + e.origin + '  ' + e.method + '  → ' + e.result).join('\n')
    : 'No requests yet.';
}

el('import-btn').addEventListener('click', async () => {
  const seed = el('seed-input').value.trim();
  const password = el('password-input').value;
  const words = seed ? seed.split(/\s+/).length : 0;
  if (![12, 15, 18, 21, 24].includes(words)) { showMsg('Enter a 12, 15, 18, 21 or 24 word seed phrase.', true); return; }
  if (!password || password.length < 8) { showMsg('Choose a password of at least 8 characters.', true); return; }
  if (password !== el('password-confirm').value) { showMsg('The two passwords do not match.', true); return; }
  showMsg('Importing…');
  const passphrase = el('passphrase-input').value;
  const r = await send({ type: 'import_wallet', seed, password, passphrase });
  // Clear the seed field immediately, whatever happened.
  el('seed-input').value = '';
  el('password-input').value = '';
  el('password-confirm').value = '';
  el('passphrase-input').value = '';
  if (r.ok) { showMsg('Imported. EVM address: ' + r.address); } else { showMsg('Import failed: ' + (r.error || 'unknown'), true); }
  refresh();
});

el('unlock-btn').addEventListener('click', async () => {
  const password = el('unlock-password').value;
  const r = await send({ type: 'unlock_wallet', password });
  el('unlock-password').value = '';
  if (r.ok) { showMsg('Unlocked.'); } else { showMsg('Unlock failed: ' + (r.error || 'wrong password?'), true); }
  refresh();
});

el('lock-btn').addEventListener('click', async () => { await send({ type: 'lock_wallet' }); showMsg('Locked.'); refresh(); });
el('forget-btn').addEventListener('click', async () => {
  if (!confirm('Forget this wallet in this browser? The encrypted seed will be deleted. Keep your backup safe.')) return;
  await send({ type: 'forget_wallet' });
  showMsg('Wallet forgotten in this browser.');
  refresh();
});

el('network-select').addEventListener('change', async (e) => {
  const target = NETWORKS.find((n) => n.chainId === Number(e.target.value));
  if (target && target.isMainnet) {
    const ok = confirm((target.isCustom ? 'CUSTOM NETWORK — treated as REAL VALUE.\n\nThis wallet cannot verify what this network is. RPC: ' + target.rpc + '\n\n' : 'MAINNET — REAL VALUE.\n\n') + 'You are switching to ' + target.name + ' (' + target.chainId + ', gas in ' + target.symbol + ').\nSigns and sends on this chain spend real funds.\n\nFLOP work stays TESTNET ONLY. The FLOP seed was pasted in chat once — do not fund mainnet addresses from it with large real value; use a fresh offline seed for real funds.\n\nSwitch to mainnet for this task?');
    if (!ok) { refresh(); return; }
  }
  await send({ type: 'set_chain', chainId: Number(e.target.value) });
  refresh();
});

async function switchAccount(index) {
  const r = await send({ type: 'set_account', index });
  el('account-note').textContent = r.ok ? 'Active account: #' + r.index + ' ' + r.address : 'Could not switch: ' + (r.error || 'error');
  refresh();
}
el('account-select').addEventListener('change', (e) => switchAccount(Number(e.target.value)));
el('account-go').addEventListener('click', () => {
  const v = el('account-index').value.trim();
  if (!/^\d+$/.test(v)) { el('account-note').textContent = 'Enter a whole number, 0 or higher.'; return; }
  switchAccount(Number(v));
});

el('compat-select').addEventListener('change', async (e) => {
  const r = await send({ type: 'set_compat', mode: e.target.value });
  el('compat-note').textContent = r.ok ? 'Saved. Reload open dApp tabs for the change to apply everywhere.' : 'Could not save: ' + (r.error || 'error');
  refresh();
});

refresh();
setInterval(refresh, 15000);
