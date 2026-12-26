// Injected only on sites the user explicitly enables. This cannot read the
// Windows clipboard: it observes selected text on trusted Copy/Cut events in
// accessible pages. Password inputs and synthetic events are ignored.
(() => {
  if (globalThis.__shashaSiteCopyInstalled) return;
  globalThis.__shashaSiteCopyInstalled = true;
  const allowedInputTypes = new Set(['text', 'search', 'url', 'email', 'tel']);
  function onCopy(event) {
    if (!event.isTrusted || document.activeElement?.closest?.('input[type="password"]')) return;
    const active = document.activeElement;
    let text = '';
    if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
      if (active instanceof HTMLInputElement && !allowedInputTypes.has(active.type)) return;
      const start = active.selectionStart, end = active.selectionEnd;
      if (start == null || end == null || start >= end) return;
      text = active.value.slice(start, end);
    } else {
      text = window.getSelection()?.toString() ?? '';
    }
    if (!text || new TextEncoder().encode(text).length > 65_536) return;
    void chrome.runtime.sendMessage({ target: 'background', type: 'shasha-site-copy', text }).catch(() => {});
  }
  document.addEventListener('copy', onCopy, true);
  document.addEventListener('cut', onCopy, true);
})();
