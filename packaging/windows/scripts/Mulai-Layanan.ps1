$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
if (-not (Test-MoAdministrator)) {
    $args = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    Start-Process (Get-MoPowerShellExePath) -Verb RunAs -ArgumentList $args
    exit 0
}
try {
    Initialize-MoLog -Name 'mulai-layanan' | Out-Null
    Start-MoServiceChecked -Name $script:MoDbServiceName -TimeoutSeconds 90
    Start-MoServiceChecked -Name $script:MoAppServiceName -TimeoutSeconds 60
    if (-not (Wait-MoHealth -Port 3000 -TimeoutSeconds 90)) {
        throw "Layanan berjalan tetapi aplikasi belum sehat. Lihat log di $((Get-MoPaths).LogDir) lewat pintasan Lihat Log Madrasah Open."
    }
    $lan = Update-MoPublicInfo -Port 3000
    Write-Host 'Madrasah Open sudah berjalan.' -ForegroundColor Green
    if ($lan) { Write-Host "Alamat LAN: http://${lan}:3000" }
} catch {
    Write-Host "Gagal memulai Madrasah Open: $($_.Exception.Message)" -ForegroundColor Red
}
Read-Host 'Tekan Enter untuk menutup'
