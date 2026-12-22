'use strict';
const { app, BrowserWindow, ipcMain, desktopCapturer, screen, session, Menu, safeStorage, powerSaveBlocker, utilityProcess, MessageChannelMain } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const input = require('./input');
const { execFile, spawn } = require('child_process');

// Modo teste: microfone falso, sem pedir nada.
if (process.env.SALA_FAKE_MEDIA === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
if (process.env.SALA_USER_DATA) app.setPath('userData', process.env.SALA_USER_DATA);
// O programa mudou de nome (Sala da Familia -> Sala de Operacoes FOREX): continua usando
// a mesma pasta de dados, assim nome, placar e senhas nao se perdem.
else app.setPath('userData', path.join(app.getPath('appData'), 'Sala da Familia'));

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
    title: 'Sala de Operações FOREX',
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
  if (/pinWin/.test(process.env.SALA_RC || '')) { win.setBounds({ x: 100, y: 100, width: 900, height: 600 }); win.setAlwaysOnTop(true); win.on('minimize', () => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'teste-min.txt'), 'minimizou\n'); } catch (e) { /* ignora */ } }); }
  if (!process.env.SALA_TEST_OUT) win.maximize(); // telas lado a lado precisam de espaco
  win.loadFile(path.join(__dirname, 'index.html'));
  // Fechou a Sala: some o aviso de acesso remoto e nada fica apertado.
  win.on('closed', () => { win = null; input.releaseAll(); closeBanner(); });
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
      rc: process.env.SALA_RC || '', // acesso remoto em teste (JSON)
    },
  }));

  ipcMain.handle('screens', (_e, opts) => listScreens(opts && opts.thumbs === false));
  registerRemote();

  ipcMain.on('report', (_e, data) => {
    const out = process.env.SALA_TEST_OUT;
    if (out) { try { fs.writeFileSync(out, JSON.stringify(data, null, 2)); } catch (e) { /* ignora */ } }
  });

  createWindow();
});

async function listScreens(noThumbs) {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay().id;
  const sources = await desktopCapturer.getSources({
    types: ['screen'], thumbnailSize: noThumbs ? { width: 0, height: 0 } : { width: 480, height: 270 },
  });
  return sources.map((s, i) => {
    const d = displays.find((x) => String(x.id) === s.display_id) || displays[i];
    return {
      id: s.id,
      displayId: d ? d.id : null,
      primary: !!(d && d.id === primary),
      label: 'Tela ' + (i + 1) + (d ? ' (' + d.size.width + 'x' + d.size.height + ')' : '') +
        (d && d.id === primary ? ' - principal' : ''),
      thumb: noThumbs ? '' : s.thumbnail.toDataURL(),
    };
  });
}

// ---------- acesso remoto ----------
// Senha deste PC: guardada so como resumo (scrypt), nunca a senha em si.
// Senhas dos outros PCs que eu salvei: cifradas pelo Windows (DPAPI), so este usuario abre.
const remoteFile = () => path.join(app.getPath('userData'), 'acesso-remoto.json');
function readRemote() {
  try { return JSON.parse(fs.readFileSync(remoteFile(), 'utf8')); } catch (e) { return {}; }
}
function writeRemote(data) {
  fs.writeFileSync(remoteFile(), JSON.stringify(data, null, 2));
}
const failures = []; // horarios das senhas erradas (trava apos 5 em 10 min)
let banner = null;
let blocker = null;
let ctlDisplayId = null;

function displayRect() {
  const displays = screen.getAllDisplays();
  const d = displays.find((x) => x.id === ctlDisplayId) || screen.getPrimaryDisplay();
  return screen.dipToScreenRect(null, d.bounds); // pixels fisicos, como o Windows usa
}

