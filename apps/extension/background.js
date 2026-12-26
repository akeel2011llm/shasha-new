// Service worker: plans the scroll positions, captures the visible tab only
// after an explicit action click, stitches in an offscreen document and hands
// the finished PNG to a new Shasha tab. No Shasha credentials live here.
import { planCapture } from './src/plan.js';
import { ALLOWED_ORIGINS, DEFAULT_APP_URL, normalizeAppUrl } from './src/config.js';

let capturing = false;
let status = { state: 'idle', message: '' };
let lastCaptureAt = 0;

const COMMAND_MODES = {
  'capture-visible': 'visible',
  'capture-area': 'area',
  'capture-portrait': 'portrait',
  'capture-landscape': 'landscape',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COPY_SCRIPT = 'shasha-opt-in-site-copy';

function siteOrigin(url) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || ALLOWED_ORIGINS.includes(parsed.origin)) return null;
    return parsed.origin;
  } catch { return null; }
}

async function syncCopyScripts(sites) {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [COPY_SCRIPT] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [COPY_SCRIPT] });
  if (sites.length) {
    await chrome.scripting.registerContentScripts([{
      id: COPY_SCRIPT, matches: sites.map(site => `${site}/*`),
      js: ['site-copy.js'], runAt: 'document_idle', allFrames: false,
      persistAcrossSessions: true,
    }]);
  }
}

async function linkedAccount() {
  const appUrl = await getAppUrl();
  const tabs = await chrome.tabs.query({ url: `${new URL(appUrl).origin}/*` });
  for (const tab of tabs) {
    if (!tab.id) continue;
    try {
      const result = await chrome.tabs.sendMessage(tab.id, { target: 'bridge', type: 'shasha-clipboard-account-request' });
      if (UUID.test(result?.ownerId ?? '')) return result.ownerId;
    } catch { /* The Shasha page is not yet loaded or approved. */ }
  }
  return null;
}

async function configureCopySite(origin, enable) {
  if (!siteOrigin(origin) || siteOrigin(origin) !== origin || typeof enable !== 'boolean') return { ok: false };
  const stored = await chrome.storage.local.get(['clipboardSites', 'clipboardOwner']);
  let sites = Array.isArray(stored.clipboardSites) ? stored.clipboardSites.filter(site => siteOrigin(site) === site) : [];
  if (enable) {
    if (!await chrome.permissions.contains({ origins: [`${origin}/*`] })) return { ok: false };
    const ownerId = await linkedAccount();
    if (!ownerId) return { ok: false, reason: 'Open Shasha and sign in with an approved account first.' };
    if (stored.clipboardOwner && stored.clipboardOwner !== ownerId) {
      for (const site of sites) await chrome.permissions.remove({ origins: [`${site}/*`] });
      sites = [];
    }
    sites = [...new Set([...sites, origin])];
    await chrome.storage.local.set({ clipboardSites: sites, clipboardOwner: ownerId, clipboardPaused: false });
  } else {
    sites = sites.filter(site => site !== origin);
    await chrome.storage.local.set({ clipboardSites: sites, ...(!sites.length ? { clipboardOwner: null, clipboardPaused: true } : {}) });
    await chrome.permissions.remove({ origins: [`${origin}/*`] });
  }
  await syncCopyScripts(sites);
  return { ok: true };
}

async function forwardCopy(text, sender) {
  const origin = siteOrigin(sender.tab?.url);
  if (!origin || sender.frameId !== 0 || typeof text !== 'string' || !text || new TextEncoder().encode(text).length > 65_536) return { ok: false };
  const stored = await chrome.storage.local.get(['clipboardSites', 'clipboardOwner', 'clipboardPaused']);
  if (stored.clipboardPaused || !stored.clipboardSites?.includes(origin) || !UUID.test(stored.clipboardOwner ?? '')) return { ok: false };
  if (!await chrome.permissions.contains({ origins: [`${origin}/*`] })) return { ok: false };
  const appUrl = await getAppUrl();
  const tabs = await chrome.tabs.query({ url: `${new URL(appUrl).origin}/*` });
  const itemId = crypto.randomUUID();
  for (const tab of tabs) {
    if (!tab.id) continue;
    try {
      const result = await chrome.tabs.sendMessage(tab.id, {
        target: 'bridge', type: 'shasha-clipboard-text', text, ownerId: stored.clipboardOwner, itemId,
      });
      if (result?.ok) return { ok: true };
    } catch { /* No approved app tab, or the tab was closed. */ }
  }
  await chrome.storage.local.set({ clipboardPaused: true });
  setStatus({ state: 'error', message: 'Clipboard monitoring paused: Shasha could not confirm a private save. Open Shasha, check your account and resume explicitly.' });
  return { ok: false };
}

