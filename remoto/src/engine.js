'use strict';
// Motor de acesso remoto: RustDesk (codigo aberto, https://github.com/rustdesk/rustdesk).
// Este arquivo so comanda o RustDesk pela linha de comando dele:
//   --silent-install        instala como servico do Windows (controla ate a tela de bloqueio)
//   --password X            senha fixa deste PC
//   --option chave valor    configuracao do servico
//   --get-id                ID deste PC
//   --connect ID --password X   abre o controle de outro PC
// Tudo que muda o servico precisa de administrador: um aviso do Windows (Sim/Nao).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const FAKE = process.env.RD_FAKE || ''; // teste: arquivo onde grava os comandos, sem RustDesk de verdade

function installedExe() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  return path.join(pf, 'RustDesk', 'rustdesk.exe');
}
function bundledExe(app) {
  if (app.isPackaged) return path.join(process.resourcesPath, 'motor', 'rustdesk.exe');
  return path.join(__dirname, '..', '..', 'motor', 'rustdesk-1.5.5-x86_64.exe');
}
function fakeLog(obj) { try { fs.appendFileSync(FAKE, JSON.stringify(obj) + '\n'); } catch (e) { /* ignora */ } }

function run(file, args, ms) {
  return new Promise((res) => {
    execFile(file, args, { windowsHide: true, timeout: ms || 10000 }, (err, out) => res({ err, out: String(out || '').trim() }));
  });
}

// Servico do RustDesk rodando?
async function serviceRunning() {
  const r = await run('sc', ['query', 'RustDesk'], 5000);
  return /RUNNING/.test(r.out);
}

async function status() {
  if (FAKE) return { installed: true, running: true, id: process.env.RD_FAKE_ID || '123456789' };
  const exe = installedExe();
  const installed = fs.existsSync(exe);
  if (!installed) return { installed: false, running: false, id: '' };
  const running = await serviceRunning();
  let id = '';
  const r = await run(exe, ['--get-id'], 10000);
  const m = /(\d[\d ]{5,14}\d)/.exec(r.out);
  if (m) id = m[1].replace(/\s/g, '');
  return { installed, running, id };
}

// Roda um roteiro do PowerShell como administrador (um aviso Sim/Nao do Windows).
// Os valores vao num arquivo JSON ao lado (nada de senha dentro do roteiro).
function runElevated(script, data) {
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acesso-remoto-'));
    const ps1 = path.join(dir, 'passo.ps1');
    const inp = path.join(dir, 'dados.json');
    const outp = path.join(dir, 'resultado.txt');
    fs.writeFileSync(inp, JSON.stringify(data || {}), 'utf8');
    fs.writeFileSync(ps1, '\ufeff' + script, 'utf8');
    const cmd = "try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','" +
      ps1.replace(/'/g, "''") + "','" + inp.replace(/'/g, "''") + "','" + outp.replace(/'/g, "''") + "'); exit $p.ExitCode } catch { exit 1223 }";
    execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, timeout: 5 * 60 * 1000 }, (err) => {
      let out = '';
      try { out = fs.readFileSync(outp, 'utf8'); } catch (e) { /* sem resultado */ }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignora */ }
      const code = err && typeof err.code === 'number' ? err.code : 0;
      if (code === 1223) resolve({ ok: false, err: 'Você clicou em Não no aviso do Windows.' });
      else resolve(parseResult(out, err));
    });
  });
}
function parseResult(out, err) {
  const lines = String(out || '').replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (last === 'OK') return { ok: true, log: lines };
  return { ok: false, err: last.replace(/^ERRO:\s*/, '') || (err ? String(err.message || err) : 'falhou sem mensagem'), log: lines };
}

