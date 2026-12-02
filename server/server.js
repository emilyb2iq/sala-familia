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
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });
const peers = new Map(); // id -> { ws, name, state }

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(obj, exceptId) {
  for (const [id, p] of peers) if (id !== exceptId) send(p.ws, obj);
}
// So aceita campos conhecidos e numeros pequenos: ninguem consegue mandar lixo para os outros.
function cleanState(s) {
  s = s && typeof s === 'object' ? s : {};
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
function snapshot() {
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
      if (msg.t !== 'hello') return;
      if (!keyOk(msg.key)) { ws.close(4001, 'chave invalida'); return; }
      const name = String(msg.name || '').trim().slice(0, 24) || 'Sem nome';
      if (peers.size >= MAX_PEERS) { ws.close(4002, 'sala cheia'); return; }
      // Mesma pessoa reconectando: derruba a conexao antiga.
      for (const [oid, op] of peers) {
        if (op.name.toLowerCase() === name.toLowerCase()) {
          peers.delete(oid);
          broadcast({ t: 'leave', id: oid });
          try { op.ws.close(4003, 'substituido'); } catch {}
        }
      }
      const id = crypto.randomBytes(6).toString('hex');
      me = { id, ws, name, state: cleanState(msg.state) };
      clearTimeout(timer);
      send(ws, { t: 'welcome', id, peers: snapshot() });
      peers.set(id, me);
      broadcast({ t: 'join', id, name, state: me.state }, id);
      return;
    }

    if (msg.t === 'sig') {
      const dest = peers.get(msg.to);
      if (dest) send(dest.ws, { t: 'sig', from: me.id, data: msg.data });
      else if (process.env.SALA_DEBUG) console.log('sinal sem destino', me.name, '->', msg.to);
    } else if (msg.t === 'state') {
      me.state = cleanState(msg.state);
      broadcast({ t: 'state', id: me.id, state: me.state }, me.id);
    }
  });

  ws.on('close', () => {
    clearTimeout(timer);
    if (me && peers.get(me.id) === me) {
      peers.delete(me.id);
      broadcast({ t: 'leave', id: me.id });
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
