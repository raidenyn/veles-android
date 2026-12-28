# veles: browser.ps1
if ($Action -eq 'close') {
    Invoke-InSession {
        $ids = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like "*$Root\profile*" }).ProcessId
        if ($ids) {
            Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $null = $_.CloseMainWindow() }
        }
        "result $([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
    }
    Wait-Until 'the end of the test browser' { @(Get-TestChrome).Count -eq 0 }
}
if ($Action -eq 'start') {
    $arguments = (Get-Content (Join-Path $Root 'browser.args') | ForEach-Object { "`"$_`"" }) -join ' '
    try {
        Start-InSession 'veles-devices-browser' $Browser $arguments
        Wait-Until 'the start of the test browser' { @(Get-TestChrome).Count -gt 0 }
    } finally {
        Unregister-ScheduledTask -TaskName 'veles-devices-browser' -Confirm:$false -ErrorAction SilentlyContinue
    }
}
# The clipboard of the person is kept in a file on this computer and put back.
if ($Action -eq 'save') {
    Invoke-InSession {
        $saved = Join-Path $Root 'clipboard.saved'
        if (-not (Test-Path $saved)) { [IO.File]::WriteAllText($saved, [string](Get-Clipboard -Raw)) }
        Set-Clipboard -Value 'veles-cleared'
    }
}
if ($Action -eq 'restore') {
    Invoke-InSession {
        $saved = Join-Path $Root 'clipboard.saved'
        if (Test-Path $saved) {
            $text = [IO.File]::ReadAllText($saved)
            if ($text) { Set-Clipboard -Value $text } else { Set-Clipboard -Value $null }
            Remove-Item $saved
        }
    }
}
if ($Action -eq 'compare') {
    Invoke-InSession {
        if (([string](Get-Clipboard -Raw)).Trim() -ceq $Value) { 'result same' } else { 'result different' }
    }
}
