Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$script:failed = 0
$errors = $null; $tokens = $null
[void][System.Management.Automation.Language.Parser]::ParseFile('/scratch/docker.ps1', [ref]$tokens, [ref]$errors)
if ($errors.Count) { $errors | ForEach-Object { Write-Host "PARSE $($_.Extent.StartLineNumber): $($_.Message)" }; exit 1 }
Write-Host "OK parse (PowerShell $($PSVersionTable.PSVersion))"

$image = 'registry.example.invalid/metis:1.0.0'
function Invoke-Case {
  param([string]$Name, [hashtable]$Environment, [int]$Code, [string[]]$Match = @(), [string[]]$NoMatch = @(), [scriptblock]$Check, [string]$Root)
  if (-not $Root) { $Root = "/tmp/$Name" }
  New-Item -ItemType Directory -Force -Path "$Root/state" | Out-Null
  $all = @{ STUB_STATE = "$Root/state"; CASE_DIR = "$Root/metis"; CASE_IMAGE = $image; CASE_PORT = '39123' }
  foreach ($k in $Environment.Keys) { $all[$k] = $Environment[$k] }
  foreach ($k in $all.Keys) { [Environment]::SetEnvironmentVariable($k, [string]$all[$k]) }
  $output = (& pwsh -NoProfile -NonInteractive -File /scratch/case.ps1 *>&1 | ForEach-Object { [string]$_ }) -join "`n"
  $got = $LASTEXITCODE
  foreach ($k in $all.Keys) { [Environment]::SetEnvironmentVariable($k, $null) }
  $problems = @()
  if ($got -ne $Code) { $problems += "exit $got, wanted $Code" }
  foreach ($m in $Match) { if ($output -notmatch $m) { $problems += "missing /$m/" } }
  foreach ($m in $NoMatch) { if ($output -match $m) { $problems += "unexpected /$m/" } }
  if ($Check) { $r = & $Check "$Root"; if ($r) { $problems += $r } }
  if ($problems.Count) { $script:failed++; Write-Host "FAIL $Name : $($problems -join '; ')"; Write-Host $output }
  else { Write-Host "OK $Name" }
}
$clean = { param($r) if (Test-Path "$r/metis") { 'directory was created' } elseif ((Test-Path "$r/state/calls") -and (Select-String -Path "$r/state/calls" -Pattern ' pull | up ' -Quiet)) { 'mutating docker call' } }

Invoke-Case help @{ CASE_HELP = '1' } 0 -Match 'DryRun' -Check $clean
Invoke-Case dryrun @{ CASE_DRYRUN = '1' } 0 -Match 'Plan \(dry run', 'Detected:' -Check $clean
Invoke-Case image-required @{ CASE_IMAGE = '' } 1 -Match 'IMAGE_REQUIRED', 'Nothing was changed' -Check $clean
Invoke-Case bad-port @{ CASE_PORT = '70000' } 1 -Match 'USAGE: Invalid port' -Check $clean
Invoke-Case bad-image @{ CASE_IMAGE = 'a b;c' } 1 -Match 'USAGE: Invalid image' -Check $clean
Invoke-Case bad-bind @{ CASE_BIND = 'nope' } 1 -Match 'USAGE: Invalid bind' -Check $clean
Invoke-Case bad-timeout @{ METIS_INSTALL_TIMEOUT_SECONDS = 'x' } 1 -Match 'USAGE' -Check $clean
Invoke-Case docker-missing @{ STUB_NO_DOCKER = '1' } 1 -Match 'DOCKER_MISSING', 'WSL2' -Check $clean
Invoke-Case compose-missing @{ STUB_NO_COMPOSE = '1' } 1 -Match 'COMPOSE_MISSING' -Check $clean
Invoke-Case not-running @{ STUB_NO_DAEMON = '1' } 1 -Match 'DOCKER_NOT_RUNNING', 'WSL2' -Check $clean
Invoke-Case windows-mode @{ STUB_WINDOWS_MODE = '1' } 1 -Match 'DOCKER_WRONG_MODE' -Check $clean
Invoke-Case port-in-use-cmdlet @{ STUB_LISTEN_PORT = '39123' } 1 -Match 'PORT_IN_USE' -Check $clean
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 39124); $listener.Start()
Invoke-Case port-in-use-dotnet @{ CASE_PORT = '39124' } 1 -Match 'PORT_IN_USE' -Check $clean
$listener.Stop()
Invoke-Case low-disk @{ STUB_LOW_DISK = '1' } 1 -Match 'LOW_DISK' -Check $clean

