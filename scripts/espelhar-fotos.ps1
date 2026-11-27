<#
.SYNOPSIS
Roda no servidor o espelhamento das fotos do CDN do Imobibrasil (php artisan properties:mirror-images).

.DESCRIPTION
Sem -Apply apenas SIMULA (nao baixa nada, nao altera o banco) e mostra quantas fotos seriam copiadas.
Com -Apply baixa as fotos para uploads/properties/tenant_X/CODIGO/ e troca as URLs no banco.
E idempotente: pode rodar de novo para pegar o que falhou. Pre-requisito: o deploy do commit que
contem o comando ja ter sido feito (deploy.ps1).

A senha SSH vem de SOCIMOB_SSH_PASSWORD no ambiente ou em .env.deploy.local (como no deploy.ps1).

.EXAMPLE
  .\scripts\espelhar-fotos.ps1                    # simulacao
  .\scripts\espelhar-fotos.ps1 -Apply             # grava
  .\scripts\espelhar-fotos.ps1 -Apply -Property 551   # so um imovel (teste)
  .\scripts\espelhar-fotos.ps1 -Apply -Background     # tudo, solto no servidor
  .\scripts\espelhar-fotos.ps1 -Log                   # acompanha a execucao em background
#>
[CmdletBinding()]
param(
  [switch]$Apply,
  [switch]$Background,   # roda solto no servidor (nohup) e grava o log; queda de conexao nao interrompe
  [switch]$Log,          # mostra o fim do log da execucao em background e se ainda esta rodando
  [int]$Property = 0,
  [string]$SshHost = '145.223.105.168',
  [int]$Port = 65002,
  [string]$User = 'u815655858',
  [string]$RemoteBase = '/home/u815655858/domains/lojadaesquina.store/public_html',
  [string]$HostKeyFingerprint = 'SHA256:jDm0EETU3mnrAT/lxjiunu3CJLeQf8iDBSHKlMWpt9s'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

$password = $env:SOCIMOB_SSH_PASSWORD
if (-not $password) {
  $envFile = Join-Path $root '.env.deploy.local'
  if (Test-Path $envFile) {
    $line = Select-String -Path $envFile -Pattern '^SOCIMOB_SSH_PASSWORD=(.+)$' | Select-Object -First 1
    if ($line) { $password = $line.Matches[0].Groups[1].Value.Trim() }
  }
}
if (-not $password) { throw 'Defina SOCIMOB_SSH_PASSWORD no .env.deploy.local ou no ambiente.' }

$plink = (Get-Command plink -ErrorAction SilentlyContinue).Source
if (-not $plink) { $plink = 'C:\Program Files\PuTTY\plink.exe' }
if (-not (Test-Path $plink)) { throw 'plink.exe (PuTTY) nao encontrado.' }

function Invoke-Remote([string]$Command) {
  # Sem 2>&1: plink escreve progresso em stderr e isso derruba o script no PowerShell 5.1.
  & $plink -batch -pw $password -P $Port -hostkey $HostKeyFingerprint "$User@$SshHost" $Command
  if ($LASTEXITCODE -ne 0) { throw "Comando remoto falhou (exit $LASTEXITCODE)" }
}

$php = (& $plink -batch -pw $password -P $Port -hostkey $HostKeyFingerprint "$User@$SshHost" "ls -d /opt/alt/php[0-9]*/usr/bin/php | sort -V | tail -n 1" | Where-Object { $_ } | Select-Object -Last 1).Trim()
if (-not $php) { throw 'Nao encontrei um PHP em /opt/alt no servidor.' }

$args2 = ''
if ($Apply) { $args2 += ' --apply' }
if ($Property -gt 0) { $args2 += " --property=$Property" }

# O colchete em image[s] evita que o pgrep case com a propria linha de comando do shell SSH.
$check = "pgrep -f 'properties:mirror-image[s]' >/dev/null && echo RODANDO || echo PARADO"

if ($Log) {
  Invoke-Remote "cd '$RemoteBase' && echo STATUS: `$($check); tail -n 25 storage/logs/mirror-images-run.log 2>/dev/null"
  return
}

if ($Background) {
  if (-not $Apply) { throw '-Background so faz sentido com -Apply.' }
  $state = (& $plink -batch -pw $password -P $Port -hostkey $HostKeyFingerprint "$User@$SshHost" $check | Select-Object -Last 1).Trim()
  if ($state -eq 'RODANDO') { Write-Host 'Ja ha uma execucao em andamento. Use -Log para acompanhar.' -ForegroundColor Yellow; return }
  Invoke-Remote "cd '$RemoteBase' && nohup $php artisan properties:mirror-images$args2 > storage/logs/mirror-images-run.log 2>&1 < /dev/null & echo INICIADO"
  Write-Host 'Acompanhe com: .\scripts\espelhar-fotos.ps1 -Log' -ForegroundColor Cyan
  return
}

Write-Host ($(if ($Apply) { '=== APLICANDO espelhamento ===' } else { '=== SIMULACAO (nada sera gravado) ===' })) -ForegroundColor Cyan
Invoke-Remote "cd '$RemoteBase' && $php artisan properties:mirror-images$args2"
