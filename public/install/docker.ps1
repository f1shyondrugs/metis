# Metis installer for Docker Desktop on Windows (Windows PowerShell 5.1 and PowerShell 7).
# It writes compose.yaml and .env (no secrets) into one directory, pulls the image,
# starts it and waits for a healthy container. It does not need administrator rights.
# The setup token is never read or printed by this script.
[CmdletBinding()]
param(
  [string]$Image = '',
  [string]$Dir = '',
  [string]$Port = '',
  [string]$Bind = '',
  [switch]$DryRun,
  [switch]$NonInteractive,
  [switch]$Help
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
# Exit codes of docker are checked explicitly.
$PSNativeCommandUseErrorActionPreference = $false

# Filled in by scripts/stamp-docker-installer.sh for release assets.
$DefaultImage = ''

# Keep identical to docker/compose.yaml; a test compares the two.
$ComposeYaml = @'
# Metis as one container: app, worker and MCP gateway behind a small supervisor.
# Settings come from .env next to this file (see .env.example). The secrets the
# server needs are created inside the data volume on first start.
name: metis

services:
  metis:
    image: ${METIS_IMAGE:?set METIS_IMAGE}
    restart: unless-stopped
    ports:
      # Loopback only. LAN access needs an explicit METIS_BIND.
      - "${METIS_BIND:-127.0.0.1}:${METIS_PORT:-3100}:3100"
    environment:
      AI_CHAT_PUBLIC_URL: ${METIS_PUBLIC_URL:-}
      METIS_STARTUP_TIMEOUT_SECONDS: ${METIS_STARTUP_TIMEOUT_SECONDS:-300}
    volumes:
      - metis-data:/data
    read_only: true
    tmpfs:
      - /tmp:mode=1777
      - /run:mode=0755,uid=10001,gid=10001
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    mem_limit: ${METIS_MEMORY_LIMIT:-4g}
    # 0 means no CPU limit.
    cpus: ${METIS_CPU_LIMIT:-0}
    stop_grace_period: 30s
    healthcheck:
      test: ["CMD", "node", "/opt/metis-docker/healthcheck.mjs"]
      interval: 15s
      timeout: 10s
      start_period: 180s
      retries: 3

volumes:
  metis-data:
'@

$ImageSizeMiB = 3000
$DiskReserveMiB = 2000
$FailMarker = 'METIS_DOCKER_INSTALL_FAILED'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
# One table instead of global variables, so nothing stays behind in the session.
$ctx = @{ LogFile = ''; Changed = $false; Dir = ''; EnvFile = ''; ComposeFile = '' }

function Show-Usage {
  Write-Host @'
Metis installer for Docker Desktop on Windows.

Options:
  -Image <ref>     Container image (or METIS_IMAGE).
  -Dir <path>      Install directory (default: $HOME\metis-docker).
  -Port <number>   Host port (or METIS_PORT, default 3100).
  -Bind <address>  Host address (or METIS_BIND, default 127.0.0.1).
  -DryRun          Check the machine and show the plan. Changes nothing.
  -NonInteractive  Never prompt. The script has no prompts; accepted for parity.
  -Help            Show this text.

Run it again to update. The data volume is kept.
'@
}

function Get-Stamp {
  (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)
}

function Write-Stderr {
  param([string]$Text)
  $Host.UI.WriteErrorLine($Text)
}

function Add-LogLine {
  param([string]$Line)
  if (-not $ctx.LogFile) { return }
  try { [System.IO.File]::AppendAllText($ctx.LogFile, $Line + "`n", $Utf8NoBom) }
  catch { Write-Stderr "Cannot append to $($ctx.LogFile)" }
}

function Write-Note {
  param([string]$Code, [string]$Message)
  $line = '{0} [metis-docker-install] {1} {2}' -f (Get-Stamp), $Code, $Message
  Write-Host $line
  Add-LogLine $line
}

function Stop-Install {
  param([string]$Code, [string]$Message)
  $line = '{0} [metis-docker-install] {1}: {2}' -f (Get-Stamp), $Code, $Message
  Write-Stderr "Error: $line"
  if ($ctx.Changed) { Write-Stderr "Files in $($ctx.Dir) may have changed. The data volume was not removed." }
  else { Write-Stderr 'Nothing was changed.' }
  Add-LogLine $line
  throw $FailMarker
}

function Hide-Secrets {
  param([string]$Text)
  $Text = $Text -creplace '((TOKEN|SECRET|KEY|PASSWORD|CREDENTIAL)[A-Z_]*[=:] *)[^ ]+', '$1[redacted]'
  $Text -replace '[A-Za-z0-9_+=-]{32,}', '[redacted]'
}

# Runs docker and returns its exit code and output without showing anything.
function Invoke-DockerCaptured {
  param([string[]]$Arguments)
  $ErrorActionPreference = 'Continue'
  $global:LASTEXITCODE = 0
  $raw = @(& docker @Arguments 2>&1)
  $code = $global:LASTEXITCODE
  $out = @($raw | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_ })
  $err = @($raw | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_ })
  New-Object psobject -Property @{ Code = $code; Out = $out; Err = $err }
}

