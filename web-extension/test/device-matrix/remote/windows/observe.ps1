# veles: observe.ps1
# Reports each host of the test folder when it is seen and when it ends, until observe.stop exists.
Add-Type -Namespace Veles -Name Process -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetExitCodeProcess(IntPtr h, out uint code);
[DllImport("kernel32.dll", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
'@
$stop = Join-Path $Root 'observe.stop'
Remove-Item $stop -ErrorAction SilentlyContinue
$seen = @{}
$live = @{}
function Watch-New {
    foreach ($process in Get-TestHosts) {
        if ($seen.ContainsKey($process.Id)) { continue }
        $seen[$process.Id] = $true
        # SYNCHRONIZE and PROCESS_QUERY_LIMITED_INFORMATION
        $handle = [Veles.Process]::OpenProcess(0x00101000, $false, $process.Id)
        if ($handle -eq [IntPtr]::Zero) { [Console]::WriteLine("no handle pid=$($process.Id)"); continue }
        $live[$process.Id] = $handle
        [Console]::WriteLine("seen at=$(Now) pid=$($process.Id)")
    }
}
function Write-Exits {
    foreach ($id in @($live.Keys)) {
        if ([Veles.Process]::WaitForSingleObject($live[$id], 0) -ne 0) { continue }
        $code = [uint32]0; $created = 0L; $exited = 0L; $kernel = 0L; $user = 0L
        $null = [Veles.Process]::GetExitCodeProcess($live[$id], [ref]$code)
        $null = [Veles.Process]::GetProcessTimes($live[$id], [ref]$created, [ref]$exited, [ref]$kernel, [ref]$user)
        $at = ([DateTimeOffset][DateTime]::FromFileTimeUtc($exited)).ToUnixTimeMilliseconds()
        [Console]::WriteLine("exit at=$at pid=$id code=$code")
        $live.Remove($id)
    }
}
[Console]::WriteLine('observer ready')
$end = [DateTime]::UtcNow.AddSeconds(600)
while ([DateTime]::UtcNow -lt $end -and -not (Test-Path $stop)) {
    Watch-New
    Write-Exits
    Start-Sleep -Milliseconds 2
}
Write-Exits
foreach ($id in $live.Keys) { [Console]::WriteLine("still running pid=$id") }
[Console]::WriteLine('observer done')
