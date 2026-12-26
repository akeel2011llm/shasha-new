'use strict';

const { BrowserWindow, desktopCapturer, ipcMain, screen } = require('electron');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const maxBytes = 5 * 1024 * 1024;
const page = join(__dirname, 'capture.html');

async function selectSource(mainWindow, appTitle, arabic, signal) {
  const pickerTitle = arabic ? 'شاشة — اختيار مصدر الالتقاط' : 'Shasha — Choose what to capture';
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 0, height: 0 },
  });
  if (signal.aborted || mainWindow.isDestroyed()) return null;

  const ownTitles = new Set([appTitle, mainWindow.getTitle(), pickerTitle]);
  const displays = new Map(screen.getAllDisplays().map(display => [String(display.id), display]));
  const options = sources.filter(source => source.id.startsWith('screen:') || (source.name && !ownTitles.has(source.name)));
  const picker = new BrowserWindow({
    title: pickerTitle, width: 520, height: 450, minWidth: 340, minHeight: 310,
    show: false, alwaysOnTop: true, autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'capture-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const trusted = event => event.sender === picker.webContents && event.senderFrame === picker.webContents.mainFrame;
  picker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  picker.webContents.on('will-navigate', event => event.preventDefault());

  let result = null;
  let inFlight = false;
  const abort = () => picker.destroy();
  const restoreMain = mainWindow.isVisible() && !mainWindow.isMinimized();
  const closed = new Promise(resolve => picker.once('closed', resolve));
  signal.addEventListener('abort', abort, { once: true });
  ipcMain.handle('capture-picker:options', event => {
    if (!trusted(event)) return null;
    return {
      arabic,
      options: options.map((source, index) => {
        const display = displays.get(source.display_id);
        return {
          index,
          display: source.id.startsWith('screen:'),
          name: display?.label || source.name,
          resolution: display && `${Math.round(display.size.width * display.scaleFactor)}×${Math.round(display.size.height * display.scaleFactor)}`,
        };
      }),
    };
  });
  ipcMain.handle('capture-picker:take', async (event, index) => {
    if (!trusted(event) || inFlight || !Number.isInteger(index) || !options[index]) return false;
    inFlight = true;
    const selected = options[index];
    picker.hide();
    mainWindow.hide();
    try {
      // Let Windows remove both Shasha windows from the composed desktop.
      await wait(200, undefined, { signal });
      const type = selected.id.startsWith('screen:') ? 'screen' : 'window';
      const display = displays.get(selected.display_id);
      const thumbnailSize = display ? {
        width: Math.min(4096, Math.ceil(display.size.width * display.scaleFactor)),
        height: Math.min(4096, Math.ceil(display.size.height * display.scaleFactor)),
      } : { width: 3840, height: 2160 };
      const available = await desktopCapturer.getSources({ types: [type], thumbnailSize });
      if (signal.aborted || picker.isDestroyed()) return false;
      let image = available.find(source => source.id === selected.id)?.thumbnail;
      if (!image || image.isEmpty()) throw new Error('source-unavailable');
      let png = image.toPNG();
      while (png.length > maxBytes && image.getSize().width > 320) {
        image = image.resize({ width: Math.floor(image.getSize().width * 0.75) });
        png = image.toPNG();
      }
      if (!png.length || png.length > maxBytes) throw new Error('image-too-large');
      result = Uint8Array.from(png);
      picker.close();
      return true;
    } catch {
      if (!picker.isDestroyed()) picker.show();
      return false;
    } finally {
      inFlight = false;
    }
  });
  ipcMain.handle('capture-picker:cancel', event => {
    if (trusted(event)) picker.close();
  });

  try {
    await picker.loadFile(page);
    if (!picker.isDestroyed()) picker.show();
    await closed;
    return signal.aborted ? null : result;
  } finally {
    signal.removeEventListener('abort', abort);
    for (const name of ['options', 'take', 'cancel']) ipcMain.removeHandler(`capture-picker:${name}`);
    if (!picker.isDestroyed()) picker.destroy();
    if (restoreMain && !mainWindow.isDestroyed()) mainWindow.show();
  }
}

module.exports = { selectSource };
