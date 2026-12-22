'use strict';
// Processo separado que mexe no mouse e no teclado do PC controlado.
// Fica fora da janela da Sala de proposito: quando quem controla clica na barra
// de titulo da propria Sala (minimizar, fechar, arrastar), o Windows prende a
// janela ate o botao ser solto. Se o mouse fosse solto pela janela presa, nunca
// seria solto. Aqui ele continua livre.
const input = require('./input');

let rect = null;
let port = null;
const st = { n: 0, ok: 0, fail: 0, err: '' };
let lastErr = 0;

function onEv(ev) {
  if (!ev || typeof ev.t !== 'string') return;
  if (ev.t === 'release') { try { input.releaseAll(); } catch (e) { /* ignora */ } return; }
  if (ev.t === 'stats?') {
    let admin = false; try { admin = input.isElevated(); } catch (e) { /* ignora */ }
    if (port) port.postMessage({ t: 'st', n: st.n, ok: st.ok, fail: st.fail, err: st.err, admin });
    return;
  }
  st.n++;
  try { input.handle(ev, ev.t === 'rc-m' ? rect : null); st.ok++; } catch (e) {
    st.fail++; st.err = String(e && e.message || e).slice(0, 200);
    const now = Date.now();
    if (port && now - lastErr > 3000) { lastErr = now; port.postMessage({ t: 'err', why: st.err }); }
  }
}

process.parentPort.on('message', (e) => {
  const d = e.data || {};
  if (d.t === 'port' && e.ports && e.ports[0]) {
    port = e.ports[0];
    port.on('message', (m) => onEv(m.data));
    port.start();
  } else if (d.t === 'rect') rect = d.rect;
  else if (d.t === 'in') onEv(d.ev);
  else if (d.t === 'release') onEv({ t: 'release' });
});
try { input.load(); } catch (e) { st.err = String(e && e.message || e); }