// Browser-owned extension shortcuts (chrome://extensions/shortcuts). A command
// only runs after the user assigns or keeps its suggested key; captures still
// require the same explicit trigger as the popup.
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(command => {
    const mode = COMMAND_MODES[command];
    if (mode && !capturing) void startCapture(mode);
  });
}

async function shortcutMap() {
  try {
    const commands = await chrome.commands.getAll();
    const shortcuts = {};
    for (const command of commands) {
      if (command && COMMAND_MODES[command.name]) shortcuts[COMMAND_MODES[command.name]] = command.shortcut || '';
    }
    return shortcuts;
  } catch {
    return {};
  }
}

function setStatus(next) {
  status = next;
  chrome.runtime.sendMessage({ target: 'popup', type: 'shasha-status', status }).catch(() => {
    // The popup is closed; the final status is kept for the next open.
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'background') return;
  if (message.type === 'shasha-get-status') {
    sendResponse({ status, capturing });
    return;
  }
  if (message.type === 'shasha-set-scroll-mode') {
    const scrollMode = message.mode === 'manual' ? 'manual' : 'auto';
    chrome.storage.local.set({ scrollMode }).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'shasha-start-capture') {
    if (capturing) {
      sendResponse({ ok: false });
      return;
    }
    sendResponse({ ok: true });
    void startCapture(message.mode);
    return;
  }
  if (message.type === 'shasha-import-ready') {
    if (!sender.tab || !normalizeAppUrl(sender.tab.url)) { sendResponse({}); return; }
    chrome.storage.session.get('pendingImport').then(({ pendingImport }) => {
      if (pendingImport && Date.now() - pendingImport.at < 5 * 60 * 1000) sendResponse({ import: pendingImport });
      else sendResponse({});
    }).catch(() => sendResponse({}));
    return true;
  }
  if (message.type === 'shasha-import-ack') {
    if (!sender.tab || !normalizeAppUrl(sender.tab.url)) { sendResponse({ ok: false }); return; }
    // Only clear the exact capture after an authenticated save, a local discard
    // or sign-out. A late ACK cannot clear a newer capture. An upload error
    // leaves the private local session copy available.
    chrome.storage.session.get('pendingImport').then(async ({ pendingImport }) => {
      if (!pendingImport || message.id !== pendingImport.id) return sendResponse({ ok: false });
      await chrome.storage.session.remove('pendingImport');
      sendResponse({ ok: true });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'shasha-extension-shortcuts') {
    shortcutMap().then(shortcuts => sendResponse({ shortcuts })).catch(() => sendResponse({ shortcuts: {} }));
    return true;
  }
  if (message.type === 'shasha-open-shortcuts') {
    if (!sender.tab || !normalizeAppUrl(sender.tab.url)) { sendResponse({ ok: false }); return; }
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts', active: true })
      .then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'shasha-copy-config') {
    configureCopySite(message.origin, message.enabled).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'shasha-copy-pause') {
    chrome.storage.local.set({ clipboardPaused: message.paused === true }).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'shasha-site-copy') {
    forwardCopy(message.text, sender).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }
});

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runInTab(tabId, func, args = []) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return results && results[0] ? results[0].result : undefined;
}

// The functions below run inside the captured page and must stay self-contained.
function readMetrics() {
  const root = document.documentElement;
  const body = document.body;
  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    scrollWidth: Math.max(root ? root.scrollWidth : 0, body ? body.scrollWidth : 0),
    scrollHeight: Math.max(root ? root.scrollHeight : 0, body ? body.scrollHeight : 0),
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    dpr: window.devicePixelRatio || 1,
  };
}

