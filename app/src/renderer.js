'use strict';
// Sala da Familia: entra direto na sala, voz sempre ligada, tela sob demanda.
// Malha WebRTC (cada pessoa conecta em cada pessoa). Para ate ~6 pessoas e leve.

const $ = (id) => document.getElementById(id);
const els = {
  people: $('people'), count: $('count'), status: $('status'), tiles: $('tiles'), empty: $('empty'),
  btnMic: $('btnMic'), btnShare: $('btnShare'), net: $('net'),
};

let cfg = null;
let myName = '';
let myId = null;
let ws = null;
let localAudio = null;       // MediaStream do microfone
let screenStream = null;     // MediaStream da tela (quando compartilhando)
let muted = false;
const peers = new Map();     // id -> { id, name, state, pc, polite, makingOffer, ignoreOffer, audioEl, level, stream }

const ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

// ---------- utilidades ----------
function showError(title, msg) {
  $('errTitle').textContent = title;
  $('errMsg').textContent = msg;
  $('errModal').classList.remove('hidden');
}
$('errOk').onclick = () => $('errModal').classList.add('hidden');
function setStatus(text, isErr) {
  els.status.textContent = text;
  els.status.classList.toggle('err', !!isErr);
}
function myState() { rollDay(); return { muted, sharing: !!screenStream, score: { ...score } }; }
function sendState() { wsSend({ t: 'state', state: myState() }); renderPeople(); renderRank(); }

// ---------- placar de WIN e LOSS (brincadeira da familia) ----------
// Cada PC guarda o proprio placar (sobrevive a fechar o programa) e avisa os outros.
// O placar do dia zera sozinho na virada do dia; o total continua somando.
function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function loadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v || fallback; } catch (e) { return fallback; }
}
let score = loadJson('placar', { day: today(), win: 0, loss: 0, tw: 0, tl: 0 });
let undoStack = [];
let rankMode = 'hoje';
const others = loadJson('placarOutros', {}); // nome em minusculo -> { name, score }

function saveScore() { localStorage.setItem('placar', JSON.stringify(score)); }
function rollDay() {
  if (score.day !== today()) { score = { ...score, day: today(), win: 0, loss: 0 }; undoStack = []; saveScore(); }
}
function addResult(kind) {
  rollDay();
  if (kind === 'win') { score.win++; score.tw++; } else { score.loss++; score.tl++; }
  undoStack.push(kind);
  saveScore();
  sendState();
  toast(kind === 'win' ? 'Você marcou WIN' : 'Você marcou LOSS', kind);
}
function undoResult() {
  rollDay();
  const kind = undoStack.pop();
  if (!kind) { toast('Nada para desfazer hoje', ''); return; }
  if (kind === 'win') { score.win = Math.max(0, score.win - 1); score.tw = Math.max(0, score.tw - 1); }
  else { score.loss = Math.max(0, score.loss - 1); score.tl = Math.max(0, score.tl - 1); }
  saveScore();
  sendState();
  toast('Desfeito', '');
}
function rememberPeer(p) {
  if (!p || !p.name || !p.state || !p.state.score) return;
  others[p.name.toLowerCase()] = { name: p.name, score: p.state.score };
  try { localStorage.setItem('placarOutros', JSON.stringify(others)); } catch (e) { /* ignora */ }
}
function scoreFor(sc) {
  if (!sc) return { w: 0, l: 0 };
  if (rankMode === 'total') return { w: sc.tw || 0, l: sc.tl || 0 };
  return sc.day === today() ? { w: sc.win || 0, l: sc.loss || 0 } : { w: 0, l: 0 };
}
function computeRank() {
  const rows = new Map();
  for (const [k, o] of Object.entries(others)) rows.set(k, { name: o.name, score: o.score, online: false });
  for (const p of peers.values()) rows.set(p.name.toLowerCase(), { name: p.name, score: p.state && p.state.score, online: true });
  rows.set(myName.toLowerCase(), { name: myName, score: { ...score }, online: true, me: true });
  return [...rows.values()]
    .map((r) => ({ ...r, ...scoreFor(r.score) }))
    .sort((a, b) => (b.w - a.w) || (a.l - b.l) || a.name.localeCompare(b.name));
}
function renderRank() {
  const body = $('rankBody');
  if (!body) return;
  body.innerHTML = '';
  const medals = ['🥇', '🥈', '🥉'];
  computeRank().forEach((r, i) => {
    const tr = document.createElement('tr');
    if (r.me) tr.className = 'me';
    const pos = document.createElement('td'); pos.textContent = (r.w > 0 && i < 3) ? medals[i] : String(i + 1);
    const nm = document.createElement('td'); nm.className = 'rn';
    const dot = document.createElement('span'); dot.className = 'odot' + (r.online ? ' on' : '');
    nm.append(dot, document.createTextNode(r.name));
    const w = document.createElement('td'); w.className = 'rw'; w.textContent = String(r.w);
    const l = document.createElement('td'); l.className = 'rl'; l.textContent = String(r.l);
    const s = document.createElement('td'); const saldo = r.w - r.l; s.textContent = (saldo > 0 ? '+' : '') + saldo;
    s.className = saldo > 0 ? 'rw' : (saldo < 0 ? 'rl' : '');
    tr.append(pos, nm, w, l, s);
    body.append(tr);
  });
  $('modeHoje').classList.toggle('sel', rankMode === 'hoje');
  $('modeTotal').classList.toggle('sel', rankMode === 'total');
}
function toast(text, kind) {
  const box = $('toasts');
  const t = document.createElement('div');
  t.className = 'toast ' + (kind || '');
  t.textContent = text;
  box.append(t);
  if (cfg && cfg.test && cfg.test.out) (window.__toasts = window.__toasts || []).push(text);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3200);
}
// Avisa quando outra pessoa marca WIN ou LOSS.
function announceChange(p, oldState, newState) {
  const a = (oldState && oldState.score) || {};
  const b = (newState && newState.score) || {};
  if ((b.tw || 0) > (a.tw || 0)) toast(p.name + ' deu WIN! 🟢', 'win');
  if ((b.tl || 0) > (a.tl || 0)) toast(p.name + ' deu LOSS 🔴', 'loss');
}
$('btnWin').onclick = () => addResult('win');
$('btnLoss').onclick = () => addResult('loss');
$('btnUndo').onclick = undoResult;
$('modeHoje').onclick = () => { rankMode = 'hoje'; renderRank(); };
$('modeTotal').onclick = () => { rankMode = 'total'; renderRank(); };

