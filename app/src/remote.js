'use strict';
// Acesso remoto (controlar o computador de outra pessoa da sala).
// A tela vai so para quem controla, e mouse e teclado vao por um canal direto
// (DataChannel) entre os dois PCs. Nada disso passa pelo servidor.
// Sem tempo limite: so termina no botao "Sair do acesso remoto" (quem controla)
// ou "Encerrar" (quem e controlado). Se a conexao cair, retoma sozinho.

const RC_GRACE_MS = 10 * 60 * 1000; // quanto o PC controlado espera quem controla voltar
const RC_ASK_MS = 60 * 1000;        // tempo para clicar em Permitir
const RC_EMPTY_OUT = { peerId: null, name: '', token: null, stream: null, track: null, sources: [], cur: 0, grace: null };
const RC_EMPTY_IN = { peerId: null, name: '', token: null, streamId: null, screens: [], cur: 0, waiting: false, savePass: null, usedSaved: false, full: false };
let rcOut = { ...RC_EMPTY_OUT }; // eu sou controlado
let rcIn = { ...RC_EMPTY_IN };   // eu controlo
let rcAsk = null;                // pedido esperando eu clicar em Permitir
let rcTest = {};
const rcLog = [];
function rcEv(s) { if (rcLog.length < 200) rcLog.push(Math.round(performance.now()) + ':' + s); }

function rcRandom(n) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
}
function dcSend(peer, obj) {
  if (!peer || !peer.dc || peer.dc.readyState !== 'open') return false;
  try { peer.dc.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
}
function rcDcOpen(id) { const p = peers.get(id); return !!(p && p.dc && p.dc.readyState === 'open'); }

// Canal direto criado junto com a conexao de voz (mesmo numero nos dois lados,
// assim nao precisa de negociacao extra).
function rcSetupDc(peer) {
  if (peer.dc) return;
  let dc;
  try { dc = peer.pc.createDataChannel('ctl', { negotiated: true, id: 7, ordered: true }); } catch (e) { return; }
  peer.dc = dc;
  // Canal so do movimento do mouse: sem fila e sem reenvio. Um movimento perdido
  // ja foi superado pelo proximo; esperar por ele so atrasaria o cursor.
  try {
    const mv = peer.pc.createDataChannel('mv', { negotiated: true, id: 8, ordered: false, maxRetransmits: 0 });
    mv.onmessage = (e) => {
      if (!(rcOut.token && rcOut.peerId === peer.id)) return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m && m.t === 'rc-m') window.sala.rcIn(m);
    };
    peer.mv = mv;
  } catch (e) { /* sem canal rapido: usa o normal */ }
  dc.onopen = () => {
    if (peers.get(peer.id) !== peer) return;
    peer.ev('canal aberto');
    dcSend(peer, { t: 'hi', rc: 1 });
    // Conexao refeita no meio do acesso: retoma sem pedir de novo.
    if (rcIn.token && rcIn.peerId === peer.id) { rcEv('retomando'); dcSend(peer, { t: 'rc-req', resume: rcIn.token }); }
    rcRefreshBar();
  };
  dc.onclose = () => {
    rcEv('canal fechou ' + peer.name);
    if (rcOut.token && rcOut.peerId === peer.id && !rcDcOpen(peer.id) && !rcOut.grace) {
      // Quem controla caiu: espera ele voltar; se nao voltar, encerra sozinho.
      rcOut.grace = setTimeout(() => rcStopOut(false, 'Acesso remoto encerrado (conexão não voltou)'), RC_GRACE_MS);
    }
    rcRefreshBar();
  };
  dc.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch (err) { return; }
    if (!m || typeof m.t !== 'string') return;
    rcMessage(peers.get(peer.id) || peer, m);
  };
}

