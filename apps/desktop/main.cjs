'use strict';
const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, safeStorage, Tray } = require('electron');
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } = require('node:fs');
const { writeFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { shortcut, captureBindings, DEFAULT_BINDINGS, nextClipboard, readableClipboard } = require('./policy.cjs');
const { selectSource, captureForeground } = require('./capture.cjs');

const captureOnly = require('./package.json').shashaCaptureOnly === true;
const root = captureOnly ? resolve(process.resourcesPath, 'web') : resolve(__dirname, 'assets/web');
const localCsp = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const appTitle = `${captureOnly ? 'Shasha Capture' : 'Shasha'} for Windows v${app.getVersion()}`;
const contentTypes = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2' };
let server, origin, window, tray, clipboardTimer = null, lastText = '', status;
let captureKeys = new Map(), captureSettings = { enabled: false, bindings: DEFAULT_BINDINGS }, shortcutError = null;
let quitting = false, captureRequest = null, workspaceOwner = null, arabic = false;
let trayHintShown = false, closePrompt = false, rendererReady = false;
let localPng = null, savePending = false;

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => showWindow());

function showWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const text = (en, ar) => arabic ? ar : en;

function hideToTray() {
  if (!tray || quitting) return;
  window.hide();
  if (!trayHintShown) {
    trayHintShown = true;
    tray.displayBalloon({
      title: appTitle,
      content: text('Shasha is still running. Use its icon in the notification area to open it, capture, or quit.',
        'لا يزال شاشة قيد التشغيل. استخدم أيقونته في منطقة الإشعارات للفتح أو الالتقاط أو الخروج.'),
      iconType: 'info',
    });
  }
}

async function askHowToClose() {
  if (closePrompt || quitting || !window || window.isDestroyed()) return;
  closePrompt = true;
  const options = {
    type: 'question', title: appTitle,
    message: text('Close Shasha?', 'هل تريد إغلاق شاشة؟'),
    detail: text('Keep Shasha in the notification area to continue using your Windows shortcuts.',
      'أبقِ شاشة في منطقة الإشعارات لمواصلة استخدام اختصارات ويندوز.'),
    buttons: [text('Keep in tray', 'إبقاء في منطقة الإشعارات'), text('Quit completely', 'خروج كامل'), text('Cancel', 'إلغاء')],
    defaultId: 0, cancelId: 2, noLink: true,
  };
  try {
    const { response } = await (window.isVisible() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
    if (response === 0) hideToTray();
    else if (response === 1) app.quit();
  } finally {
    closePrompt = false;
  }
}

function updateStatus(error = null) {
  status = { capture: captureKeys.size > 0, bindings: captureSettings.bindings, shortcutError, clipboard: !!clipboardTimer, error };
  if (window && !window.isDestroyed()) window.webContents.send('desktop:status-change', status);
  if (tray) {
    tray.setToolTip(`${appTitle} — ${status.capture ? text('Shortcuts on', 'الاختصارات مفعّلة') : text('Shortcuts off', 'الاختصارات متوقفة')}`);
    const { capture, assisted } = captureSettings.bindings;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: `${text('Open Shasha', 'فتح شاشة')} (v${app.getVersion()})`, click: showWindow },
      { label: text('Capture display or window…', 'التقاط شاشة أو نافذة…'), enabled: rendererReady, click: () => void chooseCapture() },
      { label: status.capture ? `${shortcut(capture)} / ${shortcut(assisted)}` : text('Windows shortcuts off', 'اختصارات ويندوز متوقفة'),
        enabled: false },
      { type: 'checkbox', label: text('Enable Windows capture shortcuts', 'تفعيل اختصارات الالتقاط في ويندوز'), checked: status.capture,
        click: item => {
          if (!setCaptureSettings(item.checked, captureSettings.bindings)) showWindow();
        } },
      ...(!captureOnly ? [{ type: 'separator' },
        { label: status.clipboard ? text('Pause clipboard monitoring', 'إيقاف مراقبة الحافظة مؤقتاً') : text('Clipboard monitoring off', 'مراقبة الحافظة متوقفة'), enabled: status.clipboard, click: stopClipboard }] : []),
      { type: 'separator' },
      { label: text('Exit…', 'خروج…'), click: () => void askHowToClose() },
    ]));
  }
}

function applyCaptureBindings(bindings) {
  const next = bindings ? new Map([[shortcut(bindings.capture), 'window'], [shortcut(bindings.assisted), 'picker']]) : new Map();
  const registered = [];
  for (const key of next.keys()) {
    if (captureKeys.has(key)) continue;
    if (!globalShortcut.register(key, () => {
      const action = captureKeys.get(key);
      if (action) void chooseCapture(action);
    })) {
      for (const newKey of registered) globalShortcut.unregister(newKey);
      return false;
    }
    registered.push(key);
  }
  for (const key of captureKeys.keys()) if (!next.has(key)) globalShortcut.unregister(key);
  captureKeys = next;
  return true;
}

function captureSettingsPath() { return resolve(app.getPath('userData'), 'windows-shortcuts.json'); }