// ---------- lista de pessoas ----------
function renderPeople() {
  const all = [{ id: myId, name: myName + ' (você)', state: myState(), me: true }, ...peers.values()];
  els.count.textContent = String(all.length);
  els.people.innerHTML = '';
  for (const p of all) {
    const li = document.createElement('li');
    li.dataset.id = p.id;
    const av = document.createElement('div'); av.className = 'avatar'; av.textContent = (p.name || '?')[0].toUpperCase();
    const nm = document.createElement('div'); nm.className = 'pname'; nm.textContent = p.name;
    li.append(av, nm);
    if (p.state && p.state.sharing) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'tela'; li.append(b); }
    if (p.state && p.state.muted) { const b = document.createElement('span'); b.className = 'badge mute'; b.textContent = 'mudo'; li.append(b); }
    const sc = p.state && p.state.score;
    if (sc && sc.day === today() && (sc.win || sc.loss)) {
      const b = document.createElement('span'); b.className = 'badge wl'; b.textContent = sc.win + 'W ' + sc.loss + 'L'; li.append(b);
    }
    rcPeopleExtras(li, p);
    els.people.append(li);
  }
}

// ---------- indicador de quem fala ----------
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function makeMeter(stream, onLevel) {
  const src = audioCtx.createMediaStreamSource(stream);
  const an = audioCtx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  return setInterval(() => {
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    onLevel(Math.sqrt(sum / buf.length));
  }, 120);
}
function markSpeaking(id, level) {
  const li = els.people.querySelector('li[data-id="' + id + '"]');
  if (li) li.classList.toggle('speaking', level > 0.04);
}

// ---------- conexao WebRTC com cada pessoa ----------
function iceServers() {
  const list = ICE.slice();
  if (cfg && Array.isArray(cfg.turn)) list.push(...cfg.turn);
  return list;
}

