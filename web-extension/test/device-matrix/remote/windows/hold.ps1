# veles: hold.ps1
# Holds the phone's GATT service exclusively, so that the host cannot open it. $Value is the address hint.
$record = Join-Path $Root 'hold.json'
$release = Join-Path $Root 'release'
$hint = Join-Path $Root 'hint.private.txt'
$holder = {
    $ErrorActionPreference = 'Stop'
    $record = Join-Path $PSScriptRoot 'hold.json'
    function Save($Status) { [IO.File]::WriteAllText($record, "{`"status`":`"$Status`"}") }
    try {
        $runtime = [System.Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
        # The versioned folders only: the Facade folder's file has no types and sorts last.
        $winmd = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\UnionMetadata\10.*\Windows.winmd' | Sort-Object FullName | Select-Object -Last 1
        $references = @($winmd.FullName, (Join-Path $runtime 'System.Runtime.WindowsRuntime.dll'),
            'C:\Program Files (x86)\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2\Facades\System.Runtime.dll',
            (Join-Path $runtime 'System.dll'), (Join-Path $runtime 'System.Core.dll'))
        $source = @'
using System;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
public static class VelesHolder {
    static GattDeviceService held;
    public static void Hold(object value) {
        var result = (GattDeviceServicesResult)value;
        if (result.Status != GattCommunicationStatus.Success || result.Services.Count != 1)
            throw new InvalidOperationException("Expected the one service of the phone");
        held = result.Services[0];
        var opened = held.OpenAsync(GattSharingMode.Exclusive).AsTask().GetAwaiter().GetResult();
        if (held.SharingMode != GattSharingMode.Exclusive)
            throw new InvalidOperationException("The service was not opened: " + opened);
        var found = held.GetCharacteristicsForUuidAsync(new Guid("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51"), BluetoothCacheMode.Uncached).AsTask().GetAwaiter().GetResult();
        if (found.Status != GattCommunicationStatus.Success || found.Characteristics.Count != 1)
            throw new InvalidOperationException("The notify characteristic was not found");
        var status = found.Characteristics[0].WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.Notify).AsTask().GetAwaiter().GetResult();
        if (status != GattCommunicationStatus.Success) throw new InvalidOperationException("Subscribing failed: " + status);
    }
}
'@
        $code = Join-Path $PSScriptRoot 'VelesHolder.cs'
        $library = Join-Path $PSScriptRoot 'VelesHolder.dll'
        [IO.File]::WriteAllText($code, $source)
        $output = & (Join-Path $runtime 'csc.exe') /nologo /target:library "/out:$library" ('/reference:' + ($references -join ';')) $code 2>&1
        if ($LASTEXITCODE -ne 0) { throw ($output -join "`n") }
        Add-Type -Path $library
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        [Windows.Devices.Bluetooth.BluetoothLEDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
        [Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceService,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
        $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
        function Await($Operation, [Type]$Type) {
            $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
            if (-not $task.Wait(20000)) { throw 'the lookup did not end' }
            $task.Result
        }
        if ((Get-Content -Raw (Join-Path $PSScriptRoot 'hint.private.txt')).Trim() -notmatch '^winrt:([0-9a-f]{12}):([012])$') { throw 'not an address hint' }
        $device = Await ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromBluetoothAddressAsync([Convert]::ToUInt64($Matches[1], 16), [Windows.Devices.Bluetooth.BluetoothAddressType]([int]$Matches[2]))) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
        $services = Await ($device.GetGattServicesForUuidAsync([Guid]'8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51', [Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceServicesResult])
        [VelesHolder]::Hold($services)
        Save 'HELD'
        $end = [DateTime]::UtcNow.AddSeconds(180)
        while (-not (Test-Path (Join-Path $PSScriptRoot 'release')) -and [DateTime]::UtcNow -lt $end) { Start-Sleep -Milliseconds 200 }
        Save 'RELEASED'
    } catch { Save 'ERROR' }
}
function Get-Status { if (Test-Path $record) { (Get-Content $record -Raw | ConvertFrom-Json).status } }
if ($Action -eq 'hold') {
    Remove-Item $record, $release -ErrorAction SilentlyContinue
    Set-Content -Path $hint -Value $Value
    Set-Content -Path (Join-Path $Root 'holder.ps1') -Value $holder.ToString()
    Start-InSession 'veles-devices-hold' 'powershell.exe' "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Root\holder.ps1`""
    Wait-Until 'the holding of the service' { Get-Status } 60
    if ((Get-Status) -ne 'HELD') { throw 'the service was not held' }
}
if ($Action -eq 'release') {
    Set-Content -Path $release -Value ''
    if (Get-ScheduledTask -TaskName 'veles-devices-hold' -ErrorAction SilentlyContinue) {
        Wait-Until 'the release of the service' { (Get-ScheduledTask -TaskName 'veles-devices-hold').State -ne 'Running' }
        Unregister-ScheduledTask -TaskName 'veles-devices-hold' -Confirm:$false
    }
    Remove-Item $record, $release, $hint, (Join-Path $Root 'holder.ps1'), (Join-Path $Root 'VelesHolder.cs') -ErrorAction SilentlyContinue
}
