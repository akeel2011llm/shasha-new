// Service worker: plans the scroll positions, captures the visible tab only
// after an explicit action click, stitches in an offscreen document and hands
// the finished PNG to a new Shasha tab. No Shasha credentials live here.
import { planCapture } from './src/plan.js';
import { DEFAULT_APP_URL, normalizeAppUrl } from './src/config.js';

let capturing = false;
let status = { state: 'idle', message: '' };
let lastCaptureAt = 0;

function setStatus(next) {
  status = next;
  chrome.runtime.sendMessage({ target: 'popup', type: 'shasha-status', status }).catch(() => {
    // The popup is closed; the final status is kept for the next open.
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'background') return;
  if (message.type === 'shasha-get-status') {
    sendResponse({ status, capturing });
    return;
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
    chrome.storage.session.get('pendingImport').then(({ pendingImport }) => {
      if (pendingImport && Date.now() - pendingImport.at < 5 * 60 * 1000) sendResponse({ import: pendingImport });
      else sendResponse({});
    }).catch(() => sendResponse({}));
    return true;
  }
  if (message.type === 'shasha-import-ack') {
    // Only forget the pending capture once the page confirms it has the blob.
    chrome.storage.session.remove('pendingImport').then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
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

async function stitchInOffscreen(mode, frames, plan) {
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
  });
}

async function getAppUrl() {
  const { appUrl } = await chrome.storage.local.get('appUrl');
  return normalizeAppUrl(appUrl) || DEFAULT_APP_URL;
}

async function startCapture(mode) {
  if (capturing) return;
  capturing = true;
  let tabId = null;
  let original = null;
  let hiddenFixed = false;
  try {
    if (mode !== 'portrait' && mode !== 'landscape') throw new Error('Unknown capture mode.');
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
    const plan = planCapture(mode, metrics, { dpr: metrics.dpr });
    if (!plan.ok) throw new Error(planMessage(plan));

    const frames = [];
    for (let index = 0; index < plan.frames.length; index += 1) {
      const frame = plan.frames[index];
      if (index === 1) {
        await runInTab(tabId, hideFixedElements);
        hiddenFixed = true;
      }
      await runInTab(tabId, scrollPage, [frame.scrollX, frame.scrollY]);
      await delay(220);
      const wait = Math.max(0, 560 - (Date.now() - lastCaptureAt));
      if (wait) await delay(wait);
      let dataUrl;
      try {
        dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      } catch (firstError) {
        await delay(650);
        try {
          dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        } catch {
          throw new Error('The browser refused to capture this tab. Keep the tab visible and active, then retry.');
        }
      }
      lastCaptureAt = Date.now();
      frames.push({ ...frame, dataUrl });
      setStatus({ state: 'working', message: `Capturing frame ${index + 1} of ${plan.frames.length}…` });
    }

    await restoreTab(tabId, original, hiddenFixed);
    original = null;
    hiddenFixed = false;

    setStatus({ state: 'working', message: 'Stitching frames…' });
    const stitched = await stitchInOffscreen(mode, frames, plan);
    if (!stitched || !stitched.ok) {
      throw new Error(stitched && stitched.error === 'too-large'
        ? 'The capture is larger than the 5 MB PNG limit even after resizing. Zoom out or capture a shorter section.'
        : 'The captured frames could not be processed. Try again.');
    }
    const appUrl = await getAppUrl();
    await chrome.storage.session.set({
      pendingImport: {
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
      message: `Captured ${stitched.width}×${stitched.height} (${Math.max(1, Math.round(stitched.bytes / 1024))} KB${resized}). Opened Shasha — sign in if needed, then review and save the preview there.`,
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