// Regra para as ofertas nao se cruzarem: quem chega na sala chama (initiator);
// quem ja estava so atende. Quando as duas pontas ofereciam ao mesmo tempo, uma
// desfazia a propria oferta e o Chromium parava de gerar enderecos: a dupla ficava muda.
function createPeer(id, name, state, initiator) {
  const peer = { id, name, state: state || {}, polite: myId > id, makingOffer: false, ignoreOffer: false,
    ready: !!initiator, log: [], pending: [], resets: 0 };
  const pc = new RTCPeerConnection({ iceServers: iceServers() });
  peer.pc = pc;
  if (peers.has(id)) window.__dup = (window.__dup || 0) + 1;
  peers.set(id, peer);
  const t0 = performance.now();
  peer.ev = (s) => { if (peer.log.length < 60) peer.log.push(Math.round(performance.now() - t0) + ':' + s); };
  peer.ev((initiator ? 'chama' : 'atende') + ' mic=' + !!localAudio + ' tela=' + !!screenStream);

  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    if (testBlock('enderecos', peer)) return; // so em teste: simula enderecos perdidos
    wsSend({ t: 'sig', to: id, data: { candidate: e.candidate } });
  };
  pc.onnegotiationneeded = async () => {
    if (!peer.ready) return; // quem atende espera a oferta de quem chegou
    peer.ev('nn sig=' + pc.signalingState);
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      peer.ev('tx-' + pc.localDescription.type + ' ws=' + (ws ? ws.readyState : 'x'));
      if (testBlock('oferta', peer)) { peer.blockDone = true; peer.ev('TESTE: oferta perdida'); return; }
      wsSend({ t: 'sig', to: id, data: { description: pc.localDescription } });
    } catch (e) { peer.ev('ERRO-oferta ' + e); console.warn('oferta falhou', e); } finally { peer.makingOffer = false; }
  };
  pc.ontrack = (e) => {
    if (e.track.kind === 'audio') {
      if (!peer.audioEl) {
        peer.audioEl = document.createElement('audio');
        peer.audioEl.autoplay = true;
        document.body.append(peer.audioEl);
      }
      peer.audioEl.srcObject = e.streams[0] || new MediaStream([e.track]);
      if (!peer.meter) peer.meter = makeMeter(peer.audioEl.srcObject, (l) => markSpeaking(id, l));
    } else if (e.track.kind === 'video') {
      const st = e.streams[0] || new MediaStream([e.track]);
      peer.streams = peer.streams || new Map();
      peer.streams.set(st.id, st);
      if (rcClaimStream(peer, st)) return; // tela do acesso remoto: vai para a visao de controle
      peer.videoStream = st;
      updateTile(peer);
    }
  };
  pc.onconnectionstatechange = () => { peer.ev('conexao=' + pc.connectionState); updateNet(); };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') tuneSenders(pc); };
  if (peer.ready) addLocalTracks(peer);
  watchPeer(peer);
  renderPeople();
  return peer;
}