function readCaptureSettings() {
  try {
    const value = JSON.parse(readFileSync(captureSettingsPath(), 'utf8'));
    const bindings = captureBindings(value?.bindings);
    if (bindings && typeof value.enabled === 'boolean') captureSettings = { enabled: value.enabled, bindings };
  } catch { /* No saved consent or invalid settings. */ }
  if (captureSettings.enabled && !applyCaptureBindings(captureSettings.bindings)) shortcutError = 'shortcut-unavailable';
}

function setCaptureSettings(enabled, requested) {
  const bindings = captureBindings(requested);
  if (!bindings || typeof enabled !== 'boolean') return false;
  if (!applyCaptureBindings(enabled ? bindings : null)) {
    shortcutError = 'shortcut-unavailable';
    updateStatus();
    return false;
  }
  if (!enabled) captureRequest?.abort();
  captureSettings = { enabled, bindings };
  shortcutError = null;
  try {
    const target = captureSettingsPath();
    writeFileSync(`${target}.tmp`, JSON.stringify(captureSettings), { mode: 0o600 });
    renameSync(`${target}.tmp`, target);
  } catch {
    shortcutError = 'shortcut-settings-unavailable';
  }
  updateStatus();
  return true;
}

function stopClipboard() {
  if (clipboardTimer) clearInterval(clipboardTimer);
  clipboardTimer = null;
  lastText = '';
  updateStatus();
}

async function chooseCapture(action = 'picker') {
  if (!rendererReady || closePrompt || savePending || quitting || !window || window.isDestroyed()) return false;
  if (captureRequest) return true;
  const request = new AbortController();
  captureRequest = request;
  try {
    let png = action === 'window' ? await captureForeground(window, request.signal) : null;
    if (!png && !request.signal.aborted) png = await selectSource(window, appTitle, arabic, request.signal);
    if (!request.signal.aborted && png && !window.isDestroyed()) {
      if (captureOnly) localPng = png;
      showWindow();
      window.webContents.send('desktop:capture-result', png);
      updateStatus();
    }
    return true;
  } catch {
    if (request.signal.aborted) return true;
    updateStatus('capture-failed');
    const message = action === 'window'
      ? text('Could not capture the active window. Restore it or use the display/window picker.', 'تعذّر التقاط النافذة النشطة. استعدها أو استخدم أداة اختيار الشاشة أو النافذة.')
      : text('Could not open Windows capture. Try again from the tray or the Screenshots page.',
        'تعذّر فتح أداة التقاط ويندوز. حاول مجدداً من منطقة الإشعارات أو صفحة لقطات الشاشة.');
    await dialog.showMessageBox({
      type: 'error', title: appTitle,
      message,
    });
    return false;
  } finally {
    captureRequest = null;
  }
}

async function saveLocalCapture() {
  if (!captureOnly || !localPng || savePending) return 'unavailable';
  savePending = true;
  const png = localPng;
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const result = await dialog.showSaveDialog(window, {
      title: text('Save screenshot', 'حفظ لقطة الشاشة'),
      defaultPath: resolve(app.getPath('pictures'), `Shasha-${stamp}.png`),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath || quitting) return 'cancelled';
    if (extname(result.filePath).toLowerCase() !== '.png') return 'unavailable';
    await writeFile(result.filePath, png);
    return 'saved';
  } catch { return 'unavailable'; }
  finally { savePending = false; }
}

function setWorkspaceOwner(owner) {
  if (owner === workspaceOwner) return;
  captureRequest?.abort();
  workspaceOwner = owner;
  stopClipboard();
}

function pollClipboard() {
  if (!clipboardTimer || !window || window.isDestroyed()) return;
  try {
    const current = clipboard.readText('clipboard');
    const changed = nextClipboard(lastText, current, true);
    // Ignore changes made while paused and oversize text; never retain either.
    lastText = readableClipboard(current) ? current : '';
    if (changed) window.webContents.send('desktop:clipboard-change', changed);
  } catch {
    stopClipboard();
    updateStatus('clipboard-unavailable');
  }
}

