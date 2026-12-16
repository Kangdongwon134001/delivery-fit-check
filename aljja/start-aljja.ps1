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
    if (-not $env:OPINET_API_KEY) { throw '오피넷 키를 환경변수 또는 Windows 보안 저장소에 설정해 주세요.' }
    if ($RefreshFuelSnapshot) {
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
