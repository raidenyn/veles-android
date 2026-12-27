# Compiles the few WinRT accessors that PowerShell cannot call on its own collections. The build goes into $WorkDir,
# never beside the scripts. Adapted from the reviewed OTP-23 helper.
$ErrorActionPreference = 'Stop'
$Runtime = [System.Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
$Winmd = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\UnionMetadata\*\Windows.winmd' | Where-Object { $_.Directory.Name -match '^\d' } | Sort-Object FullName | Select-Object -Last 1
if (-not $Winmd) { throw 'No Windows SDK metadata (Windows.winmd) found' }
$References = @(
    $Winmd.FullName,
    (Join-Path $Runtime 'System.Runtime.WindowsRuntime.dll'),
    'C:\Program Files (x86)\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2\Facades\System.Runtime.dll',
    (Join-Path $Runtime 'System.dll'),
    (Join-Path $Runtime 'System.Core.dll')
)
$HelperCode = @'
using System;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
public static class VelesGattVector {
    static GattDeviceService held;
    static GattDeviceService Own(object value) {
        var result = (GattDeviceServicesResult)value;
        if (result.Status != GattCommunicationStatus.Success || result.Services.Count != 1)
            throw new InvalidOperationException("own service: " + result.Status + " " + result.Services.Count);
        return result.Services[0];
    }
    public static string HoldAndSubscribe(object value) {
        held = Own(value);
        var opened = held.OpenAsync(GattSharingMode.Exclusive).AsTask().GetAwaiter().GetResult();
        if (held.SharingMode != GattSharingMode.Exclusive)
            throw new InvalidOperationException("open: " + opened + " " + held.SharingMode);
        var chars = held.GetCharacteristicsForUuidAsync(new Guid("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51"),
            BluetoothCacheMode.Uncached).AsTask().GetAwaiter().GetResult();
        if (chars.Status != GattCommunicationStatus.Success || chars.Characteristics.Count != 1)
            throw new InvalidOperationException("notify characteristic: " + chars.Status + " " + chars.Characteristics.Count);
        var status = chars.Characteristics[0].WriteClientCharacteristicConfigurationDescriptorAsync(
            GattClientCharacteristicConfigurationDescriptorValue.Notify).AsTask().GetAwaiter().GetResult();
        if (status != GattCommunicationStatus.Success) throw new InvalidOperationException("subscription: " + status);
        return opened.ToString();
    }
    public static string Probe(object value) {
        return Own(value).OpenAsync(GattSharingMode.SharedReadAndWrite).AsTask().GetAwaiter().GetResult().ToString();
    }
}
'@
$SourcePath = Join-Path $WorkDir "VelesGattVector-$PID.cs"
$Library = Join-Path $WorkDir "VelesGattVector-$PID.dll"
[IO.File]::WriteAllText($SourcePath, $HelperCode)
$Compiled = & (Join-Path $Runtime 'csc.exe') /nologo /target:library "/out:$Library" (('/reference:' + ($References -join ';'))) $SourcePath 2>&1
if ($LASTEXITCODE -ne 0) { throw ($Compiled -join "`n") }
Add-Type -Path $Library
