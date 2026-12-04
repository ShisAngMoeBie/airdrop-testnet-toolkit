// Content script (ISOLATED world) — the dApp bridge, dwif.muse Wallet v0.3.6.
// Forwards window.postMessage requests from inject.js (MAIN world, registered
// in manifest.json) to background.js via chrome.runtime messaging, and returns
// the response. It never sees a seed or private key and never approves anything.
// It also turns wallet state changes (chain switch, connect/revoke, lock/unlock)
// into EIP-1193 events (chainChanged / accountsChanged) for the page.
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
(function () {
  const TARGET = (location.origin && location.origin !== 'null') ? location.origin : '*';

  function ask(method, params) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'provider_request', method, params: params || [] }, (res) => {
          void chrome.runtime.lastError; // swallow "receiving end does not exist"
          resolve(res || { ok: false });
        });
      } catch (e) { resolve({ ok: false }); }
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== 'DWIF_WALLET_BRIDGE' || typeof data.method !== 'string') return;
    chrome.runtime.sendMessage(
      { type: 'provider_request', method: data.method, params: data.params === undefined ? [] : data.params },
      (response) => {
        const lastErr = chrome.runtime.lastError;
        const res = response || { ok: false, error: lastErr ? lastErr.message : 'No response from wallet background.' };
        window.postMessage({
          channel: 'DWIF_WALLET_BRIDGE_RESPONSE',
          id: data.id,
          ok: !!res.ok,
          result: res.result,
          error: res.error,
          code: res.code
        }, TARGET);
      }
    );
  });

  // ---- wallet events -> page ----
  let lastChain = null;
  let lastAccounts = null;
  function emit(event, data) { window.postMessage({ channel: 'DWIF_WALLET_EVENT', event, data }, TARGET); }
  async function sync(initial) {
    const c = await ask('eth_chainId');
    const a = await ask('eth_accounts');
    if (c.ok && typeof c.result === 'string') {
      if (lastChain !== null && c.result !== lastChain) emit('chainChanged', c.result);
      if (initial) emit('connect', { chainId: c.result });
      lastChain = c.result;
    }
    if (a.ok && Array.isArray(a.result)) {
      const key = JSON.stringify(a.result);
      if (lastAccounts !== null && key !== lastAccounts) emit('accountsChanged', a.result);
      lastAccounts = key;
    }
  }
  // v0.3.5: compatibility mode (takeover / coexist / eip6963) chosen in the popup; inject.js applies it.
  function pushMode(mode) { window.postMessage({ channel: 'DWIF_WALLET_CONFIG', mode }, TARGET); }
  function loadMode() {
    try {
      chrome.storage.local.get('dwif_compat_mode', (r) => {
        void chrome.runtime.lastError;
        const m = r && r.dwif_compat_mode;
        if (m === 'takeover' || m === 'coexist' || m === 'eip6963') pushMode(m);
      });
    } catch (e) {}
  }
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.dwif_chain_id || changes.dwif_permissions || changes.dwif_state_tick) sync(false);
      if (changes.dwif_compat_mode) loadMode();
    });
  } catch (e) {}
  loadMode();
  sync(true);
})();
