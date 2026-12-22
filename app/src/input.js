'use strict';
// Mouse e teclado no PC controlado (acesso remoto), direto na API do Windows.
// Teclas vao pela posicao fisica (scan code): a tecla apertada em quem controla
// e a mesma tecla no teclado de quem e controlado (os dois ABNT2).
const fs = require('fs');

// Codigo da tecla (KeyboardEvent.code) -> [scan code, estendida]
const SCAN = {
  Escape: [0x01], Digit1: [0x02], Digit2: [0x03], Digit3: [0x04], Digit4: [0x05], Digit5: [0x06],
  Digit6: [0x07], Digit7: [0x08], Digit8: [0x09], Digit9: [0x0a], Digit0: [0x0b], Minus: [0x0c],
  Equal: [0x0d], Backspace: [0x0e], Tab: [0x0f], KeyQ: [0x10], KeyW: [0x11], KeyE: [0x12], KeyR: [0x13],
  KeyT: [0x14], KeyY: [0x15], KeyU: [0x16], KeyI: [0x17], KeyO: [0x18], KeyP: [0x19], BracketLeft: [0x1a],
  BracketRight: [0x1b], Enter: [0x1c], ControlLeft: [0x1d], KeyA: [0x1e], KeyS: [0x1f], KeyD: [0x20],
  KeyF: [0x21], KeyG: [0x22], KeyH: [0x23], KeyJ: [0x24], KeyK: [0x25], KeyL: [0x26], Semicolon: [0x27],
  Quote: [0x28], Backquote: [0x29], ShiftLeft: [0x2a], Backslash: [0x2b], KeyZ: [0x2c], KeyX: [0x2d],
  KeyC: [0x2e], KeyV: [0x2f], KeyB: [0x30], KeyN: [0x31], KeyM: [0x32], Comma: [0x33], Period: [0x34],
  Slash: [0x35], ShiftRight: [0x36], NumpadMultiply: [0x37], AltLeft: [0x38], Space: [0x39],
  F1: [0x3b], F2: [0x3c], F3: [0x3d], F4: [0x3e], F5: [0x3f], F6: [0x40], F7: [0x41], F8: [0x42],
  F9: [0x43], F10: [0x44], ScrollLock: [0x46], Numpad7: [0x47], Numpad8: [0x48], Numpad9: [0x49],
  NumpadSubtract: [0x4a], Numpad4: [0x4b], Numpad5: [0x4c], Numpad6: [0x4d], NumpadAdd: [0x4e],
  Numpad1: [0x4f], Numpad2: [0x50], Numpad3: [0x51], Numpad0: [0x52], NumpadDecimal: [0x53],
  IntlBackslash: [0x56], F11: [0x57], F12: [0x58], IntlRo: [0x73], NumpadComma: [0x7e],
  NumpadEnter: [0x1c, 1], ControlRight: [0x1d, 1], NumpadDivide: [0x35, 1], PrintScreen: [0x37, 1],
  AltRight: [0x38, 1], Home: [0x47, 1], ArrowUp: [0x48, 1], PageUp: [0x49, 1], ArrowLeft: [0x4b, 1],
  ArrowRight: [0x4d, 1], End: [0x4f, 1], ArrowDown: [0x50, 1], PageDown: [0x51, 1], Insert: [0x52, 1],
  Delete: [0x53, 1], MetaLeft: [0x5b, 1], MetaRight: [0x5c, 1], ContextMenu: [0x5d, 1],
};
// Estas vao melhor pelo codigo virtual do Windows.
const VK = { CapsLock: 0x14, NumLock: 0x90, Pause: 0x13 };

const INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
const KEYUP = 0x0002, SCANCODE = 0x0008, EXTENDED = 0x0001;
const M_DOWN = [0x0002, 0x0020, 0x0008]; // botao 0 esquerdo, 1 meio, 2 direito
const M_UP = [0x0004, 0x0040, 0x0010];
const M_WHEEL = 0x0800, M_HWHEEL = 0x1000;