// Coloca microfone e tela na conexao. Sem microfone, pede so para receber audio,
// senao a conexao nem comeca (quem so escuta tambem precisa entrar).
function addLocalTracks(peer) {
  const pc = peer.pc;
  const sending = new Set(pc.getSenders().map((s) => s.track).filter(Boolean));
  if (localAudio) {
    for (const t of localAudio.getAudioTracks()) if (!sending.has(t)) pc.addTrack(t, localAudio);
  } else if (!pc.getTransceivers().some((tr) => tr.receiver.track && tr.receiver.track.kind === 'audio')) {
    pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  if (screenStream) addScreenTo(peer);
  rcSetupDc(peer);   // canal direto do acesso remoto
  rcAddCtlTo(peer);  // se essa pessoa me controla, a tela de controle volta junto
}

// So no modo teste: derruba as mensagens da primeira tentativa de cada dupla.
function testBlock(kind, peer) {
  return !!(cfg && cfg.test && cfg.test.block === kind && peer.resets === 0 && !peer.blockDone);
}

// Recomeca a conexao com uma pessoa do zero (mantem a pessoa na lista).
function resetPeer(peer, initiator) {
  const { id, name, state, resets, staleSince } = peer;
  removePeer(id);
  const fresh = createPeer(id, name, state, initiator);
  fresh.resets = resets + 1;
  fresh.staleSince = staleSince || 0;
  fresh.ev('recomecou ' + fresh.resets);
}

function removePeer(id) {
  const peer = peers.get(id);
  if (!peer) return;
  try { peer.pc.close(); } catch (e) { /* ignora */ }
  if (peer.watch) clearInterval(peer.watch);
  for (let i = sigQueue.length - 1; i >= 0; i--) if (sigQueue[i].to === id) sigQueue.splice(i, 1);
  if (peer.meter) clearInterval(peer.meter);
  if (peer.audioEl) peer.audioEl.remove();
  removeTile(id);
  peers.delete(id);
  renderPeople();
  updateNet();
}

async function onSignal(from, data) {
  const peer = peers.get(from);
  if (!peer) { window.__nopeer = (window.__nopeer || 0) + 1; return; }
  if (data.reset) { peer.ev('outro lado pediu recomeco'); resetPeer(peer, false); return; }
  const pc = peer.pc;
  try {
    if (data.description) {
      const d = data.description;
      const collision = d.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && collision;
      peer.ev('rx-' + d.type + ' sig=' + pc.signalingState + ' col=' + collision + (peer.ignoreOffer ? ' IGNORADA' : ''));
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription({ type: d.type, sdp: boostVideoSdp(d.sdp) });
      await flushCandidates(peer);
      if (d.type === 'offer') {
        // Primeira oferta recebida: agora sim coloca microfone e tela (entram na resposta).
        if (!peer.ready) { peer.ready = true; addLocalTracks(peer); }
        await pc.setLocalDescription();
        peer.ev('tx-' + pc.localDescription.type);
        wsSend({ t: 'sig', to: from, data: { description: pc.localDescription } });
      }
    } else if (data.candidate) {
      // Endereco que chegou antes da descricao remota: guarda e aplica depois.
      // Descartar aqui deixava a dupla sem caminho quando duas pessoas entravam juntas.
      if (!pc.remoteDescription) { peer.pending.push(data.candidate); return; }
      try { await pc.addIceCandidate(data.candidate); } catch (e) { peer.ev('cand-erro'); }
    }
  } catch (e) { console.warn('sinal falhou', e); window.__err = (window.__err || '') + String(e) + ' | '; }
}

async function flushCandidates(peer) {
  const list = peer.pending.splice(0);
  for (const c of list) {
    try { await peer.pc.addIceCandidate(c); } catch (e) { /* endereco de uma oferta descartada: sem uso */ }
  }
  if (list.length) peer.ev('aplicou ' + list.length + ' cand');
}

// Vigia de cada dupla.
// 1) Quem atende e nao recebeu oferta em 12 s passa a chamar.
// 2) Dupla sem conexao por 10 s (ou queda que nao voltou): so o lado "nao educado"
//    recomeca do zero e avisa o outro, assim os dois nunca recomecam juntos.
//    Espera mais a cada tentativa e para depois de 8 (ai provavelmente falta TURN).
function watchPeer(peer) {
  const born = performance.now();
  let badSince = born;
  peer.watch = setInterval(() => {
    const now = performance.now();
    const pc = peer.pc;
    // Saiu do servidor e a voz direta tambem parou: saiu da sala.
    if (peer.staleSince) {
      if (pc.connectionState !== 'connected' && now - peer.staleSince > 6000) {
        toast(peer.name + ' saiu da sala', ''); rcPeerGone(peer.id); removePeer(peer.id); renderRank(); return;
      }
      return; // fora do servidor: nunca recomeca (sem servidor a outra ponta nao recebe nada)
    }
    if (!wsReady) return; // sem servidor nao da para renegociar; espera voltar
    // Renegociacao (ex.: tela) perdida numa queda do servidor: recomeca.
    if (pc.signalingState !== 'stable') {
      if (!peer.sigBadSince) peer.sigBadSince = now;
      // O lado "nao educado" destrava aos 15 s; o outro so aos 25 s (se o primeiro nao destravou).
      if (now - peer.sigBadSince > (peer.polite ? 25000 : 15000)) {
        peer.ev('vigia: negociacao travada, recomeca');
        wsSend({ t: 'sig', to: peer.id, data: { reset: 1 } });
        resetPeer(peer, true);
      }
      return;
    }
    peer.sigBadSince = 0;
    if (pc.connectionState === 'connected') { badSince = now; return; }
    if (!peer.ready) {
      if (now - born > 12000) { peer.ev('vigia: sem oferta, passa a chamar'); peer.ready = true; addLocalTracks(peer); }
      return;
    }
    if (peer.polite || peer.resets >= 8) return;
    if (now - badSince < 10000 + 5000 * peer.resets) return;
    peer.ev('vigia: recomeca do zero');
    wsSend({ t: 'sig', to: peer.id, data: { reset: 1 } });
    resetPeer(peer, true);
  }, 2000);
}

// Limita taxa de envio para nao sufocar a internet de casa.
// Tela comeca com banda boa e nunca cai abaixo de um minimo. Sem isso o Chrome
// comeca bem baixo (tela parada gasta quase nada) e, quando a tela mexe, a
// imagem fica borrada ate a banda subir de novo.
function boostVideoSdp(sdp) {
  if (typeof sdp !== 'string') return sdp;
  const extra = 'x-google-start-bitrate=2500;x-google-min-bitrate=600';
  const lines = sdp.split('\r\n');
  const pts = new Set();
  let inVideo = false;
  for (const l of lines) {
    if (l.startsWith('m=')) inVideo = l.startsWith('m=video');
    const m = inVideo && /^a=rtpmap:(\d+) (H264|VP8|VP9|AV1)\//i.exec(l);
    if (m) pts.add(m[1]);
  }
  if (!pts.size) return sdp;
  const out = [];
  const hasFmtp = new Set();
  for (const l of lines) {
    const f = /^a=fmtp:(\d+) (.*)$/.exec(l);
    if (f && pts.has(f[1]) && !/x-google-start-bitrate/.test(f[2])) { out.push(l + ';' + extra); hasFmtp.add(f[1]); continue; }
    if (f && pts.has(f[1])) hasFmtp.add(f[1]);
    out.push(l);
  }
  // codec sem linha fmtp (ex.: VP8): cria logo depois do rtpmap
  const res = [];
  for (const l of out) {
    res.push(l);
    const m = /^a=rtpmap:(\d+) /.exec(l);
    if (m && pts.has(m[1]) && !hasFmtp.has(m[1])) res.push('a=fmtp:' + m[1] + ' ' + extra);
  }
  return res.join('\r\n');
}

async function tuneSenders(pc) {
  for (const s of pc.getSenders()) {
    if (!s.track) continue;
    try {
      const p = s.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      if (s.track.kind === 'audio') { p.encodings[0].maxBitrate = 40000; p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high'; }
      else if (rcOut.track && s.track === rcOut.track) {
        // Tela do acesso remoto: mais quadros e mais banda, para o mouse responder rapido.
        // Rapida: no maximo 1920 de largura (menos para comprimir e enviar = menos atraso).
        const st = s.track.getSettings ? s.track.getSettings() : {};
        const sharp = rcOut.quality !== 'rapida'; // padrao: resolucao cheia
        const down = !sharp && st.width > 1920 ? st.width / 1920 : 1;
        p.encodings[0].scaleResolutionDownBy = down;
        p.encodings[0].maxBitrate = sharp ? 8000000 : 5000000; p.encodings[0].maxFramerate = 60; p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high'; p.degradationPreference = sharp ? 'balanced' : 'maintain-framerate';
      } else { p.encodings[0].maxBitrate = 2200000; p.encodings[0].maxFramerate = 12; p.degradationPreference = 'maintain-resolution'; }
      await s.setParameters(p);
    } catch (e) { /* alguns campos podem nao ser aceitos */ }
  }
}

// ---------- tela ----------
function addScreenTo(peer) {
  if (!peer.ready) return; // entra quando a pessoa responder a primeira oferta
  const track = screenStream.getVideoTracks()[0];
  if (!track) return;
  if (!peer.screenSender || peer.screenSender.track !== track) {
    peer.screenSender = peer.pc.addTrack(track, screenStream);
  }
}

function updateTile(peer) {
  if (!peer.videoStream || !(peer.state && peer.state.sharing)) { removeTile(peer.id); return; }
  let tile = document.getElementById('tile-' + peer.id);
  if (!tile) {
    tile = document.createElement('div'); tile.className = 'tile'; tile.id = 'tile-' + peer.id;
    const v = document.createElement('video'); v.autoplay = true; v.muted = true; v.playsInline = true;
    const cap = document.createElement('div'); cap.className = 'cap';
    const fs = document.createElement('button'); fs.className = 'fs'; fs.textContent = 'Tela cheia';
    fs.onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else tile.requestFullscreen(); };
    v.ondblclick = fs.onclick;
    tile.append(v, cap, fs);
    els.tiles.append(tile);
    window.__created = (window.__created || 0) + 1;
  }
  tile.querySelector('video').srcObject = peer.videoStream;
  tile.querySelector('.cap').textContent = 'Tela de ' + peer.name;
  syncEmpty();
}
function removeTile(id) {
  const t = document.getElementById('tile-' + id);
  if (t) { t.remove(); window.__removed = (window.__removed || 0) + 1; }
  syncEmpty();
}
// 1 tela ocupa tudo; 2 dividem ao meio; 3 em tercos; 4 ou mais viram quadradinhos.
function syncEmpty() {
  const n = els.tiles.children.length;
  els.empty.style.display = n ? 'none' : 'grid';
  if (!n) return;
  const cols = n <= 3 ? n : Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  els.tiles.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
  els.tiles.style.gridTemplateRows = 'repeat(' + rows + ', minmax(0, 1fr))';
}

async function startShare(sourceId) {
  try {
    screenStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: {
        chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId,
        maxWidth: 1920, maxHeight: 1080, maxFrameRate: 12,
      } },
    });
  } catch (e) {
    screenStream = null;
    showError('Não consegui capturar a tela', String(e && e.message || e));
    return;
  }
  const track = screenStream.getVideoTracks()[0];
  try { track.contentHint = 'detail'; } catch (e) { /* ignora */ }
  track.onended = stopShare;
  for (const p of peers.values()) addScreenTo(p);
  els.btnShare.textContent = 'Parar compartilhamento';
  els.btnShare.classList.add('on');
  sendState();
}

