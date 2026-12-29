'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('capturePicker', Object.freeze({
  options: () => ipcRenderer.invoke('capture-picker:options'),
  take: index => ipcRenderer.invoke('capture-picker:take', index),
  cancel: () => ipcRenderer.invoke('capture-picker:cancel'),
}));
