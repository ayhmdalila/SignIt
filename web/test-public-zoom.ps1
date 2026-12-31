param([switch]$SendChat)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 24 is required.'
}

Write-Host 'This test joins two participants to your Zoom test meeting.'
Write-Host 'Start the meeting as host and admit both participants if a waiting room is enabled.'
if ($SendChat) { Write-Host 'The test will send one automated chat message.' }
$meeting = Read-Host 'Test meeting ID (digits only)'
if ($meeting -notmatch '^\d{9,11}$') { throw 'Enter a valid meeting ID.' }
$securePasscode = Read-Host 'Meeting passcode (hidden)' -AsSecureString
$pointer = [IntPtr]::Zero
$names = @('SIGNIT_TEST_URL', 'SIGNIT_TEST_IRIS', 'SIGNIT_TEST_ZOOM_MEETING',
    'SIGNIT_TEST_ZOOM_PASSWORD', 'SIGNIT_TEST_ZOOM_ALLOW_JOIN', 'SIGNIT_TEST_ZOOM_SEND')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePasscode)
    [Environment]::SetEnvironmentVariable('SIGNIT_TEST_ZOOM_PASSWORD',
        [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer), 'Process')
    $env:SIGNIT_TEST_URL = 'https://signit-browser-demo.ayhmd.workers.dev'
    $env:SIGNIT_TEST_IRIS = '0'
    $env:SIGNIT_TEST_ZOOM_MEETING = $meeting
    $env:SIGNIT_TEST_ZOOM_ALLOW_JOIN = '1'
    $env:SIGNIT_TEST_ZOOM_SEND = if ($SendChat) { '1' } else { '0' }
    & node (Join-Path $PSScriptRoot 'browser-smoke.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'The public Zoom acceptance test failed. See the sanitized error above.' }
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $securePasscode.Dispose()
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
