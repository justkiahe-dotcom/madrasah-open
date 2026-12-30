$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
try {
    $healthy = $false
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/health' -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
        $healthy = ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300)
    } catch {
        $healthy = $false
    }
    if (-not $healthy) {
        Write-Host 'Madrasah Open belum berjalan sehat di PC ini.' -ForegroundColor Yellow
        Write-Host 'Jalankan Start Menu > Madrasah Open > Mulai Layanan, atau Perbaiki Madrasah Open sebagai Administrator.'
        Write-Host "Log ada di $((Get-MoPaths).LogDir). Buka lewat Start Menu > Madrasah Open > Lihat Log Madrasah Open."
        Read-Host 'Tekan Enter untuk menutup'
        exit 1
    }
    $lan = Get-MoLanAddress
    $url = if ($lan) { "http://${lan}:3000" } else { 'http://127.0.0.1:3000' }
    Write-Host "Membuka Madrasah Open: $url"
    Start-Process $url
} catch {
    Write-Host "Gagal membuka Madrasah Open: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Periksa layanan Madrasah Open dan log di $((Get-MoPaths).LogDir)."
    Read-Host 'Tekan Enter untuk menutup'
    exit 1
}