function stopShare() {
  if (!screenStream) return;
  for (const t of screenStream.getTracks()) t.stop();
  for (const p of peers.values()) {
    if (p.screenSender) { try { p.pc.removeTrack(p.screenSender); } catch (e) { /* ignora */ } p.screenSender = null; }
  }
  screenStream = null;
  els.btnShare.textContent = 'Compartilhar tela';
  els.btnShare.classList.remove('on');
  sendState();
}

async function openScreenPicker() {
  const list = await window.sala.screens();
  if (!list.length) { showError('Nenhuma tela encontrada', 'O Windows não devolveu nenhum monitor.'); return; }
  if (list.length === 1) { startShare(list[0].id); return; }
  const box = $('screenList'); box.innerHTML = '';
  for (const s of list) {
    const d = document.createElement('div'); d.className = 'scr';
    const img = document.createElement('img'); img.src = s.thumb;
    const lb = document.createElement('div'); lb.textContent = s.label;
    d.append(img, lb);
    d.onclick = () => { $('screenModal').classList.add('hidden'); startShare(s.id); };
    box.append(d);
  }
  $('screenModal').classList.remove('hidden');
}
$('screenCancel').onclick = () => $('screenModal').classList.add('hidden');
els.btnShare.onclick = () => { if (screenStream) stopShare(); else openScreenPicker(); };

