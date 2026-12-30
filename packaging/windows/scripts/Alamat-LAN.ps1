$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
$paths = Get-MoPaths
$lan = Get-MoLanAddress
Write-Host 'Alamat Madrasah Open'
Write-Host '===================='
Write-Host 'Di PC server ini: http://127.0.0.1:3000'
if ($lan) {
    Write-Host "Di HP/PC lain satu WiFi/LAN: http://${lan}:3000" -ForegroundColor Green
} else {
    Write-Host 'Alamat LAN belum ditemukan.' -ForegroundColor Yellow
    Write-Host 'Periksa kabel/WiFi PC server. Pastikan jaringan madrasah berprofil Private, bukan Public.'
}
Write-Host ''
Write-Host 'PC server harus menyala selama aplikasi dipakai.'
Write-Host 'Bila alamat berubah setelah router/PC restart, minta teknisi membuat IP statis/reservasi DHCP.'
if (Test-Path -LiteralPath $paths.PublicInfoFile) {
    Write-Host ''
    Write-Host "Catatan alamat terakhir: $($paths.PublicInfoFile)"
}
Read-Host 'Tekan Enter untuk menutup'
