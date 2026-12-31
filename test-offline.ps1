param([string]$Flutter = 'flutter',[string]$FFmpeg = 'ffmpeg')
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot 'mobile')
try {
    & node --test ../backend/server.test.mjs ../backend/zoom-gateway.test.mjs
    if ($LASTEXITCODE) { throw 'Backend tests failed' }
    & $Flutter analyze --no-pub
    if ($LASTEXITCODE) { throw 'Flutter analysis failed' }
    & $Flutter test --no-pub --dart-define=IRIS_MODE=mock -r expanded
    if ($LASTEXITCODE) { throw 'Flutter tests failed' }
    if (Get-Command $FFmpeg -ErrorAction SilentlyContinue) {
        & $FFmpeg -v error -xerror -i assets/alphabet.mp4 -map 0:v:0 -f null -
        if ($LASTEXITCODE) { throw 'ASL video decode failed' }
        Write-Output 'ASL video decoded successfully.'
    } else {
        Write-Warning 'Video decode skipped. Pass -FFmpeg with the path to ffmpeg.exe.'
    }
} finally { Pop-Location }