function rcMessage(peer, m) {
  switch (m.t) {
    case 'hi': if (!peer.rc) { peer.rc = true; renderPeople(); } break;
    // ---- chegam em quem e controlado ----
    case 'rc-req': rcOnRequest(peer, m); break;
    case 'rc-m': case 'rc-b': case 'rc-w': case 'rc-k': case 'rc-combo':
      if (rcOut.token && rcOut.peerId === peer.id) window.sala.rcIn(m);
      break;
    case 'rc-screen': if (rcOut.token && rcOut.peerId === peer.id) rcSwitchScreen(Number(m.i)); break;
    case 'rc-release': if (rcOut.token && rcOut.peerId === peer.id) window.sala.rcRelease(); break;
    case 'rc-end-ctl': if (rcOut.token && rcOut.peerId === peer.id) rcStopOut(false, peer.name + ' saiu do acesso remoto'); break;
    // ---- chegam em quem controla ----
    case 'rc-needpass': if (rcIn.peerId === peer.id) rcShowPass(peer, 'O computador de ' + peer.name + ' tem senha.'); break;
    case 'rc-no': rcOnRefused(peer, m.why); break;
    case 'rc-ok': rcOnGranted(peer, m); break;
    case 'rc-cur': if (rcIn.peerId === peer.id) { rcIn.cur = Number(m.cur) || 0; rcRenderScreens(); } break;
    case 'rc-end-out': if (rcIn.peerId === peer.id) rcCloseView(false, peer.name + ' encerrou o acesso remoto'); break;
    default: break;
  }
}

// ======================= quem e controlado =======================
async function rcOnRequest(peer, m) {
  rcEv('pedido de ' + peer.name + (m.resume ? ' (retomar)' : '') + (m.pass ? ' com senha' : '') + (m.ask ? ' pedir' : ''));
  if (m.resume) {
    if (rcOut.token && m.resume === rcOut.token && rcOut.peerId === peer.id) rcResumeOut(peer);
    else dcSend(peer, { t: 'rc-no', why: 'expirou' });
    return;
  }
  if (rcOut.token) {
    if (rcOut.peerId === peer.id) rcResumeOut(peer); // ja estava liberado
    else dcSend(peer, { t: 'rc-no', why: 'ocupado' });
    return;
  }
  if (rcAsk) { if (rcAsk.peerId !== peer.id) dcSend(peer, { t: 'rc-no', why: 'ocupado' }); return; }
  const st = await window.sala.rcPassStatus();
  if (st.has && !m.ask) {
    if (!m.pass) { dcSend(peer, { t: 'rc-needpass' }); return; }
    const r = await window.sala.rcPassCheck(String(m.pass));
    if (r === 'ok') { rcGrant(peer); return; }
    dcSend(peer, { t: 'rc-no', why: r === 'bloqueado' ? 'bloqueado' : 'senha' });
    return;
  }
  rcShowAsk(peer);
}

function rcBeep() {
  try {
    const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.25);
  } catch (e) { /* ignora */ }
}

function rcShowAsk(peer) {
  const id = peer.id;
  const end = Date.now() + RC_ASK_MS;
  $('rcAskTitle').textContent = peer.name + ' quer controlar seu computador';
  $('rcAskModal').classList.remove('hidden');
  window.sala.rcAttention();
  rcBeep();
  const tick = () => { $('rcAskTimer').textContent = 'Recusa sozinho em ' + Math.max(0, Math.ceil((end - Date.now()) / 1000)) + ' s.'; };
  tick();
  rcAsk = { peerId: id, timer: setInterval(() => { tick(); if (Date.now() >= end) answer(false); }, 500) };
  function answer(ok) {
    if (!rcAsk || rcAsk.peerId !== id) return;
    clearInterval(rcAsk.timer); rcAsk = null;
    $('rcAskModal').classList.add('hidden');
    const p = peers.get(id);
    if (!p) return;
    if (ok) rcGrant(p); else dcSend(p, { t: 'rc-no', why: 'recusou' });
  }
  $('rcAskYes').onclick = () => answer(true);
  $('rcAskNo').onclick = () => answer(false);
  if (rcTest.accept) setTimeout(() => answer(true), 1500);
  if (rcTest.refuse) setTimeout(() => answer(false), 1500);
}
function rcHideAskFor(id) {
  if (!rcAsk || rcAsk.peerId !== id) return;
  clearInterval(rcAsk.timer); rcAsk = null; $('rcAskModal').classList.add('hidden');
}

