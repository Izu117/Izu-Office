[CmdletBinding()]
param([switch]$Install, [switch]$RunnerFixture, [switch]$RealRunnerSmoke)

$ErrorActionPreference = 'Stop'
if ($RunnerFixture -and $RealRunnerSmoke) { throw 'Choose only one runner mode.' }
$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'runs/phase3a-lab/app'
$items = 'package.json', 'package-lock.json', 'index.html', 'src', 'public', 'tests',
    'vite.config.mjs', 'cli-bridge.mjs', 'deepseek-bridge.mjs', 'Open-ProjectCli.ps1', 'Test-ClaudeProcess.ps1',
    'runner-host.py', 'background-runner.mjs'
New-Item -ItemType Directory -Path $app -Force | Out-Null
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