function scrollPage(x, y) {
  window.scrollTo({ left: x, top: y, behavior: 'instant' });
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve({ x: window.scrollX, y: window.scrollY })));
  });
}

function hideFixedElements() {
  const hidden = [];
  if (!document.body) return 0;
  for (const element of document.body.querySelectorAll('*')) {
    const position = getComputedStyle(element).position;
    if (position !== 'fixed' && position !== 'sticky') continue;
    hidden.push({
      element,
      value: element.style.getPropertyValue('visibility'),
      priority: element.style.getPropertyValue('priority') || element.style.getPropertyPriority('visibility'),
    });
    element.style.setProperty('visibility', 'hidden', 'important');
  }
  window.__shashaFixedHidden = hidden;
  return hidden.length;
}

function restorePage(x, y, hiddenFixed) {
  if (hiddenFixed && Array.isArray(window.__shashaFixedHidden)) {
    for (const entry of window.__shashaFixedHidden) {
      if (entry.value) entry.element.style.setProperty('visibility', entry.value, entry.priority);
      else entry.element.style.removeProperty('visibility');
    }
    window.__shashaFixedHidden = null;
  }
  window.scrollTo({ left: x, top: y, behavior: 'instant' });
  return true;
}

function planMessage(plan) {
  if (plan.error === 'not-scrollable') {
    return plan.axis === 'vertical'
      ? 'This page does not scroll vertically, so there is nothing long to capture.'
      : 'This page does not scroll horizontally, so there is nothing wide to capture.';
  }
  if (plan.error === 'too-many-frames') {
    return `This page needs ${plan.frames} captures; the limit is ${plan.maxFrames}. Capture a shorter section or zoom in.`;
  }
  return 'This capture is not supported.';
}

async function restoreTab(tabId, original, hiddenFixed) {
  if (tabId === null) return;
  await runInTab(tabId, restorePage, [original ? original.x : 0, original ? original.y : 0, hiddenFixed]);
}



async function getAppUrl() {
  const { appUrl } = await chrome.storage.local.get('appUrl');
  return normalizeAppUrl(appUrl) || DEFAULT_APP_URL;
}

function selectAreaOverlay() {
  return new Promise(resolve => {
    if (window.__shashaSelecting) return resolve(null);
    window.__shashaSelecting = true;
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(20,30,50,.18);';
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;border:2px solid #2f5ea8;background:rgba(47,94,168,.12);box-shadow:0 0 0 9999px rgba(20,30,50,.25);display:none;pointer-events:none;';
    const hint = document.createElement('div');
    hint.textContent = 'Drag to select an area. Press Esc to cancel.';
    hint.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);background:#1b2738;color:#fff;font:600 13px system-ui,sans-serif;padding:8px 12px;border-radius:8px;z-index:2147483647;pointer-events:none;';
    overlay.append(box, hint);
    document.documentElement.appendChild(overlay);
    let start = null;
    const cleanup = (value) => { window.__shashaSelecting = false; overlay.remove(); window.removeEventListener('keydown', onKey, true); resolve(value); };
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); cleanup(null); } };
    window.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', (event) => { start = { x: event.clientX, y: event.clientY }; box.style.display = 'block'; box.style.left = start.x + 'px'; box.style.top = start.y + 'px'; box.style.width = '0px'; box.style.height = '0px'; event.preventDefault(); });
    overlay.addEventListener('mousemove', (event) => {
      if (!start) return;
      const x = Math.min(start.x, event.clientX); const y = Math.min(start.y, event.clientY);
      const w = Math.abs(event.clientX - start.x); const h = Math.abs(event.clientY - start.y);
      box.style.left = x + 'px'; box.style.top = y + 'px'; box.style.width = w + 'px'; box.style.height = h + 'px';
    });
    overlay.addEventListener('mouseup', (event) => {
      if (!start) return;
      const x = Math.min(start.x, event.clientX); const y = Math.min(start.y, event.clientY);
      const w = Math.abs(event.clientX - start.x); const h = Math.abs(event.clientY - start.y);
      if (w < 6 || h < 6) return cleanup(null);
      cleanup({ x, y, w, h, dpr: window.devicePixelRatio || 1 });
    });
  });
}

