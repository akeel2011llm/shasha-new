// Runs only on Shasha app pages. Asks the service worker for a freshly captured
// image and hands it to the page as a preview (the page never auto-saves it).
(function () {
  let acked = false;
  let delivering = false;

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
      if (!payload || typeof payload.dataUrl !== 'string' || !payload.dataUrl.startsWith('data:image/png;base64,')) return;
      window.postMessage({
        source: 'shasha-extension',
        type: 'shasha-capture-import',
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
      acked = true;
      chrome.runtime.sendMessage({ target: 'background', type: 'shasha-import-ack' }).catch(() => {});
    } else if (data.type === 'shasha-set-scroll-mode') {
      const mode = data.mode === 'manual' ? 'manual' : 'auto';
      chrome.runtime.sendMessage({ target: 'background', type: 'shasha-set-scroll-mode', mode }).catch(() => {});
    }
  });

  void publishShortcuts();
  void deliver();
  window.setTimeout(() => void deliver(), 800);
  window.setTimeout(() => void deliver(), 2400);
  window.setTimeout(() => void publishShortcuts(), 1500);
})();
