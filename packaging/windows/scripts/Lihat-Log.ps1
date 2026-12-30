$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath

if (-not (Test-MoAdministrator)) {
    $args = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    Start-Process (Get-MoPowerShellExePath) -Verb RunAs -ArgumentList $args
    exit 0
}

try {
    $paths = Get-MoPaths
    if (-not (Test-Path -LiteralPath $paths.LogDir)) {
        New-Item -ItemType Directory -Path $paths.LogDir -Force | Out-Null
    }
    $latest = Get-ChildItem -LiteralPath $paths.LogDir -Filter 'setup-*.log' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    Write-Host 'Folder log Madrasah Open:'
    Write-Host $paths.LogDir
    if ($latest) {
        Write-Host ''
        Write-Host 'Log setup terbaru:'
        Write-Host $latest.FullName
        try { Set-Clipboard -Value $latest.FullName } catch {}
        Write-Host 'Alamat log terbaru sudah disalin ke clipboard bila Windows mengizinkan.'
        Start-Process (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('/select,"{0}"' -f $latest.FullName)
    } else {
        Write-Host 'Belum ada log setup. Folder log tetap dibuka.'
        Start-Process (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList @("`"$($paths.LogDir)`"")
    }
} catch {
    Write-Host "Gagal membuka log Madrasah Open: $($_.Exception.Message)" -ForegroundColor Red
    $paths = Get-MoPaths
    Write-Host "Folder log sebenarnya: $($paths.LogDir)"
}
Read-Host 'Tekan Enter untuk menutup'
