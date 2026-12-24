import { ALLOWED_ORIGINS, DEFAULT_APP_URL, normalizeAppUrl } from './src/config.js';

const statusBox = document.getElementById('status');
const visibleButton = document.getElementById('capture-visible');
const areaButton = document.getElementById('capture-area');
const portraitButton = document.getElementById('capture-portrait');
const landscapeButton = document.getElementById('capture-landscape');
const urlInput = document.getElementById('app-url');
const saveButton = document.getElementById('save-url');
const urlHint = document.getElementById('url-hint');
const scrollModeInput = document.getElementById('scroll-mode');
const buttons = [visibleButton, areaButton, portraitButton, landscapeButton];

function showStatus(next) {
  const state = next && next.state ? next.state : 'idle';
  const message = next && next.message ? next.message : 'Ready. Choose a capture mode. Nothing is saved until you save it in Shasha.';
  statusBox.textContent = message;
  statusBox.dataset.state = state;
  const busy = state === 'working';
  for (const button of buttons) button.disabled = busy;
}

visibleButton.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ target: 'background', type: 'shasha-start-capture', mode: 'visible' });
});
areaButton.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ target: 'background', type: 'shasha-start-capture', mode: 'area' });
});
portraitButton.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ target: 'background', type: 'shasha-start-capture', mode: 'portrait' });
});
landscapeButton.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ target: 'background', type: 'shasha-start-capture', mode: 'landscape' });
});

chrome.runtime.onMessage.addListener(message => {
  if (message && message.target === 'popup' && message.type === 'shasha-status') showStatus(message.status);
});

async function load() {
  const [state, stored] = await Promise.all([
    chrome.runtime.sendMessage({ target: 'background', type: 'shasha-get-status' }),
    chrome.storage.local.get(['appUrl', 'scrollMode']),
  ]);
  if (state && state.status) showStatus(state.status);
  urlInput.value = normalizeAppUrl(stored.appUrl) || DEFAULT_APP_URL;
  scrollModeInput.value = stored.scrollMode === 'manual' ? 'manual' : 'auto';
  urlHint.textContent = `Allowed: ${ALLOWED_ORIGINS.join(', ')}`;
}

scrollModeInput.addEventListener('change', async () => {
  const scrollMode = scrollModeInput.value === 'manual' ? 'manual' : 'auto';
  await chrome.storage.local.set({ scrollMode });
});

saveButton.addEventListener('click', async () => {
  const normalized = normalizeAppUrl(urlInput.value);
  if (!normalized) {
    urlHint.dataset.error = 'true';
    urlHint.textContent = `Use one of: ${ALLOWED_ORIGINS.join(', ')}`;
    return;
  }
  await chrome.storage.local.set({ appUrl: normalized });
  urlInput.value = normalized;
  urlHint.dataset.error = 'false';
  urlHint.textContent = `Saved. Captures will open ${normalized}`;
});

void load();