let api = null;
function load() {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const MOUSEINPUT = koffi.struct('SALA_MOUSEINPUT', {
    dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr',
  });
  const KEYBDINPUT = koffi.struct('SALA_KEYBDINPUT', {
    wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr',
  });
  const HARDWAREINPUT = koffi.struct('SALA_HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
  const U = koffi.union('SALA_INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
  const INPUT = koffi.struct('SALA_INPUT', { type: 'uint32', u: U });
  const POINT = koffi.struct('SALA_POINT', { x: 'int32', y: 'int32' });
  api = {
    size: koffi.sizeof(INPUT),
    SendInput: user32.func('__stdcall', 'SendInput', 'uint32', ['uint32', koffi.pointer(INPUT), 'int32']),
    SetCursorPos: user32.func('__stdcall', 'SetCursorPos', 'bool', ['int32', 'int32']),
    GetCursorPos: user32.func('__stdcall', 'GetCursorPos', 'bool', [koffi.out(koffi.pointer(POINT))]),
  };
  // Para descobrir se a janela da frente e de um programa aberto como administrador.
  try {
    const kernel32 = koffi.load('kernel32.dll');
    const advapi32 = koffi.load('advapi32.dll');
    const shell32 = koffi.load('shell32.dll');
    api.GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'void *', []);
    api.GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', ['void *', koffi.out(koffi.pointer('uint32'))]);
    api.OpenProcess = kernel32.func('__stdcall', 'OpenProcess', 'void *', ['uint32', 'bool', 'uint32']);
    api.CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'bool', ['void *']);
    api.OpenProcessToken = advapi32.func('__stdcall', 'OpenProcessToken', 'bool', ['void *', 'uint32', koffi.out(koffi.pointer('void *'))]);
    api.GetTokenInformation = advapi32.func('__stdcall', 'GetTokenInformation', 'bool', ['void *', 'int', koffi.out(koffi.pointer('uint32')), 'uint32', koffi.out(koffi.pointer('uint32'))]);
    api.IsUserAnAdmin = shell32.func('__stdcall', 'IsUserAnAdmin', 'bool', []);
  } catch (e) { /* sem essa verificacao */ }
  return api;
}

// A Sala esta aberta como administrador?
let selfAdmin = null;
function isElevated() {
  if (selfAdmin === null) { try { selfAdmin = !!load().IsUserAnAdmin(); } catch (e) { selfAdmin = false; } }
  return selfAdmin;
}
function pidElevated(pid) {
  const a = load();
  const h = a.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (!h) return false;
  try {
    const tok = [null];
    if (!a.OpenProcessToken(h, 0x0008, tok) || !tok[0]) return true; // sem acesso ao token: programa de administrador
    try {
      const v = [0]; const len = [0];
      return a.GetTokenInformation(tok[0], 20, v, 4, len) ? v[0] !== 0 : false; // TokenElevation
    } finally { a.CloseHandle(tok[0]); }
  } finally { a.CloseHandle(h); }
}
// Janela da frente e de administrador e a Sala nao: o Windows joga fora o mouse e o teclado.
let fgCache = { at: 0, hwnd: null, blocked: false };
function foregroundBlocked() {
  try {
    const a = load();
    if (!a.GetForegroundWindow || isElevated()) return false;
    const hwnd = a.GetForegroundWindow();
    const now = Date.now();
    const key = hwnd ? koffi_addr(hwnd) : 0;
    if (key === fgCache.hwnd && now - fgCache.at < 1000) return fgCache.blocked;
    let blocked = false;
    if (hwnd) {
      const pid = [0];
      a.GetWindowThreadProcessId(hwnd, pid);
      if (pid[0] && pid[0] !== process.pid) blocked = pidElevated(pid[0]);
    }
    fgCache = { at: now, hwnd: key, blocked };
    return blocked;
  } catch (e) { return false; }
}
function koffi_addr(ptr) { try { return require('koffi').address(ptr); } catch (e) { return 0; } }

