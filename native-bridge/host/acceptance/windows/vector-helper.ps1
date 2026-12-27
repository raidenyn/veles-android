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
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Foundation;
public static class VelesGattVector {
    public static string FirstDeviceId(object value) {
        var result = (GattDeviceServicesResult)value;
        if (result.Status != GattCommunicationStatus.Success || result.Services.Count != 1)
            throw new System.InvalidOperationException("own service: " + result.Status + " " + result.Services.Count);
        return result.Services[0].DeviceId;
    }
    public static IAsyncOperation<GattCommunicationStatus> Subscribe(object value) {
        var result = (GattCharacteristicsResult)value;
        if (result.Status != GattCommunicationStatus.Success || result.Characteristics.Count != 1)
            throw new System.InvalidOperationException("notify characteristic: " + result.Status + " " + result.Characteristics.Count);
        return result.Characteristics[0].WriteClientCharacteristicConfigurationDescriptorAsync(
            GattClientCharacteristicConfigurationDescriptorValue.Notify);
    }
}
'@
$SourcePath = Join-Path $WorkDir "VelesGattVector-$PID.cs"
$Library = Join-Path $WorkDir "VelesGattVector-$PID.dll"
[IO.File]::WriteAllText($SourcePath, $HelperCode)
$Compiled = & (Join-Path $Runtime 'csc.exe') /nologo /target:library "/out:$Library" (('/reference:' + ($References -join ';'))) $SourcePath 2>&1
if ($LASTEXITCODE -ne 0) { throw ($Compiled -join "`n") }
Add-Type -Path $Library
