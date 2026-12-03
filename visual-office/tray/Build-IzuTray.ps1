[CmdletBinding()]
param([string]$OutputPath = '')

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$lab = Join-Path $repo 'runs\phase3a-lab'
$source = Join-Path $PSScriptRoot 'IzuTray.cs'
$output = if ($OutputPath) {
    $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
} else {
    Join-Path $lab 'IzuTray.exe'
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'Không tìm thấy trình biên dịch .NET Framework 4.x (64-bit).'
}

$outputDirectory = [IO.Path]::GetDirectoryName($output)
[void][IO.Directory]::CreateDirectory($outputDirectory)
$temp = Join-Path $outputDirectory ("IzuTray-build-{0}.exe" -f [Guid]::NewGuid().ToString('N'))
try {
    & $compiler /target:winexe /optimize+ /nologo /utf8output /codepage:65001 /langversion:5 /warnaserror+ /platform:x64 "/out:$temp" `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll `
        /reference:System.Management.dll /reference:System.Core.dll /reference:System.dll $source
    if ($LASTEXITCODE -ne 0) { throw "csc.exe trả về mã lỗi $LASTEXITCODE." }
    $size = (Get-Item -LiteralPath $temp).Length
    if ($size -ge 200000) { throw 'IzuTray.exe vượt giới hạn 200 KB.' }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([IO.File]::ReadAllBytes($temp))
        $hash = [BitConverter]::ToString($bytes).Replace('-', '')
    } finally {
        $sha.Dispose()
    }

    # Replace only after a successful compile. A running copy can lock the destination.
    if ([IO.File]::Exists($output)) {
        if (-not ('IzuTrayBuild.FileMove' -as [type])) {
            Add-Type -TypeDefinition @'
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace IzuTrayBuild
{
    public static class FileMove
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool MoveFileEx(string source, string destination, int flags);

        public static void Replace(string source, string destination)
        {
            const int replaceExisting = 1;
            if (!MoveFileEx(source, destination, replaceExisting))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
    }
}
'@
        }
        [IzuTrayBuild.FileMove]::Replace($temp, $output)
    } else {
        [IO.File]::Move($temp, $output)
    }
    Write-Output ('IzuTray.exe · {0} bytes · SHA-256 {1}' -f $size, $hash)
} finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
}