async function rcCapture(sourceId) {
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 2560, maxHeight: 1440, maxFrameRate: 60 } },
    });
    const t = s.getVideoTracks()[0];
    try { t.contentHint = 'detail'; } catch (e) { /* ignora */ }
    return t;
  } catch (e) { rcEv('captura falhou ' + e); return null; }
}

async function rcGrant(peer) {
  const sources = await window.sala.screens({ thumbs: false });
  let idx = sources.findIndex((s) => s.primary);
  if (idx < 0) idx = 0;
  const track = sources.length ? await rcCapture(sources[idx].id) : null;
  const p = peers.get(peer.id);
  if (!track || !p) { if (track) track.stop(); dcSend(p || peer, { t: 'rc-no', why: 'semtela' }); return; }
  rcOut = { peerId: p.id, name: p.name, token: rcRandom(16), stream: new MediaStream([track]), track, sources, cur: idx, grace: null };
  track.onended = () => rcStopOut(true, 'Captura da tela parou; acesso remoto encerrado');
  await window.sala.rcStart({ displayId: sources[idx].displayId, name: p.name });
  rcEv('liberado para ' + p.name);
  rcSendOk(p);
  rcAddCtlTo(p);
  toast(p.name + ' está controlando seu computador', '');
  renderPeople();
}
function rcSendOk(peer) {
  dcSend(peer, { t: 'rc-ok', token: rcOut.token, stream: rcOut.stream.id, screens: rcOut.sources.map((s) => s.label), cur: rcOut.cur });
}
// Coloca a tela de controle so na conexao com quem controla.
function rcAddCtlTo(peer) {
  if (!rcOut.track || rcOut.peerId !== peer.id || !peer.ready) return;
  if (peer.pc.getSenders().some((s) => s.track === rcOut.track)) return;
  try { peer.pc.addTrack(rcOut.track, rcOut.stream); } catch (e) { rcEv('addTrack falhou ' + e); }
}
function rcResumeOut(peer) {
  if (rcOut.grace) { clearTimeout(rcOut.grace); rcOut.grace = null; }
  rcEv('retomado por ' + peer.name);
  rcSendOk(peer);
  rcAddCtlTo(peer);
}

async function rcSwitchScreen(i) {
  const sources = await window.sala.screens({ thumbs: false });
  if (!(i >= 0 && i < sources.length) || !rcOut.token) return;
  const track = await rcCapture(sources[i].id);
  if (!track || !rcOut.token) { if (track) track.stop(); return; }
  const old = rcOut.track;
  const peer = peers.get(rcOut.peerId);
  const sender = peer && peer.pc.getSenders().find((s) => s.track === old);
  if (sender) { try { await sender.replaceTrack(track); } catch (e) { rcEv('troca falhou ' + e); } }
  rcOut.stream.removeTrack(old); rcOut.stream.addTrack(track);
  old.onended = null; old.stop();
  track.onended = () => rcStopOut(true, 'Captura da tela parou; acesso remoto encerrado');
  rcOut.track = track; rcOut.sources = sources; rcOut.cur = i;
  await window.sala.rcDisplay(sources[i].displayId);
  rcEv('trocou para tela ' + (i + 1));
  if (peer) { dcSend(peer, { t: 'rc-cur', cur: i, screens: sources.map((s) => s.label) }); if (!sender) rcAddCtlTo(peer); }
}

function rcStopOut(notify, msg) {
  if (!rcOut.token) return;
  const peer = peers.get(rcOut.peerId);
  if (notify && peer) dcSend(peer, { t: 'rc-end-out' });
  if (peer) {
    const s = peer.pc.getSenders().find((x) => x.track === rcOut.track);
    if (s) { try { peer.pc.removeTrack(s); } catch (e) { /* ignora */ } }
  }
  if (rcOut.track) { rcOut.track.onended = null; rcOut.track.stop(); }
  if (rcOut.grace) clearTimeout(rcOut.grace);
  rcEv('encerrado (controlado)');
  rcOut = { ...RC_EMPTY_OUT };
  window.sala.rcStop();
  if (msg) toast(msg, '');
  renderPeople();
}

