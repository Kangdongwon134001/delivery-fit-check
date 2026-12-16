param([switch]$RefreshFuelSnapshot)

$ErrorActionPreference = 'Stop'
$keyPath = Join-Path $env:LOCALAPPDATA 'Aljja\opinet-key.dpapi'
$previousKey = $env:OPINET_API_KEY
try {
    if (-not $env:OPINET_API_KEY -and (Test-Path -LiteralPath $keyPath)) {
        $encrypted = (Get-Content -LiteralPath $keyPath -Raw).Trim()
        $secure = ConvertTo-SecureString $encrypted
        $credential = [System.Net.NetworkCredential]::new('', $secure)
        $env:OPINET_API_KEY = $credential.Password
    }
    if ($RefreshFuelSnapshot) {
        if (-not $env:OPINET_API_KEY) { throw '유가 갱신에는 오피넷 키가 필요해요.' }
        & python (Join-Path $PSScriptRoot 'refresh-opinet.py')
    } else {
        & python (Join-Path $PSScriptRoot 'work24-server.py')
    }
    if ($LASTEXITCODE -ne 0) { throw '알짜 실행에 실패했습니다.' }
} finally {
    $env:OPINET_API_KEY = $previousKey
    $credential = $null
    $secure = $null
}
