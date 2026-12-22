'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sala', {
  config: () => ipcRenderer.invoke('config'),
  screens: (opts) => ipcRenderer.invoke('screens', opts),
  report: (d) => ipcRenderer.send('report', d),
  // acesso remoto
  rcPassStatus: () => ipcRenderer.invoke('rc-pass-status'),
  rcPassSet: (p) => ipcRenderer.invoke('rc-pass-set', p),
  rcPassCheck: (p) => ipcRenderer.invoke('rc-pass-check', p),
  rcSavedGet: (n) => ipcRenderer.invoke('rc-saved-get', n),
  rcSavedSet: (n, p) => ipcRenderer.invoke('rc-saved-set', n, p),
  rcSavedDel: (n) => ipcRenderer.invoke('rc-saved-del', n),
  rcSavedList: () => ipcRenderer.invoke('rc-saved-list'),
  rcStart: (o) => ipcRenderer.invoke('rc-start', o),
  rcDisplay: (id) => ipcRenderer.invoke('rc-display', id),
  rcStop: () => ipcRenderer.invoke('rc-stop'),
  rcRelease: () => ipcRenderer.invoke('rc-release'),
  rcIn: (ev) => ipcRenderer.send('rc-in', ev),
  onRcInErr: (fn) => ipcRenderer.on('rc-in-err', (_e, m) => fn(m)),
  rcAdminStatus: () => ipcRenderer.invoke('rc-admin-status'),
  rcAdminSet: (on) => ipcRenderer.invoke('rc-admin-set', on),
  rcInStats: () => ipcRenderer.invoke('rc-in-stats'),
  testInput: (list) => ipcRenderer.send('test-input', list),
  rcAttention: () => ipcRenderer.send('rc-attention'),
  onBannerEnd: (fn) => ipcRenderer.on('rc-banner-end', () => fn()),
  bannerEnd: () => ipcRenderer.send('rc-banner-end'),
  fullscreen: (on) => ipcRenderer.send('fullscreen', on),
});