# Runs docker with its output on screen and returns the exit code.
function Invoke-DockerLive {
  param([string[]]$Arguments)
  $ErrorActionPreference = 'Continue'
  $global:LASTEXITCODE = 0
  & docker @Arguments | Out-Host
  return $global:LASTEXITCODE
}

function Get-ComposeArguments {
  param([string[]]$Arguments)
  @('compose', '--project-directory', $ctx.Dir, '--env-file', $ctx.EnvFile, '-f', $ctx.ComposeFile) + $Arguments
}

function Show-Diagnosis {
  $ps = Invoke-DockerCaptured (Get-ComposeArguments @('ps', '-a'))
  Write-Stderr '--- docker compose ps ---'
  foreach ($line in @($ps.Out) + @($ps.Err)) { Write-Stderr (Hide-Secrets $line) }
  $logs = Invoke-DockerCaptured (Get-ComposeArguments @('logs', '--no-color', '--tail', '25', 'metis'))
  Write-Stderr '--- last log lines ---'
  foreach ($line in @($logs.Out) + @($logs.Err)) {
    $safe = Hide-Secrets $line
    if ($safe.Length -gt 300) { $safe = $safe.Substring(0, 300) }
    Write-Stderr $safe
  }
}

function Read-EnvLines {
  if (-not (Test-Path -LiteralPath $ctx.EnvFile -PathType Leaf)) { return }
  $text = [System.IO.File]::ReadAllText($ctx.EnvFile)
  if (-not $text) { return }
  ($text -replace '\r?\n\z', '') -split '\r?\n'
}

# The last line wins, like Compose. The file is read as data and never executed.
function Get-SavedValue {
  param([string]$Key)
  $value = ''
  foreach ($line in @(Read-EnvLines)) {
    if ($line.StartsWith("$Key=", [System.StringComparison]::Ordinal)) { $value = $line.Substring($Key.Length + 1) }
  }
  $value
}

function Set-SavedValue {
  param([string]$Key, [string]$Value)
  $result = New-Object 'System.Collections.Generic.List[string]'
  $done = $false
  foreach ($line in @(Read-EnvLines)) {
    if (-not $line.StartsWith("$Key=", [System.StringComparison]::Ordinal)) { $result.Add($line) }
    elseif (-not $done) { $result.Add("$Key=$Value"); $done = $true }
  }
  if (-not $done) { $result.Add("$Key=$Value") }
  [System.IO.File]::WriteAllText($ctx.EnvFile, (($result.ToArray() -join "`n") + "`n"), $Utf8NoBom)
}

# Listening TCP sockets, or Ok = $false when neither source is available.
function Get-TcpListeners {
  try {
    $items = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | ForEach-Object {
      New-Object psobject -Property @{ Address = [string]$_.LocalAddress; Port = [int]$_.LocalPort }
    })
    return @{ Ok = $true; Items = $items }
  } catch {
    Write-Verbose "Get-NetTCPConnection is not usable: $($_.Exception.Message)"
  }
  try {
    $properties = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    $items = @($properties.GetActiveTcpListeners() | ForEach-Object {
      New-Object psobject -Property @{ Address = $_.Address.ToString(); Port = [int]$_.Port }
    })
    return @{ Ok = $true; Items = $items }
  } catch {
    return @{ Ok = $false; Items = @(); Reason = $_.Exception.Message }
  }
}