async function captureVisibleFrame(tab) {
  const wait = Math.max(0, 560 - (Date.now() - lastCaptureAt));
  if (wait) await delay(wait);
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    await delay(650);
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  }
  lastCaptureAt = Date.now();
  return dataUrl;
}

async function stitchInOffscreen(mode, frames, plan, crop) {
  if (!(await chrome.offscreen.hasDocument())) {
    try {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS'],
        justification: 'Stitch captured scrolling frames and encode one PNG for the Shasha library.',
      });
    } catch (error) {
      if (!/single offscreen/i.test(String(error && error.message || error))) throw error;
    }
  }
  return chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'shasha-stitch',
    mode,
    frames: frames.map(frame => ({
      dataUrl: frame.dataUrl,
      destX: frame.destX,
      destY: frame.destY,
      destWidth: frame.destWidth,
      destHeight: frame.destHeight,
    })),
    plan: { outputWidth: plan.outputWidth, outputHeight: plan.outputHeight },
    crop,
  });
}

async function getScrollMode() {
  const { scrollMode } = await chrome.storage.local.get('scrollMode');
  return scrollMode === 'manual' ? 'manual' : 'auto';
}

async function waitForManualScroll(tab, tabId, mode) {
  const vertical = mode === 'portrait';
  const frames = [];
  let lastPos = null;
  let stable = 0;
  const seen = new Set();
  const started = Date.now();
  setStatus({ state: 'working', message: 'Manual mode: scroll the page. A frame is captured when scrolling stops. Wait at the end to finish.' });
  while (Date.now() - started < 5 * 60 * 1000 && frames.length < 30) {
    await delay(500);
    const m = await runInTab(tabId, readMetrics);
    if (!m) break;
    const pos = vertical ? m.scrollY : m.scrollX;
    const max = vertical ? Math.max(0, m.scrollHeight - m.viewportHeight) : Math.max(0, m.scrollWidth - m.viewportWidth);
    if (lastPos === null || Math.abs(pos - lastPos) > 3) { lastPos = pos; stable = 0; continue; }
    stable += 1;
    const key = `${pos}`;
    if (stable >= 2 && !seen.has(key)) {
      seen.add(key);
      const dataUrl = await captureVisibleFrame(tab);
      frames.push({ dataUrl, destX: vertical ? 0 : pos, destY: vertical ? pos : 0, destWidth: m.viewportWidth, destHeight: m.viewportHeight, scrollX: m.scrollX, scrollY: m.scrollY, _metrics: m });
      const atEnd = pos >= max - 4;
      setStatus({ state: 'working', message: `Captured ${frames.length} frame${frames.length === 1 ? '' : 's'}. ${atEnd ? 'Reached the end — finishing…' : 'Scroll to the next section, then pause.'}` });
      if (atEnd) { await delay(700); break; }
    } else if (stable >= 6 && frames.length > 0 && pos >= max - 4) {
      break;
    }
  }
  return frames;
}