// ======================= quem controla =======================
async function rcRequest(peer, opts) {
  opts = opts || {};
  if (rcIn.token && rcIn.peerId === peer.id) { rcOpenView(); return; }
  if (rcIn.token) { toast('Saia do acesso a ' + rcIn.name + ' antes', ''); return; }
  if (rcIn.waiting && rcIn.peerId === peer.id && !opts.pass && !opts.ask) return;
  let pass = opts.pass;
  let usedSaved = false;
  if (pass == null && !opts.ask) { pass = await window.sala.rcSavedGet(peer.name); usedSaved = !!pass; }
  rcIn = { ...RC_EMPTY_IN, peerId: peer.id, name: peer.name, waiting: true, savePass: opts.save ? opts.pass : null, usedSaved };
  if (!dcSend(peer, { t: 'rc-req', pass: pass || null, ask: !!opts.ask })) {
    rcIn = { ...RC_EMPTY_IN };
    toast('Ainda sem conexão direta com ' + peer.name + '. Tente em alguns segundos.', '');
    return;
  }
  rcEv('pediu acesso a ' + peer.name + (pass ? ' com senha' : ''));
  toast((pass ? 'Entrando no computador de ' : 'Pedindo acesso a ') + peer.name + '...', '');
  const id = peer.id;
  setTimeout(() => { if (rcIn.waiting && rcIn.peerId === id && !rcIn.token) { rcIn = { ...RC_EMPTY_IN }; renderPeople(); } }, RC_ASK_MS + 15000);
  renderPeople();
}

function rcOnRefused(peer, why) {
  if (rcIn.peerId !== peer.id) return;
  rcEv('recusado: ' + why);
  const wasOn = !!rcIn.token;
  const usedSaved = rcIn.usedSaved;
  rcIn = { ...RC_EMPTY_IN };
  renderPeople();
  if (why === 'senha') {
    if (usedSaved) window.sala.rcSavedDel(peer.name);
    rcShowPass(peer, usedSaved ? 'A senha salva não vale mais. Digite a nova senha.' : 'Senha errada. Tente de novo.');
  } else if (why === 'bloqueado') {
    showError('Muitas senhas erradas', 'O computador de ' + peer.name + ' travou o acesso por senha por 10 minutos. Você ainda pode pedir para ele permitir.');
  } else if (why === 'recusou') {
    toast(peer.name + ' recusou o acesso', 'loss');
  } else if (why === 'ocupado') {
    toast(peer.name + ' já está sendo controlado por outra pessoa', '');
  } else if (why === 'semtela') {
    showError('Sem tela', 'Não consegui capturar a tela do computador de ' + peer.name + '.');
  } else if (why === 'expirou') {
    // O outro lado nao tem mais o acesso (ex.: reabriu o programa): pede de novo sozinho.
    if (wasOn || $('rcView').classList.contains('hidden') === false) rcHideView();
    rcRequest(peer);
  }
}

function rcOnGranted(peer, m) {
  if (rcIn.peerId !== peer.id) { dcSend(peer, { t: 'rc-end-ctl' }); return; } // ja desisti
  if (rcIn.savePass) { window.sala.rcSavedSet(peer.name, rcIn.savePass); rcIn.savePass = null; }
  const first = !rcIn.token;
  rcIn.token = String(m.token || '');
  rcIn.streamId = String(m.stream || '');
  rcIn.screens = Array.isArray(m.screens) ? m.screens.map(String) : [];
  rcIn.cur = Number(m.cur) || 0;
  rcIn.waiting = false;
  rcEv((first ? 'liberado por ' : 'retomado com ') + peer.name);
  rcOpenView();
  rcAttach();
  renderPeople();
}

