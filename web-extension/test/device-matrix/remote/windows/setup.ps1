# veles: setup.ps1
# The test setup of this computer. Every path lies in $Root, which holds a marker file.
$marker = Join-Path $Root '.veles-devices'
$saved = Join-Path $Root 'registration.orig.json'
$manifest = Join-Path $Root 'host.json'
$binary = Join-Path $Root 'target\release\veles-native-host.exe'
$names = 'Google\Chrome', 'Google\Chrome for Testing'
function Get-Key($Name) { "HKCU:\Software\$Name\NativeMessagingHosts\me.nagaev.veles.bridge" }

if ($Action -eq 'exists') { if (Test-Path $Root) { 'result yes' } else { 'result no' } }
if ($Action -eq 'prepare') {
    New-Item -ItemType Directory -Path $Root | Out-Null
    Set-Content -Path $marker -Value ''
    "result $Root"
}
if ($Action -eq 'root') { "result $Root" }
if ($Action -eq 'unpack') {
    foreach ($part in 'ext', 'src') { New-Item -ItemType Directory -Force -Path (Join-Path $Root $part) | Out-Null }
    tar -xzf (Join-Path $Root 'ext.tar.gz') -C (Join-Path $Root 'ext')
    if ($LASTEXITCODE -ne 0) { throw 'the extension was not unpacked' }
    tar -xzf (Join-Path $Root 'host.tar.gz') -C (Join-Path $Root 'src')
    if ($LASTEXITCODE -ne 0) { throw 'the host sources were not unpacked' }
    'result ok'
}
if ($Action -eq 'args') {
    Set-Content -Path (Join-Path $Root 'browser.args') -Value @(
        "--remote-debugging-port=$Value", '--remote-debugging-address=127.0.0.1',
        '--enable-unsafe-extension-debugging', "--user-data-dir=$Root\profile",
        "--load-extension=$Root\ext", '--no-first-run', '--no-default-browser-check',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', 'about:blank')
    'result ok'
}
if ($Action -eq 'build') {
    $env:VELES_ALLOWED_ORIGINS = "chrome-extension://$Value/"
    $env:CARGO_TARGET_DIR = Join-Path $Root 'target'
    Set-Location (Join-Path $Root 'src\native-bridge\host')
    $ErrorActionPreference = 'Continue'
    cargo build --release --locked --bin veles-native-host 2>&1 | Select-Object -Last 3 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { 'the build of the host failed' } else { 'result ok' }
}
if ($Action -eq 'second') {
    New-Item -ItemType Directory -Force -Path (Join-Path $Root 'host2') | Out-Null
    Copy-Item $binary (Join-Path $Root 'host2\veles-native-host.exe')
    'result ok'
}
if ($Action -eq 'keep') {
    if (-not (Test-Path $saved)) {
        $values = @{}
        foreach ($name in $names) {
            $key = Get-Key $name
            $values[$name] = if (Test-Path $key) { (Get-Item $key).GetValue('') } else { $null }
        }
        [IO.File]::WriteAllText($saved, ($values | ConvertTo-Json))
    }
    'result ok'
}
if ($Action -eq 'register') {
    $value = @{ name = 'me.nagaev.veles.bridge'; description = 'Veles device test'; path = $binary
        type = 'stdio'; allowed_origins = @("chrome-extension://$Value/") } | ConvertTo-Json
    [IO.File]::WriteAllText($manifest, $value)
    foreach ($name in $names) {
        $key = Get-Key $name
        if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
        Set-ItemProperty -Path $key -Name '(default)' -Value $manifest
    }
    'result ok'
}
if ($Action -eq 'end') {
    foreach ($process in @(Get-TestChrome)) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-TestHosts | Stop-Process -Force
    Wait-Until 'the end of the test processes' { @(Get-TestChrome).Count -eq 0 -and @(Get-TestHosts).Count -eq 0 }
    'result ok'
}
if ($Action -eq 'unregister') {
    if (Test-Path $saved) {
        $values = Get-Content $saved -Raw | ConvertFrom-Json
        foreach ($name in $names) {
            $key = Get-Key $name
            $old = $values.$name
            if ($old) {
                if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
                Set-ItemProperty -Path $key -Name '(default)' -Value $old
            } elseif (Test-Path $key) { Remove-Item -Path $key }
        }
        Remove-Item $saved
    }
    'result ok'
}
if ($Action -eq 'remove') {
    if (Test-Path $Root) {
        if (-not (Test-Path $marker)) { throw 'the folder was not made by this setup' }
        Remove-Item -Recurse -Force $Root
    }
    'result ok'
}
