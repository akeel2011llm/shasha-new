'use strict';

async function init() {
  const { arabic, options } = await window.capturePicker.options();
  const t = (en, ar) => arabic ? ar : en;
  const byId = id => document.getElementById(id);
  const sources = byId('sources');
  const status = byId('status');
  const capture = byId('capture');
  const cancel = byId('cancel');
  document.documentElement.lang = t('en', 'ar');
  document.documentElement.dir = t('ltr', 'rtl');
  const heading = t('Choose what to capture', 'اختر ما تريد التقاطه');
  document.title = `Shasha — ${heading}`;
  byId('heading').textContent = heading;
  byId('hint').textContent = t('Select a display or an open Windows app. Shasha opens a private, unsaved preview.',
    'اختر شاشة أو نافذة تطبيق مفتوحة. سيعرض شاشة معاينة خاصة غير محفوظة.');
  byId('label').textContent = t('Capture source', 'مصدر الالتقاط');
  capture.textContent = t('Capture', 'التقاط');
  cancel.textContent = t('Cancel', 'إلغاء');
  for (const display of [true, false]) {
    const group = document.createElement('optgroup');
    group.label = display ? t('Displays', 'الشاشات') : t('Windows apps', 'نوافذ التطبيقات');
    for (const source of options.filter(option => option.display === display)) {
      const label = source.resolution ? `${source.name} (${source.resolution})` : source.name;
      group.append(new Option(label, String(source.index)));
    }
    if (group.children.length) sources.append(group);
  }
  const update = () => { capture.disabled = sources.selectedIndex < 0; };
  sources.selectedIndex = -1;
  sources.addEventListener('change', update);
  cancel.addEventListener('click', () => void window.capturePicker.cancel());
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') void window.capturePicker.cancel();
  });
  if (!options.length) status.textContent = t('No capture sources are available.', 'لا توجد مصادر متاحة للالتقاط.');
  sources.focus();
  capture.addEventListener('click', async () => {
    capture.disabled = true;
    sources.disabled = true;
    status.textContent = t('Capturing…', 'جارٍ الالتقاط…');
    try {
      if (await window.capturePicker.take(Number(sources.value))) return;
    } catch { /* The capture window may have closed. */ }
    status.textContent = t('Could not capture this source. Restore the window or choose another source.',
      'تعذّر الالتقاط. استعد النافذة أو اختر مصدراً آخر.');
    sources.disabled = false;
    update();
  });
}

void init().catch(() => {
  document.getElementById('status').textContent = 'Could not list capture sources.';
  document.getElementById('cancel').addEventListener('click', () => void window.capturePicker.cancel());
});
