$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectRoot
$env:NODE_ENV = "production"

function Show-LauncherError([string]$message) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(
        $message,
        "Abeera AI",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    Show-LauncherError "Node.js 18 or newer is required. Install it from https://nodejs.org, then double-click Start Website.bat again."
    exit 1
}

if (
    -not (Test-Path (Join-Path $projectRoot "node_modules\express\package.json")) -or
    -not (Test-Path (Join-Path $projectRoot "node_modules\dotenv\package.json"))
) {
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) {
        Show-LauncherError "npm was not found. Repair or reinstall Node.js, then try again."
        exit 1
    }

    Write-Host "Setting up Abeera AI for first use. This only happens once..."
    & $npm.Source install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        Show-LauncherError "Setup could not install Abeera AI's dependencies. Check your internet connection and try again."
        exit 1
    }
}

$port = 3000
$envFile = Join-Path $projectRoot ".env"
if (Test-Path $envFile) {
    $portSetting = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*"?(\d+)"?' | Select-Object -First 1
    if ($portSetting -and $portSetting.Matches[0].Groups[1].Success) {
        $port = [int]$portSetting.Matches[0].Groups[1].Value
    }
}
$siteUrl = "http://127.0.0.1:$port"
$healthUrl = "$siteUrl/api/health"

function Test-AbeeraServer {
    try {
        $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 8
        return $null -ne $health -and $health.PSObject.Properties.Name -contains "modelAvailable"
    } catch {
        return $false
    }
}

if (Test-AbeeraServer) {
    Start-Process $siteUrl
    exit 0
}

$server = Start-Process `
    -FilePath $node.Source `
    -ArgumentList "server.js" `
    -WorkingDirectory $projectRoot `
    -PassThru `
    -WindowStyle Hidden

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ($server.HasExited) {
        break
    }
    if (Test-AbeeraServer) {
        $ready = $true
        break
    }
    Start-Sleep -Seconds 1
}

if (-not $ready) {
    if (-not $server.HasExited) {
        Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
    }
    Show-LauncherError "The Abeera AI server did not start. The port may already be in use. Check your .env PORT setting and try again."
    exit 1
}

Start-Process $siteUrl
