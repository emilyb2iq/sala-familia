'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rd', {
  config: () => ipcRenderer.invoke('config'),
  status: () => ipcRenderer.invoke('engine-status'),
  setup: (o) => ipcRenderer.invoke('engine-setup', o),
  hasPass: () => ipcRenderer.invoke('has-pass'),
  connect: (id, pw) => ipcRenderer.invoke('connect', id, pw),
  savedGet: (k) => ipcRenderer.invoke('saved-get', k),
  savedSet: (k, p) => ipcRenderer.invoke('saved-set', k, p),
  savedDel: (k) => ipcRenderer.invoke('saved-del', k),
  savedList: () => ipcRenderer.invoke('saved-list'),
  report: (d) => ipcRenderer.send('report', d),
});
