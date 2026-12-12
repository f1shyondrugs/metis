# One case: defines stubs from STUB_* variables, then runs docker.ps1.
if (-not $env:STUB_NO_DOCKER) {
  function docker {
    $line = $args -join ' '
    Add-Content -LiteralPath (Join-Path $env:STUB_STATE 'calls') -Value $line
    $global:LASTEXITCODE = 0
    if ($line -eq 'compose version --short') { if ($env:STUB_NO_COMPOSE) { $global:LASTEXITCODE = 1; return }; return '2.29.0' }
    if ($line -like 'version --format*') {
      if ($env:STUB_NO_DAEMON) { $global:LASTEXITCODE = 1; Write-Error 'daemon down'; return }
      if ($env:STUB_WINDOWS_MODE) { return '27.0.0/windows/amd64' }
      return '27.0.0/linux/amd64'
    }
    if ($line -like 'image inspect*') { if (-not (Test-Path (Join-Path $env:STUB_STATE 'image'))) { $global:LASTEXITCODE = 1; Write-Error 'no such image' }; return }
    if ($line -like 'inspect --format*') { if ($env:STUB_HEALTH) { return $env:STUB_HEALTH }; return 'running/healthy' }
    if ($line -like '* pull metis') { if ($env:STUB_PULL_FAIL) { $global:LASTEXITCODE = 1; return 'pull error' }; Set-Content (Join-Path $env:STUB_STATE 'image') 'x'; return 'pulled' }
    if ($line -like '* up -d metis') { if ($env:STUB_UP_FAIL) { $global:LASTEXITCODE = 1; return 'up error' }; Set-Content (Join-Path $env:STUB_STATE 'running') 'x'; return 'started' }
    if ($line -like '* ps -q metis') { if (Test-Path (Join-Path $env:STUB_STATE 'running')) { return 'abc123' }; return }
    if ($line -like '* ps -a') { return 'metis  exited' }
    if ($line -like '* logs *') { return @('METIS_SECRET_KEY=hunter2hunter2', 'setup token abcdefghijklmnopqrstuvwxyz0123456789ABCD') }
    Write-Error "unexpected docker call: $line"; $global:LASTEXITCODE = 99
  }
}
if ($env:STUB_LISTEN_PORT) {
  function Get-NetTCPConnection { [CmdletBinding()] param($State) New-Object psobject -Property @{ LocalAddress = '0.0.0.0'; LocalPort = [int]$env:STUB_LISTEN_PORT } }
}
if ($env:STUB_LOW_DISK) {
  function Get-PSDrive { [CmdletBinding()] param($PSProvider) New-Object psobject -Property @{ Root = '/'; Free = 100MB } }
}
$params = @{}
if ($env:CASE_DIR) { $params.Dir = $env:CASE_DIR }
if ($env:CASE_IMAGE) { $params.Image = $env:CASE_IMAGE }
if ($env:CASE_PORT) { $params.Port = $env:CASE_PORT }
if ($env:CASE_BIND) { $params.Bind = $env:CASE_BIND }
if ($env:CASE_DRYRUN) { $params.DryRun = $true }
if ($env:CASE_HELP) { $params.Help = $true }
if ($env:CASE_AS_STRING) {
  # The documented one-liner form: the script arrives as a string.
  & ([scriptblock]::Create((Get-Content -Raw /scratch/docker.ps1))) @params
  Write-Host "AFTER_SCRIPTBLOCK $LASTEXITCODE $([bool]$env:METIS_IMAGE)"
  exit $LASTEXITCODE
}
& /scratch/docker.ps1 @params
exit $LASTEXITCODE