async function startCapture(mode) {
  if (capturing) return;
  capturing = true;
  let tabId = null;
  let original = null;
  let hiddenFixed = false;
  try {
    if (!['portrait', 'landscape', 'visible', 'area'].includes(mode)) throw new Error('Unknown capture mode.');
    const { pendingImport } = await chrome.storage.session.get('pendingImport');
    if (pendingImport && Date.now() - pendingImport.at < 5 * 60 * 1000) {
      throw new Error('A previous capture is still pending in Shasha. Save or discard it before taking another.');
    }
    if (pendingImport) await chrome.storage.session.remove('pendingImport');
    setStatus({ state: 'working', message: 'Preparing…' });
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || !tab.id) throw new Error('No active tab found.');
    tabId = tab.id;
    if (!/^https?:\/\//i.test(tab.url || '')) {
      throw new Error('This page cannot be captured. Open a regular http or https web page first.');
    }
    const metrics = await runInTab(tabId, readMetrics);
    if (!metrics) throw new Error('Could not read this page. Reload it and try again.');
    original = { x: metrics.scrollX, y: metrics.scrollY };

    let frames = [];
    let plan = null;
    let crop = null;

    if (mode === 'visible') {
      const dataUrl = await captureVisibleFrame(tab);
      frames = [{ dataUrl, destX: 0, destY: 0, destWidth: metrics.viewportWidth, destHeight: metrics.viewportHeight }];
      plan = { outputWidth: metrics.viewportWidth, outputHeight: metrics.viewportHeight };
    } else if (mode === 'area') {
      setStatus({ state: 'working', message: 'Drag to select an area in the tab…' });
      const selected = await runInTab(tabId, selectAreaOverlay);
      if (!selected) throw new Error('Area selection cancelled.');
      await delay(120);
      const dataUrl = await captureVisibleFrame(tab);
      frames = [{ dataUrl, destX: 0, destY: 0, destWidth: metrics.viewportWidth, destHeight: metrics.viewportHeight }];
      plan = { outputWidth: selected.w, outputHeight: selected.h };
      crop = { x: selected.x, y: selected.y, w: selected.w, h: selected.h };
    } else {
      const scrollMode = await getScrollMode();
      if (scrollMode === 'manual') {
        const captured = await waitForManualScroll(tab, tabId, mode);
        if (!captured.length) throw new Error('No frames were captured. Scroll the page slowly and pause to capture each section.');
        frames = captured;
        const m = captured[0]._metrics || metrics;
        plan = { outputWidth: mode === 'portrait' ? m.viewportWidth : Math.max(...captured.map(f => f.destX + f.destWidth)), outputHeight: mode === 'portrait' ? Math.max(...captured.map(f => f.destY + f.destHeight)) : m.viewportHeight };
      } else {
        plan = planCapture(mode, metrics, { dpr: metrics.dpr });
        if (!plan.ok) throw new Error(planMessage(plan));
        for (let index = 0; index < plan.frames.length; index += 1) {
          const frame = plan.frames[index];
          if (index === 1) { await runInTab(tabId, hideFixedElements); hiddenFixed = true; }
          await runInTab(tabId, scrollPage, [frame.scrollX, frame.scrollY]);
          await delay(220);
          const dataUrl = await captureVisibleFrame(tab);
          frames.push({ ...frame, dataUrl });
          setStatus({ state: 'working', message: `Capturing frame ${index + 1} of ${plan.frames.length}…` });
        }
        await restoreTab(tabId, original, hiddenFixed);
        original = null;
        hiddenFixed = false;
      }
    }

    setStatus({ state: 'working', message: 'Preparing image…' });
    const stitched = await stitchInOffscreen(mode, frames, plan, crop);
    if (!stitched || !stitched.ok) {
      throw new Error(stitched && stitched.error === 'too-large'
        ? 'The capture is larger than the 5 MB PNG limit even after resizing. Zoom out or capture a smaller area.'
        : 'The captured image could not be processed. Try again.');
    }
    const appUrl = await getAppUrl();
    await chrome.storage.session.set({
      pendingImport: {
        id: crypto.randomUUID(),
        dataUrl: stitched.dataUrl,
        filename: `shasha-${mode}-${Date.now()}.png`,
        width: stitched.width,
        height: stitched.height,
        mode,
        at: Date.now(),
      },
    });
    await chrome.tabs.create({ url: appUrl, active: true });
    const resized = stitched.scale < 0.995 ? ` · resized to ${Math.round(stitched.scale * 100)}% to fit limits` : '';
    setStatus({
      state: 'done',
      message: `Captured ${stitched.width}×${stitched.height} (${Math.max(1, Math.round(stitched.bytes / 1024))} KB${resized}). Opened Shasha — check there for confirmed save or an unsaved preview.`,
    });
  } catch (error) {
    if (tabId !== null && (original || hiddenFixed)) {
      try { await restoreTab(tabId, original, hiddenFixed); } catch { /* Tab may have closed. */ }
    }
    setStatus({ state: 'error', message: (error && error.message) || 'Capture failed.' });
  } finally {
    try { await chrome.offscreen.closeDocument(); } catch { /* No offscreen document open. */ }
    capturing = false;
  }
}
