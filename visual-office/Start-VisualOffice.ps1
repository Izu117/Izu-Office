[CmdletBinding()]
param([switch]$Install, [switch]$RunnerFixture)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'runs/phase3a-lab/app'
$items = 'package.json', 'package-lock.json', 'index.html', 'src', 'public', 'tests',
    'vite.config.mjs', 'cli-bridge.mjs', 'Open-ProjectCli.ps1', 'Test-ClaudeProcess.ps1',
    'runner-host.py', 'background-runner.mjs'
New-Item -ItemType Directory -Path $app -Force | Out-Null
foreach ($item in $items) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination $app -Recurse -Force
}

Push-Location -LiteralPath $app
$previousFixture = $env:IZU_PHASE4A_FIXTURE
try {
    $env:IZU_PHASE4A_FIXTURE = if ($RunnerFixture) { '1' } else { '0' }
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
    Pop-Location
}
