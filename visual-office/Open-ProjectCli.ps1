param(
    [Parameter(Mandatory)][ValidateSet('claude', 'codex')][string]$Client,
    [Parameter(Mandatory)][string]$ExpectedRoot
)

$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = "Izu Office - $Client"
if ($PWD.Provider.Name -ne 'FileSystem' -or $PWD.Path -ine $ExpectedRoot) {
    Write-Host 'Unexpected terminal directory. CLI launch blocked.'
    Read-Host 'Press Enter to close' | Out-Null
    return
}
Write-Host "Git worktree: $($PWD.Path)"
Write-Host 'Izu Office has not sent a prompt. Review project rules before submitting the copied contract.'
if ((Read-Host "Type OPEN to start $Client (anything else closes this window)") -cne 'OPEN') { return }

try {
    if ($Client -eq 'claude') {
        $cli = Get-Command claude.exe -CommandType Application
    } else {
        $cli = Get-Command codex.cmd -CommandType Application
    }
    & $cli.Source
} catch {
    Write-Host $_.Exception.Message
    Read-Host 'Press Enter to close' | Out-Null
}
