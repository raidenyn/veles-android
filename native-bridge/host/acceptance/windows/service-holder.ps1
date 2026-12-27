# Holds the synthetic Veles GATT service of one phone for exclusive use, so that the bridge cannot open it.
# find: from the private hint, the identifier of the service. hold: take it until the release file appears, at most
# 180 s. probe: the status that opening the held service gives another process. Adapted from the reviewed OTP-23 scripts.
param(
    [Parameter(Mandatory)][ValidateSet('find', 'hold', 'probe')][string]$Mode,
    [Parameter(Mandatory)][Alias('Input')][string]$Source,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$Release,
    [Parameter(Mandatory)][string]$WorkDir
)
$ErrorActionPreference = 'Stop'
$Arguments = $PSBoundParameters
$Record = [ordered]@{ status = 'ERROR' }
function Save-Record { [IO.File]::WriteAllText($Arguments['Output'], ($Record | ConvertTo-Json -Depth 4)) }
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [Windows.Devices.Bluetooth.BluetoothLEDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
    [Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceService,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
    . (Join-Path $PSScriptRoot 'vector-helper.ps1')
    $AsTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
    function Await($Operation, [Type]$ResultType) {
        $Task = $AsTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
        if (-not $Task.Wait(15000)) { throw 'WinRT operation timed out' }
        $Task.Result
    }
    # The parameter is named Source (`$input` is an automatic variable); -Input is its alias.
    $Given = Get-Content -Raw $Source | ConvertFrom-Json
    if ($Mode -eq 'find') {
        if ($Given.platform_hint -notmatch '^winrt:([0-9a-f]{12}):([012])$') { throw 'Invalid hint' }
        $Address = [Convert]::ToUInt64($Matches[1], 16)
        $AddressType = [Windows.Devices.Bluetooth.BluetoothAddressType]([int]$Matches[2])
        $Device = Await ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromBluetoothAddressAsync($Address, $AddressType)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
        $Result = Await ($Device.GetGattServicesForUuidAsync([Guid]'8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51', [Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceServicesResult])
        $Id = [VelesGattVector]::FirstDeviceId($Result)
        if (-not $Id) { throw 'Own service identifier is empty' }
        $Record.device_id = $Id
        $Record.status = 'IDENTIFIED'
    } else {
        $Service = Await ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceService]::FromIdAsync($Given.device_id)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceService])
        if (-not $Service) { throw 'The service could not be opened by its identifier' }
        $Sharing = if ($Mode -eq 'hold') { 'Exclusive' } else { 'SharedReadAndWrite' }
        $Status = Await ($Service.OpenAsync([Windows.Devices.Bluetooth.GenericAttributeProfile.GattSharingMode]::$Sharing)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattOpenStatus])
        $Record.open_status = $Status.ToString()
        if ($Mode -eq 'probe') {
            $Record.status = 'PROBED'
        } else {
            if ($Record.open_status -ne 'Success') { throw "Exclusive ownership not established: $Status" }
            $Chars = Await ($Service.GetCharacteristicsForUuidAsync([Guid]'8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51', [Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicsResult])
            $Subscribed = Await ([VelesGattVector]::Subscribe($Chars)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattCommunicationStatus])
            if ($Subscribed.ToString() -ne 'Success') { throw 'Holder subscription failed' }
            $Record.status = 'HELD'
            Save-Record
            $Deadline = (Get-Date).AddSeconds(180)
            while (-not (Test-Path $Release) -and (Get-Date) -le $Deadline) { Start-Sleep -Milliseconds 200 }
            $Record.status = 'RELEASING_BY_PROCESS_EXIT'
        }
    }
} catch {
    $Record.status = 'ERROR'
    $Record.error_type = $_.Exception.GetType().Name
    $Record.error_line = $_.InvocationInfo.ScriptLineNumber
    # only the helper's own messages are kept: a status and a count, nothing of the computer or the phone
    $Cause = $_.Exception.InnerException
    if ($Cause) { $Record.detail = '{0} 0x{1:x8}' -f $Cause.GetType().Name, $Cause.HResult }
    if ($Cause -is [System.InvalidOperationException] -and $Cause.Message -match '^(own service|notify characteristic): \w+ \d+$') { $Record.detail += " $($Cause.Message)" }
    $Record.error_script = Split-Path -Leaf "$($_.InvocationInfo.ScriptName)"
} finally {
    Save-Record
}
