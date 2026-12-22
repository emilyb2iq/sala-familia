'use strict';
// Acesso Remoto FOREX: quem da familia esta com o programa aberto aparece na lista,
// com o ID do motor (RustDesk). Clicou em Controlar: abre o RustDesk ja conectado.

const $ = (id) => document.getElementById(id);
let cfg = null;
let myName = '';
let ws = null;
let wsReady = false;
let eng = { installed: false, running: false, id: '' };
const people = new Map(); // id -> { id, name, state }
const myCid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const log = [];
function ev(s) { if (log.length < 200) log.push(s); }

// ---------- utilidades ----------
function toast(text, kind) {
  const t = document.createElement('div');
  t.className = 'toast ' + (kind || '');
  t.textContent = text;
  $('toasts').append(t);
  ev('aviso: ' + text);
  setTimeout(() => t.classList.add('out'), 3000);
  setTimeout(() => t.remove(), 3600);
}
function showError(title, msg) { $('errTitle').textContent = title; $('errMsg').textContent = msg; $('errModal').classList.remove('hidden'); }
$('errOk').onclick = () => $('errModal').classList.add('hidden');
function setStatus(text, isErr) { $('status').textContent = text; $('status').classList.toggle('err', !!isErr); }
function fmtId(id) { return String(id || '').replace(/(\d{3})(?=\d)/g, '$1 '); }

// ---------- motor deste PC ----------
async function refreshEngine() {
  try { eng = await window.rd.status(); } catch (e) { eng = { installed: false, running: false, id: '' }; }
  const has = await window.rd.hasPass();
  $('myId').textContent = eng.id ? fmtId(eng.id) : '—';
  const st = $('engState');
  if (!eng.installed) { st.textContent = 'Motor não instalado neste PC. Clique em Configurar este PC.'; st.className = 'bad'; }
  else if (!eng.running) { st.textContent = 'Motor instalado, mas o serviço está parado. Clique em Configurar este PC.'; st.className = 'bad'; }
  else { st.textContent = 'Motor ligado: este PC pode ser controlado e controlar.'; st.className = 'ok'; }
  $('passState').textContent = !eng.installed ? '' : (has ? 'Com senha fixa: quem tem a senha entra direto.' : 'Sem senha: cada acesso pede o seu OK aqui.');
  $('btnSetup').textContent = eng.installed && eng.running ? 'Trocar senha' : 'Configurar este PC';
  sendState();
}
function myState() { return { rd: eng.id || '', eng: !!(eng.installed && eng.running) }; }
function sendState() { if (ws && ws.readyState === 1 && wsReady) ws.send(JSON.stringify({ t: 'state', state: myState() })); renderPeople(); }

$('btnSetup').onclick = () => { $('setupPass').value = ''; $('setupMsg').textContent = ''; $('setupModal').classList.remove('hidden'); setTimeout(() => $('setupPass').focus(), 50); };
$('setupCancel').onclick = () => $('setupModal').classList.add('hidden');
$('setupOk').onclick = () => doSetup($('setupPass').value);
async function doSetup(pw) {
  const btn = $('setupOk');
  btn.disabled = true;
  $('setupMsg').textContent = 'Aguardando o aviso do Windows (clique em Sim)...';
  const r = await window.rd.setup({ setPass: true, password: pw });
  btn.disabled = false;
  if (!r.ok) { $('setupMsg').textContent = 'Não deu certo: ' + r.err; ev('setup falhou ' + r.err); return false; }
  $('setupModal').classList.add('hidden');
  toast(pw ? 'Senha fixa gravada neste PC' : 'Pronto: cada acesso vai pedir o seu OK', '');
  ev('setup ok');
  await refreshEngine();
  return true;
}

// ---------- controlar ----------
let passResolve = null;
function askPass(title, text) {
  return new Promise((resolve) => {
    passResolve = resolve;
    $('passTitle').textContent = title;
    $('passText').textContent = text;
    $('passInput').value = '';
    $('passSave').checked = true;
    $('passModal').classList.remove('hidden');
    setTimeout(() => $('passInput').focus(), 50);
  });
}
function closePass(val) { $('passModal').classList.add('hidden'); if (passResolve) { const r = passResolve; passResolve = null; r(val); } }
$('passCancel').onclick = () => closePass(null);
$('passOk').onclick = () => closePass({ pw: $('passInput').value, save: $('passSave').checked });
$('passInput').onkeydown = (e) => { if (e.key === 'Enter') $('passOk').onclick(); };

