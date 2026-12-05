<#
.SYNOPSIS
  Para o worker do Gestor Money com segurança (Tarefa Agendada + processo node).

.DESCRIPTION
  No Windows, parar a tarefa encerra o powershell supervisor, mas o node (neto, via cmd.exe) pode continuar vivo.
  Este script: 1) para a tarefa; 2) lê o PID da trava de instância única; 3) confirma que o processo é node.exe;
  4) encerra a árvore desse processo. Leases e envios INICIADOS ficam duráveis no PostgreSQL e são recuperados
  pelo próximo worker (lease vencida → RETENTAVEL ou ENVIO_INCERTO, nunca reenvio cego).
  Use -WhatIf para simular.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$NomeTarefa = "OmniGestao-GestorMoney-Worker",
  [string]$LockFile = (Join-Path $env:ProgramData "OmniGestao\gestor-money-worker.lock")
)

$ErrorActionPreference = "Stop"

if ($PSCmdlet.ShouldProcess($NomeTarefa, "Parar a tarefa agendada")) {
  Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $LockFile)) { Write-Output "Sem trava: nenhum worker ativo registrado."; return }
$dono = $null
try { $dono = Get-Content -LiteralPath $LockFile -Raw | ConvertFrom-Json } catch { $dono = $null }
if ($null -eq $dono -or -not ($dono.pid -is [int] -or $dono.pid -is [long])) { Write-Output "Trava ilegível; remova manualmente após conferir."; return }

$proc = Get-Process -Id ([int]$dono.pid) -ErrorAction SilentlyContinue
if ($null -eq $proc) { Write-Output "Processo $($dono.pid) já encerrado; a trava órfã será retomada no próximo início."; return }
if ($proc.ProcessName -ne "node") { Write-Output "PID $($dono.pid) pertence a '$($proc.ProcessName)', não ao worker. Nada encerrado."; return }

if ($PSCmdlet.ShouldProcess("node.exe PID $($dono.pid)", "Encerrar o worker e seus filhos")) {
  & taskkill.exe /PID ([int]$dono.pid) /T /F | Out-Null
  Write-Output "Worker (PID $($dono.pid)) encerrado."
}
