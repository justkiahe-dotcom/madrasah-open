$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
if (-not (Test-MoAdministrator)) {
    $args = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    Start-Process (Get-MoPowerShellExePath) -Verb RunAs -ArgumentList $args
    exit 0
}
try {
    Initialize-MoLog -Name 'berhenti-layanan' | Out-Null
    $confirm = Read-Host 'Hentikan Madrasah Open? Guru/siswa tidak bisa masuk selama layanan berhenti. Ketik Y untuk lanjut'
    if ($confirm -notmatch '^[Yy]$') {
        Write-Host 'Dibatalkan.'
    } else {
        Stop-MoServiceIfExists -Name $script:MoAppServiceName
        Stop-MoServiceIfExists -Name $script:MoDbServiceName
        Write-Host 'Layanan Madrasah Open sudah berhenti. Data tetap tersimpan.' -ForegroundColor Green
    }
} catch {
    Write-Host "Gagal menghentikan layanan: $($_.Exception.Message)" -ForegroundColor Red
}
Read-Host 'Tekan Enter untuk menutup'