$files = {
  param($r)
  foreach ($f in 'compose.yaml', '.env', 'install.log') {
    if (-not (Test-Path "$r/metis/$f")) { "missing $f"; continue }
    $b = [IO.File]::ReadAllBytes("$r/metis/$f")
    if ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB) { "$f has a BOM" }
    if ($b -contains 13) { "$f has CR" }
  }
  $e = Get-Content -Raw "$r/metis/.env"
  if ($e -notmatch '(?m)^METIS_IMAGE=registry\.example\.invalid/metis:1\.0\.0$') { '.env without image' }
  if ($e -notmatch '(?m)^METIS_PORT=39123$') { '.env without port' }
  if ($e -match '(?i)token|secret|password') { '.env holds a secret name' }
}
Invoke-Case install @{} 0 -Match 'Metis is running: http://127\.0\.0\.1:39123', 'docker compose exec metis metis-setup-token', 'token is not printed' -Check $files -Root /tmp/full
Invoke-Case rerun-own-port @{ STUB_LISTEN_PORT = '39123' } 0 -Match 'Metis is running' -NoMatch 'PORT_IN_USE' -Root /tmp/full
Invoke-Case rerun-saved-values @{ CASE_IMAGE = ''; CASE_PORT = ''; STUB_LISTEN_PORT = '39123' } 0 -Match 'Metis is running: http://127\.0\.0\.1:39123' -Root /tmp/full
Invoke-Case scriptblock-ok @{ CASE_AS_STRING = '1' } 0 -Match 'AFTER_SCRIPTBLOCK 0 False' -Root /tmp/sb1
Invoke-Case scriptblock-fail @{ CASE_AS_STRING = '1'; STUB_NO_DAEMON = '1' } 1 -Match 'AFTER_SCRIPTBLOCK 1', 'DOCKER_NOT_RUNNING'
Invoke-Case pull-fail @{ STUB_PULL_FAIL = '1' } 1 -Match 'IMAGE_PULL_FAILED', 'may have changed'
New-Item -ItemType Directory -Force /tmp/pull-skip/state | Out-Null; Set-Content /tmp/pull-skip/state/image x
Invoke-Case pull-skip @{ STUB_PULL_FAIL = '1' } 0 -Match 'PULL_SKIPPED' -Root /tmp/pull-skip
Invoke-Case up-fail @{ STUB_UP_FAIL = '1' } 1 -Match 'UNHEALTHY: docker compose up failed'
Invoke-Case exited @{ STUB_HEALTH = 'exited/' } 1 -Match 'UNHEALTHY: container state is exited', '\[redacted\]' -NoMatch 'hunter2', 'abcdefghijklmnopqrstuvwxyz0123456789'
Invoke-Case timeout @{ STUB_HEALTH = 'running/starting'; METIS_INSTALL_TIMEOUT_SECONDS = '2' } 1 -Match 'UNHEALTHY: not healthy after'
New-Item -ItemType Directory -Force /tmp/foreign/metis, /tmp/foreign/state | Out-Null; Set-Content /tmp/foreign/metis/compose.yaml 'name: other'
Invoke-Case foreign @{} 1 -Match 'DIR_IN_USE' -Root /tmp/foreign -Check { param($r) if ((Get-Content -Raw "$r/metis/compose.yaml").Trim() -ne 'name: other') { 'foreign file changed' } }
Invoke-Case network-bind @{ CASE_BIND = '0.0.0.0' } 0 -Match 'NETWORK_ACCESS' -Root /tmp/net

if (Get-Module -ListAvailable PSScriptAnalyzer) {
  Invoke-ScriptAnalyzer -Path /scratch/docker.ps1 -Severity Warning, Error | ForEach-Object { Write-Host "LINT $($_.Line) $($_.RuleName): $($_.Message)" }
} else { Write-Host 'LINT PSScriptAnalyzer not available in this image' }
Write-Host "FAILED=$script:failed"
exit $script:failed
