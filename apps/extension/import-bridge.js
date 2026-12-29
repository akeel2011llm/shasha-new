// Runs only on Shasha app pages. No credentials enter the extension; the app
// performs the approved-session save and acknowledges only after success.
(function () {
  let acked = false;
  let delivering = false;

  function askApp(type, payload, responseType, sendResponse) {
    const nonce = crypto.randomUUID();
    const listener = event => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (data?.source !== 'shasha-app' || data.type !== responseType || data.nonce !== nonce) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', listener);
      sendResponse(data);
    };
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', listener);
      sendResponse({ ok: false });
    }, 10000);
    window.addEventListener('message', listener);
    window.postMessage({ source: 'shasha-extension', type, nonce, ...payload }, window.location.origin);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'bridge') return;
    if (message.type === 'shasha-clipboard-account-request') {
      askApp('shasha-clipboard-account-request', {}, 'shasha-clipboard-account-response', sendResponse);
      return true;
    }
    if (message.type === 'shasha-clipboard-text' && typeof message.text === 'string'
      && typeof message.ownerId === 'string' && typeof message.itemId === 'string') {
      askApp('shasha-clipboard-text', { text: message.text, ownerId: message.ownerId, itemId: message.itemId }, 'shasha-clipboard-result', sendResponse);
      return true;
    }
  });

  async function publishShortcuts() {
    try {
      const response = await chrome.runtime.sendMessage({ target: 'background', type: 'shasha-extension-shortcuts' });
      const shortcuts = response && response.shortcuts;
      if (shortcuts && typeof shortcuts === 'object') {
        window.postMessage({ source: 'shasha-extension', type: 'shasha-extension-shortcuts', shortcuts }, window.location.origin);
      }
    } catch {
      // Older extension builds or a reloaded worker may not expose shortcuts.
    }
  }

  async function deliver() {
    if (acked || delivering) return;
    delivering = true;
    try {
      const response = await chrome.runtime.sendMessage({ target: 'background', type: 'shasha-import-ready' });
      const payload = response && response.import;
      if (!payload || typeof payload.id !== 'string' || typeof payload.dataUrl !== 'string' || !payload.dataUrl.startsWith('data:image/png;base64,')) return;
      window.postMessage({
        source: 'shasha-extension',
        type: 'shasha-capture-import',
        id: payload.id,
        at: Number(payload.at) || 0,
        dataUrl: payload.dataUrl,
        filename: typeof payload.filename === 'string' ? payload.filename : 'shasha-capture.png',
        width: Number(payload.width) || 0,
        height: Number(payload.height) || 0,
        mode: payload.mode === 'landscape' ? 'landscape' : 'portrait',
      }, window.location.origin);
    } catch {
      // The extension was reloaded or the worker is unavailable.
    } finally {
      delivering = false;
    }
  }

  // The page may still be booting (or signing in) when the tab opens, so it
  // asks for the pending capture once its listener is mounted. The worker keeps
  // the capture until the page acknowledges that it stored the preview blob.
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== 'shasha-app') return;
    if (data.type === 'shasha-ready') {
      void publishShortcuts();
      void deliver();
      try {
        const mode = window.localStorage.getItem('shasha-extension-scroll-mode');
        if (mode === 'manual' || mode === 'auto') {
          chrome.runtime.sendMessage({ target: 'background', type: 'shasha-set-scroll-mode', mode }).catch(() => {});
        }
      } catch { /* ignore */ }
    } else if (data.type === 'shasha-import-ack') {
      chrome.runtime.sendMessage({ target: 'background', type: 'shasha-import-ack', id: data.id })
        .then(response => { if (response?.ok) acked = true; }).catch(() => {});
    } else if (data.type === 'shasha-set-scroll-mode') {
      const mode = data.mode === 'manual' ? 'manual' : 'auto';
      chrome.runtime.sendMessage({ target: 'background', type: 'shasha-set-scroll-mode', mode }).catch(() => {});
    } else if (data.type === 'shasha-open-shortcuts') {
      chrome.runtime.sendMessage({ target: 'background', type: 'shasha-open-shortcuts' }).catch(() => {});
    }
  });

  void publishShortcuts();
  void deliver();
  window.setTimeout(() => void deliver(), 800);
  window.setTimeout(() => void deliver(), 2400);
  window.setTimeout(() => void publishShortcuts(), 1500);
})();
