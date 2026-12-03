[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $repo 'runs\phase3a-lab\IzuTray.exe'
$source = Join-Path $PSScriptRoot 'tray\IzuTray.cs'

try {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or
        (Get-Item -LiteralPath $exe).LastWriteTimeUtc -lt (Get-Item -LiteralPath $source).LastWriteTimeUtc) {
        & (Join-Path $PSScriptRoot 'tray\Build-IzuTray.ps1')
    }
} catch {
    # Windows prevents replacing a running executable. Keep the existing tray usable after a failed rebuild.
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show('Không thể tạo IzuTray.exe. Hãy chạy Build-IzuTray.ps1 để xem chi tiết.',
            'Izu Office', 'OK', 'Error')
        exit 1
    }
    Write-Warning 'Không thể cập nhật IzuTray.exe. Đang mở bản hiện có.'
}

try {
    Start-Process -FilePath $exe -ArgumentList @('--repo', ('"' + $repo + '"'), '--show') -WorkingDirectory $repo
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show('Không thể mở IzuTray.exe.', 'Izu Office', 'OK', 'Error')
    exit 1
}