// ---------- microfone ----------
function applyMute() {
  if (localAudio) for (const t of localAudio.getAudioTracks()) t.enabled = !muted;
  els.btnMic.textContent = muted ? 'Microfone desligado' : 'Microfone ligado';
  els.btnMic.classList.toggle('off', muted);
  els.btnMic.classList.toggle('on', !muted);
  sendState();
}
els.btnMic.onclick = () => { muted = !muted; applyMute(); };

async function initMic() {
  try {
    localAudio = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 },
      video: false,
    });
    makeMeter(localAudio, (l) => { if (!muted) markSpeaking(myId, l); else markSpeaking(myId, 0); });
  } catch (e) {
    localAudio = null;
    showError('Microfone bloqueado',
      'Abra Configurações do Windows > Privacidade e segurança > Microfone e ligue "Permitir que aplicativos da área de trabalho acessem o microfone". Depois abra a Sala de novo. Você ainda consegue ouvir e ver as telas.');
  }
}

// ---------- servidor de sinalizacao ----------
// ---------- servidor de sinalizacao ----------
// O servidor so apresenta as pessoas. Voz e tela vao direto entre os PCs, entao
// se o servidor cair (ou o Render dormir) a chamada CONTINUA; so reconecta por tras.
// Cada copia do programa tem um codigo fixo (myCid) para o servidor reconhecer a
// mesma pessoa voltando e ninguem precisar refazer a chamada.
const myCid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const RECONNECT_STEPS = [300, 1000, 2000, 3000, 5000]; // reconexao rapida, sem esperar muito
let reconnectTry = 0;
let wsReady = false;
const sigQueue = []; // sinais que nao puderam sair enquanto o servidor estava fora

function httpBase() { return String(cfg.serverUrl).replace(/^ws/, 'http').replace(/\/+$/, ''); }
// Sinal HTTP leve: o Render gratis conta isso como atividade e nao dorme.
// Tambem acorda o servidor na hora quando a conexao cai.
function wakePing() {
  return fetch(httpBase() + '/health', { cache: 'no-store' }).then((r) => r.ok).catch(() => false);
}

// Sinal para alguem que ainda nao esta no servidor (o servidor caiu, ou a pessoa
// ainda esta voltando) fica guardado e sai quando essa pessoa voltar.
function wsSend(obj) {
  const target = obj.t === 'sig' ? peers.get(obj.to) : null;
  const ready = ws && ws.readyState === 1 && wsReady;
  if (ready && !(target && target.staleSince)) { ws.send(JSON.stringify(obj)); return; }
  if (obj.t === 'sig' && sigQueue.length < 400) sigQueue.push(obj);
}
function flushFor(id) {
  for (let i = 0; i < sigQueue.length;) {
    if (sigQueue[i].to === id) { const [msg] = sigQueue.splice(i, 1); ws.send(JSON.stringify(msg)); } else i++;
  }
}

