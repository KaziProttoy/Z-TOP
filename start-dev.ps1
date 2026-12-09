$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendPort = 8000
$frontendPort = 3000

function Test-TcpPort([int]$Port) {
    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Test-TcpPort $backendPort)) {
    $backendPython = Join-Path $repoRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path $backendPython)) {
        $backendPython = (Get-Command python -ErrorAction Stop).Source
    }
    Start-Process -FilePath $backendPython `
        -ArgumentList @("-m", "uvicorn", "app.main:app", "--reload", "--host", "127.0.0.1", "--port", "$backendPort") `
        -WorkingDirectory (Join-Path $repoRoot "backend")

    $attempt = 0
    while ($attempt -lt 30 -and -not (Test-TcpPort $backendPort)) {
        Start-Sleep -Seconds 1
        $attempt++
    }
    if (-not (Test-TcpPort $backendPort)) {
        throw "The API did not start listening on port $backendPort. Check the backend PowerShell window for startup errors."
    }
}

if (-not (Test-TcpPort $frontendPort)) {
    $frontendCommand = "Set-Location '$repoRoot\frontend'; npm.cmd run dev:next"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $frontendCommand
}

Write-Host "Z-TOP is starting."
Write-Host "Frontend: http://localhost:$frontendPort"
Write-Host "Backend:  http://localhost:$backendPort"