// Liga a tela recebida ao video do controle (separada das telas compartilhadas).
function rcAttach() {
  const peer = peers.get(rcIn.peerId);
  const st = peer && peer.streams && peer.streams.get(rcIn.streamId);
  const v = $('rcVideo');
  if (st) {
    if (v.srcObject !== st) v.srcObject = st;
    // Menor atraso possivel: o video nao espera acumular quadros.
    for (const r of peer.pc.getReceivers()) {
      if (r.track && st.getTracks().includes(r.track)) { try { r.jitterBufferTarget = 0; } catch (e) { /* ignora */ } try { r.playoutDelayHint = 0; } catch (e) { /* ignora */ } }
    }
    // Se essa mesma tela tinha virado "tela compartilhada", tira de la.
    if (peer.videoStream && peer.videoStream.id === rcIn.streamId) {
      peer.videoStream = [...peer.streams.values()].find((s) => s.id !== rcIn.streamId && s.getVideoTracks().length) || null;
      updateTile(peer);
    }
  }
  rcRefreshBar();
}
// Chamado quando chega um video: true se for a tela do controle.
function rcClaimStream(peer, st) {
  if (rcIn.peerId === peer.id && rcIn.streamId && st.id === rcIn.streamId) { rcAttach(); return true; }
  return false;
}

function rcOpenView() {
  const view = $('rcView');
  $('rcTitle').textContent = 'Controlando ' + rcIn.name;
  view.classList.remove('hidden');
  rcRenderScreens();
  rcBindInput();
  rcRefreshBar();
  setTimeout(() => $('rcStage').focus(), 30);
}
function rcHideView() {
  rcReleaseLocal();
  $('rcView').classList.add('hidden');
  if (rcIn.full) { window.sala.fullscreen(false); rcIn.full = false; }
  $('rcVideo').srcObject = null;
}
function rcCloseView(notify, msg) {
  const peer = peers.get(rcIn.peerId);
  if (notify && peer) { rcReleaseLocal(); dcSend(peer, { t: 'rc-end-ctl' }); }
  rcHideView();
  rcEv('encerrado (controlador)');
  rcIn = { ...RC_EMPTY_IN };
  if (msg) toast(msg, '');
  renderPeople();
}

function rcRenderScreens() {
  const box = $('rcScreens');
  box.innerHTML = '';
  if (rcIn.screens.length < 2) return;
  rcIn.screens.forEach((label, i) => {
    const b = document.createElement('button');
    b.className = 'btn sm' + (i === rcIn.cur ? ' sel' : '');
    b.textContent = 'Tela ' + (i + 1);
    b.title = label;
    b.onclick = () => { rcSendIn({ t: 'rc-screen', i }); $('rcStage').focus(); };
    box.append(b);
  });
}

// Barra de cima: estado da conexao, atraso e quadros por segundo.
let rcStatTimer = null;
function rcRefreshBar() {
  const on = !$('rcView').classList.contains('hidden');
  const el = $('rcState');
  if (!on) { if (rcStatTimer) { clearInterval(rcStatTimer); rcStatTimer = null; } return; }
  const v = $('rcVideo');
  const ok = rcDcOpen(rcIn.peerId);
  $('rcWait').style.display = v.srcObject && v.videoWidth ? 'none' : 'grid';
  $('rcWait').textContent = ok ? 'Conectando à tela...' : 'Conexão caiu. Reconectando sozinho...';
  if (!ok) { el.textContent = 'reconectando...'; el.classList.add('err'); }
  if (!rcStatTimer) rcStatTimer = setInterval(rcStats, 1000);
}
let rcLastFrames = null;
async function rcStats() {
  if ($('rcView').classList.contains('hidden')) { rcRefreshBar(); return; }
  const peer = peers.get(rcIn.peerId);
  const v = $('rcVideo');
  $('rcWait').style.display = v.srcObject && v.videoWidth ? 'none' : 'grid';
  if (!peer || !rcDcOpen(rcIn.peerId)) { rcRefreshBar(); return; }
  let rtt = null; let frames = null; let w = 0; let h = 0;
  try {
    const stats = await peer.pc.getStats();
    stats.forEach((r) => {
      if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated && r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000);
      if (r.type === 'inbound-rtp' && r.kind === 'video' && r.trackIdentifier && v.srcObject &&
        v.srcObject.getVideoTracks().some((t) => t.id === r.trackIdentifier)) { frames = r.framesDecoded; w = r.frameWidth; h = r.frameHeight; }
    });
  } catch (e) { /* ignora */ }
  const fps = frames != null && rcLastFrames != null ? Math.max(0, frames - rcLastFrames) : null;
  rcLastFrames = frames;
  const el = $('rcState');
  el.classList.remove('err');
  el.textContent = [rtt != null ? rtt + ' ms' : '', fps != null ? fps + ' quadros/s' : '', w ? w + 'x' + h : ''].filter(Boolean).join(' | ');
  rcIn.lastStats = { rtt, fps, w, h };
}