function Test-PortInUse {
  param([int]$Number, [string]$Address)
  $listeners = Get-TcpListeners
  if (-not $listeners.Ok) {
    Write-Note 'PORT_CHECK_SKIPPED' "cannot list listening ports: $($listeners.Reason)"
    return $false
  }
  $wanted = $Address.Trim('[', ']')
  $wildcard = @('0.0.0.0', '::')
  foreach ($item in @($listeners.Items)) {
    if ($item.Port -ne $Number) { continue }
    if ($item.Address -eq $wanted -or $wildcard -contains $item.Address -or $wildcard -contains $wanted) { return $true }
  }
  return $false
}

# Free MiB on the drive that holds Docker Desktop's data, or -1 when unknown.
function Get-FreeSpaceMiB {
  param([string]$Path)
  try {
    $drive = Get-PSDrive -PSProvider FileSystem |
      Where-Object { $_.Root -and $Path.StartsWith($_.Root, [System.StringComparison]::OrdinalIgnoreCase) } |
      Sort-Object -Property @{ Expression = { $_.Root.Length } } -Descending |
      Select-Object -First 1
    if ($null -eq $drive -or $null -eq $drive.Free) { return -1 }
    return [long][System.Math]::Floor($drive.Free / 1MB)
  } catch {
    Write-Verbose "Cannot read free space: $($_.Exception.Message)"
    return -1
  }
}

