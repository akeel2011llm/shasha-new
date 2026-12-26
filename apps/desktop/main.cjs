'use strict';
const { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, Menu, safeStorage, screen, Tray } = require('electron');
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } = require('node:fs');
const { resolve, extname, sep } = require('node:path');
const { shortcut, nextClipboard, readableClipboard } = require('./policy.cjs');

const root = resolve(__dirname, 'assets/web');
const contentTypes = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2' };
let server, origin, window, tray, captureKey = null, clipboardTimer = null, lastText = '', status = { capture: false, clipboard: false, error: null };
let quitting = false, capturing = false;

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => showWindow());

function showWindow() {
  if (!window || window.isDestroyed()) return;
  window.show();
  if (window.isMinimized()) window.restore();
  window.focus();
}

function updateStatus(error = null) {
  status = { capture: !!captureKey, clipboard: !!clipboardTimer, error };
  if (window && !window.isDestroyed()) window.webContents.send('desktop:status-change', status);
  if (tray) {
    tray.setToolTip(`Shasha — capture ${status.capture ? 'on' : 'off'}, clipboard ${status.clipboard ? 'on' : 'off'}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Shasha', click: showWindow },
      { label: 'Capture primary display', enabled: status.capture, click: () => void capturePrimaryDisplay() },
      { type: 'separator' },
      { label: status.clipboard ? 'Pause clipboard monitoring' : 'Clipboard monitoring off', enabled: status.clipboard, click: stopClipboard },
      { label: status.capture ? 'Disable capture shortcut' : 'Capture shortcut off', enabled: status.capture, click: stopCapture },
      { type: 'separator' },
      { label: 'Quit Shasha', click: () => { quitting = true; app.quit(); } },
    ]));
  }
}

function stopCapture() {
  if (captureKey) globalShortcut.unregister(captureKey);
  captureKey = null;
  updateStatus();
}

function stopClipboard() {
  if (clipboardTimer) clearInterval(clipboardTimer);
  clipboardTimer = null;
  lastText = '';
  updateStatus();
}

async function capturePrimaryDisplay() {
  if (!captureKey || capturing || !window || window.isDestroyed()) return;
  capturing = true;
  try {
    const display = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.min(8192, Math.ceil(display.size.width * display.scaleFactor)),
        height: Math.min(8192, Math.ceil(display.size.height * display.scaleFactor)),
      },
    });
    const source = sources.find(item => item.display_id === String(display.id));
    if (!source || source.thumbnail.isEmpty()) throw new Error('capture-unavailable');
    const png = source.thumbnail.toPNG();
    if (!png.length || png.length > 5 * 1024 * 1024) throw new Error('capture-too-large');
    showWindow();
    if (window.webContents.isLoadingMainFrame()) await new Promise(resolveReady => window.webContents.once('did-finish-load', resolveReady));
    window.webContents.send('desktop:capture-result', Uint8Array.from(png));
    updateStatus();
  } catch {
    updateStatus('capture-failed');
    showWindow();
  } finally {
    capturing = false;
  }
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
        'Content-Security-Policy': "default-src 'self' https://*.supabase.co https://challenges.cloudflare.com; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; img-src 'self' data: blob: https://challenges.cloudflare.com; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; worker-src 'self' blob:; media-src blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${server.address().port}`;
}

function senderAllowed(event) {
  return event.sender === window?.webContents && event.senderFrame?.url.startsWith(origin + '/');
}

app.whenReady().then(async () => {
  if (process.platform !== 'win32') { app.quit(); return; }
  await startServer();
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1200, height: 820, minWidth: 375, minHeight: 520,
    show: false, autoHideMenuBar: true,
    webPreferences: { preload: resolve(__dirname, 'preload.cjs'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(origin + '/')) event.preventDefault(); });
  window.webContents.on('render-process-gone', () => {
    stopClipboard();
    stopCapture();
    updateStatus('window-unavailable');
  });
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback) =>
    callback(contents === window.webContents && permission === 'clipboard-sanitized-write'));
  window.on('close', event => { if (!quitting) { event.preventDefault(); window.hide(); } });
  tray = new Tray(resolve(__dirname, 'assets/tray.png'));
  tray.on('double-click', showWindow);
  updateStatus();

  ipcMain.handle('desktop:status', event => senderAllowed(event) ? status : null);
  ipcMain.handle('desktop:capture', (event, enabled, binding) => {
    if (!senderAllowed(event) || typeof enabled !== 'boolean') return false;
    if (!enabled) { stopCapture(); return true; }
    const key = shortcut(binding);
    if (!key) return false;
    if (captureKey === key) return true;
    if (!globalShortcut.register(key, () => void capturePrimaryDisplay())) {
      updateStatus('shortcut-unavailable'); return false;
    }
    if (captureKey) globalShortcut.unregister(captureKey);
    captureKey = key;
    updateStatus();
    return true;
  });
  ipcMain.handle('desktop:clipboard', (event, enabled) => {
    if (!senderAllowed(event) || typeof enabled !== 'boolean') return false;
    if (!enabled) { stopClipboard(); return true; }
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
    if (!senderAllowed(event) || !authKey(key) || !safeStorage.isEncryptionAvailable()) return null;
    try {
      const value = readAuth()[key];
      return typeof value === 'string' ? safeStorage.decryptString(Buffer.from(value, 'base64')) : null;
    } catch { return null; }
  });
  ipcMain.handle('desktop:auth-write', (event, key, value) => {
    if (!senderAllowed(event) || !authKey(key) || typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 262_144
      || !safeStorage.isEncryptionAvailable()) throw new Error('Secure storage unavailable');
    const data = readAuth();
    data[key] = safeStorage.encryptString(value).toString('base64');
    writeAuth(data);
  });
  ipcMain.handle('desktop:auth-remove', (event, key) => {
    if (!senderAllowed(event) || !authKey(key)) return;
    const data = readAuth();
    delete data[key];
    writeAuth(data);
    stopClipboard();
    stopCapture();
  });
  window.once('ready-to-show', showWindow);
  await window.loadURL(origin + '/');
}).catch(() => app.quit());

app.on('before-quit', () => { quitting = true; stopClipboard(); stopCapture(); globalShortcut.unregisterAll(); server?.close(); });
app.on('window-all-closed', () => { /* The tray controls the app lifetime. */ });
