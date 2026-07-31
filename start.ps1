# Netlens one-click start. Docker Desktop is the only prerequisite.
#
# Everything else happens in containers. This script exists only for the two
# things docker compose structurally cannot do from inside a container:
# read the host's LAN IP, and write to the Windows certificate trust store.
#
#   .\start.ps1            build (if needed) and start everything
#   .\start.ps1 -Rebuild   force a rebuild of all images first

[CmdletBinding()]
param(
  [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

Write-Host ''
Write-Host '  Netlens' -ForegroundColor Cyan
Write-Host '  HTTP / HTTPS debugging, in your browser' -ForegroundColor DarkGray
Write-Host ''

# --- 0. Docker must be up ------------------------------------------------
try {
  docker info 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw }
} catch {
  Write-Host '  [x] Docker does not appear to be running.' -ForegroundColor Red
  Write-Host '      Start Docker Desktop, wait for the whale icon to settle, then re-run.'
  exit 1
}

if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  Write-Host '  [+] created .env from .env.example'
}

# --- 1. Advertise a LAN address a phone can actually reach ---------------
# The agent runs in a container, so its own interface detection would report the
# docker bridge address (172.x). Compose passes this value through as
# AGENT_ADVERTISE_HOST, which the dashboard's phone-setup panel displays.
$ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object {
    $_.IPAddress -ne '127.0.0.1' -and
    $_.IPAddress -notlike '169.254.*' -and
    $_.InterfaceAlias -notmatch 'Loopback|vEthernet|WSL|Hyper-V|Virtual|Bluetooth|Docker'
  } |
  Sort-Object @{ Expression = { $_.InterfaceAlias -match 'Wi-?Fi|Wireless|WLAN' } } -Descending |
  Select-Object -First 1).IPAddress

if ($ip) {
  $env:HOST_LAN_IP = $ip
  $lines = @(Get-Content .env) -notmatch '^HOST_LAN_IP='
  Set-Content .env ($lines + "HOST_LAN_IP=$ip") -Encoding utf8
  Write-Host "  [+] LAN address: $ip"
} else {
  Write-Host '  [!] Could not determine a LAN IPv4. Phone setup will show the' -ForegroundColor Yellow
  Write-Host '      container IP; everything else still works.' -ForegroundColor Yellow
}

# --- 2. Build + start ----------------------------------------------------
Write-Host ''
Write-Host '  Starting the stack (first run builds the Rust agent - allow 10-20 min)...'
if ($Rebuild) { docker compose build --no-cache }
docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
  Write-Host '  [x] docker compose failed. See the output above, or: docker compose logs' -ForegroundColor Red
  exit 1
}

# --- 3. Trust the agent's root CA ----------------------------------------
# The agent exports it into the bind-mounted .netlens folder on every start.
$ca = Join-Path $PSScriptRoot '.netlens\netlens-ca.crt'
Write-Host ''
Write-Host '  Waiting for the root CA...'
for ($i = 0; $i -lt 90 -and -not (Test-Path $ca); $i++) { Start-Sleep -Milliseconds 1000 }

if (Test-Path $ca) {
  $already = Get-ChildItem Cert:\CurrentUser\Root -ErrorAction SilentlyContinue |
    Where-Object { $_.Subject -like '*Netlens*' }
  if ($already) {
    Write-Host '  [+] root CA already trusted'
  } else {
    Write-Host '  [>] importing the root CA into your user trust store.'
    Write-Host '      Windows will show a one-time security warning - accept it.' -ForegroundColor Yellow
    Import-Certificate -FilePath $ca -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
    Write-Host '  [+] root CA trusted. Restart your browser for it to take effect.'
  }
} else {
  Write-Host '  [!] the CA was not exported. Check: docker compose logs agent' -ForegroundColor Yellow
}

# --- 4. Where things are -------------------------------------------------
$proxy = if ($ip) { "${ip}:9090" } else { 'localhost:9090' }
Write-Host ''
Write-Host '  Ready' -ForegroundColor Green
Write-Host "    Dashboard   http://localhost:3000"
Write-Host "    Login       admin@netlens.local / netlens123"
Write-Host "    Proxy       $proxy"
Write-Host "    Phone CA    .netlens\netlens-ca.crt"
Write-Host ''
Write-Host '    Stop with   docker compose down'
Write-Host '    Logs        docker compose logs -f agent'
Write-Host ''
Write-Host '  For phones: allow inbound TCP 9090 once, from an admin PowerShell:' -ForegroundColor DarkGray
Write-Host '    New-NetFirewallRule -DisplayName "Netlens 9090" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 9090' -ForegroundColor DarkGray
Write-Host ''

Start-Process 'http://localhost:3000'