// O Windows recusa em silencio (devolve 0) quando a janela da frente e de um
// programa aberto como administrador e a Sala nao esta como administrador.
function send(inputs) {
  const a = load();
  const n = a.SendInput(inputs.length, inputs, a.size);
  if (n !== inputs.length) throw new Error('BLOQUEADO');
  return n;
}
function keyInput(code, down) {
  if (VK[code]) return { type: INPUT_KEYBOARD, u: { ki: { wVk: VK[code], wScan: 0, dwFlags: down ? 0 : KEYUP, time: 0, dwExtraInfo: 0 } } };
  const s = SCAN[code];
  if (!s) return null;
  const flags = SCANCODE | (s[1] ? EXTENDED : 0) | (down ? 0 : KEYUP);
  return { type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: s[0], dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
}
function mouseInput(flags, data) {
  return { type: INPUT_MOUSE, u: { mi: { dx: 0, dy: 0, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
}

// Teclas e botoes apertados agora (para soltar tudo no fim, nada fica preso).
const keysDown = new Set();
const buttonsDown = new Set();

// Modo teste: grava o que seria feito, sem mexer no mouse e teclado de verdade.
const dryFile = process.env.SALA_INPUT_DRY || '';
function dry(ev) { try { fs.appendFileSync(dryFile, JSON.stringify(ev) + '\n'); } catch (e) { /* ignora */ } }

// rect: retangulo do monitor controlado em pixels fisicos.
function handle(ev, rect) {
  if (!ev || typeof ev.t !== 'string') return;
  if (ev.t === 'rc-m') {
    const x = Number(ev.x), y = Number(ev.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1) || !rect) return;
    const px = Math.round(rect.x + x * (rect.width - 1));
    const py = Math.round(rect.y + y * (rect.height - 1));
    if (dryFile) return dry({ t: 'move', px, py });
    if (!load().SetCursorPos(px, py)) throw new Error('CURSOR');
  } else if (ev.t === 'rc-b') {
    const b = Number(ev.b);
    if (!(b === 0 || b === 1 || b === 2)) return;
    if (ev.d) buttonsDown.add(b); else buttonsDown.delete(b);
    if (dryFile) return dry({ t: 'button', b, d: !!ev.d });
    send([mouseInput(ev.d ? M_DOWN[b] : M_UP[b], 0)]);
    if (ev.d && foregroundBlocked()) throw new Error('BLOQUEADO');
  } else if (ev.t === 'rc-w') {
    const dy = Math.max(-2400, Math.min(2400, Math.round(Number(ev.dy) || 0)));
    const dx = Math.max(-2400, Math.min(2400, Math.round(Number(ev.dx) || 0)));
    if (dryFile) return dry({ t: 'wheel', dx, dy });
    const list = [];
    if (dy) list.push(mouseInput(M_WHEEL, dy));
    if (dx) list.push(mouseInput(M_HWHEEL, dx));
    if (list.length) send(list);
  } else if (ev.t === 'rc-k') {
    const code = String(ev.c || '');
    const inp = keyInput(code, !!ev.d);
    if (!inp) return;
    if (ev.d) keysDown.add(code); else keysDown.delete(code);
    if (dryFile) return dry({ t: 'key', code, d: !!ev.d });
    send([inp]);
    if (ev.d && foregroundBlocked()) throw new Error('BLOQUEADO');
  } else if (ev.t === 'rc-combo') {
    // Atalhos que o PC de quem controla nao deixa passar (ex.: tecla Windows).
    const list = Array.isArray(ev.keys) ? ev.keys.map(String).filter((c) => keyInput(c, true)).slice(0, 4) : [];
    if (!list.length) return;
    if (dryFile) return dry({ t: 'combo', keys: list });
    send([...list.map((c) => keyInput(c, true)), ...list.slice().reverse().map((c) => keyInput(c, false))]);
  }
}

// Solta tudo que ficou apertado (fim do acesso, queda da conexao).
function releaseAll() {
  const list = [];
  for (const c of keysDown) { const k = keyInput(c, false); if (k) list.push(k); }
  for (const b of buttonsDown) list.push(mouseInput(M_UP[b], 0));
  keysDown.clear(); buttonsDown.clear();
  if (!list.length) return;
  if (dryFile) return dry({ t: 'release', n: list.length });
  try { send(list); } catch (e) { /* ignora */ }
}

module.exports = { handle, releaseAll, load, keyInput, SCAN, isElevated, foregroundBlocked, pidElevated };
