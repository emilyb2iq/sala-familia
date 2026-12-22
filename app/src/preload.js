'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// Canal direto com o processo do mouse/teclado (nao passa pela janela principal).
let rcPort = null;
const rcErrFns = [];
let rcStWait = [];
ipcRenderer.on('rc-port', (e) => {
  rcPort = e.ports[0];
  rcPort.onmessage = (m) => {
    const d = m.data || {};
    if (d.t === 'err') rcErrFns.forEach((f) => f(d.why));
    else if (d.t === 'st') { const w = rcStWait; rcStWait = []; w.forEach((r) => r(d)); }
  };
});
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
  rcRelease: () => { if (rcPort) rcPort.postMessage({ t: 'release' }); return ipcRenderer.invoke('rc-release'); },
  rcIn: (ev) => { if (rcPort) rcPort.postMessage(ev); else ipcRenderer.send('rc-in', ev); },
  onRcInErr: (fn) => { rcErrFns.push(fn); ipcRenderer.on('rc-in-err', (_e, m) => fn(m)); },
  rcAdminStatus: () => ipcRenderer.invoke('rc-admin-status'),
  rcAdminSet: (on) => ipcRenderer.invoke('rc-admin-set', on),
  rcInStats: () => {
    if (!rcPort) return ipcRenderer.invoke('rc-in-stats');
    return new Promise((res) => {
      rcStWait.push(res);
      rcPort.postMessage({ t: 'stats?' });
      setTimeout(() => res({ err: 'controle de mouse sem resposta' }), 800);
    });
  },
  testInput: (list) => ipcRenderer.send('test-input', list),
  rcAttention: () => ipcRenderer.send('rc-attention'),
  onBannerEnd: (fn) => ipcRenderer.on('rc-banner-end', () => fn()),
  bannerEnd: () => ipcRenderer.send('rc-banner-end'),
  fullscreen: (on) => ipcRenderer.send('fullscreen', on),
});