// Roteiro unico: instala se faltar, espera o servico, aplica senha e configuracoes.
const SETUP_PS = String.raw`
param([string]$DadosArq, [string]$SaidaArq)
$ErrorActionPreference = 'Stop'
function Log([string]$t) { Add-Content -LiteralPath $SaidaArq -Value $t -Encoding UTF8 }
try {
  $d = Get-Content -LiteralPath $DadosArq -Raw -Encoding UTF8 | ConvertFrom-Json
  $exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
  if (-not (Test-Path -LiteralPath $exe)) {
    Log 'instalando motor'
    Start-Process -FilePath $d.bundled -ArgumentList '--silent-install' -Wait
    for ($i = 0; $i -lt 90 -and -not (Test-Path -LiteralPath $exe); $i++) { Start-Sleep -Seconds 1 }
    if (-not (Test-Path -LiteralPath $exe)) { throw 'O motor nao instalou (arquivo nao apareceu).' }
  }
  for ($i = 0; $i -lt 60; $i++) {
    $s = Get-Service -Name 'RustDesk' -ErrorAction SilentlyContinue
    if ($s -and $s.Status -eq 'Running') { break }
    if ($s -and $s.Status -eq 'Stopped') { try { Start-Service -Name 'RustDesk' } catch {} }
    Start-Sleep -Seconds 1
  }
  $s = Get-Service -Name 'RustDesk' -ErrorAction SilentlyContinue
  if (-not $s -or $s.Status -ne 'Running') { throw 'O servico do motor nao ligou.' }
  Start-Sleep -Seconds 2
  function Opt([string]$k, [string]$v) {
    $tmp = [IO.Path]::GetTempFileName()
    for ($i = 0; $i -lt 10; $i++) {
      # argumentos como texto, com aspas: valor vazio ("") tambem precisa chegar
      Start-Process -FilePath $exe -ArgumentList ('--option "' + $k + '" "' + $v + '"') -Wait -WindowStyle Hidden
      Start-Process -FilePath $exe -ArgumentList ('--option "' + $k + '"') -Wait -WindowStyle Hidden -RedirectStandardOutput $tmp
      $now = (Get-Content -LiteralPath $tmp -Raw -ErrorAction SilentlyContinue)
      if ($null -eq $now) { $now = '' }
      if ($now.Trim() -eq $v) { Remove-Item $tmp -Force; Log "opcao $k ok"; return }
      Start-Sleep -Seconds 1
    }
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    throw "Nao consegui gravar a opcao $k."
  }
  if ($d.setPass) {
    if ($d.password) {
      Start-Process -FilePath $exe -ArgumentList ('--password "' + $d.password + '"') -Wait -WindowStyle Hidden
      Opt 'verification-method' 'use-permanent-password'
      Opt 'approve-mode' ''
      Log 'senha fixa gravada'
    } else {
      # Sem senha: cada acesso precisa do OK de quem esta no PC.
      Opt 'approve-mode' 'click'
      Log 'sem senha: pede permissao'
    }
  }
  # Som do PC controlado nao vem junto (a familia ja conversa pela Sala).
  Opt 'enable-audio' 'N'
  Log 'OK'
} catch {
  Log ('ERRO: ' + $_.Exception.Message)
  exit 2
}
`;

async function setup(app, opts) {
  const data = { bundled: bundledExe(app), setPass: !!opts.setPass, password: String(opts.password || '') };
  if (FAKE) { fakeLog({ t: 'setup', setPass: data.setPass, hasPassword: !!data.password }); return { ok: true }; }
  if (!fs.existsSync(data.bundled) && !fs.existsSync(installedExe())) return { ok: false, err: 'Motor nao encontrado no programa.' };
  return runElevated(SETUP_PS, data);
}

// Abre o controle de outro PC numa janela do RustDesk.
function connect(id, password) {
  const clean = String(id || '').replace(/\s/g, '');
  if (!/^\d{6,12}$/.test(clean)) return { ok: false, err: 'ID invalido.' };
  if (FAKE) { fakeLog({ t: 'connect', id: clean, withPassword: !!password }); return { ok: true }; }
  const exe = installedExe();
  if (!fs.existsSync(exe)) return { ok: false, err: 'Instale o motor primeiro (botao Configurar este PC).' };
  const args = ['--connect', clean];
  if (password) args.push('--password', String(password));
  try {
    spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    return { ok: true };
  } catch (e) { return { ok: false, err: String(e.message || e) }; }
}

module.exports = { status, setup, connect, installedExe, bundledExe };
