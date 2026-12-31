param([switch]$ConfigureCloudflare, [switch]$Rotate, [switch]$DeployWeb, [string]$WorkerName = 'signit-browser-demo')
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Windows DPAPI is required.' }
$tokenFile = Join-Path $PSScriptRoot '.signit-gateway-token.dpapi'
$verifierFile = Join-Path $PSScriptRoot 'web-gateway-key.mjs'
if ($DeployWeb) {
    if ($Rotate -or $ConfigureCloudflare) { throw 'Deploy separately from token provisioning.' }
    & (Join-Path $PSScriptRoot 'check-web-gateway.ps1')
    Push-Location (Join-Path $PSScriptRoot '../web')
    try {
        & node build.mjs
        if ($LASTEXITCODE) { throw 'Web build failed.' }
        $wrangler = Join-Path (Get-Location) 'node_modules/wrangler/bin/wrangler.js'
        & node $wrangler deploy --name $WorkerName --keep-vars --var 'ZOOM_ENABLED:true' --var 'SUPABASE_ZOOM_GATEWAY_URL:https://iwdzobnaptwioangmofi.supabase.co/functions/v1/signit-web/zoom-web'
        if ($LASTEXITCODE) { throw 'Web deployment failed.' }
    } finally { Pop-Location }
    return
}
if (!$ConfigureCloudflare) {
    if ((Test-Path -LiteralPath $tokenFile) -and !$Rotate) { throw 'A protected token already exists. Use -Rotate only when replacing the deployed verifier.' }
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $token = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    $secure = ConvertTo-SecureString $token -AsPlainText -Force
    $protected = ConvertFrom-SecureString $secure
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $hash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($token)))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    [IO.File]::WriteAllText($tokenFile, $protected)
    [IO.File]::WriteAllText($verifierFile, "// SHA-256 verifier for a randomly generated server-only token.`nexport const gatewayTokenHash = '$hash';`n")
    $token = $null; $secure.Dispose(); [Array]::Clear($bytes, 0, $bytes.Length)
    Write-Output 'Created a DPAPI-protected token and public verifier.'
} else {
    if ($Rotate) { throw 'Rotate and configure in separate steps.' }
    if (!(Test-Path -LiteralPath $tokenFile)) { throw 'Initialize the gateway token first.' }
    $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($tokenFile))
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        $wrangler = Join-Path $PSScriptRoot '../web/node_modules/wrangler/bin/wrangler.js'
        Push-Location (Join-Path $PSScriptRoot '../web')
        try {
            $identity = & node $wrangler whoami 2>&1 | Out-String
            if ($LASTEXITCODE -ne 0 -or $identity -match 'not authenticated|not logged in|not currently authenticated|log in|login') { throw 'Authenticate Wrangler in this Windows session first.' }
            $result = $token | & node $wrangler secret put SUPABASE_ZOOM_GATEWAY_TOKEN --name $WorkerName 2>&1 | Out-String
            if ($LASTEXITCODE) { throw 'Cloudflare secret configuration failed.' }
        }
        finally { Pop-Location }
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose(); $token = $null }
}
