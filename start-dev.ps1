$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendPort = 8000
$frontendPort = 3000

function Test-TcpPort([int]$Port) {
    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Test-TcpPort $backendPort)) {
    $backendPython = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"
    if (Test-Path $backendPython) {
        $backendCommand = "Set-Location '$repoRoot\backend'; & '$backendPython' -m uvicorn app.main:app --reload --port $backendPort"
    }
    else {
        $backendCommand = "Set-Location '$repoRoot\backend'; python -m uvicorn app.main:app --reload --port $backendPort"
    }
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $backendCommand
}

if (-not (Test-TcpPort $frontendPort)) {
    $frontendCommand = "Set-Location '$repoRoot\frontend'; npm.cmd run dev"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $frontendCommand
}

Write-Host "Z-TOP is starting."
Write-Host "Frontend: http://localhost:$frontendPort"
Write-Host "Backend:  http://localhost:$backendPort"
