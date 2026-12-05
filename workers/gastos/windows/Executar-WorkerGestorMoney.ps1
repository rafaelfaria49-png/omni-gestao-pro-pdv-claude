<#
.SYNOPSIS
  Executa o worker G006/G007 do Gestor Money em loop supervisionado no Windows (Windows PowerShell 5.1).

.DESCRIPTION
  - Lê variáveis de um arquivo KEY=VALUE protegido FORA do repositório (padrão: %ProgramData%\OmniGestao\gestor-money-worker.env).
    Nunca imprime valores. O arquivo deve ter ACL restrita ao usuário da tarefa (ver RUNBOOK).
  - Instância única: define GASTOS_WORKER_LOCK_FILE (o worker sai com código 3 se já houver outro processo vivo).
  - Reinício com backoff exponencial (5 s → 5 min) após falha; volta a 5 s depois de 10 min estável.
  - Logs JSON do worker (sem segredo nem PII) em %ProgramData%\OmniGestao\logs, um arquivo por dia, retenção de 14 dias.
  - Encerramento: use Parar-WorkerGestorMoney.ps1 (para a tarefa E o node; só parar a tarefa pode deixar o node vivo).
    Leases e envios INICIADOS ficam duráveis no PostgreSQL e são recuperados pelo próximo worker
    (lease vencida → RETENTAVEL ou ENVIO_INCERTO, nunca reenvio cego).
  Não ativa nada por si: os gates (GESTOR_MONEY_*, GASTOS_WORKER_*) vêm do arquivo de ambiente autorizado.
#>
[CmdletBinding()]
param(
  [string]$EnvFile = (Join-Path $env:ProgramData "OmniGestao\gestor-money-worker.env"),
  [string]$RepoDir = "",
  [string]$LogDir = (Join-Path $env:ProgramData "OmniGestao\logs"),
  [switch]$Once
)

$ErrorActionPreference = "Stop"
# $PSScriptRoot não existe nos valores padrão de param() no Windows PowerShell 5.1.
if (-not $RepoDir) { $RepoDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path }

if (-not (Test-Path -LiteralPath $EnvFile)) { Write-Error "Arquivo de ambiente ausente: $EnvFile"; exit 2 }
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$nomes = @()
foreach ($linha in Get-Content -LiteralPath $EnvFile -Encoding UTF8) {
  $l = $linha.Trim()
  if ($l.Length -eq 0 -or $l.StartsWith("#")) { continue }
  $i = $l.IndexOf("=")
  if ($i -lt 1) { continue }
  $k = $l.Substring(0, $i).Trim()
  $v = $l.Substring($i + 1).Trim().Trim('"')
  if ($k -notmatch '^[A-Z][A-Z0-9_]{0,127}$') { continue }
  # Variáveis que mudam o que é executado nunca vêm do arquivo de ambiente.
  if (@("PATH", "PATHEXT", "NODE_OPTIONS", "NODE_PATH", "COMSPEC", "PSMODULEPATH") -contains $k) { continue }
  [Environment]::SetEnvironmentVariable($k, $v, "Process")
  $nomes += $k
}
if (-not $env:GASTOS_WORKER_LOCK_FILE) {
  $env:GASTOS_WORKER_LOCK_FILE = Join-Path $env:ProgramData "OmniGestao\gestor-money-worker.lock"
}
$env:NODE_ENV = "production"

$node = (Get-Command node -ErrorAction Stop).Source
$argumentos = @("--conditions=react-server", "--import", "./workers/gastos/react-server-preload.mjs", "--import", "tsx", "workers/gastos/index.ts")
if ($Once) { $argumentos += "--once" }

function Escrever-Log([string]$texto) {
  $arquivo = Join-Path $LogDir ("worker-" + (Get-Date -Format "yyyyMMdd") + ".log")
  Add-Content -LiteralPath $arquivo -Value $texto -Encoding UTF8
}

function Limpar-Logs {
  Get-ChildItem -LiteralPath $LogDir -Filter "worker-*.log" -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force -ErrorAction SilentlyContinue
}

Escrever-Log ((@{ evento = "SUPERVISOR_INICIO"; variaveis = $nomes.Count; ts = (Get-Date).ToString("o") } | ConvertTo-Json -Compress))

$espera = 5
while ($true) {
  Limpar-Logs
  $inicio = Get-Date
  $arquivo = Join-Path $LogDir ("worker-" + (Get-Date -Format "yyyyMMdd") + ".log")
  Push-Location -LiteralPath $RepoDir
  try {
    # cmd /c evita que o PowerShell 5.1 transforme stderr nativo em ErrorRecord.
    $linhaCmd = '"' + $node + '" ' + (($argumentos | ForEach-Object { '"' + $_ + '"' }) -join " ") + ' >> "' + $arquivo + '" 2>&1'
    & cmd.exe /d /c $linhaCmd
    $codigo = $LASTEXITCODE
  } finally { Pop-Location }

  Escrever-Log ((@{ evento = "SUPERVISOR_SAIDA"; codigo = $codigo; ts = (Get-Date).ToString("o") } | ConvertTo-Json -Compress))
  if ($Once) { exit $codigo }
  if ($codigo -eq 3) { exit 3 }          # outra instância viva: não disputa.
  if ($codigo -eq 0) { exit 0 }          # parada solicitada (SIGTERM/SIGINT) concluída.
  if (((Get-Date) - $inicio).TotalMinutes -ge 10) { $espera = 5 }
  Start-Sleep -Seconds $espera
  $espera = [Math]::Min($espera * 2, 300)
}
