'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// No general IPC transport or Node primitives reach the sandboxed renderer.
contextBridge.exposeInMainWorld('shashaDesktop', Object.freeze({
  version: process.argv.find(argument => /^--shasha-version=\d+\.\d+\.\d+$/.test(argument))?.split('=')[1],
  captureOnly: process.argv.includes('--shasha-capture-only'),
  setWorkspace: (owner, language) => ipcRenderer.invoke('desktop:workspace', owner, language),
  chooseCapture: () => ipcRenderer.invoke('desktop:choose-capture'),
  requestClose: () => ipcRenderer.invoke('desktop:close'),
  saveLocalCapture: () => ipcRenderer.invoke('desktop:save-local'),
  discardLocalCapture: () => ipcRenderer.invoke('desktop:discard-local'),
  setCapture: (enabled, binding) => ipcRenderer.invoke('desktop:capture', enabled, binding),
  setClipboard: enabled => ipcRenderer.invoke('desktop:clipboard', enabled),
  getStatus: () => ipcRenderer.invoke('desktop:status'),
  onCapture: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, bytes) => {
      if (bytes instanceof Uint8Array && bytes.byteLength <= 5 * 1024 * 1024) callback(bytes);
    };
    ipcRenderer.on('desktop:capture-result', listener);
    return () => ipcRenderer.off('desktop:capture-result', listener);
  },
  onClipboard: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, text) => { if (typeof text === 'string') callback(text); };
    ipcRenderer.on('desktop:clipboard-change', listener);
    return () => ipcRenderer.off('desktop:clipboard-change', listener);
  },
  onStatus: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('desktop:status-change', listener);
    return () => ipcRenderer.off('desktop:status-change', listener);
  },
  authStorage: Object.freeze({
    getItem: key => ipcRenderer.invoke('desktop:auth-read', key),
    setItem: (key, value) => ipcRenderer.invoke('desktop:auth-write', key, value),
    removeItem: key => ipcRenderer.invoke('desktop:auth-remove', key),
  }),
}));
