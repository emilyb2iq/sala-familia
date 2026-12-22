# Gera o instalador do Acesso Remoto FOREX (mesmo servidor e chave da Sala).
# Uso:  .\gerar-instalador-remoto.ps1   (le o endereco e a chave de app\config.json)
# O motor (RustDesk oficial) fica em motor\rustdesk-1.5.5-x86_64.exe e vai dentro do instalador.
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
$motor = Join-Path $raiz 'motor\rustdesk-1.5.5-x86_64.exe'
$hashOficial = '24102101FEBD3CECD44A31B015C36221BB21BD5369A580435252B43353888CD9'
if (-not (Test-Path $motor)) { throw "Falta o motor: baixe rustdesk-1.5.5-x86_64.exe do GitHub oficial (rustdesk/rustdesk) para a pasta motor." }
if ((Get-FileHash $motor -Algorithm SHA256).Hash -ne $hashOficial) { throw 'O arquivo do motor nao e o oficial (codigo de conferencia diferente).' }
Copy-Item (Join-Path $raiz 'app\config.json') (Join-Path $raiz 'remoto\config.json') -Force
Set-Location (Join-Path $raiz 'remoto')
if (-not (Test-Path node_modules)) { cmd /c "npm install 2>&1" }
cmd /c "npm run dist 2>&1"
if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar o instalador' }
$pkg = Get-Content 'package.json' -Raw | ConvertFrom-Json
Write-Host ''
Write-Host 'Pronto. Instalador em:' (Join-Path $raiz "dist\$($pkg.productName) Setup $($pkg.version).exe")
