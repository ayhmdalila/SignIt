param([string]$GatewayUrl = 'https://iwdzobnaptwioangmofi.supabase.co/functions/v1/signit-web/zoom-web')
$ErrorActionPreference = 'Stop'
if ($GatewayUrl -notmatch '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/signit-web/zoom-web$') { throw 'Invalid gateway URL.' }
$tokenFile = Join-Path $PSScriptRoot '.signit-gateway-token.dpapi'
$secure = ConvertTo-SecureString ([IO.File]::ReadAllText($tokenFile))
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    # A synthetic meeting number tests signing without joining a meeting or calling IRIS.
    $response = Invoke-RestMethod -Uri $GatewayUrl -Method Post -ContentType 'text/plain' -Body '123456789' -Headers @{ 'X-SignIt-Gateway' = $token } -TimeoutSec 20
    $parts = $response.signature.Split('.')
    if ($parts.Length -ne 3) { throw 'Invalid signature response.' }
    $payload = $parts[1].Replace('-', '+').Replace('_', '/')
    $payload = $payload.PadRight($payload.Length + ((4 - $payload.Length % 4) % 4), '=')
    $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
    if ($claims.role -ne 0 -or $claims.mn -ne '123456789') { throw 'Unexpected signature scope.' }
    Write-Output 'Gateway authenticated and returned a participant signature for the test ID.'
} catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { $null }
    if ($status -eq 403) { throw 'Gateway rejected the protected token. Deploy the matching verifier first.' }
    if ($status -eq 503) { throw 'Gateway could not access Zoom signing in the Vault.' }
    throw "Gateway verification failed. HTTP status: $status. Check deployment and connectivity."
}
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose(); $token = $null; $response = $null; $parts = $null }
