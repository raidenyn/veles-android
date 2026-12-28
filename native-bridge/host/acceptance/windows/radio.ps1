# Switches or reads the Bluetooth radio through the Windows radio API and prints {"state":"On"|"Off"}.
param([Parameter(Mandatory)][ValidateSet('on', 'off', 'read')][string]$Action)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
$AsTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await($Operation, [Type]$ResultType) {
    $Task = $AsTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    if (-not $Task.Wait(15000)) { throw 'WinRT operation timed out' }
    $Task.Result
}
function Get-BluetoothRadio {
    $All = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
    $Found = @($All | Where-Object { $_.Kind -eq 'Bluetooth' })
    if ($Found.Count -ne 1) { throw "Expected one Bluetooth radio, found $($Found.Count)" }
    $Found[0]
}
$Radio = Get-BluetoothRadio
if ($Action -ne 'read') {
    $Desired = [Windows.Devices.Radios.RadioState]::$(if ($Action -eq 'on') { 'On' } else { 'Off' })
    $Access = Await ($Radio.SetStateAsync($Desired)) ([Windows.Devices.Radios.RadioAccessStatus])
    if ($Access.ToString() -ne 'Allowed') { throw "Radio access: $Access" }
    Start-Sleep -Seconds 2
    $Radio = Get-BluetoothRadio
}
@{ state = $Radio.State.ToString() } | ConvertTo-Json -Compress
