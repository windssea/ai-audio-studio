param([switch]$NoBrowser, [switch]$Build)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$uri = 'http://127.0.0.1:17861'
function Invoke-Checked([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Setup failed with exit code $LASTEXITCODE." }
}
function Test-Studio {
    try { return ((Invoke-RestMethod "$uri/api/health" -TimeoutSec 2).app -eq 'ai-audio-studio') }
    catch { return $false }
}
if ($Build -or !(Test-Path '.venv/Scripts/python.exe') -or !(Test-Path '.venv/studio-dependencies.txt') -or !(Test-Path 'dist/index.html') -or !(Test-Studio)) {
    foreach ($app in 'ffmpeg','ffprobe') { Get-Command $app -ErrorAction Stop | Out-Null }
    if (!(Test-Path '.venv/Scripts/python.exe')) {
        if (Get-Command uv -ErrorAction SilentlyContinue) {
            Invoke-Checked { uv venv --python 3.12 }
        } else {
            Invoke-Checked { py -3.12 -m venv .venv }
        }
    }
    $hasher = [System.Security.Cryptography.SHA256]::Create()
    try {
        $lockHash = [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes((Resolve-Path requirements.txt)))).Replace('-', '')
    } finally { $hasher.Dispose() }
    $stamp = '.venv/studio-dependencies.txt'
    if (!(Test-Path $stamp) -or (Get-Content $stamp -Raw).Trim() -ne $lockHash) {
        if (Get-Command uv -ErrorAction SilentlyContinue) {
            Invoke-Checked { uv pip sync --python .venv/Scripts/python.exe requirements.txt }
        } else {
            Invoke-Checked { .venv/Scripts/python.exe -m pip install -r requirements.txt }
        }
        Set-Content $stamp $lockHash
    }
    if ($Build -or !(Test-Path 'dist/index.html')) {
        Invoke-Checked { npm.cmd ci --no-audit --no-fund }
        Invoke-Checked { npm.cmd run build }
    }
}
if (!(Test-Studio)) {
    $dataRoot = if ($env:STUDIO_HOME) {$env:STUDIO_HOME} else {Join-Path $env:LOCALAPPDATA 'AI Audio Studio'}
    New-Item -Type Directory -Force $dataRoot | Out-Null
    $server = Start-Process -FilePath (Resolve-Path '.venv/Scripts/python.exe') -ArgumentList '-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','17861' -WorkingDirectory (Get-Location) -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $dataRoot 'studio-error.log') -RedirectStandardOutput (Join-Path $dataRoot 'studio-output.log')
    $until = (Get-Date).AddMinutes(3)
    while (!(Test-Studio)) {
        if ($server.HasExited -or (Get-Date) -gt $until) { throw "Studio did not start. Check $dataRoot/studio-error.log" }
        Start-Sleep -Milliseconds 400
    }
}
Write-Host "AI Audio Studio  $uri"
if (!$NoBrowser) { Start-Process $uri }
