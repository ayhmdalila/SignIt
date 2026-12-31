param([switch]$Once)
$ErrorActionPreference = 'Stop'
$adb = if ($env:ANDROID_HOME) { Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe' } else { (Get-Command adb.exe).Source }
$serial = & $adb -d get-serialno
if ($LASTEXITCODE -ne 0 -or !$serial -or $serial -eq 'unknown') { throw 'Connect one authorized USB phone.' }
do {
    & $adb -s $serial wait-for-device
    if ($LASTEXITCODE -ne 0) { throw 'ADB unavailable.' }
    $rules = & $adb -s $serial reverse --list
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect USB forwarding.' }
    if ($rules -match '\s+tcp:8787\s+tcp:8787$') {
        Write-Output 'SignIt USB forwarding active.'
    } else {
        & $adb -s $serial reverse --no-rebind tcp:8787 tcp:8787 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Cannot attach port 8787. Check for an existing mapping.' }
        Write-Output 'SignIt USB forwarding restored.'
    }
    if ($Once) { break }
    & $adb -s $serial wait-for-disconnect
    if ($LASTEXITCODE -ne 0) { throw 'ADB disconnected unexpectedly.' }
} while ($true)