// ---------- mouse e teclado de quem controla ----------
let rcBound = false;
const rcKeys = new Set();
const rcButtons = new Set();
function rcSendIn(m) { const p = peers.get(rcIn.peerId); if (p && rcIn.token) dcSend(p, m); }
function rcSendMove(m) {
  const p = peers.get(rcIn.peerId);
  if (!p || !rcIn.token) return;
  if (p.mv && p.mv.readyState === 'open' && p.mv.bufferedAmount < 16384) { try { p.mv.send(JSON.stringify(m)); return; } catch (e) { /* cai no normal */ } }
  dcSend(p, m);
}
function rcPos(e) {
  const v = $('rcVideo');
  const vw = v.videoWidth; const vh = v.videoHeight;
  if (!vw || !vh) return null;
  const r = v.getBoundingClientRect();
  const sc = Math.min(r.width / vw, r.height / vh);
  const cw = vw * sc; const ch = vh * sc;
  const x = (e.clientX - (r.left + (r.width - cw) / 2)) / cw;
  const y = (e.clientY - (r.top + (r.height - ch) / 2)) / ch;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.round(x * 100000) / 100000, y: Math.round(y * 100000) / 100000 };
}
function rcKeysActive() {
  return rcIn.token && !$('rcView').classList.contains('hidden') && document.activeElement === $('rcStage') &&
    [...document.querySelectorAll('.modal')].every((m) => m.classList.contains('hidden'));
}
function rcReleaseLocal() {
  for (const c of rcKeys) rcSendIn({ t: 'rc-k', c, d: 0 });
  for (const b of rcButtons) rcSendIn({ t: 'rc-b', b, d: 0 });
  rcKeys.clear(); rcButtons.clear();
}
function rcBindInput() {
  if (rcBound) return;
  rcBound = true;
  const stage = $('rcStage');
  // Movimento: manda na hora, no maximo a cada 4 ms (sem esperar o proximo quadro).
  let last = 0; let pending = null; let timer = 0;
  const flush = () => { timer = 0; if (pending) { rcSendMove({ t: 'rc-m', x: pending.x, y: pending.y }); pending = null; last = performance.now(); } };
  stage.addEventListener('mousemove', (e) => {
    const p = rcPos(e);
    if (!p) return;
    pending = p;
    const wait = 4 - (performance.now() - last);
    if (wait <= 0) flush(); else if (!timer) timer = setTimeout(flush, wait);
  });
  stage.addEventListener('mousedown', (e) => {
    e.preventDefault();
    stage.focus();
    const p = rcPos(e);
    if (!p || e.button > 2) return;
    rcSendIn({ t: 'rc-m', x: p.x, y: p.y });
    rcButtons.add(e.button);
    rcSendIn({ t: 'rc-b', b: e.button, d: 1 });
  });
  window.addEventListener('mouseup', (e) => {
    if (!rcButtons.has(e.button)) return;
    const p = rcPos(e);
    if (p) rcSendIn({ t: 'rc-m', x: p.x, y: p.y });
    rcButtons.delete(e.button);
    rcSendIn({ t: 'rc-b', b: e.button, d: 0 });
  });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('auxclick', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 40 : (e.deltaMode === 2 ? 800 : 1);
    rcSendIn({ t: 'rc-w', dy: Math.round(-e.deltaY * k * 1.2), dx: Math.round(e.deltaX * k * 1.2) });
  }, { passive: false });
  document.addEventListener('keydown', (e) => {
    if (!rcKeysActive()) return;
    e.preventDefault(); e.stopPropagation();
    rcKeys.add(e.code);
    rcSendIn({ t: 'rc-k', c: e.code, d: 1 });
  }, true);
  document.addEventListener('keyup', (e) => {
    if (!rcKeysActive() && !rcKeys.has(e.code)) return;
    e.preventDefault(); e.stopPropagation();
    rcKeys.delete(e.code);
    rcSendIn({ t: 'rc-k', c: e.code, d: 0 });
  }, true);
  // Trocou de janela no meu PC: solta o que estava apertado la.
  window.addEventListener('blur', rcReleaseLocal);
  stage.addEventListener('blur', rcReleaseLocal);

  $('rcExit').onclick = () => rcCloseView(true, 'Você saiu do acesso remoto');
  $('rcWin').onclick = () => { rcSendIn({ t: 'rc-combo', keys: ['MetaLeft'] }); stage.focus(); };
  $('rcAltTab').onclick = () => { rcSendIn({ t: 'rc-combo', keys: ['AltLeft', 'Tab'] }); stage.focus(); };
  $('rcFull').onclick = () => { rcIn.full = !rcIn.full; window.sala.fullscreen(rcIn.full); $('rcFull').textContent = rcIn.full ? 'Sair da tela cheia' : 'Tela cheia'; stage.focus(); };
  $('rcMic').onclick = () => { els.btnMic.onclick(); rcMicLabel(); stage.focus(); };
  $('rcVideo').addEventListener('resize', rcRefreshBar);
  $('rcVideo').addEventListener('loadedmetadata', rcRefreshBar);
}
function rcMicLabel() { $('rcMic').textContent = muted ? 'Microfone desligado' : 'Microfone ligado'; $('rcMic').classList.toggle('off', muted); }

