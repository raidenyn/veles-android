# veles: common.ps1
# Variables of the caller: $Action, $Folder, $Browser, $Value.
$Root = if ([IO.Path]::IsPathRooted($Folder)) { $Folder } else { Join-Path $env:USERPROFILE $Folder }
function Now { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Quote($Text) { "'" + ([string]$Text).Replace("'", "''") + "'" }

# A task with the token of the logged-in user: windows, clipboard and Bluetooth need that session.
function Start-InSession($Name, $Execute, $Arguments) {
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
    $action = New-ScheduledTaskAction -Execute $Execute -Argument $Arguments
    Register-ScheduledTask -TaskName $Name -Action $action -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskName $Name
}

function Wait-Until($What, [scriptblock]$Test, [int]$Seconds = 30) {
    $end = [DateTime]::UtcNow.AddSeconds($Seconds)
    while (-not (& $Test)) {
        if ([DateTime]::UtcNow -gt $end) { throw "$What did not happen" }
        Start-Sleep -Milliseconds 200
    }
}

# Runs a block in the user's session and returns what it wrote.
function Invoke-InSession([scriptblock]$Block) {
    $file = Join-Path $Root 'session.ps1'
    $out = Join-Path $Root 'session.out'
    Remove-Item $out -ErrorAction SilentlyContinue
    $head = "`$Root = $(Quote $Root)`n`$Value = $(Quote $Value)`n"
    $body = "`$ErrorActionPreference = 'Stop'`n$head`$lines = try { & { $($Block.ToString()) } } catch { 'error ' + `$_.Exception.Message }`n" +
        "Set-Content -Path '$($out.Replace("'", "''")).tmp' -Value `$lines`nMove-Item '$($out.Replace("'", "''")).tmp' '$($out.Replace("'", "''"))' -Force"
    Set-Content -Path $file -Value $body
    try {
        Start-InSession 'veles-devices-session' 'powershell.exe' "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$file`""
        Wait-Until 'the task in the user session' { Test-Path $out }
        $lines = @(Get-Content $out)
    } finally {
        Unregister-ScheduledTask -TaskName 'veles-devices-session' -Confirm:$false -ErrorAction SilentlyContinue
        Remove-Item $file, $out -ErrorAction SilentlyContinue
    }
    $lines | ForEach-Object { if ($_ -like 'error *') { throw $_ } else { $_ } }
}

function Get-TestChrome {
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like "*$Root\profile*" }
}

function Get-TestHosts {
    @(Get-Process veles-native-host -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\*" })
}
