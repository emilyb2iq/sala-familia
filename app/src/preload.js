'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sala', {
  config: () => ipcRenderer.invoke('config'),
  screens: () => ipcRenderer.invoke('screens'),
  report: (d) => ipcRenderer.send('report', d),
});
