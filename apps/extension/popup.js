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
const shortcutFields = [...document.querySelectorAll('[data-command]')];
const arabic = (chrome.i18n?.getUILanguage?.() || navigator.language).toLowerCase().startsWith('ar');
const tr = (english, translated) => arabic ? translated : english;
document.getElementById('extension-version').textContent = ` · v${chrome.runtime.getManifest().version}`;
if (arabic) {
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
  document.getElementById('popup-title').textContent = 'التقاط الصفحات';
  document.querySelector('.popup__intro').textContent = 'التقط صفحة واحفظها تلقائياً في حساب شاشة المعتمد. عند فشل الحفظ تبقى معاينة غير محفوظة لإعادة المحاولة.';
  [visibleButton, areaButton, portraitButton, landscapeButton].forEach((button, index) => {
    button.lastChild.textContent = [' التقاط المنطقة الظاهرة', ' تحديد منطقة في التبويب', ' التقاط الصفحة كاملة (طويلة)', ' التقاط الصفحة كاملة (عريضة)'][index];
  });
  statusBox.textContent = 'جاهز. اختر وضع الالتقاط. يتطلب الحفظ التلقائي حساباً معتمداً مسجلاً دخوله.';
  document.querySelectorAll('.popup__tips li').forEach((item, index) => {
    item.textContent = [
      'المنطقة الظاهرة: يلتقط ما يظهر في التبويب الآن.',
      'تحديد منطقة: اسحب مستطيلاً داخل التبويب.',
      'الصفحة كاملة: يمرر التبويب ويجمع الصور (أبقِ التبويب ظاهراً).',
      'الحد الأقصى 30 إطاراً و32 ميغابكسل و5 ميغابايت؛ تُصغّر النتائج الأكبر.',
    ][index];
  });
  document.querySelector('.popup__settings summary').textContent = 'الإعدادات';
  document.querySelector('label[for="scroll-mode"]').textContent = 'وضع تمرير الصفحة';
  document.querySelectorAll('#scroll-mode option').forEach((option, index) => {
    option.textContent = ['تمرير تلقائي', 'تمرير يدوي'][index];
  });
  document.querySelector('label[for="app-url"]').textContent = 'عنوان شاشة';
  saveButton.textContent = 'حفظ';
  document.getElementById('shortcuts-title').textContent = 'اختصارات الالتقاط';
  document.querySelectorAll('#shortcut-list li span').forEach((item, index) => {
    item.textContent = ['المنطقة الظاهرة', 'تحديد منطقة', 'صفحة كاملة (طويلة)', 'صفحة كاملة (عريضة)'][index];
  });
  document.getElementById('change-shortcuts').textContent = 'تغيير الاختصارات في Chrome/Edge';
  document.querySelector('.popup__shortcuts .popup__hint').textContent = 'المتصفح وحده يعيّن اختصارات الإضافة. لا يعمل الاختصار غير المعيّن.';
  document.getElementById('clipboard-title').textContent = 'التقاط نص الصفحة اختيارياً';
  document.getElementById('clipboard-status').textContent = 'متوقف افتراضياً. بعد موافقتك، يحفظ النص العادي المحدد عند النسخ أو القص من هذا الموقع بوجود تبويب شاشة لحساب معتمد. لا يراقب التطبيقات الأخرى أو الصفحات المحظورة أو التغييرات البرمجية أو الأسرار بشكل موثوق. يمكنك الإيقاف أو التعطيل في أي وقت.';
}
const copySite = document.getElementById('clipboard-site');
const copyToggle = document.getElementById('clipboard-site-toggle');
const copyPause = document.getElementById('clipboard-pause');
const copyStatus = document.getElementById('clipboard-status');
let activeSite = null;
let activeTabId = null;
let copyEnabled = false;
let copyPaused = true;

function updateCopyControls() {
  copyToggle.disabled = !activeSite;
  copyToggle.textContent = copyEnabled ? tr('Disable for this site', 'تعطيل لهذا الموقع') : tr('Enable for this site', 'تفعيل لهذا الموقع');
  copyPause.disabled = !copyEnabled;
  copyPause.textContent = copyPaused ? tr('Resume', 'استئناف') : tr('Pause', 'إيقاف مؤقت');
}

async function loadCopySite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const parsed = new URL(tab?.url);
    if (tab?.id && ['http:', 'https:'].includes(parsed.protocol) && !ALLOWED_ORIGINS.includes(parsed.origin)) {
      activeSite = parsed.origin;
      activeTabId = tab.id;
    }
  } catch { /* Internal and restricted pages cannot be monitored. */ }
  copySite.textContent = activeSite ? `${tr('This site', 'هذا الموقع')}: ${activeSite}` : tr('This page is restricted or is the Shasha app.', 'هذه صفحة محظورة أو صفحة تطبيق شاشة.');
  const stored = await chrome.storage.local.get(['clipboardSites', 'clipboardPaused']);
  copyEnabled = !!activeSite && Array.isArray(stored.clipboardSites) && stored.clipboardSites.includes(activeSite)
    && await chrome.permissions.contains({ origins: [`${activeSite}/*`] });
  copyPaused = stored.clipboardPaused !== false;
  updateCopyControls();
}

