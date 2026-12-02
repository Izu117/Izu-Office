[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

$repo = Split-Path -Parent $PSScriptRoot
$lab = Join-Path $repo 'runs\phase3a-lab'
$launcherPath = Join-Path $PSScriptRoot 'Start-VisualOffice.ps1'
$vitePath = Join-Path $lab 'app\node_modules\vite\bin\vite.js'
$powerShellPath = (Get-Process -Id $PID).Path
$port = 4173
$url = "http://127.0.0.1:$port/"
$script:starting = $null
$script:notice = ''

function Get-OfficeListener {
    $listener = Get-NetTCPConnection -State Listen |
        Where-Object { $_.LocalPort -eq $port -and $_.LocalAddress -in '127.0.0.1', '0.0.0.0', '::' } |
        Select-Object -First 1
    if (-not $listener) { return @{ State = 'Off' } }
    if ($listener.LocalAddress -eq '127.0.0.1') {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        if ($owner -and $owner.Name -eq 'node.exe' -and $owner.CommandLine -match "(?:^|\s)--port $port(?:\s|$)") {
            # npm can invoke Vite as node_modules\.bin\..\vite\bin\vite.js.
            $command = $owner.CommandLine -replace '/', '\' -replace '\\+', '\' -replace '\\\.bin\\\.\.\\', '\'
            $arguments = [regex]::Matches($command, '"[^"]*"|\S+') | ForEach-Object { $_.Value.Trim('"') }
            if ($arguments -contains $vitePath) {
                return @{ State = 'Running'; ProcessId = $owner.ProcessId }
            }
        }
    }
    return @{ State = 'Occupied' }
}

function Update-Control {
    $startButton.Enabled = $false
    $stopButton.Enabled = $false
    try {
        $office = Get-OfficeListener
        if ($office.State -eq 'Running') {
            $openOnReady = $null -ne $script:starting
            $script:starting = $null
            $status.Text = 'Đang chạy'
            $status.ForeColor = [Drawing.Color]::ForestGreen
            $detail.Text = $url
            $startButton.Text = 'Mở bảng'
            $startButton.Enabled = $true
            $stopButton.Enabled = $true
            if ($openOnReady) { Start-Process $url }
        } elseif ($office.State -eq 'Occupied') {
            $script:starting = $null
            $status.Text = 'Cổng đang bận'
            $status.ForeColor = [Drawing.Color]::DarkOrange
            $detail.Text = 'Cổng 4173 đang do một tiến trình khác sử dụng.'
        } elseif ($script:starting -and -not $script:starting.HasExited) {
            $status.Text = 'Đang khởi động…'
            $status.ForeColor = [Drawing.Color]::DarkOrange
            $detail.Text = 'Bảng sẽ tự mở khi máy chủ sẵn sàng.'
        } else {
            if ($script:starting) {
                $script:notice = 'Khởi động thất bại. Xem desktop-control.err.log trong thư mục lab.'
                $script:starting = $null
            }
            $status.Text = 'Đã tắt'
            $status.ForeColor = [Drawing.Color]::Firebrick
            $detail.Text = 'Bấm Bật và mở bảng để sử dụng Izu Office.'
            $startButton.Text = 'Bật và mở bảng'
            $startButton.Enabled = $true
        }
        if ($script:notice) { $detail.Text = $script:notice }
    } catch {
        $status.Text = 'Chưa rõ trạng thái'
        $status.ForeColor = [Drawing.Color]::DarkOrange
        $detail.Text = $_.Exception.Message
    }
    $timer.Interval = if ($script:starting) { 750 } else { 3000 }
}

$form = [Windows.Forms.Form]@{
    Text = 'Izu Office'; ClientSize = [Drawing.Size]::new(440, 169)
    StartPosition = 'CenterScreen'; FormBorderStyle = 'FixedDialog'; MaximizeBox = $false
    AutoScaleMode = 'Dpi'; Font = [Drawing.Font]::new('Segoe UI', 10)
}
$status = [Windows.Forms.Label]@{
    Location = [Drawing.Point]::new(19, 17); Size = [Drawing.Size]::new(400, 34)
    Font = [Drawing.Font]::new('Segoe UI', 16, [Drawing.FontStyle]::Bold)
}
$detail = [Windows.Forms.Label]@{
    Location = [Drawing.Point]::new(20, 57); Size = [Drawing.Size]::new(400, 46)
}
$startButton = [Windows.Forms.Button]@{
    Text = 'Bật và mở bảng'; Location = [Drawing.Point]::new(20, 112)
    Size = [Drawing.Size]::new(175, 36); Enabled = $false
}
$stopButton = [Windows.Forms.Button]@{
    Text = 'Tắt Izu Office'; Location = [Drawing.Point]::new(203, 112)
    Size = [Drawing.Size]::new(140, 36); Enabled = $false
}
$form.Controls.AddRange(@($status, $detail, $startButton, $stopButton))

$startButton.Add_Click({
    $script:notice = ''
    try {
        $office = Get-OfficeListener
        if ($office.State -eq 'Running') {
            Start-Process $url
        } elseif ($office.State -eq 'Off' -and -not $script:starting) {
            New-Item -ItemType Directory -Path $lab -Force | Out-Null
            $launch = @{
                FilePath = $powerShellPath; PassThru = $true; WindowStyle = 'Hidden'; WorkingDirectory = $repo
                ArgumentList = @('-NoProfile', '-File', ('"' + $launcherPath + '"'))
                RedirectStandardOutput = (Join-Path $lab 'desktop-control.out.log')
                RedirectStandardError = (Join-Path $lab 'desktop-control.err.log')
            }
            $script:starting = Start-Process @launch
        }
    } catch { $script:notice = $_.Exception.Message }
    Update-Control
})
$stopButton.Add_Click({
    $script:notice = ''
    try {
        $office = Get-OfficeListener
        if ($office.State -eq 'Running') {
            $server = Get-Process -Id $office.ProcessId
            Stop-Process -InputObject $server
            $null = $server.WaitForExit(1500)
        }
    } catch { $script:notice = $_.Exception.Message }
    Update-Control
})

$timer = [Windows.Forms.Timer]::new()
$timer.Add_Tick({ Update-Control })
$form.Add_Shown({ Update-Control; $timer.Start() })
$created = $false
$instance = [Threading.Mutex]::new($true, 'Local\IzuOffice.DesktopControl', [ref]$created)
try {
    if ($created) { $null = $form.ShowDialog() }
} finally {
    $timer.Dispose()
    $form.Dispose()
    if ($created) { $instance.ReleaseMutex() }
    $instance.Dispose()
}