// Senha do computador do outro.
function rcShowPass(peer, msg) {
  const id = peer.id;
  $('rcPassTitle').textContent = 'Senha do computador de ' + peer.name;
  $('rcPassMsg').textContent = msg;
  $('rcPassInput').value = '';
  $('rcPassSave').checked = true;
  $('rcPassModal').classList.remove('hidden');
  setTimeout(() => $('rcPassInput').focus(), 50);
  const close = () => $('rcPassModal').classList.add('hidden');
  const go = () => {
    const v = $('rcPassInput').value;
    const p = peers.get(id);
    if (!v || !p) return;
    close();
    rcRequest(p, { pass: v, save: $('rcPassSave').checked });
  };
  $('rcPassOk').onclick = go;
  $('rcPassInput').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  $('rcPassAsk').onclick = () => { close(); const p = peers.get(id); if (p) rcRequest(p, { ask: true }); };
  $('rcPassCancel').onclick = () => { close(); if (rcIn.peerId === id && !rcIn.token) { rcIn = { ...RC_EMPTY_IN }; renderPeople(); } };
  if (rcTest.pw2) setTimeout(() => { $('rcPassInput').value = rcTest.pw2; go(); }, 1500);
}

// ---------- configuracao: senha deste computador ----------
async function rcOpenSettings() {
  const st = await window.sala.rcPassStatus();
  $('rcSetStatus').textContent = st.has
    ? 'Este computador TEM senha: quem souber controla sem você clicar.'
    : 'Este computador está SEM senha: cada acesso precisa do seu OK.';
  $('rcSetInput').value = '';
  const list = $('rcSavedList');
  list.innerHTML = '';
  const names = await window.sala.rcSavedList();
  if (!names.length) { const li = document.createElement('li'); li.textContent = 'Nenhuma'; list.append(li); }
  for (const n of names) {
    const li = document.createElement('li');
    const s = document.createElement('span'); s.textContent = n;
    const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = 'Esquecer';
    b.onclick = async () => { await window.sala.rcSavedDel(n); rcOpenSettings(); };
    li.append(s, b); list.append(li);
  }
  $('rcSetModal').classList.remove('hidden');
}
$('btnRemote').onclick = rcOpenSettings;
$('rcSetClose').onclick = () => $('rcSetModal').classList.add('hidden');
$('rcSetOk').onclick = async () => {
  const r = await window.sala.rcPassSet($('rcSetInput').value);
  if (!r.ok) { $('rcSetStatus').textContent = r.msg; return; }
  toast('Senha salva', 'win'); rcOpenSettings();
};
$('rcSetDel').onclick = async () => { await window.sala.rcPassSet(''); toast('Senha retirada', ''); rcOpenSettings(); };
window.sala.onBannerEnd(() => rcStopOut(true, 'Acesso remoto encerrado'));

