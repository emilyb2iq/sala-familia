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
let reconnectDelay = 1000;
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
function wsSend(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function myState() { return { muted, sharing: !!screenStream }; }
function sendState() { wsSend({ t: 'state', state: myState() }); renderPeople(); }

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

function createPeer(id, name, state) {
  const peer = { id, name, state: state || {}, polite: myId > id, makingOffer: false, ignoreOffer: false };
  const pc = new RTCPeerConnection({ iceServers: iceServers() });
  peer.pc = pc;
  peers.set(id, peer);

  if (localAudio) for (const t of localAudio.getAudioTracks()) pc.addTrack(t, localAudio);
  if (screenStream) addScreenTo(peer);

  pc.onicecandidate = (e) => { if (e.candidate) wsSend({ t: 'sig', to: id, data: { candidate: e.candidate } }); };
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      wsSend({ t: 'sig', to: id, data: { description: pc.localDescription } });
    } catch (e) { console.warn('oferta falhou', e); } finally { peer.makingOffer = false; }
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
      peer.videoStream = e.streams[0] || new MediaStream([e.track]);
      updateTile(peer);
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') { try { pc.restartIce(); } catch (e) { /* ignora */ } }
    updateNet();
  };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') tuneSenders(pc); };
  renderPeople();
  return peer;
}

function removePeer(id) {
  const peer = peers.get(id);
  if (!peer) return;
  try { peer.pc.close(); } catch (e) { /* ignora */ }
  if (peer.meter) clearInterval(peer.meter);
  if (peer.audioEl) peer.audioEl.remove();
  removeTile(id);
  peers.delete(id);
  renderPeople();
  updateNet();
}

async function onSignal(from, data) {
  const peer = peers.get(from);
  if (!peer) return;
  const pc = peer.pc;
  try {
    if (data.description) {
      const d = data.description;
      const collision = d.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription(d);
      if (d.type === 'offer') {
        await pc.setLocalDescription();
        wsSend({ t: 'sig', to: from, data: { description: pc.localDescription } });
      }
    } else if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!peer.ignoreOffer) throw e; }
    }
  } catch (e) { console.warn('sinal falhou', e); window.__err = (window.__err || '') + String(e) + ' | '; }
}

// Limita taxa de envio para nao sufocar a internet de casa.
async function tuneSenders(pc) {
  for (const s of pc.getSenders()) {
    if (!s.track) continue;
    try {
      const p = s.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      if (s.track.kind === 'audio') { p.encodings[0].maxBitrate = 40000; p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high'; }
      else { p.encodings[0].maxBitrate = 2200000; p.encodings[0].maxFramerate = 12; p.degradationPreference = 'maintain-resolution'; }
      await s.setParameters(p);
    } catch (e) { /* alguns campos podem nao ser aceitos */ }
  }
}

// ---------- tela ----------
function addScreenTo(peer) {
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
function syncEmpty() { els.empty.style.display = els.tiles.children.length ? 'none' : 'grid'; }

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
function connect() {
  setStatus('Conectando à sala...');
  ws = new WebSocket(cfg.serverUrl);
  let opened = false;
  const wake = setTimeout(() => { if (!opened) setStatus('Acordando a sala, pode levar até 1 minuto...'); }, 4000);

  // Mensagem minima a cada 4 min: o Render gratis so dorme apos 15 min sem trafego.
  const keep = setInterval(() => wsSend({ t: 'ka' }), 4 * 60 * 1000);
  ws.onopen = () => { opened = true; clearTimeout(wake); wsSend({ t: 'hello', key: cfg.key, name: myName }); };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'welcome') {
      myId = m.id; reconnectDelay = 1000;
      setStatus('Na sala');
      for (const p of m.peers) createPeer(p.id, p.name, p.state);
      renderPeople();
    } else if (m.t === 'join') {
      createPeer(m.id, m.name, m.state);
    } else if (m.t === 'leave') {
      removePeer(m.id);
    } else if (m.t === 'state') {
      const p = peers.get(m.id);
      if (p) { p.state = m.state; renderPeople(); updateTile(p); }
    } else if (m.t === 'sig') {
      onSignal(m.from, m.data);
    }
  };
  ws.onclose = (ev) => {
    clearTimeout(wake); clearInterval(keep);
    for (const id of [...peers.keys()]) removePeer(id);
    if (ev.code === 4001) { setStatus('Chave da família inválida. Reinstale a Sala.', true); return; }
    if (ev.code === 4003) { setStatus('Você entrou em outro lugar com o mesmo nome.', true); return; }
    setStatus('Reconectando...', true);
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 8000);
  };
  ws.onerror = () => {};
}

function updateNet() {
  const total = peers.size;
  const ok = [...peers.values()].filter((p) => p.pc.connectionState === 'connected').length;
  els.net.textContent = total ? ('Conectado com ' + ok + ' de ' + total) : 'Sozinho na sala';
}

// ---------- estatisticas (modo teste) ----------
async function collectStats() {
  const out = { name: myName, id: myId, peers: [] };
  for (const p of peers.values()) {
    const rep = { name: p.name, state: p.pc.connectionState, sig: p.pc.signalingState, ice: p.pc.iceConnectionState, polite: p.polite, ignored: p.ignoreOffer, making: p.makingOffer, audioIn: {}, audioOut: {}, videoIn: {}, videoOut: {}, rttMs: null, jitterBufferMs: null };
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
  out.tiles = [...document.querySelectorAll('.tile video')].map((v) => ({ w: v.videoWidth, h: v.videoHeight, t: Math.round(v.currentTime * 10) / 10, paused: v.paused })); out.created = window.__created || 0; out.removed = window.__removed || 0; out.sharing = !!screenStream; out.err = window.__err || '';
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

(async function main() {
  cfg = await window.sala.config();
  if (!cfg.serverUrl || !cfg.key) { setStatus('Sala sem configuração (config.json).', true); return; }
  myName = (cfg.test && cfg.test.name) || localStorage.getItem('nome') || '';
  if (!myName) { myName = await askName(); localStorage.setItem('nome', myName); }
  myId = 'eu';
  renderPeople();
  await initMic();
  connect();
  syncEmpty();

  if (cfg.test && cfg.test.out) {
    setInterval(async () => { window.sala.report(await collectStats()); }, 2000);
    if (cfg.test.autoshare) {
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, 6000);
      // teste: para e volta a compartilhar para provar que a tela reaparece
      setTimeout(stopShare, 20000);
      setTimeout(async () => { const l = await window.sala.screens(); if (l.length) startShare(l[0].id); }, 24000);
    }
  }
})();
