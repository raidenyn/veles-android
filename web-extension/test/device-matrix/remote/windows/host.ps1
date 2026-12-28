# veles: host.ps1
$manifest = Join-Path $Root 'host.json'
$original = Join-Path $Root 'host.orig.json'
$keys = 'Google\Chrome', 'Google\Chrome for Testing' | ForEach-Object { "HKCU:\Software\$_\NativeMessagingHosts\me.nagaev.veles.bridge" }
if ($Action -eq 'kill') { Get-TestHosts | Stop-Process -Force; "result $(Now)" }
if ($Action -eq 'hosts') { "result $(@(Get-TestHosts).Count)" }
if ($Action -eq 'replacedHosts') { "result $(@(Get-TestHosts | Where-Object { $_.Path -like "$Root\host2\*" }).Count)" }
if ($Action -eq 'clock') { "result $(Now)" }
if ($Action -eq 'hash') {
    $path = (Get-Content $manifest -Raw | ConvertFrom-Json).path
    "result $((Get-FileHash $path).Hash.ToLower())"
}
if ($Action -eq 'remove') {
    # The whole key: Remove-ItemProperty does not remove a default value.
    foreach ($key in $keys) { if (Test-Path $key) { Remove-Item -Path $key -Recurse } }
}
if ($Action -eq 'replace') {
    if (-not (Test-Path $original)) { Copy-Item $manifest $original }
    $value = Get-Content $manifest -Raw | ConvertFrom-Json
    $value.path = Join-Path $Root 'host2\veles-native-host.exe'
    [IO.File]::WriteAllText($manifest, ($value | ConvertTo-Json))
}
if ($Action -eq 'restore') {
    if (Test-Path $original) { Move-Item $original $manifest -Force }
    foreach ($key in $keys) {
        if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
        Set-ItemProperty -Path $key -Name '(default)' -Value $manifest
    }
}
