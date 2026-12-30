$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
if (-not (Test-MoAdministrator)) {
    $args = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    Start-Process (Get-MoPowerShellExePath) -Verb RunAs -ArgumentList $args
    exit 0
}

$paths = Get-MoPaths
$appWasRunning = $false
$backupRoot = $null
try {
    Initialize-MoLog -Name 'backup-manual' | Out-Null
    Assert-MoAdministrator -Action 'Backup Madrasah Open'
    $config = Read-MoJsonFile -Path $paths.ConfigFile
    if ($null -eq $config) { throw 'Konfigurasi Madrasah Open tidak ditemukan. Jalankan Perbaiki Madrasah Open dulu.' }

    $destination = $null
    try {
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object -TypeName System.Windows.Forms.FolderBrowserDialog
        $dialog.Description = 'Pilih folder/flashdisk tujuan backup Madrasah Open'
        $dialog.ShowNewFolderButton = $true
        if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
            $destination = $dialog.SelectedPath
        }
    } catch {
        $destination = $null
    }
    if (-not $destination) {
        $destination = Read-Host 'Ketik folder tujuan backup, contoh D:\Backup Madrasah'
    }
    if (-not $destination -or -not (Test-Path -LiteralPath $destination)) {
        throw 'Folder tujuan backup tidak ditemukan. Backup dibatalkan, data tidak diubah.'
    }

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backupRoot = Join-Path $destination "MadrasahOpen-backup-$stamp"
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null

    $appService = Get-MoService -Name $script:MoAppServiceName
    $appWasRunning = ($appService -and $appService.Status.ToString() -eq 'Running')
    if ($appWasRunning) {
        Write-Host 'Menghentikan aplikasi sebentar agar backup konsisten...'
        Stop-MoServiceIfExists -Name $script:MoAppServiceName
    }
    Start-MoServiceChecked -Name $script:MoDbServiceName -TimeoutSeconds 90

    $pgDump = Join-Path $paths.PostgresBin 'pg_dump.exe'
    $dumpFile = Join-Path $backupRoot 'database-lms_madrasah.dump'
    $oldPassword = $env:PGPASSWORD
    try {
        $env:PGPASSWORD = [string]$config.dbPassword
        Invoke-MoNative -FilePath $pgDump -Arguments @(
            '-h', '127.0.0.1', '-p', [string]$config.dbPort,
            '-U', [string]$config.dbUser, '-d', [string]$config.dbName,
            '-Fc', '-f', $dumpFile
        ) -ErrorMessage 'Backup database gagal' -HideArguments | Out-Null
    } finally {
        if ($null -eq $oldPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
        else { $env:PGPASSWORD = $oldPassword }
    }

    $dataBackup = Join-Path $backupRoot 'data'
    New-Item -ItemType Directory -Path $dataBackup -Force | Out-Null
    if (Test-Path -LiteralPath $paths.DataDir) {
        $robocopyArgs = @($paths.DataDir, $dataBackup, '/E', '/COPY:DAT', '/R:2', '/W:2', '/NFL', '/NDL', '/NP')
        $code = Invoke-MoNative -FilePath (Get-MoWindowsSystemPath -RelativePath 'robocopy.exe') -Arguments $robocopyArgs `
            -ErrorMessage 'Backup berkas unggahan gagal' -AllowFailure
        if ($code -ge 8) { throw "Backup berkas unggahan gagal (robocopy kode $code)." }
    }

    $configBackup = Join-Path $backupRoot 'config'
    New-Item -ItemType Directory -Path $configBackup -Force | Out-Null
    Copy-Item -LiteralPath $paths.ConfigFile -Destination $configBackup -Force
    if (Test-Path -LiteralPath $paths.StateFile) {
        Copy-Item -LiteralPath $paths.StateFile -Destination $configBackup -Force
    }
    try {
        Set-MoDirectoryAcl -Path $backupRoot -RemoveInheritance -Grants @(
            'NT AUTHORITY\SYSTEM:(OI)(CI)F',
            'BUILTIN\Administrators:(OI)(CI)F'
        )
    } catch {
        Write-Host 'Peringatan: izin folder backup tidak bisa dikunci. Ini normal pada flashdisk FAT32/exFAT. Simpan flashdisk backup di tempat aman.' -ForegroundColor Yellow
        Write-MoLog "ACL backup tidak bisa diatur: $($_.Exception.Message)" -Level PERINGATAN
    }

    $manifest = @(
        'Backup Madrasah Open',
        "Tanggal: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
        "Versi aplikasi: $script:MoAppVersion",
        'Isi: database-lms_madrasah.dump, folder data, folder config.',
        'PENTING: folder config berisi rahasia database. Simpan backup ini di tempat aman, jangan kirim ke grup chat.'
    )
    [System.IO.File]::WriteAllText((Join-Path $backupRoot 'BACA-SAYA.txt'), ($manifest -join "`r`n") + "`r`n", (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    Write-Host "Backup selesai: $backupRoot" -ForegroundColor Green
    Write-Host 'Simpan salinannya di flashdisk/tempat lain. Jangan hanya di PC server yang sama.'
} catch {
    Write-Host "Backup gagal: $($_.Exception.Message)" -ForegroundColor Red
    if ($backupRoot) { Write-Host "Folder backup yang belum tentu lengkap: $backupRoot" -ForegroundColor Yellow }
} finally {
    if ($appWasRunning) {
        try {
            Start-MoServiceChecked -Name $script:MoAppServiceName -TimeoutSeconds 60
            if (Wait-MoHealth -Port 3000 -TimeoutSeconds 90) {
                Write-Host 'Aplikasi sudah berjalan lagi.' -ForegroundColor Green
            } else {
                Write-Host "Aplikasi belum sehat setelah backup. Lihat log di $($paths.LogDir) lewat pintasan Lihat Log Madrasah Open." -ForegroundColor Yellow
            }
        } catch {
            Write-Host "Aplikasi gagal dinyalakan lagi: $($_.Exception.Message)" -ForegroundColor Red
        }
    }
}
Read-Host 'Tekan Enter untuk menutup'
