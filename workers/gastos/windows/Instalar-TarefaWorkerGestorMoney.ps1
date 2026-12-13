<#
.SYNOPSIS
  Registra (ou remove) a Tarefa Agendada que mantém o worker do Gestor Money ativo no Windows.

.DESCRIPTION
  - Gatilho na inicialização do Windows (sem login interativo) e no logon do usuário, para recuperar após reinício.
  - Principal S4U do usuário atual: sem senha armazenada; rede de saída (Neon/Meta/OpenAI/R2) funciona.
  - MultipleInstances=IgnoreNew: o agendador nunca abre uma segunda cópia; a trava do worker é a segunda barreira.
  - Reinício automático se a tarefa falhar (999 vezes, a cada 1 min) e sem limite de duração.
  Use -WhatIf para ver o que seria feito. NÃO executar em produção sem a autorização do Founder (RUNBOOK).
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$NomeTarefa = "OmniGestao-GestorMoney-Worker",
  [string]$RepoDir = "",
  [string]$EnvFile = (Join-Path $env:ProgramData "OmniGestao\gestor-money-worker.env"),
  # node.exe do Node 24 lado a lado (ex.: %ProgramData%\OmniGestao\runtime\node-v24.23.0-win-x64\node.exe).
  [string]$NodeExe = "",
  [switch]$Remover
)

$ErrorActionPreference = "Stop"
# $PSScriptRoot não existe nos valores padrão de param() no Windows PowerShell 5.1.
if (-not $RepoDir) { $RepoDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path }

if ($Remover) {
  if ($PSCmdlet.ShouldProcess($NomeTarefa, "Parar e remover a tarefa agendada")) {
    Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false
  }
  return
}

$script = Join-Path $PSScriptRoot "Executar-WorkerGestorMoney.ps1"
$argumentos = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '" -EnvFile "' + $EnvFile + '" -RepoDir "' + $RepoDir + '"'
if ($NodeExe) {
  if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) { throw "node.exe ausente: $NodeExe" }
  $argumentos += ' -NodeExe "' + (Resolve-Path -LiteralPath $NodeExe).Path + '"'
}
$acao = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $argumentos -WorkingDirectory $RepoDir
$gatilhos = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"))
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$config = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

if ($PSCmdlet.ShouldProcess($NomeTarefa, "Registrar tarefa agendada do worker Gestor Money")) {
  Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilhos -Principal $principal -Settings $config -Force | Out-Null
  Write-Output "Tarefa '$NomeTarefa' registrada. Inicie com: Start-ScheduledTask -TaskName '$NomeTarefa'"
}