// Marca do proprio Windows (compatibilidade) que faz este .exe abrir como administrador.
const LAYERS = 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers';
function adminAlwaysGet() {
  return new Promise((res) => {
    execFile('reg', ['query', LAYERS, '/v', process.execPath], { windowsHide: true }, (err, out) => res(!err && /RUNASADMIN/i.test(String(out))));
  });
}
function adminAlwaysSet(on) {
  const args = on ? ['add', LAYERS, '/v', process.execPath, '/t', 'REG_SZ', '/d', '~ RUNASADMIN', '/f'] : ['delete', LAYERS, '/v', process.execPath, '/f'];
  return new Promise((res) => execFile('reg', args, { windowsHide: true }, (err) => res(!err || !on)));
}
// Fecha e abre de novo como administrador. Se a pessoa disser Nao no aviso do
// Windows, desfaz a marca e abre normal (a Sala nunca fica fechada).
function relaunchAsAdmin() {
  const exe = process.execPath.replace(/'/g, "''");
  const key = LAYERS;
  const ps = "Start-Sleep -Milliseconds 1500; try { Start-Process -FilePath '" + exe + "' -Verb RunAs -ErrorAction Stop } catch { " +
    "reg delete '" + key + "' /v '" + exe + "' /f | Out-Null; Start-Process -FilePath '" + exe + "' }";
  try {
    spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch (e) { return; }
  setTimeout(() => app.quit(), 300);
}

// Processo do mouse/teclado (inject.js), com canal direto para a janela.
let injector = null;
function sendRect() { if (injector) { try { injector.postMessage({ t: 'rect', rect: displayRect() }); } catch (e) { /* ignora */ } } }
function ensureInjector() {
  if (!injector && win && !process.env.SALA_NO_INJECTOR) {
    try {
      const child = utilityProcess.fork(path.join(__dirname, 'inject.js'), [], { serviceName: 'Sala controle remoto' });
      child.on('exit', () => { if (injector === child) injector = null; });
      const { port1, port2 } = new MessageChannelMain();
      child.postMessage({ t: 'port' }, [port1]);
      win.webContents.postMessage('rc-port', null, [port2]);
      injector = child;
    } catch (e) { injector = null; }
  }
  sendRect();
}
app.whenReady().then(() => {
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, sendRect);
});
const inStats = { n: 0, ok: 0, fail: 0, err: '' };
// Falha ao mexer o mouse/teclado: avisa quem controla (no maximo a cada 3 s).
let lastFail = 0;
function inputFail(e) {
  const now = Date.now();
  if (now - lastFail < 3000 || !win) return;
  lastFail = now;
  try { win.webContents.send('rc-in-err', String(e && e.message || e)); } catch (err) { /* ignora */ }
}

function showBanner(name) {
  closeBanner();
  const d = screen.getAllDisplays().find((x) => x.id === ctlDisplayId) || screen.getPrimaryDisplay();
  const w = 430, h = 40;
  banner = new BrowserWindow({
    width: w, height: h, x: Math.round(d.workArea.x + (d.workArea.width - w) / 2), y: d.workArea.y + 4,
    frame: false, resizable: false, movable: true, alwaysOnTop: true, skipTaskbar: true, focusable: false,
    transparent: true, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  banner.setAlwaysOnTop(true, 'screen-saver');
  banner.loadFile(path.join(__dirname, 'banner.html'), { query: { n: String(name || '').slice(0, 24) } });
  banner.once('ready-to-show', () => banner && banner.showInactive());
  banner.on('closed', () => { banner = null; });
}
function closeBanner() {
  if (banner) { try { banner.destroy(); } catch (e) { /* ignora */ } banner = null; }
}

function registerRemote() {
  ipcMain.handle('rc-pass-status', () => ({ has: !!readRemote().pass }));
  ipcMain.handle('rc-pass-set', (_e, pass) => {
    const data = readRemote();
    pass = String(pass || '');
    if (!pass) delete data.pass;
    else {
      if (pass.length < 4) return { ok: false, msg: 'Use pelo menos 4 caracteres.' };
      const salt = crypto.randomBytes(16);
      data.pass = { salt: salt.toString('hex'), hash: crypto.scryptSync(pass, salt, 32).toString('hex') };
    }
    writeRemote(data);
    return { ok: true };
  });
  ipcMain.handle('rc-pass-check', (_e, pass) => {
    const data = readRemote();
    if (!data.pass) return 'sem-senha';
    const now = Date.now();
    while (failures.length && now - failures[0] > 10 * 60 * 1000) failures.shift();
    if (failures.length >= 5) return 'bloqueado';
    const salt = Buffer.from(data.pass.salt, 'hex');
    const got = crypto.scryptSync(String(pass || ''), salt, 32);
    const want = Buffer.from(data.pass.hash, 'hex');
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) { failures.length = 0; return 'ok'; }
    failures.push(now);
    return failures.length >= 5 ? 'bloqueado' : 'senha';
  });

  const canCipher = () => { try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; } };
  ipcMain.handle('rc-saved-get', (_e, name) => {
    const s = (readRemote().saved || {})[String(name || '').toLowerCase()];
    if (!s || !canCipher()) return null;
    try { return safeStorage.decryptString(Buffer.from(s, 'base64')); } catch (e) { return null; }
  });
  ipcMain.handle('rc-saved-set', (_e, name, pass) => {
    if (!canCipher()) return false;
    const data = readRemote();
    data.saved = data.saved || {};
    data.saved[String(name || '').toLowerCase()] = safeStorage.encryptString(String(pass || '')).toString('base64');
    writeRemote(data);
    return true;
  });
  ipcMain.handle('rc-saved-del', (_e, name) => {
    const data = readRemote();
    if (data.saved) delete data.saved[String(name || '').toLowerCase()];
    writeRemote(data);
    return true;
  });
  ipcMain.handle('rc-saved-list', () => Object.keys(readRemote().saved || {}));

  // Comeca a ser controlado: aviso fixo na tela e PC sem dormir.
  ipcMain.handle('rc-start', (_e, opts) => {
    let inputErr = '';
    try { if (!process.env.SALA_INPUT_DRY) input.load(); } catch (e) { inputErr = String(e && e.message || e); }
    ctlDisplayId = opts && opts.displayId != null ? Number(opts.displayId) : null;
    ensureInjector();
    showBanner(opts && opts.name);
    if (blocker === null || !powerSaveBlocker.isStarted(blocker)) blocker = powerSaveBlocker.start('prevent-display-sleep');
    return { ok: !inputErr, err: inputErr };
  });
  ipcMain.handle('rc-display', (_e, displayId) => { ctlDisplayId = displayId != null ? Number(displayId) : null; sendRect(); return true; });
  ipcMain.handle('rc-stop', () => {
    input.releaseAll();
    if (injector) injector.postMessage({ t: 'release' });
    closeBanner();
    if (blocker !== null && powerSaveBlocker.isStarted(blocker)) powerSaveBlocker.stop(blocker);
    blocker = null;
    return true;
  });
  // Abrir a Sala sempre como administrador (para controlar Profit/MT5 abertos assim).
  ipcMain.handle('rc-admin-status', async () => ({ elevated: input.isElevated(), always: await adminAlwaysGet(), packaged: app.isPackaged }));
  ipcMain.handle('rc-admin-set', async (_e, on) => {
    if (!app.isPackaged) return { ok: false, err: 'so no programa instalado' };
    const ok = await adminAlwaysSet(!!on);
    if (ok && on && !input.isElevated()) relaunchAsAdmin();
    return { ok };
  });
  ipcMain.handle('rc-release', () => { input.releaseAll(); if (injector) injector.postMessage({ t: 'release' }); return true; });
  ipcMain.on('rc-in', (_e, ev) => {
    if (injector) { injector.postMessage({ t: 'in', ev }); return; }
    inStats.n++;
    try { input.handle(ev, ev && ev.t === 'rc-m' ? displayRect() : null); inStats.ok++; } catch (e) { inStats.fail++; inStats.err = String(e && e.message || e).slice(0, 200); inputFail(e); }
  });
  ipcMain.handle('rc-in-stats', () => ({ ...inStats, admin: input.isElevated() }));
  // So para teste: mouse e teclado "de verdade" dentro da janela da Sala.
  ipcMain.on('test-input', (_e, list) => {
    if (!process.env.SALA_RC || !win) return;
    for (const ev of list || []) { try { win.webContents.sendInputEvent(ev); } catch (e) { /* ignora */ } }
  });
  // Botao "Encerrar" do aviso na tela.
  ipcMain.on('rc-banner-end', () => { if (win) win.webContents.send('rc-banner-end'); });
  // Pedido de acesso: traz a Sala para frente para a pessoa ver.
  ipcMain.on('rc-attention', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show(); win.focus(); win.flashFrame(true);
    setTimeout(() => { try { win.flashFrame(false); } catch (e) { /* ignora */ } }, 8000);
  });
  ipcMain.on('fullscreen', (_e, on) => { if (win) win.setFullScreen(!!on); });
}

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
app.on('window-all-closed', () => app.quit());
