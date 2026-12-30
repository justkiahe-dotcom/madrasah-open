# Menghentikan layanan Madrasah Open lama sebelum installer memperbarui program.
# Berdiri sendiri tanpa Common.ps1 karena installer mengekstrak berkas ini
# ke folder sementara sebelum program terpasang (install pertama).
# Layanan yang belum ada (install pertama) dianggap sukses, bukan error.
# Kompatibel Windows PowerShell 5.1.
[CmdletBinding()]
param(
    [string[]]$ServiceNames = @('MadrasahOpen', 'MadrasahOpenDatabase'),
    [int]$TimeoutSeconds = 60,
    [switch]$LibraryOnly
)

$ErrorActionPreference = 'Stop'

function Invoke-MoEnsure64BitProcessStandalone {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [string[]]$Arguments = @()
    )
    if ([Environment]::Is64BitProcess -or -not [Environment]::Is64BitOperatingSystem) { return }
    if ($env:MADRASAH_OPEN_64BIT_RELAUNCHED -eq '1') {
        throw 'Skrip Madrasah Open tetap berjalan sebagai proses 32-bit sesudah relaunch 64-bit.'
    }
    $systemRoot = $env:SystemRoot
    if (-not $systemRoot) { $systemRoot = 'C:\Windows' }
    $powerShellExe = Join-Path $systemRoot 'Sysnative\WindowsPowerShell\v1.0\powershell.exe'
    if (-not (Test-Path -LiteralPath $powerShellExe)) {
        throw "PowerShell 64-bit tidak ditemukan di $powerShellExe."
    }
    $env:MADRASAH_OPEN_64BIT_RELAUNCHED = '1'
    & $powerShellExe -NoProfile -ExecutionPolicy Bypass -File $ScriptPath @Arguments
    exit $LASTEXITCODE
}

if (-not $LibraryOnly) {
    $normalizedNames = @($ServiceNames | ForEach-Object { ([string]$_).Split(',') } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    Invoke-MoEnsure64BitProcessStandalone -ScriptPath $PSCommandPath -Arguments @(
        '-ServiceNames', ($normalizedNames -join ','), '-TimeoutSeconds', [string]$TimeoutSeconds
    )
    $ServiceNames = $normalizedNames
}

function Get-MoExistingService {
    param([Parameter(Mandatory = $true)][string]$Name)
    # -ErrorAction SilentlyContinue: layanan belum ada menghasilkan $null.
    return Get-Service -Name $Name -ErrorAction SilentlyContinue
}

function Stop-MoExistingService {
    param([Parameter(Mandatory = $true)][string]$Name)
    Stop-Service -Name $Name -Force -ErrorAction Stop
}

function Stop-MoServiceForInstall {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [int]$TimeoutSeconds = 60,
        [scriptblock]$GetServiceProvider = { param($ServiceName) Get-MoExistingService -Name $ServiceName },
        [scriptblock]$StopServiceProvider = { param($ServiceName) Stop-MoExistingService -Name $ServiceName },
        [scriptblock]$SleepProvider = { param($Milliseconds) Start-Sleep -Milliseconds $Milliseconds }
    )

    $service = & $GetServiceProvider $Name
    if ($null -eq $service) {
        Write-Host "Layanan $Name belum ada, tidak perlu dihentikan."
        return 'absent'
    }

    if ($service.Status.ToString() -eq 'Stopped') {
        Write-Host "Layanan $Name sudah berhenti."
        return 'stopped'
    }

    if ($service.Status.ToString() -ne 'StopPending') {
        Write-Host "Menghentikan layanan $Name (status $($service.Status))..."
        & $StopServiceProvider $Name
    } else {
        Write-Host "Layanan $Name sedang berhenti, menunggu..."
    }

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ($true) {
        $current = & $GetServiceProvider $Name
        if ($null -eq $current) {
            Write-Host "Layanan $Name sudah tidak ada."
            return 'absent'
        }
        if ($current.Status.ToString() -eq 'Stopped') {
            Write-Host "Layanan $Name sudah berhenti."
            return 'stopped'
        }
        if ((Get-Date) -ge $deadline) {
            throw "Layanan $Name tidak berhenti dalam $TimeoutSeconds detik (status terakhir $($current.Status))."
        }
        & $SleepProvider 500
    }
}

function Invoke-MoStopServicesForInstall {
    param(
        [string[]]$ServiceNames = @('MadrasahOpen', 'MadrasahOpenDatabase'),
        [int]$TimeoutSeconds = 60,
        [scriptblock]$GetServiceProvider,
        [scriptblock]$StopServiceProvider,
        [scriptblock]$SleepProvider
    )
    # Urutan wajib: aplikasi dulu, baru database.
    foreach ($name in $ServiceNames) {
        $stopParams = @{ Name = $name; TimeoutSeconds = $TimeoutSeconds }
        if ($GetServiceProvider) { $stopParams['GetServiceProvider'] = $GetServiceProvider }
        if ($StopServiceProvider) { $stopParams['StopServiceProvider'] = $StopServiceProvider }
        if ($SleepProvider) { $stopParams['SleepProvider'] = $SleepProvider }
        [void](Stop-MoServiceForInstall @stopParams)
    }
}

if (-not $LibraryOnly) {
    try {
        Invoke-MoStopServicesForInstall -ServiceNames $ServiceNames -TimeoutSeconds $TimeoutSeconds
        exit 0
    } catch {
        Write-Host "GAGAL menghentikan layanan lama: $($_.Exception.Message)"
        exit 1
    }
}
