'use strict';
// Servidor de sinalizacao da Sala da Familia.
// Nao carrega audio nem tela: so apresenta as pessoas umas as outras
// (troca de ofertas WebRTC). O audio e a tela vao direto entre os PCs.
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const KEY = process.env.SALA_KEY || '';
const MAX_PEERS = Number(process.env.SALA_MAX || 12);

if (!KEY || KEY.length < 16) {
  console.error('Defina SALA_KEY com pelo menos 16 caracteres.');
  process.exit(1);
}

const keyBuf = crypto.createHash('sha256').update(KEY).digest();
function keyOk(candidate) {
  if (typeof candidate !== 'string') return false;
  const c = crypto.createHash('sha256').update(candidate).digest();
  return crypto.timingSafeEqual(c, keyBuf);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    // O programa chama /health a cada 5 min para o Render gratis nao dormir.
    if (process.env.SALA_DEBUG) console.log('health', new Date().toISOString());
    res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end('ok');
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });
// Salas separadas: 'sala' (voz e tela, o programa de sempre) e 'remoto' (Acesso
// Remoto FOREX). Quem esta numa sala nao ve nem derruba quem esta na outra.
const rooms = new Map(); // sala -> Map(id -> { ws, name, state, room })
function roomOf(name) { if (!rooms.has(name)) rooms.set(name, new Map()); return rooms.get(name); }
const ROOMS = new Set(['sala', 'remoto']);

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(peers, obj, exceptId) {
  for (const [id, p] of peers) if (id !== exceptId) send(p.ws, obj);
}
// So aceita campos conhecidos e numeros pequenos: ninguem consegue mandar lixo para os outros.
function cleanState(s, room) {
  s = s && typeof s === 'object' ? s : {};
  if (room === 'remoto') {
    // ID do motor de acesso remoto (RustDesk): so numeros, ate 12.
    const rd = String(s.rd || '').replace(/\s/g, '');
    return { rd: /^\d{6,12}$/.test(rd) ? rd : '', eng: !!s.eng, busy: !!s.busy };
  }
  const sc = s.score && typeof s.score === 'object' ? s.score : {};
  const n = (v) => Math.max(0, Math.min(100000, Math.floor(Number(v) || 0)));
  return {
    muted: !!s.muted,
    sharing: !!s.sharing,
    score: {
      day: /^\d{4}-\d{2}-\d{2}$/.test(String(sc.day)) ? String(sc.day) : '',
      win: n(sc.win), loss: n(sc.loss), tw: n(sc.tw), tl: n(sc.tl),
    },
  };
}
function snapshot(peers) {
  return [...peers].map(([id, p]) => ({ id, name: p.name, state: p.state }));
}

wss.on('connection', (ws) => {
  let me = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  // Quem nao se identifica em 10 s e desconectado.
  const timer = setTimeout(() => { if (!me) ws.close(4000, 'timeout'); }, 10000);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (!me) {
      // 'hello' = programa da Sala (sala de sempre). 'hello-room' = outros programas,
      // com a sala escolhida. Servidor antigo ignora 'hello-room' (nao mistura nada).
      if (msg.t !== 'hello' && msg.t !== 'hello-room') return;
      const room = msg.t === 'hello' ? 'sala' : String(msg.room || '');
      if (!ROOMS.has(room)) { ws.close(4005, 'sala desconhecida'); return; }
      const peers = roomOf(room);
      if (!keyOk(msg.key)) { ws.close(4001, 'chave invalida'); return; }
      const name = String(msg.name || '').trim().slice(0, 24) || 'Sem nome';
      if (peers.size >= MAX_PEERS) { ws.close(4002, 'sala cheia'); return; }
      // Cada copia do programa manda um codigo fixo (cid). Mesmo codigo = a mesma
      // pessoa voltando (queda de internet ou do servidor): troca a conexao sem
      // avisar saida, assim a chamada direta entre os PCs nao e desfeita.
      const cid = typeof msg.cid === 'string' && /^[a-f0-9]{16,48}$/.test(msg.cid) ? msg.cid : null;
      const id = cid || crypto.randomBytes(6).toString('hex');
      const prev = peers.get(id);
      if (prev) {
        peers.delete(id);
        try { prev.ws.close(4004, 'reconectado'); } catch {}
        // Pelo proxy do Render o fechamento pode nao chegar: derruba de vez.
        setTimeout(() => { try { prev.ws.terminate(); } catch {} }, 2000);
      }
      // Mesmo nome com outro codigo: outra copia aberta em outro lugar. Fica a nova.
      for (const [oid, op] of peers) {
        if (op.name.toLowerCase() === name.toLowerCase()) {
          peers.delete(oid);
          broadcast(peers, { t: 'leave', id: oid, bye: true });
          try { op.ws.close(4003, 'substituido'); } catch {}
        }
      }
      me = { id, ws, name, room, peers, state: cleanState(msg.state, room) };
      clearTimeout(timer);
      send(ws, { t: 'welcome', id, room, peers: snapshot(peers) });
      peers.set(id, me);
      broadcast(peers, { t: 'join', id, name, state: me.state }, id);
      return;
    }

    if (msg.t === 'sig') {
      const dest = me.peers.get(msg.to);
      if (dest) send(dest.ws, { t: 'sig', from: me.id, data: msg.data });
      else if (process.env.SALA_DEBUG) console.log('sinal sem destino', me.name, '->', msg.to);
    } else if (msg.t === 'bye') {
      // Fechou o programa: saida de verdade. Avisa na hora, porque o proxy do
      // Render pode levar segundos para entregar o fechamento da conexao.
      me.bye = true;
      if (me.peers.get(me.id) === me) {
        me.peers.delete(me.id);
        broadcast(me.peers, { t: 'leave', id: me.id, bye: true });
      }
      try { ws.close(1000, 'tchau'); } catch {}
    } else if (msg.t === 'state') {
      me.state = cleanState(msg.state, me.room);
      broadcast(me.peers, { t: 'state', id: me.id, state: me.state }, me.id);
    }
  });

  ws.on('close', () => {
    clearTimeout(timer);
    if (me && me.peers.get(me.id) === me) {
      me.peers.delete(me.id);
      broadcast(me.peers, { t: 'leave', id: me.id, bye: me.bye });
    }
  });
  ws.on('error', () => {});
});

// Mantem conexoes vivas e remove as mortas.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

server.listen(PORT, () => console.log(`Sala da Familia (sinalizacao) na porta ${PORT}`));
