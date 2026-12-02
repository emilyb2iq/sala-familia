# Gera o instalador da Sala da Familia com o endereço do servidor e a chave da família.
# Uso:  .\gerar-instalador.ps1 -Url wss://sala-familia.onrender.com -Chave SUA_CHAVE
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Chave
)
$ErrorActionPreference = 'Stop'
$app = Join-Path $PSScriptRoot 'app'
$json = @{ serverUrl = $Url; key = $Chave } | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $app 'config.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
Set-Location $app
if (-not (Test-Path node_modules)) { npm install }
npm run dist
Write-Host ''
$versao = (Get-Content (Join-Path $app 'package.json') -Raw | ConvertFrom-Json).version
Write-Host 'Pronto. Instalador em:' (Join-Path $PSScriptRoot "dist\Sala da Familia Setup $versao.exe")