function connect() {
  const sock = new WebSocket(cfg.serverUrl);
  ws = sock;
  wsReady = false;
  let opened = false;
  const wake = setTimeout(() => { if (!opened) setStatus('Acordando a sala, pode levar até 1 minuto...'); }, 4000);
  const keep = setInterval(() => { if (sock.readyState === 1) sock.send(JSON.stringify({ t: 'ka' })); }, 4 * 60 * 1000);

  sock.onopen = () => {
    opened = true; clearTimeout(wake);
    sock.send(JSON.stringify({ t: 'hello', key: cfg.key, name: myName, cid: myCid, state: myState() }));
  };
  sock.onmessage = (ev) => {
    if (sock !== ws) return;
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'welcome') {
      myId = m.id; reconnectTry = 0; wsReady = true;
      setStatus('Na sala');
      const listed = new Set(m.peers.map((p) => p.id));
      for (const p of m.peers) {
        const old = peers.get(p.id);
        if (old) { old.name = p.name; old.state = p.state; old.staleSince = 0; rememberPeer(old); updateTile(old); }
        else rememberPeer(createPeer(p.id, p.name, p.state, true));
      }
      // Quem estava na chamada mas ainda nao voltou ao servidor: espera um pouco.
      for (const p of peers.values()) if (!listed.has(p.id) && !p.staleSince) p.staleSince = performance.now();
      for (const id of listed) flushFor(id);
      renderPeople(); renderRank();
    } else if (m.t === 'join') {
      const old = peers.get(m.id);
      if (old) { // mesma pessoa voltando ao servidor: a chamada continua como esta
        old.name = m.name; old.state = m.state; old.staleSince = 0;
        flushFor(m.id);
        rememberPeer(old); renderPeople(); updateTile(old);
      } else {
        rememberPeer(createPeer(m.id, m.name, m.state, false));
        toast(m.name + ' entrou na sala', '');
      }
      renderRank();
    } else if (m.t === 'leave') {
      const p = peers.get(m.id);
      if (!p) return;
      // Saiu de verdade (fechou o programa): tira na hora. Caiu do servidor: espera,
      // porque a voz pode continuar direto entre os PCs.
      if (m.bye) { toast(p.name + ' saiu da sala', ''); rcPeerGone(m.id); removePeer(m.id); renderRank(); }
      else if (!p.staleSince) p.staleSince = performance.now();
    } else if (m.t === 'state') {
      const p = peers.get(m.id);
      if (p) {
        announceChange(p, p.state, m.state);
        p.state = m.state; rememberPeer(p);
        renderPeople(); renderRank(); updateTile(p);
      }
    } else if (m.t === 'sig') {
      onSignal(m.from, m.data);
    }
  };
  sock.onclose = (ev) => {
    clearTimeout(wake); clearInterval(keep);
    if (sock !== ws) return; // conexao antiga, ja substituida
    wsReady = false;
    if (ev.code === 4001) { setStatus('Chave da família inválida. Reinstale a Sala.', true); return; }
    if (ev.code === 4003) { setStatus('Você entrou em outro lugar com o mesmo nome.', true); return; }
    const inCall = [...peers.values()].some((p) => p.pc.connectionState === 'connected');
    setStatus(inCall ? 'Servidor fora: a voz continua, reconectando...' : 'Reconectando...', true);
    wakePing(); // acorda o Render em paralelo
    const delay = RECONNECT_STEPS[Math.min(reconnectTry, RECONNECT_STEPS.length - 1)];
    reconnectTry++;
    setTimeout(connect, delay);
  };
  sock.onerror = () => {};
}

// Ao fechar o programa, avisa que saiu de verdade (os outros tiram da lista na hora).
window.addEventListener('beforeunload', () => {
  try { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'bye' })); } catch (e) { /* ignora */ }
});

function updateNet() {
  const total = peers.size;
  const ok = [...peers.values()].filter((p) => p.pc.connectionState === 'connected').length;
  els.net.textContent = total ? ('Conectado com ' + ok + ' de ' + total) : 'Sozinho na sala';
}