async function control(key, label, rdId) {
  if (!eng.installed) { showError('Motor não instalado', 'Antes de controlar, clique em "Configurar este PC" (o motor é instalado uma vez).'); return; }
  let pw = await window.rd.savedGet(key);
  if (!pw) {
    const a = await askPass('Controlar ' + label, 'Digite a senha do computador de ' + label + '. Deixe vazio para pedir permissão a quem está lá.');
    if (!a) return;
    pw = a.pw;
    if (pw && a.save) { await window.rd.savedSet(key, pw); renderSaved(); }
  }
  const r = await window.rd.connect(rdId, pw);
  ev('controlar ' + label + ' ' + (r.ok ? 'ok' : r.err) + (pw ? ' com senha' : ' sem senha'));
  if (!r.ok) showError('Não abriu', r.err);
  else toast('Abrindo o controle de ' + label + '...', '');
}
$('btnManual').onclick = () => {
  const id = $('manualId').value.replace(/\s/g, '');
  if (!/^\d{6,12}$/.test(id)) { toast('ID inválido: só números', 'err'); return; }
  control('id:' + id, 'ID ' + fmtId(id), id);
};
$('manualId').onkeydown = (e) => { if (e.key === 'Enter') $('btnManual').onclick(); };

async function renderSaved() {
  const list = $('savedList');
  list.innerHTML = '';
  const keys = await window.rd.savedList();
  if (!keys.length) { const li = document.createElement('li'); li.className = 'mut sm'; li.textContent = 'Nenhuma'; list.append(li); return; }
  for (const k of keys) {
    const li = document.createElement('li');
    const s = document.createElement('span'); s.textContent = k.startsWith('id:') ? 'ID ' + fmtId(k.slice(3)) : k.charAt(0).toUpperCase() + k.slice(1);
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Esquecer';
    b.onclick = async () => { await window.rd.savedDel(k); renderSaved(); };
    li.append(s, b); list.append(li);
  }
}

// ---------- lista da familia ----------
function renderPeople() {
  const ul = $('people');
  ul.innerHTML = '';
  const all = [{ id: myCid, name: myName, state: myState(), me: true }, ...people.values()];
  $('count').textContent = all.length;
  for (const p of all) {
    const li = document.createElement('li');
    const av = document.createElement('div'); av.className = 'avatar'; av.textContent = (p.name || '?').slice(0, 1).toUpperCase();
    const who = document.createElement('div'); who.className = 'who';
    const nm = document.createElement('div'); nm.className = 'pname'; nm.textContent = p.name + (p.me ? ' (você)' : '');
    const sub = document.createElement('div'); sub.className = 'sub';
    const st = p.state || {};
    sub.textContent = st.rd ? 'ID ' + fmtId(st.rd) + (st.eng ? '' : ' (motor parado)') : 'sem motor configurado';
    who.append(nm, sub);
    li.append(av, who);
    if (!p.me) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = 'Controlar';
      b.disabled = !(st.rd && st.eng);
      b.title = b.disabled ? p.name + ' ainda não configurou o motor' : 'Controlar o computador de ' + p.name;
      b.onclick = () => control(p.name.toLowerCase(), p.name, st.rd);
      li.append(b);
    }
    ul.append(li);
  }
}

