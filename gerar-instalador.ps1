# Gera o instalador da Sala da Familia com o endereço do servidor e a chave da família.
# Uso:  .\gerar-instalador.ps1 -Url wss://sala-familia.onrender.com -Chave SUA_CHAVE
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Chave
)
$ErrorActionPreference = 'Stop'
$app = Join-Path $PSScriptRoot 'app'
@{ serverUrl = $Url; key = $Chave } | ConvertTo-Json | Set-Content -Path (Join-Path $app 'config.json') -Encoding utf8
Set-Location $app
if (-not (Test-Path node_modules)) { npm install }
npm run dist
Write-Host ''
Write-Host 'Pronto. Instalador em:' (Join-Path $PSScriptRoot 'dist\Sala da Familia Setup 1.0.0.exe')
