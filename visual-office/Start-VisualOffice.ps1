[CmdletBinding()]
param([switch]$Install, [switch]$RunnerFixture, [switch]$RealRunnerSmoke)

$ErrorActionPreference = 'Stop'
if ($RunnerFixture -and $RealRunnerSmoke) { throw 'Choose only one runner mode.' }
$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'runs/phase3a-lab/app'
$items = 'package.json', 'package-lock.json', 'tsconfig.json', 'index.html', 'src', 'public', 'tests',
    'vite.config.mjs', 'cli-bridge.mjs', 'Test-ClaudeProcess.ps1',
    'runner-host.py', 'background-runner.mjs', 'session-watch.mjs', 'agent-activity.mjs', 'codex-activity.mjs'
# Check port 4173 before staging any file, so a second launch cannot touch the running lab.
$port = 4173
# Vite binds 127.0.0.1, so a wildcard listener (0.0.0.0 or ::) blocks it as well.
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -in '127.0.0.1', '0.0.0.0', '::' } | Select-Object -First 1
if ($listener) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue
    $viteJs = ((Join-Path $app 'node_modules\vite\bin\vite.js') -replace '/', '\').ToLowerInvariant()
    $cmd = if ($owner -and $owner.CommandLine) { ($owner.CommandLine -replace '/', '\' -replace '\\+', '\' -replace '\\\.bin\\\.\.\\', '\').ToLowerInvariant() } else { '' }
    $isLab = $cmd.Contains($viteJs) -and $cmd.Contains("--port $port")
    if ($isLab) {
        try {
            $watch = Invoke-RestMethod -Uri "http://127.0.0.1:$port/__izu/watch" -TimeoutSec 3
            $isLab = $null -ne $watch.projects
        } catch { $isLab = $false }
    }
    if ($isLab -and -not ($Install -or $RunnerFixture -or $RealRunnerSmoke)) {
        Write-Host "Izu Office is already running (PID $($listener.OwningProcess)): http://127.0.0.1:$port/"
        exit 0
    }
    if ($isLab) { throw "Izu Office already runs on port $port (PID $($listener.OwningProcess)). Stop it first, then rerun with -Install, -RunnerFixture or -RealRunnerSmoke. Nothing was copied or changed." }
    $ownerName = if ($owner) { $owner.Name } else { 'unknown' }
    throw "Port $port is in use by PID $($listener.OwningProcess) ($ownerName), which is not the Izu Office lab server. It was left running and nothing was copied. Stop it yourself or free the port, then rerun."
}
New-Item -ItemType Directory -Path $app -Force | Out-Null
# Files retired by spec 005 step 1. Remove them from an older staged copy so stale modules and tests cannot run.
$retired = 'deepseek-bridge.mjs', 'Open-ProjectCli.ps1', 'src/task-queue.ts', 'src/worker-pool.ts',
    'tests/activity-feed.test.mjs', 'tests/deepseek-bridge.test.mjs', 'tests/deepseek-ui.test.mjs', 'tests/fixtures/stub-opencode.mjs'
foreach ($file in $retired) {
    Remove-Item -LiteralPath (Join-Path $app $file) -Force -ErrorAction SilentlyContinue
}
foreach ($item in $items) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination $app -Recurse -Force
}

Push-Location -LiteralPath $app
$previousFixture = $env:IZU_PHASE4A_FIXTURE
$previousSmoke = $env:IZU_PHASE4A_SMOKE
try {
    $env:IZU_PHASE4A_FIXTURE = if ($RunnerFixture) { '1' } else { '0' }
    $env:IZU_PHASE4A_SMOKE = if ($RealRunnerSmoke) { '1' } else { '0' }
    if ($RealRunnerSmoke) {
        $smoke = Join-Path (Split-Path -Parent $app) 'runner-real-smoke'
        if (-not (Test-Path -LiteralPath $smoke)) {
            New-Item -ItemType Directory -Path $smoke | Out-Null
            Set-Content -LiteralPath (Join-Path $smoke 'README.md') -Encoding ascii -Value 'Izu smoke fixture: the paper kite is blue.'
            git.exe -C $smoke init --quiet --template=
            if ($LASTEXITCODE) { throw 'Could not initialize the smoke repository.' }
            git.exe -C $smoke -c core.hooksPath=NUL add -- README.md
            if ($LASTEXITCODE) { throw 'Could not stage the smoke README.' }
            git.exe -C $smoke -c core.hooksPath=NUL -c commit.gpgsign=false -c user.name='Izu Fixture' -c user.email='fixture@local.invalid' commit --quiet -m 'Synthetic README'
            if ($LASTEXITCODE) { throw 'Could not commit the smoke README.' }
        }
    }
    if ($RunnerFixture) {
        $fixture = Join-Path (Split-Path -Parent $app) 'runner-fixture'
        New-Item -ItemType Directory -Path $fixture -Force | Out-Null
        git.exe -C $fixture init --quiet
        if ($LASTEXITCODE) { throw 'Could not create the isolated Git fixture.' }
    }
    if ($Install) {
        npm.cmd ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --cache ../npm-cache
        if ($LASTEXITCODE) { throw "npm ci failed ($LASTEXITCODE)" }
    }
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd')) {
        throw 'Lab dependencies are missing. Rerun this script with -Install to install the locked packages.'
    }
    npm.cmd run dev
    if ($LASTEXITCODE) { throw "Vite exited with code $LASTEXITCODE" }
}
finally {
    $env:IZU_PHASE4A_FIXTURE = $previousFixture
    $env:IZU_PHASE4A_SMOKE = $previousSmoke
    Pop-Location
}