// Pessoa saiu da sala de verdade: encerra o que tinha com ela.
function rcPeerGone(id) {
  rcHideAskFor(id);
  if (rcOut.token && rcOut.peerId === id) rcStopOut(false, 'Acesso remoto encerrado');
  if (rcIn.peerId === id) rcCloseView(false, rcIn.token ? 'O computador controlado saiu da sala' : '');
}

// Botao na lista de pessoas.
function rcPeopleExtras(li, p) {
  if (p.me) {
    if (rcOut.token) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'controlado por ' + rcOut.name; li.append(b); }
    return;
  }
  if (!p.rc) return;
  const b = document.createElement('button');
  const on = rcIn.peerId === p.id && rcIn.token;
  b.className = 'rcbtn' + (on ? ' on' : '');
  b.textContent = on ? 'Abrir controle' : (rcIn.peerId === p.id && rcIn.waiting ? 'Aguardando...' : 'Controlar');
  b.title = 'Acessar e controlar o computador de ' + p.name;
  b.onclick = (e) => { e.stopPropagation(); rcRequest(p); };
  li.append(b);
}

function rcStatsOut() {
  const v = $('rcVideo');
  return {
    out: rcOut.token ? { name: rcOut.name, cur: rcOut.cur, screens: rcOut.sources.length, grace: !!rcOut.grace } : null,
    in: rcIn.peerId ? { name: rcIn.name, on: !!rcIn.token, waiting: rcIn.waiting, cur: rcIn.cur, screens: rcIn.screens.length,
      view: !$('rcView').classList.contains('hidden'), video: v.videoWidth + 'x' + v.videoHeight, t: Math.round(v.currentTime * 10) / 10, stats: rcIn.lastStats || null } : null,
    ask: !!rcAsk, log: rcLog,
  };
}

// ---------- roteiro de teste (so com SALA_RC) ----------
async function rcInit() {
  try { rcTest = JSON.parse((cfg.test && cfg.test.rc) || '{}') || {}; } catch (e) { rcTest = {}; }
  if (rcTest.pass) await window.sala.rcPassSet(rcTest.pass);
  if (rcTest.nopass) await window.sala.rcPassSet('');
  if (!rcTest.ctl) return;
  const find = () => [...peers.values()].find((p) => p.name === rcTest.ctl);
  setTimeout(() => { const p = find(); if (p) rcRequest(p, rcTest.pw ? { pass: rcTest.pw, save: !!rcTest.save } : {}); else rcEv('teste: pessoa nao achada'); }, rcTest.at || 10000);
  // Depois de liberado: mexe o mouse, clica, digita e rola.
  setTimeout(() => {
    if (!rcIn.token) return;
    rcSendIn({ t: 'rc-m', x: 0.5, y: 0.5 });
    rcSendIn({ t: 'rc-b', b: 0, d: 1 }); rcSendIn({ t: 'rc-b', b: 0, d: 0 });
    for (const c of ['KeyO', 'KeyI']) { rcSendIn({ t: 'rc-k', c, d: 1 }); rcSendIn({ t: 'rc-k', c, d: 0 }); }
    rcSendIn({ t: 'rc-w', dy: -120, dx: 0 });
    rcSendIn({ t: 'rc-k', c: 'ShiftLeft', d: 1 }); // fica apertada: o fim do acesso tem que soltar
  }, (rcTest.at || 10000) + 6000);
  if (rcTest.screenAt) setTimeout(() => rcSendIn({ t: 'rc-screen', i: 1 }), rcTest.screenAt);
  if (rcTest.resetAt) setTimeout(() => { const p = peers.get(rcIn.peerId); if (p) { rcEv('teste: derruba a conexao'); wsSend({ t: 'sig', to: p.id, data: { reset: 1 } }); resetPeer(p, true); } }, rcTest.resetAt);
  if (rcTest.exitAt) setTimeout(() => rcCloseView(true, 'Você saiu do acesso remoto'), rcTest.exitAt);
}