// ---------- estatisticas (modo teste) ----------
async function collectStats() {
  const out = { name: myName, id: myId, peers: [] };
  for (const p of peers.values()) {
    const rep = { name: p.name, stale: !!p.staleSince, log: p.log, state: p.pc.connectionState, sig: p.pc.signalingState, ice: p.pc.iceConnectionState, polite: p.polite, ignored: p.ignoreOffer, making: p.makingOffer, audioIn: {}, audioOut: {}, videoIn: {}, videoOut: {}, rttMs: null, jitterBufferMs: null };
    const stats = await p.pc.getStats();
    stats.forEach((r) => {
      if (r.type === 'inbound-rtp') {
        const t = r.kind === 'audio' ? rep.audioIn : rep.videoIn;
        Object.assign(t, { bytes: r.bytesReceived, packets: r.packetsReceived, lost: r.packetsLost,
          audioLevel: r.audioLevel, energy: r.totalAudioEnergy, frames: r.framesDecoded, w: r.frameWidth, h: r.frameHeight });
        if (r.kind === 'audio' && r.jitterBufferEmittedCount) rep.jitterBufferMs = Math.round(1000 * r.jitterBufferDelay / r.jitterBufferEmittedCount);
      } else if (r.type === 'outbound-rtp') {
        const t = r.kind === 'audio' ? rep.audioOut : rep.videoOut;
        Object.assign(t, { bytes: r.bytesSent, packets: r.packetsSent, frames: r.framesEncoded, w: r.frameWidth, h: r.frameHeight });
      } else if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
        rep.rttMs = Math.round((r.currentRoundTripTime || 0) * 1000);
      }
    });
    out.peers.push(rep);
  }
  out.tiles = [...document.querySelectorAll('.tile video')].map((v) => ({ w: v.videoWidth, h: v.videoHeight, t: Math.round(v.currentTime * 10) / 10, paused: v.paused })); out.created = window.__created || 0; out.removed = window.__removed || 0; out.status = els.status.textContent; out.wsReady = wsReady; out.dup = window.__dup || 0; out.nopeer = window.__nopeer || 0; out.rank = computeRank().map((r) => r.name + ':' + r.w + 'W' + r.l + 'L'); out.grid = els.tiles.style.gridTemplateColumns; out.toasts = window.__toasts || []; out.sharing = !!screenStream; out.err = window.__err || '';
  out.rc = rcStatsOut();
  out.ts = Date.now();
  return out;
}

// ---------- inicio ----------
async function askName() {
  return new Promise((resolve) => {
    $('nameModal').classList.remove('hidden');
    const input = $('nameInput');
    setTimeout(() => input.focus(), 50);
    const go = () => {
      const v = input.value.trim();
      if (!v) return;
      $('nameModal').classList.add('hidden');
      resolve(v);
    };
    $('nameOk').onclick = go;
    input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  });
}

// Espera todos os scripts da pagina (remote.js vem depois deste).
async function main() {
  cfg = await window.sala.config();
  if (!cfg.serverUrl || !cfg.key) { setStatus('Sala sem configuração (config.json).', true); return; }
  myName = (cfg.test && cfg.test.name) || localStorage.getItem('nome') || '';
  if (!myName) { myName = await askName(); localStorage.setItem('nome', myName); }
  myId = myCid;
  renderPeople();
  await initMic();
  await rcInit();
  connect();
  syncEmpty();
  // Sinal HTTP a cada 5 min enquanto o programa estiver aberto: o Render nao dorme
  // no meio da conversa (750 h gratis por mes cobrem ate 31 dias ligado).
  wakePing();
  setInterval(wakePing, 5 * 60 * 1000);

  if (cfg.test && cfg.test.out) {
    setInterval(async () => { window.sala.report(await collectStats()); }, 2000);
    if (cfg.test.shareAt) {
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, cfg.test.shareAt);
    }
    if (cfg.test.sharekeep) {
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, 6000);
    }
    if (cfg.test.score) {
      // teste: w = WIN, l = LOSS, u = desfazer; um a cada 1,5 s a partir de 10 s
      [...cfg.test.score].forEach((c, i) => setTimeout(() => {
        if (c === 'w') addResult('win'); else if (c === 'l') addResult('loss'); else if (c === 'u') undoResult();
      }, 10000 + i * 1500));
    }
    if (cfg.test.autoshare) {
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, 6000);
      // teste: para e volta a compartilhar para provar que a tela reaparece
      setTimeout(stopShare, 20000);
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, 24000);
    }
  }
}
window.addEventListener('DOMContentLoaded', main);
