[CmdletBinding()]
param([switch]$Install, [switch]$RunnerFixture, [switch]$RealRunnerSmoke)

$ErrorActionPreference = 'Stop'
if ($RunnerFixture -and $RealRunnerSmoke) { throw 'Choose only one runner mode.' }
$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'runs/phase3a-lab/app'
$items = 'package.json', 'package-lock.json', 'tsconfig.json', 'index.html', 'src', 'tests',
    'vite.config.mjs', 'cli-bridge.mjs', 'Test-ClaudeProcess.ps1',
    'runner-host.py', 'background-runner.mjs', 'session-watch.mjs', 'process-sensor.mjs', 'agent-activity.mjs', 'codex-activity.mjs',
    'shared-brain-reader.mjs', 'antigravity-activity.mjs', 'brain-hygiene.mjs',
    'provider-adapters.mjs', 'cursor-activity.mjs'
$optionalItems = @('office-agents.json')
# Exit codes: 0 launched or already running with a matching lab; 1 any failure (throw); 3 already running, but the
# lab differs from this checkout (read-only report, nothing was touched).
$labDriftExit = 3
# Staged files that differ from, or are missing in, the lab. Contents are compared (SHA-256), so a partial manual
# sync shows up. Tests, dependencies, generated output and logs are not part of the runtime and are skipped.
function Get-LabDrift {
    param([string]$Source, [string]$Lab, [string[]]$Items, [string[]]$OptionalItems)
    $skip = 'node_modules', 'dist', 'logs', 'tests'
    $drift = [System.Collections.Generic.List[string]]::new()
    foreach ($item in (($Items + $OptionalItems) | Where-Object { $_ -ne 'tests' })) {
        $from = Join-Path $Source $item
        if (-not (Test-Path -LiteralPath $from)) {
            if ($item -in $OptionalItems -and (Test-Path -LiteralPath (Join-Path $Lab $item) -PathType Leaf)) {
                $drift.Add($item)
            }
            continue
        }
        $files = if ((Get-Item -LiteralPath $from).PSIsContainer) {
            Get-ChildItem -LiteralPath $from -Recurse -File | Where-Object {
                $parts = $_.FullName.Substring($Source.TrimEnd('\', '/').Length).TrimStart('\', '/') -split '[\\/]'
                -not ($parts | Where-Object { $_ -in $skip }) -and $_.Extension -ne '.log'
            }
        } else { Get-Item -LiteralPath $from }
        foreach ($file in $files) {
            $rel = $file.FullName.Substring($Source.TrimEnd('\', '/').Length).TrimStart('\', '/')
            $copy = Join-Path $Lab $rel
            if (-not (Test-Path -LiteralPath $copy -PathType Leaf) -or
                (Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) {
                $drift.Add(($rel -replace '\\', '/'))
            }
        }
    }
    return , @($drift | Sort-Object)
}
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
        # Launch-time check only: read-only, the running process and the lab are left as they are.
        $drift = Get-LabDrift -Source $PSScriptRoot -Lab $app -Items $items -OptionalItems $optionalItems
        if ($drift.Count) {
            Write-Host "The running lab differs from this checkout in $($drift.Count) file(s):"
            $drift | ForEach-Object { Write-Host "  $_" }
            Write-Host "To refresh it, stop the server (Ctrl+C in its terminal, or Stop-Process -Id $($listener.OwningProcess)), then run .\visual-office\Start-VisualOffice.ps1 again. Nothing was changed."
            exit $labDriftExit
        }
        exit 0
    }
    if ($isLab) { throw "Izu Office already runs on port $port (PID $($listener.OwningProcess)). Stop it first, then rerun with -Install, -RunnerFixture or -RealRunnerSmoke. Nothing was copied or changed." }
    $ownerName = if ($owner) { $owner.Name } else { 'unknown' }
    throw "Port $port is in use by PID $($listener.OwningProcess) ($ownerName), which is not the Izu Office lab server. It was left running and nothing was copied. Stop it yourself or free the port, then rerun."
}
New-Item -ItemType Directory -Path $app -Force | Out-Null
# Files retired by spec 005 step 1 and by the 2D/Pixi renderer removal. Remove them from an older staged copy so
# stale modules, tests, and public assets are cleared.
$retired = 'deepseek-bridge.mjs', 'Open-ProjectCli.ps1', 'src/task-queue.ts', 'src/worker-pool.ts',
    'tests/activity-feed.test.mjs', 'tests/deepseek-bridge.test.mjs', 'tests/deepseek-ui.test.mjs', 'tests/fixtures/stub-opencode.mjs',
    'src/vendor', 'src/main.ts', 'src/style.css', 'src/demo.ts', 'src/rail-toggle.ts', 'src/activity-scene.ts', 'src/layout.ts',
    'src/lighting.ts', 'src/ambient-motion.ts', 'src/workstations.ts', 'src/sharp-scale.ts', 'src/day-night.ts',
    'src/idle-behavior.ts', 'src/wall-clock.ts', 'src/scene-v2.ts',
    'tests/accent.test.mjs', 'tests/ambient-motion.test.mjs', 'tests/activity-scene.test.mjs', 'tests/day-night.test.mjs',
    'tests/idle-behavior.test.mjs', 'tests/layout.test.mjs', 'tests/lighting.test.mjs', 'tests/props.test.mjs',
    'tests/scene-paths.test.mjs', 'tests/scene-v2.test.mjs', 'tests/sharp-scale.test.mjs', 'tests/variants.test.mjs',
    'tests/walk-motion.test.mjs', 'tests/wall-clock.test.mjs', 'tests/walls.test.mjs', 'tests/workstations.test.mjs',
    'public'
foreach ($file in $retired) {
    Remove-Item -LiteralPath (Join-Path $app $file) -Recurse -Force -ErrorAction SilentlyContinue
}
foreach ($item in $items) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination $app -Recurse -Force
}
foreach ($item in $optionalItems) {
    $from = Join-Path $PSScriptRoot $item
    $copy = Join-Path $app $item
    if (Test-Path -LiteralPath $from -PathType Leaf) {
        Copy-Item -LiteralPath $from -Destination $copy -Force
    } elseif (Test-Path -LiteralPath $copy -PathType Leaf) {
        Remove-Item -LiteralPath $copy -Force
    }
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
