# veles: toolbar.ps1
# Clicks the pinned button of the test Chrome as a person does: its button offers no InvokePattern.
Invoke-InSession {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Add-Type -Namespace Veles -Name Window -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e);
'@
    $ids = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like "*$Root\profile*" }).ProcessId
    $null = [Veles.Window]::SetProcessDPIAware()
    $children = [System.Windows.Automation.TreeScope]::Children
    $windows = @([System.Windows.Automation.AutomationElement]::RootElement.FindAll($children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $ids -contains $_.Current.ProcessId })
    # A window whose active tab is not the connector is tried first, so that the click has to move the front.
    $windows = @($windows | Sort-Object { [int]($_.Current.Name -like 'Veles OTP Connector*') })
    $isButton = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
    $button = $null
    foreach ($window in $windows) {
        $button = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $isButton) | Where-Object { $_.Current.Name -like 'Veles OTP*' } | Select-Object -First 1
        if ($button) { break }
    }
    if (-not $button) { throw 'the toolbar button was not found' }
    [Veles.Window]::keybd_event(0x12, 0, 0, [System.UIntPtr]::Zero); [Veles.Window]::keybd_event(0x12, 0, 2, [System.UIntPtr]::Zero)
    $top = [System.IntPtr]$window.Current.NativeWindowHandle
    $null = [Veles.Window]::ShowWindow($top, 9); $null = [Veles.Window]::SetForegroundWindow($top); Start-Sleep -Milliseconds 400
    $place = $button.Current.BoundingRectangle
    $x = [int]($place.X + $place.Width / 2); $y = [int]($place.Y + $place.Height / 2)
    $under = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point($x, $y)))
    if ($ids -notcontains $under.Current.ProcessId) { throw 'another window covers the button' }
    $null = [Veles.Window]::SetCursorPos($x, $y)
    for ($i = 0; $i -lt [int]$Value; $i++) {
        [Veles.Window]::mouse_event(2, 0, 0, 0, [System.UIntPtr]::Zero); [Veles.Window]::mouse_event(4, 0, 0, 0, [System.UIntPtr]::Zero)
        Start-Sleep -Milliseconds 150
    }
}