function Install-Metis {
  if ($Help) { Show-Usage; return }

  $imageRef = $Image
  if (-not $imageRef) { $imageRef = [string][System.Environment]::GetEnvironmentVariable('METIS_IMAGE') }
  $portText = $Port
  if (-not $portText) { $portText = [string][System.Environment]::GetEnvironmentVariable('METIS_PORT') }
  $bindAddress = $Bind
  if (-not $bindAddress) { $bindAddress = [string][System.Environment]::GetEnvironmentVariable('METIS_BIND') }
  $timeoutText = [string][System.Environment]::GetEnvironmentVariable('METIS_INSTALL_TIMEOUT_SECONDS')
  if (-not $timeoutText) { $timeoutText = '420' }
  $projectName = [string][System.Environment]::GetEnvironmentVariable('COMPOSE_PROJECT_NAME')

  $target = $Dir
  if (-not $target) {
    if (-not $HOME) { Stop-Install 'USAGE' 'HOME is not set; pass -Dir' }
    $target = Join-Path $HOME 'metis-docker'
  }
  if ($target -eq '~' -or $target.StartsWith('~/') -or $target.StartsWith('~\')) { $target = [string]$HOME + $target.Substring(1) }
  $resolved = ''
  try {
    $current = (Get-Location -PSProvider FileSystem).ProviderPath
    $resolved = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($current, $target))
  } catch {
    $resolved = ''
  }
  if (-not $resolved) { Stop-Install 'USAGE' "Invalid directory: $target" }
  # A trailing separator breaks native argument quoting in Windows PowerShell.
  $trimmed = $resolved.TrimEnd('\', '/')
  if ($trimmed -and -not $trimmed.EndsWith(':')) { $resolved = $trimmed }
  $ctx.Dir = $resolved
  $ctx.EnvFile = Join-Path $resolved '.env'
  $ctx.ComposeFile = Join-Path $resolved 'compose.yaml'

  # Explicit value, then the value saved by an earlier run, then the release image.
  $imageSource = 'custom'
  if (-not $imageRef) {
    $savedImage = Get-SavedValue 'METIS_IMAGE'
    if ($savedImage -and (-not $DefaultImage -or (Get-SavedValue 'METIS_IMAGE_SOURCE') -ne 'release')) {
      $imageRef = $savedImage
    } else {
      $imageRef = $DefaultImage
      $imageSource = 'release'
    }
  }
  if (-not $portText) { $portText = Get-SavedValue 'METIS_PORT' }
  if (-not $portText) { $portText = '3100' }
  if (-not $bindAddress) { $bindAddress = Get-SavedValue 'METIS_BIND' }
  if (-not $bindAddress) { $bindAddress = '127.0.0.1' }

  if (-not $imageRef) { Stop-Install 'IMAGE_REQUIRED' 'No container image is configured. Pass -Image <ref> or set METIS_IMAGE.' }
  if ($imageRef -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._/:@-]*\z') { Stop-Install 'USAGE' 'Invalid image reference' }
  if ($portText -cnotmatch '^[0-9]{1,5}\z' -or [int]$portText -lt 1 -or [int]$portText -gt 65535) { Stop-Install 'USAGE' "Invalid port: $portText" }
  $portNumber = [int]$portText
  if ($bindAddress -cnotmatch '^[0-9.]+\z' -and $bindAddress -cnotmatch '^\[[0-9A-Fa-f:.]+\]\z') {
    Stop-Install 'USAGE' "Invalid bind address: $bindAddress (IPv4, or IPv6 in brackets)"
  }
  if ($timeoutText -cnotmatch '^[0-9]{1,9}\z') { Stop-Install 'USAGE' 'METIS_INSTALL_TIMEOUT_SECONDS must be a number' }
  $timeoutSeconds = [int]$timeoutText

  # Compose prefers the shell environment over .env, so these must not leak in.
  foreach ($name in @('METIS_IMAGE', 'METIS_PORT', 'METIS_BIND')) {
    [System.Environment]::SetEnvironmentVariable($name, $null)
  }

  if ($null -eq (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Install 'DOCKER_MISSING' 'Docker was not found. Install Docker Desktop with the WSL2 backend (https://docs.docker.com/desktop/), start it, open a new PowerShell window and run this again.'
  }
  $composeVersion = Invoke-DockerCaptured @('compose', 'version', '--short')
  if ($composeVersion.Code -ne 0) {
    Stop-Install 'COMPOSE_MISSING' 'The Docker Compose plugin is missing. Update Docker Desktop, then run this again.'
  }
  $server = Invoke-DockerCaptured @('version', '--format', '{{.Server.Version}}/{{.Server.Os}}/{{.Server.Arch}}')
  if ($server.Code -ne 0) {
    Stop-Install 'DOCKER_NOT_RUNNING' 'Docker does not answer. Start Docker Desktop, wait until it reports that the engine is running (WSL2 backend, virtualization enabled), then run this again.'
  }
  $serverParts = @(($server.Out -join '').Trim() -split '/') + @('', '')
  if ($serverParts[1] -eq 'windows') {
    Stop-Install 'DOCKER_WRONG_MODE' 'Docker Desktop is in Windows containers mode. Switch to Linux containers, then run this again.'
  }
  $serverVersion = $serverParts[0] -replace '[^A-Za-z0-9._+-]', ''
  $serverArch = $serverParts[2] -replace '[^A-Za-z0-9._+-]', ''
  $compose = ($composeVersion.Out -join '') -replace '[^A-Za-z0-9._+-]', ''
  Write-Host ('Detected: docker={0}; compose={1}; os={2}; arch={3}; dir={4}; port={5} ({6})' -f `
    $serverVersion, $compose, [System.Environment]::OSVersion.VersionString, $serverArch, $ctx.Dir, $portNumber, (Get-Stamp))

  $existing = ''
  if ((Test-Path -LiteralPath $ctx.ComposeFile -PathType Leaf) -and (Test-Path -LiteralPath $ctx.EnvFile -PathType Leaf)) {
    $running = Invoke-DockerCaptured (Get-ComposeArguments @('ps', '-q', 'metis'))
    if ($running.Code -eq 0) { $existing = ($running.Out -join '').Trim() }
  }

  # Our own running container already owns the saved port.
  if (-not ($existing -and $portText -eq (Get-SavedValue 'METIS_PORT'))) {
    if (Test-PortInUse $portNumber $bindAddress) {
      Stop-Install 'PORT_IN_USE' "Port $portNumber is already in use on this computer. Choose another one with -Port."
    }
  }

  if ((Invoke-DockerCaptured @('image', 'inspect', $imageRef)).Code -ne 0) {
    $diskPath = [string][System.Environment]::GetEnvironmentVariable('LOCALAPPDATA')
    if (-not $diskPath) { $diskPath = [string]$HOME }
    $freeMiB = Get-FreeSpaceMiB $diskPath
    $needMiB = $ImageSizeMiB * 2 + $DiskReserveMiB
    if ($freeMiB -lt 0) { Write-Note 'DISK_CHECK_SKIPPED' "cannot read the free space for $diskPath" }
    elseif ($freeMiB -lt $needMiB) {
      Stop-Install 'LOW_DISK' "$freeMiB MiB free on the drive of $diskPath, about $needMiB MiB are needed. Free some space and run this again."
    }
  }

  $urlHost = $bindAddress
  if ($bindAddress -eq '0.0.0.0' -or $bindAddress -eq '[::]') { $urlHost = '127.0.0.1' }
  $url = "http://${urlHost}:$portNumber"

  if ($DryRun) {
    Write-Host @"
Plan (dry run, nothing is changed):
  1. Write $($ctx.ComposeFile) and $($ctx.EnvFile) (METIS_IMAGE=$imageRef, METIS_PORT=$portNumber, bind $bindAddress)
  2. Pull $imageRef
  3. docker compose up -d, then wait until the container is healthy
  4. Open $url
"@
    return
  }

  $created = $true
  try { New-Item -ItemType Directory -Force -Path $ctx.Dir | Out-Null } catch { $created = $false }
  if (-not $created -or -not (Test-Path -LiteralPath $ctx.Dir -PathType Container)) {
    Stop-Install 'DIR_NOT_WRITABLE' "Cannot create $($ctx.Dir). Choose another directory with -Dir."
  }
  if (Test-Path -LiteralPath $ctx.ComposeFile) {
    if ([System.IO.File]::ReadAllText($ctx.ComposeFile) -cnotmatch '(?m)^name: metis\r?$') {
      Stop-Install 'DIR_IN_USE' "$($ctx.ComposeFile) belongs to something else. Choose another directory with -Dir."
    }
  }
  $logFile = Join-Path $ctx.Dir 'install.log'
  $writable = $true
  try { [System.IO.File]::AppendAllText($logFile, '', $Utf8NoBom) } catch { $writable = $false }
  if (-not $writable) { Stop-Install 'DIR_NOT_WRITABLE' "Cannot write $logFile. Choose another directory with -Dir." }
  $ctx.LogFile = $logFile
  $ctx.Changed = $true

  $update = 'no'
  if ($existing) { $update = 'yes' }
  $interactive = 'yes'
  if ($NonInteractive) { $interactive = 'no' }
  Write-Note 'START' "image=$imageRef port=$portNumber bind=$bindAddress update=$update interactive=$interactive"

  $composeText = ($ComposeYaml -replace '\r\n', "`n") + "`n"
  if (Test-Path -LiteralPath $ctx.ComposeFile -PathType Leaf) {
    if (([System.IO.File]::ReadAllText($ctx.ComposeFile) -replace '\r\n', "`n") -cne $composeText) {
      Copy-Item -LiteralPath $ctx.ComposeFile -Destination "$($ctx.ComposeFile).previous" -Force
      Write-Note 'COMPOSE_REPLACED' "the previous file is kept as $($ctx.ComposeFile).previous"
    }
  }
  [System.IO.File]::WriteAllText($ctx.ComposeFile, $composeText, $Utf8NoBom)
  Set-SavedValue 'METIS_IMAGE' $imageRef
  Set-SavedValue 'METIS_IMAGE_SOURCE' $imageSource
  if ($projectName) { Set-SavedValue 'COMPOSE_PROJECT_NAME' $projectName }
  Set-SavedValue 'METIS_PORT' "$portNumber"
  if ($bindAddress -ne '127.0.0.1' -or (Get-SavedValue 'METIS_BIND')) { Set-SavedValue 'METIS_BIND' $bindAddress }
  if ($bindAddress -ne '127.0.0.1' -and $bindAddress -ne '[::1]') {
    Write-Note 'NETWORK_ACCESS' "Metis listens on $bindAddress and is reachable from the network over plain HTTP; put TLS in front of it."
  }

  Write-Note 'PULL' "downloading $imageRef"
  if ((Invoke-DockerLive (Get-ComposeArguments @('pull', 'metis'))) -ne 0) {
    if ((Invoke-DockerCaptured @('image', 'inspect', $imageRef)).Code -eq 0) {
      Write-Note 'PULL_SKIPPED' 'pull failed, using the image that is already on this computer'
    } else {
      Stop-Install 'IMAGE_PULL_FAILED' "Could not download $imageRef. Check the reference, the network and 'docker login'."
    }
  }

  Write-Note 'STARTING' 'docker compose up -d'
  if ((Invoke-DockerLive (Get-ComposeArguments @('up', '-d', 'metis'))) -ne 0) {
    Show-Diagnosis
    Stop-Install 'UNHEALTHY' 'docker compose up failed, see the output above'
  }
  $container = ((Invoke-DockerCaptured (Get-ComposeArguments @('ps', '-q', 'metis'))).Out -join '').Trim()
  if (-not $container) {
    Show-Diagnosis
    Stop-Install 'UNHEALTHY' 'Compose did not report a container'
  }

  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  $lastNote = 0
  while ($true) {
    $inspect = Invoke-DockerCaptured @('inspect', '--format', '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}', $container)
    $state = 'missing/'
    if ($inspect.Code -eq 0) { $state = ($inspect.Out -join '').Trim() }
    if ($state -eq 'running/healthy') { break }
    $elapsed = [int][System.Math]::Floor($clock.Elapsed.TotalSeconds)
    if ($state -match '^(exited|dead|missing|restarting)/' -or $state -match '/unhealthy\z') {
      Show-Diagnosis
      Stop-Install 'UNHEALTHY' "container state is $state after ${elapsed}s, see the output above"
    }
    if ($elapsed -ge $timeoutSeconds) {
      Show-Diagnosis
      Stop-Install 'UNHEALTHY' "not healthy after ${elapsed}s (state $state), see the output above"
    }
    if ($elapsed - $lastNote -ge 15) {
      $lastNote = $elapsed
      Write-Note 'WAITING' "container is $state; the server is still starting (${elapsed}s)"
    }
    Start-Sleep -Seconds 2
  }
  Write-Note 'HEALTHY' "after $([int][System.Math]::Floor($clock.Elapsed.TotalSeconds))s"

  Write-Host ''
  Write-Host "Metis is running: $url"
  Write-Host 'First start: open the address, enter the setup token and create the first account.'
  Write-Host 'Show the token with these two commands:'
  Write-Host "  cd `"$($ctx.Dir)`""
  Write-Host '  docker compose exec metis metis-setup-token'
  Write-Host 'The token is not printed here; do not publish it or copy it into logs.'
  Write-Note 'SETUP_TOKEN' 'Setup token hint shown (mode=command-only)'
  Write-Host "Update later: run this installer again. Settings are in $($ctx.EnvFile)"
}

$savedEnvironment = @{}
foreach ($name in @('METIS_IMAGE', 'METIS_PORT', 'METIS_BIND')) {
  $savedEnvironment[$name] = [System.Environment]::GetEnvironmentVariable($name)
}
$exitCode = 0
try {
  Install-Metis
} catch {
  $exitCode = 1
  if ($_.Exception.Message -ne $FailMarker) {
    $text = Hide-Secrets ([string]$_.Exception.Message)
    $line = '{0} [metis-docker-install] UNEXPECTED: {1} (line {2})' -f (Get-Stamp), $text, $_.InvocationInfo.ScriptLineNumber
    Write-Stderr "Error: $line"
    Add-LogLine $line
  }
} finally {
  foreach ($name in @($savedEnvironment.Keys)) {
    [System.Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name])
  }
}

# "exit" would close the window when the script runs from a downloaded string.
if ($PSCommandPath) { exit $exitCode }
$global:LASTEXITCODE = $exitCode
