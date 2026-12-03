'use strict';
const { app, BrowserWindow, ipcMain, desktopCapturer, screen, session, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

// Modo teste: microfone falso, sem pedir nada.
if (process.env.SALA_FAKE_MEDIA === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
if (process.env.SALA_USER_DATA) app.setPath('userData', process.env.SALA_USER_DATA);

const multi = !!process.env.SALA_USER_DATA;
if (!multi && !app.requestSingleInstanceLock()) app.quit();

function loadConfig() {
  const candidates = [
    path.join(process.resourcesPath || '', 'config.json'),
    path.join(__dirname, '..', 'config.json'),
  ];
  let cfg = {};
  for (const p of candidates) {
    try { cfg = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); break; } catch (e) { /* tenta o proximo */ }
  }
  if (process.env.SALA_SERVER) cfg.serverUrl = process.env.SALA_SERVER;
  if (process.env.SALA_KEY) cfg.key = process.env.SALA_KEY;
  return cfg;
}

let win;
function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1100, height: 700, minWidth: 760, minHeight: 520,
    backgroundColor: '#0b0f0c',
    title: 'Sala da Família',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false, // nao deixa o audio engasgar em segundo plano
    },
  });
  if (!process.env.SALA_TEST_OUT) win.maximize(); // telas lado a lado precisam de espaco
  win.loadFile(path.join(__dirname, 'index.html'));
  // So em teste: salva uma foto da janela para conferir o visual.
  if (process.env.SALA_SHOT) {
    setTimeout(() => {
      win.webContents.capturePage().then((img) => fs.writeFileSync(process.env.SALA_SHOT, img.toPNG())).catch(() => {});
    }, Number(process.env.SALA_SHOT_MS || 25000));
  }
}

app.whenReady().then(() => {
  // So o microfone e permitido; o resto e negado.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media');
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  ipcMain.handle('config', () => ({
    ...loadConfig(),
    test: {
      out: process.env.SALA_TEST_OUT || '',
      name: process.env.SALA_NAME || '',
      autoshare: process.env.SALA_AUTOSHARE === '1',
      sharekeep: process.env.SALA_AUTOSHARE === '2',
      score: process.env.SALA_SCORE || '',
      shareAt: Number(process.env.SALA_SHARE_AT || 0),
      block: process.env.SALA_TEST_BLOCK || '', // simula pane: 'oferta' ou 'enderecos'
    },
  }));

  ipcMain.handle('screens', async () => {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay().id;
    const sources = await desktopCapturer.getSources({
      types: ['screen'], thumbnailSize: { width: 480, height: 270 },
    });
    return sources.map((s, i) => {
      const d = displays.find((x) => String(x.id) === s.display_id) || displays[i];
      return {
        id: s.id,
        label: 'Tela ' + (i + 1) + (d ? ' (' + d.size.width + 'x' + d.size.height + ')' : '') +
          (d && d.id === primary ? ' - principal' : ''),
        thumb: s.thumbnail.toDataURL(),
      };
    });
  });

  ipcMain.on('report', (_e, data) => {
    const out = process.env.SALA_TEST_OUT;
    if (out) { try { fs.writeFileSync(out, JSON.stringify(data, null, 2)); } catch (e) { /* ignora */ } }
  });

  createWindow();
});

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
app.on('window-all-closed', () => app.quit());