// ---------- servidor (mesmo da Sala, sala separada "remoto") ----------
const RECONNECT = [300, 1000, 2000, 3000, 5000];
let tries = 0;
function httpBase() { return String(cfg.serverUrl).replace(/^ws/, 'http').replace(/\/+$/, ''); }
function wakePing() { return fetch(httpBase() + '/health', { cache: 'no-store' }).then((r) => r.ok).catch(() => false); }
function connect() {
  const sock = new WebSocket(cfg.serverUrl);
  ws = sock; wsReady = false;
  let opened = false;
  const wake = setTimeout(() => { if (!opened) setStatus('Acordando o servidor, pode levar até 1 minuto...'); }, 4000);
  const keep = setInterval(() => { if (sock.readyState === 1) sock.send(JSON.stringify({ t: 'ka' })); }, 4 * 60 * 1000);
  sock.onopen = () => {
    opened = true; clearTimeout(wake);
    sock.send(JSON.stringify({ t: 'hello-room', room: 'remoto', key: cfg.key, name: myName, cid: myCid, state: myState() }));
  };
  sock.onmessage = (e) => {
    if (sock !== ws) return;
    let m; try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m.t === 'welcome') {
      wsReady = true; tries = 0;
      setStatus('Conectado');
      people.clear();
      for (const p of m.peers) people.set(p.id, p);
      ev('servidor ok, ' + m.peers.length + ' online');
      renderPeople();
    } else if (m.t === 'join') {
      people.set(m.id, { id: m.id, name: m.name, state: m.state }); renderPeople();
    } else if (m.t === 'leave') {
      people.delete(m.id); renderPeople();
    } else if (m.t === 'state') {
      const p = people.get(m.id); if (p) { p.state = m.state; renderPeople(); }
    }
  };
  sock.onclose = (e) => {
    clearTimeout(wake); clearInterval(keep);
    if (sock !== ws) return;
    wsReady = false;
    if (e.code === 4001) { setStatus('Chave da família inválida.', true); return; }
    // Servidor antigo nao conhece esta sala: ignora o pedido e fecha em 10 s.
    if (e.code === 4000 || e.code === 4005) { setStatus('O servidor precisa ser atualizado (Render: Manual Deploy). Tentando de novo...', true); ev('servidor antigo'); }
    else setStatus('Reconectando...', true);
    wakePing();
    const wait = e.code === 4000 || e.code === 4005 ? 30000 : RECONNECT[Math.min(tries, RECONNECT.length - 1)];
    tries++;
    setTimeout(connect, wait);
  };
  sock.onerror = () => {};
}

// ---------- inicio ----------
function askName() {
  return new Promise((resolve) => {
    $('nameModal').classList.remove('hidden');
    const input = $('nameInput');
    setTimeout(() => input.focus(), 50);
    const go = () => { const v = input.value.trim(); if (!v) return; $('nameModal').classList.add('hidden'); resolve(v); };
    $('nameOk').onclick = go;
    input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  });
}

async function main() {
  cfg = await window.rd.config();
  document.title = 'Acesso Remoto FOREX ' + cfg.version;
  if (!cfg.serverUrl || !cfg.key) { setStatus('Programa sem configuração (config.json).', true); return; }
  myName = (cfg.test && cfg.test.name) || localStorage.getItem('nome') || '';
  if (!myName) { myName = await askName(); localStorage.setItem('nome', myName); }
  renderPeople();
  renderSaved();
  await refreshEngine();
  connect();
  wakePing();
  setInterval(wakePing, 5 * 60 * 1000);
  setInterval(refreshEngine, 30000);
  if (cfg.test && cfg.test.out) setInterval(() => window.rd.report({ name: myName, status: $('status').textContent, eng, people: [...people.values()], log }), 1500);
  if (cfg.test && cfg.test.script) runScript(cfg.test.script);
}

// Roteiro de teste (RD_SCRIPT): controla alguem da lista ou por ID.
function runScript(txt) {
  let s = {}; try { s = JSON.parse(txt); } catch (e) { return; }
  if (s.ctl) setTimeout(async () => {
    const p = [...people.values()].find((x) => x.name === s.ctl);
    if (!p) { ev('teste: pessoa nao achada'); return; }
    if (s.pw) await window.rd.savedSet(p.name.toLowerCase(), s.pw);
    control(p.name.toLowerCase(), p.name, p.state.rd);
  }, s.at || 8000);
  if (s.ctl2) setTimeout(() => { const p = [...people.values()].find((x) => x.name === s.ctl2); if (p) control(p.name.toLowerCase(), p.name, p.state.rd); }, (s.at || 8000) + 3000);
}
window.addEventListener('DOMContentLoaded', main);