function authFile() { return resolve(app.getPath('userData'), 'auth-protected.json'); }
function authKey(key) { return typeof key === 'string' && /^sb-[a-z0-9-]{1,128}$/.test(key); }
function readAuth() {
  try {
    const data = JSON.parse(readFileSync(authFile(), 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}
function writeAuth(data) {
  const target = authFile(), temporary = target + '.tmp';
  writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 });
  renameSync(temporary, target);
}

async function startServer() {
  server = createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
    if (request.headers.host !== `127.0.0.1:${server.address().port}`) { response.writeHead(403).end(); return; }
    let pathname;
    try { pathname = new URL(request.url, origin).pathname; } catch { response.writeHead(400).end(); return; }
    // The local server only serves bundled files; it never proxies API requests.
    try {
      const requested = resolve(root, '.' + decodeURIComponent(pathname));
      const filename = pathname !== '/' && existsSync(requested) ? requested : resolve(root, 'index.html');
      if (filename !== root && !filename.startsWith(root + sep)) throw new Error('path');
      const actual = realpathSync(filename);
      if (!actual.startsWith(root + sep)) throw new Error('symlink');
      const bytes = readFileSync(actual);
      response.writeHead(200, { 'Content-Type': `${contentTypes[extname(actual)] ?? 'application/octet-stream'}; charset=utf-8`,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': captureOnly ? localCsp : "default-src 'self' https://*.supabase.co https://challenges.cloudflare.com; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; img-src 'self' data: blob: https://challenges.cloudflare.com; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; worker-src 'self' blob:; media-src blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${server.address().port}`;
}

function senderAllowed(event) {
  return event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame
    && event.senderFrame.url.startsWith(origin + '/');
}

app.whenReady().then(async () => {
  if (process.platform !== 'win32') { app.quit(); return; }
  await startServer();
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1200, height: 820, minWidth: 375, minHeight: 520,
    show: false, autoHideMenuBar: true, title: appTitle,
    webPreferences: { preload: resolve(__dirname, 'preload.cjs'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, webSecurity: true,
      additionalArguments: [`--shasha-version=${app.getVersion()}`, ...(captureOnly ? ['--shasha-capture-only'] : [])] },
  });
  window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(origin + '/')) event.preventDefault(); });
  window.webContents.on('render-process-gone', () => {
    localPng = null;
    rendererReady = false;
    captureRequest?.abort();
    setWorkspaceOwner(null);
    updateStatus('window-unavailable');
  });
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      localPng = null;
      rendererReady = false;
      captureRequest?.abort();
      setWorkspaceOwner(null);
      updateStatus();
    }
  });
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback) =>
    callback(!captureOnly && contents === window.webContents && permission === 'clipboard-sanitized-write'));
  window.on('close', event => { if (!quitting) { event.preventDefault(); void askHowToClose(); } });
  window.on('minimize', hideToTray);
  tray = new Tray(resolve(__dirname, 'assets/tray.png'));
  tray.on('click', showWindow);
  tray.on('balloon-click', showWindow);
  readCaptureSettings();
  updateStatus();

  ipcMain.handle('desktop:status', event => {
    if (!senderAllowed(event)) return null;
    rendererReady = true;
    updateStatus();
    return status;
  });
  ipcMain.handle('desktop:close', event => senderAllowed(event) ? askHowToClose() : undefined);
  ipcMain.handle('desktop:save-local', event => senderAllowed(event) ? saveLocalCapture() : 'unavailable');
  ipcMain.handle('desktop:discard-local', event => { if (senderAllowed(event)) localPng = null; });
  ipcMain.handle('desktop:workspace', (event, owner, language) => {
    if (!senderAllowed(event) || (owner !== null && (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)))) return;
    arabic = language === 'ar';
    if (!captureOnly) setWorkspaceOwner(owner);
    updateStatus();
  });
  ipcMain.handle('desktop:choose-capture', event => senderAllowed(event) ? chooseCapture() : false);
  ipcMain.handle('desktop:capture', (event, enabled, bindings) =>
    senderAllowed(event) && setCaptureSettings(enabled, bindings));
  ipcMain.handle('desktop:clipboard', (event, enabled) => {
    if (captureOnly || !senderAllowed(event) || typeof enabled !== 'boolean') return false;
    if (!enabled) { stopClipboard(); return true; }
    if (!workspaceOwner) return false;
    if (!clipboardTimer) {
      try {
        const initial = clipboard.readText('clipboard');
        lastText = readableClipboard(initial) ? initial : '';
      }
      catch { updateStatus('clipboard-unavailable'); return false; }
      // Baseline: never auto-save existing clipboard content.
      clipboardTimer = setInterval(pollClipboard, 850);
    }
    updateStatus();
    return true;
  });
  ipcMain.handle('desktop:auth-read', (event, key) => {
    if (captureOnly || !senderAllowed(event) || !authKey(key) || !safeStorage.isEncryptionAvailable()) return null;
    try {
      const value = readAuth()[key];
      return typeof value === 'string' ? safeStorage.decryptString(Buffer.from(value, 'base64')) : null;
    } catch { return null; }
  });
  ipcMain.handle('desktop:auth-write', (event, key, value) => {
    if (captureOnly || !senderAllowed(event) || !authKey(key) || typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 262_144
      || !safeStorage.isEncryptionAvailable()) throw new Error('Secure storage unavailable');
    const data = readAuth();
    data[key] = safeStorage.encryptString(value).toString('base64');
    writeAuth(data);
  });
  ipcMain.handle('desktop:auth-remove', (event, key) => {
    if (captureOnly || !senderAllowed(event) || !authKey(key)) return;
    const data = readAuth();
    delete data[key];
    writeAuth(data);
    setWorkspaceOwner(null);
  });
  window.once('ready-to-show', showWindow);
  await window.loadURL(origin + '/');
}).catch(() => app.quit());

app.on('before-quit', () => {
  quitting = true;
  captureRequest?.abort();
  setWorkspaceOwner(null);
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
  server?.close();
});
app.on('window-all-closed', () => { /* The tray controls the app lifetime. */ });