copyToggle.addEventListener('click', async () => {
  if (!activeSite) return;
  copyToggle.disabled = true;
  try {
    const enabled = !copyEnabled;
    if (enabled && !await chrome.permissions.request({ origins: [`${activeSite}/*`] })) {
      copyStatus.textContent = tr('Permission denied. Nothing will be monitored.', 'رُفض الإذن. لن يُراقب أي نص.');
      return;
    }
    const result = await chrome.runtime.sendMessage({ target: 'background', type: 'shasha-copy-config', origin: activeSite, enabled });
    if (!result?.ok) {
      copyStatus.textContent = tr(result?.reason || 'Could not change site consent. Reload Shasha and try again.', 'تعذّر تغيير الموافقة للموقع. افتح شاشة بحساب معتمد وحاول مجدداً.');
      if (enabled) await chrome.permissions.remove({ origins: [`${activeSite}/*`] });
      return;
    }
    copyEnabled = enabled;
    copyPaused = (await chrome.storage.local.get('clipboardPaused')).clipboardPaused !== false;
    let needsReload = false;
    if (enabled && activeTabId) {
      try { await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ['site-copy.js'] }); }
      catch { needsReload = true; }
    }
    copyStatus.textContent = needsReload ? tr('Enabled. Reload this page to begin monitoring selected text.', 'تم التفعيل. أعد تحميل الصفحة لبدء مراقبة النص المحدد.') : enabled
      ? tr('Selected text from Copy/Cut on this site will save only to your linked approved Shasha account. Keep a Shasha tab open.', 'يُحفظ النص المحدد عند النسخ أو القص في حساب شاشة المعتمد المرتبط فقط. أبقِ تبويب شاشة مفتوحاً.')
      : tr('Disabled for this site. Nothing from this site will be sent.', 'تم التعطيل لهذا الموقع. لن يُرسل منه أي نص.');
  } catch { copyStatus.textContent = tr('Could not change site consent.', 'تعذّر تغيير الموافقة للموقع.'); }
  finally { updateCopyControls(); }
});

copyPause.addEventListener('click', async () => {
  const result = await chrome.runtime.sendMessage({ target: 'background', type: 'shasha-copy-pause', paused: !copyPaused });
  if (!result?.ok) { copyStatus.textContent = tr('Could not change monitoring state.', 'تعذّر تغيير حالة المراقبة.'); return; }
  copyPaused = !copyPaused;
  copyStatus.textContent = copyPaused ? tr('Paused. No selected text is sent.', 'تم الإيقاف مؤقتاً. لن يُرسل النص المحدد.') : tr('Monitoring resumed for enabled sites.', 'استؤنفت المراقبة للمواقع المفعّلة.');
  updateCopyControls();
});

function showStatus(next) {
  const state = next && next.state ? next.state : 'idle';
  const message = next && next.message ? next.message : tr('Ready. Choose a capture mode. A signed-in approved account is required to auto-save.', 'جاهز. اختر وضع الالتقاط. يتطلب الحفظ التلقائي حساباً معتمداً مسجلاً دخوله.');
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
  const [state, stored, commands] = await Promise.all([
    chrome.runtime.sendMessage({ target: 'background', type: 'shasha-get-status' }),
    chrome.storage.local.get(['appUrl', 'scrollMode']),
    chrome.commands.getAll().catch(() => []),
  ]);
  if (state && state.status) showStatus(state.status);
  urlInput.value = normalizeAppUrl(stored.appUrl) || DEFAULT_APP_URL;
  scrollModeInput.value = stored.scrollMode === 'manual' ? 'manual' : 'auto';
  urlHint.textContent = `Allowed: ${ALLOWED_ORIGINS.join(', ')}`;
  await loadCopySite();
  for (const field of shortcutFields) {
    const assigned = commands.find(item => item.name === field.dataset.command)?.shortcut;
    field.textContent = assigned || tr('Not assigned', 'غير معيّن');
    field.dataset.assigned = assigned ? 'true' : 'false';
  }
}

document.getElementById('change-shortcuts').addEventListener('click', () => {
  void chrome.tabs.create({ url: 'chrome://extensions/shortcuts', active: true })
    .catch(() => { statusBox.textContent = tr('Open chrome://extensions/shortcuts manually.', 'افتح chrome://extensions/shortcuts يدوياً.'); });
});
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
