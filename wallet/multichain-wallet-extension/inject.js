// Injected into the page (MAIN world) — the EIP-1193 provider dApps talk to.
// dwif.muse Wallet v0.3.6. Registered as a MAIN-world content script in manifest.json
// (no <script> tag, no web_accessible_resources, works under strict page CSP).
// Built with 🤍 by multi-ai-agent · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu · 🔬 zync · 🦞 claude.ai research © 2026
// Talks to content.js only via window.postMessage, channel DWIF_WALLET_BRIDGE.
// Never holds a seed or private key. Never signs locally — signing happens in
// background.js, only after the user approves in an approval window.
//
// OKX Wallet learnings (applied here since v0.3.0):
// - OKX injects `window.okxwallet` as the EVM provider itself, AND overrides
//   `window.ethereum` with the same provider, setting `isMetaMask: true` on it.
//   dApps that only look for MetaMask (including OpenSea's "MetaMask" button)
//   therefore detect OKX. We do the same for dwif.muse Wallet: our provider
//   is `window.dwifWallet` and `window.ethereum`, with `isMetaMask: true`
//   (a detection flag only — we are not MetaMask, and `isDwifWallet: true`
//   is the honest identifier). OKX also sets `isOKExWallet`/`isOkxWallet`.
// - OKX supports EIP-6963 multi-provider discovery: it announces itself with
//   info { name, icon, rdns: 'com.okex.wallet' } on `eip6963:announceProvider`
//   and answers `eip6963:requestProvider`. We announce with
//   rdns 'com.dwif.wallet', name 'dwif.muse Wallet', so EIP-6963 dApps
//   (wagmi, RainbowKit, OpenSea) can list us by name instead of guessing
//   from `window.ethereum` alone.
// - OKX's content script re-injects after every navigation, because SPA route
//   changes can stale the provider reference. Our content script runs at
//   document_start on every navigation; this script also re-announces on
//   `eip6963:requestProvider` and on `popstate`/`hashchange`.
// - OKX exposes chain-specific sub-providers under `window.okxwallet`
//   (`.ethereum`, `.solana`, `.bitcoin`, …). We expose `.ethereum` on
//   `window.dwifWallet` for the same shape; other chains are EVM-only here.
(function () {
  if (window.ethereum && window.ethereum.isDwifWallet) return;

  let requestId = 0;
  const pending = new Map();
  const listeners = {};

  function emit(event, data) {
    (listeners[event] || []).forEach((fn) => { try { fn(data); } catch (e) {} });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== 'DWIF_WALLET_BRIDGE_RESPONSE') return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok) entry.resolve(data.result);
    else {
      const err = new Error(data.error || 'Wallet request failed');
      err.code = typeof data.code === 'number' ? data.code : -32603; // EIP-1193 code (4001 rejected, 4100, 4200, 4902…)
      entry.reject(err);
    }
  });

  // Wallet events pushed by content.js (chainChanged / accountsChanged / connect).
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== 'DWIF_WALLET_EVENT') return;
    if (data.event === 'chainChanged' && typeof data.data === 'string') {
      provider.chainId = data.data;
      provider.networkVersion = String(parseInt(data.data, 16));
    } else if (data.event === 'accountsChanged' && Array.isArray(data.data)) {
      provider.selectedAddress = data.data[0] || null;
    }
    emit(data.event, data.data);
  });

  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      pending.set(id, { resolve, reject });
      window.postMessage({ channel: 'DWIF_WALLET_BRIDGE', id, method, params: params || [] }, '*');
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('Wallet request timed out (5 min).')); }
      }, 5 * 60 * 1000);
    });
  }

  const provider = {
    isDwifWallet: true,
    // OKX-style detection flag: dApps that check isMetaMask (OpenSea, etc.)
    // will treat this injected provider as a usable browser wallet.
    // isDwifWallet is the true identifier; isMetaMask is for compatibility.
    isMetaMask: true, // true only in "takeover" mode (default); see applyMode()
    isConnected: () => true,
    chainId: '0xaa36a7', // Sepolia testnet by default; background is source of truth
    networkVersion: '11155111',
    selectedAddress: null,
    request: async (args) => {
      if (!args || typeof args !== 'object' || typeof args.method !== 'string') {
        const err = new Error('Invalid request: expected { method, params }.'); err.code = -32600; throw err;
      }
      const method = args.method;
      const result = await request(method, args.params);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        provider.selectedAddress = (result && result[0]) || null;
      }
      if (method === 'eth_chainId' && typeof result === 'string') {
        provider.chainId = result;
        provider.networkVersion = String(parseInt(result, 16));
      }
      return result;
    },
    // Legacy dApp compatibility
    send: async (method, params) => {
      if (typeof method === 'string') return provider.request({ method, params });
      return provider.request({ method: method.method, params: method.params });
    },
    sendAsync: (payload, callback) => {
      provider.request({ method: payload.method, params: payload.params || [] })
        .then((result) => callback(null, { jsonrpc: '2.0', id: payload.id, result }))
        .catch((err) => callback(err, null));
    },
    on: (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); return provider; },
    removeListener: (event, fn) => {
      if (listeners[event]) listeners[event] = listeners[event].filter((f) => f !== fn);
      return provider;
    },
    addListener: (event, fn) => provider.on(event, fn),
    off: (event, fn) => provider.removeListener(event, fn),
    once: (event, fn) => {
      const wrapped = (d) => { provider.removeListener(event, wrapped); fn(d); };
      return provider.on(event, wrapped);
    },
    enable: () => provider.request({ method: 'eth_requestAccounts' }),
    removeAllListeners: (event) => {
      if (event) delete listeners[event]; else for (const k in listeners) delete listeners[k];
      return provider;
    },
    _emit: emit
  };
  provider.ethereum = provider;

  // EIP-6963 provider discovery (like OKX: rdns com.okex.wallet)
  const EIP6963_INFO = {
    uuid: 'dwif-muse-wallet-v0.3.6',
    name: 'dwif.muse Wallet',
    icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="%237c3aed"/><text x="50" y="62" font-size="48" text-anchor="middle" fill="white" font-family="sans-serif">d</text></svg>',
    rdns: 'com.dwif.wallet'
  };
  function announceProvider() {
    try {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: EIP6963_INFO, provider } }));
    } catch (e) {}
  }
  window.addEventListener('eip6963:requestProvider', announceProvider);
  // Re-announce on SPA route changes, like OKX re-injecting after navigation.
  window.addEventListener('popstate', announceProvider);
  window.addEventListener('hashchange', announceProvider);

  // ---- window.ethereum handling: compatibility modes (v0.3.5) ---------------------------------
  // takeover (default, OKX-style): window.ethereum = this provider, isMetaMask: true, the previous
  //   provider stays reachable through .providers.
  // coexist: this provider only takes window.ethereum if nobody else did; isMetaMask is false;
  //   a previous provider is left in place and this one is added to its .providers list.
  // eip6963: window.ethereum is never touched; dApps find the wallet via EIP-6963 only.
  // The default (takeover) is installed synchronously so dApps that read window.ethereum at load
  // keep working; the saved mode arrives from content.js a moment later and re-applies. Switching
  // to a different mode in the popup applies live; reload open dApp tabs to be sure.
  const prior = (window.ethereum && !window.ethereum.isDwifWallet) ? window.ethereum : null;
  let addedToPrior = false;
  function listIn(p) { return Array.isArray(p && p.providers) ? p.providers : null; }
  function leavePrior() {
    if (prior && addedToPrior) {
      const l = listIn(prior); if (l) { const i = l.indexOf(provider); if (i >= 0) l.splice(i, 1); }
      addedToPrior = false;
    }
  }
  function applyMode(mode) {
    if (mode !== 'takeover' && mode !== 'coexist' && mode !== 'eip6963') return;
    provider.isMetaMask = (mode === 'takeover');
    if (mode === 'takeover') {
      if (prior) {
        const l = listIn(prior) || (prior.providers = [prior]);
        if (!l.includes(provider)) { l.push(provider); addedToPrior = true; }
        provider.providers = [prior, provider];
      } else {
        provider.providers = [provider];
      }
      window.ethereum = provider;
    } else if (mode === 'coexist') {
      if (prior) {
        const l = listIn(prior) || (prior.providers = [prior]);
        if (!l.includes(provider)) { l.push(provider); addedToPrior = true; }
        window.ethereum = prior;
      } else {
        provider.providers = [provider];
        window.ethereum = provider;
      }
    } else { // eip6963
      leavePrior();
      if (prior) window.ethereum = prior;
      else if (window.ethereum === provider) { try { delete window.ethereum; } catch (e) { window.ethereum = undefined; } }
    }
    currentMode = mode;
  }
  let currentMode = null;
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (data && data.channel === 'DWIF_WALLET_CONFIG' && data.mode !== currentMode) applyMode(data.mode);
  });
  applyMode('takeover');
  window.dwifWallet = provider;
  window.dwifwallet = provider;
  window.dispatchEvent(new Event('ethereum#initialized'));
  announceProvider();
  // Sync chainId from background on load (MetaMask/OKX/Bitget/Trust all
  // report the live chain, not a hardcoded default). If the wallet is
  // locked this just fails silently and the default stays.
  request('eth_chainId', []).then((cid) => {
    if (typeof cid === 'string') { provider.chainId = cid; provider.networkVersion = String(parseInt(cid, 16)); }
  }).catch(() => {});
})();
