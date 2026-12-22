'use strict';
// Acesso Remoto FOREX: lista a familia (servidor da Sala, sala separada "remoto")
// e abre o controle pelo motor RustDesk. Nao tem voz: a conversa continua na Sala.
const { app, BrowserWindow, ipcMain, Menu, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const engine = require('./engine');

if (process.env.RD_USER_DATA) app.setPath('userData', process.env.RD_USER_DATA);
const multi = !!process.env.RD_USER_DATA;
if (!multi && !app.requestSingleInstanceLock()) app.quit();

function loadConfig() {
  const candidates = [path.join(process.resourcesPath || '', 'config.json'), path.join(__dirname, '..', 'config.json'), path.join(__dirname, '..', '..', 'app', 'config.json')];
  let cfg = {};
  for (const p of candidates) {
    try { cfg = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\ufeff/, '')); break; } catch (e) { /* proximo */ }
  }
  if (process.env.SALA_SERVER) cfg.serverUrl = process.env.SALA_SERVER;
  if (process.env.SALA_KEY) cfg.key = process.env.SALA_KEY;
  return cfg;
}

// Dados locais: senhas salvas dos outros PCs (cifradas pelo Windows) e se este PC tem senha.
function dataFile() { return path.join(app.getPath('userData'), 'acesso.json'); }
function readData() { try { return JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch (e) { return { saved: {}, hasPass: false }; } }
function writeData(d) { try { fs.writeFileSync(dataFile(), JSON.stringify(d)); } catch (e) { /* ignora */ } }
function enc(s) { return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : null; }
function dec(s) { try { return safeStorage.decryptString(Buffer.from(s, 'base64')); } catch (e) { return ''; } }

let win;
function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 900, height: 640, minWidth: 720, minHeight: 500,
    backgroundColor: '#0b0f0c', title: 'Acesso Remoto FOREX',
    icon: path.join(__dirname, '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  if (process.env.RD_SHOT) setTimeout(async () => { try { win.setAlwaysOnTop(true); win.show(); win.focus(); await new Promise((r) => setTimeout(r, 800)); fs.writeFileSync(process.env.RD_SHOT, (await win.webContents.capturePage()).toPNG()); } catch (e) { /* ignora */ } }, 9000);
}

app.whenReady().then(() => {
  ipcMain.handle('config', () => ({ ...loadConfig(), version: app.getVersion(), test: { name: process.env.RD_NAME || '', out: process.env.RD_TEST_OUT || '', script: process.env.RD_SCRIPT || '' } }));
  ipcMain.handle('engine-status', () => engine.status());
  ipcMain.handle('engine-setup', async (_e, opts) => {
    const pw = String((opts && opts.password) || '');
    if (pw && (pw.length < 6 || /["\r\n]/.test(pw))) return { ok: false, err: 'A senha precisa ter pelo menos 6 caracteres e nÃ£o pode ter aspas.' };
    const r = await engine.setup(app, { setPass: !!(opts && opts.setPass), password: pw });
    if (r.ok && opts && opts.setPass) { const d = readData(); d.hasPass = !!pw; writeData(d); }
    return r;
  });
  ipcMain.handle('has-pass', () => !!readData().hasPass);
  ipcMain.handle('connect', (_e, id, password) => engine.connect(id, password));
  ipcMain.handle('saved-get', (_e, key) => { const v = (readData().saved || {})[String(key)]; return v ? dec(v) : ''; });
  ipcMain.handle('saved-set', (_e, key, pw) => {
    const e = enc(String(pw || '')); if (!e) return false;
    const d = readData(); d.saved = d.saved || {}; d.saved[String(key)] = e; writeData(d); return true;
  });
  ipcMain.handle('saved-del', (_e, key) => { const d = readData(); if (d.saved) delete d.saved[String(key)]; writeData(d); return true; });
  ipcMain.handle('saved-list', () => Object.keys(readData().saved || {}));
  ipcMain.on('report', (_e, data) => {
    const out = process.env.RD_TEST_OUT;
    if (out) { try { fs.writeFileSync(out, JSON.stringify(data, null, 2)); } catch (e) { /* ignora */ } }
  });
  createWindow();
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
