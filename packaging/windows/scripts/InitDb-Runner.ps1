[CmdletBinding()]
param(
    [string]$InitDb,
    [string]$DbDir,
    [string]$PasswordFile,
    [string]$LogFile,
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
    Invoke-MoEnsure64BitProcessStandalone -ScriptPath $PSCommandPath -Arguments @(
        '-InitDb', $InitDb, '-DbDir', $DbDir, '-PasswordFile', $PasswordFile, '-LogFile', $LogFile
    )
}

function Write-MoInitDbLog {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Message
    )
    $folder = Split-Path -Parent $Path
    if ($folder -and -not (Test-Path -LiteralPath $folder)) {
        New-Item -ItemType Directory -Path $folder -Force | Out-Null
    }
    Add-Content -LiteralPath $Path -Value $Message -Encoding UTF8
}

function Invoke-MoInitDbRunner {
    param(
        [Parameter(Mandatory = $true)][string]$InitDb,
        [Parameter(Mandatory = $true)][string]$DbDir,
        [Parameter(Mandatory = $true)][string]$PasswordFile,
        [Parameter(Mandatory = $true)][string]$LogFile,
        [scriptblock]$NativeProvider = $null
    )

    $identity = ''
    try { $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name } catch { $identity = '(tidak terbaca)' }
    Write-MoInitDbLog -Path $LogFile -Message ('[{0}] InitDb-Runner mulai. Pengguna Windows: {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $identity)
    Write-MoInitDbLog -Path $LogFile -Message "initdb: $InitDb (ada: $(Test-Path -LiteralPath $InitDb))"
    Write-MoInitDbLog -Path $LogFile -Message "Folder database: $DbDir"
    Write-MoInitDbLog -Path $LogFile -Message "Berkas kata sandi sementara: $PasswordFile (ada: $(Test-Path -LiteralPath $PasswordFile))"
    Write-MoInitDbLog -Path $LogFile -Message "Folder kerja: $(Get-Location)"

    if (-not (Test-Path -LiteralPath $InitDb)) {
        Write-MoInitDbLog -Path $LogFile -Message 'ERROR: initdb.exe tidak ditemukan.'
        return 2
    }
    if (-not (Test-Path -LiteralPath $PasswordFile)) {
        Write-MoInitDbLog -Path $LogFile -Message 'ERROR: berkas kata sandi sementara tidak ditemukan.'
        return 3
    }
    if (-not (Test-Path -LiteralPath $DbDir)) {
        New-Item -ItemType Directory -Path $DbDir -Force | Out-Null
    }

    $arguments = @(
        '-D', $DbDir,
        '-U', 'postgres',
        '--auth-local=scram-sha-256',
        '--auth-host=scram-sha-256',
        "--pwfile=$PasswordFile",
        '-E', 'UTF8',
        '--lc-collate=C',
        '--lc-ctype=C'
    )
    Write-MoInitDbLog -Path $LogFile -Message 'Menjalankan initdb dengan argumen terpisah (tanpa cmd /c)...'

    $oldPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        if ($NativeProvider) {
            $output = & $NativeProvider $InitDb $arguments 2>&1
            $code = $LASTEXITCODE
            if ($null -eq $code) { $code = 0 }
        } else {
            $output = & $InitDb @arguments 2>&1
            $code = $LASTEXITCODE
        }
    } catch {
        Write-MoInitDbLog -Path $LogFile -Message "ERROR menjalankan initdb: $($_.Exception.Message)"
        return 4
    } finally {
        $ErrorActionPreference = $oldPreference
    }

    foreach ($line in @($output)) {
        if ($null -ne $line) { Write-MoInitDbLog -Path $LogFile -Message ([string]$line) }
    }
    Write-MoInitDbLog -Path $LogFile -Message ('[{0}] InitDb-Runner selesai. Kode keluar initdb: {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $code)
    return [int]$code
}

if (-not $LibraryOnly) {
    if (-not $InitDb -or -not $DbDir -or -not $PasswordFile -or -not $LogFile) {
        Write-Error 'InitDb-Runner membutuhkan -InitDb, -DbDir, -PasswordFile, dan -LogFile.'
        exit 2
    }
    $exitCode = Invoke-MoInitDbRunner -InitDb $InitDb -DbDir $DbDir -PasswordFile $PasswordFile -LogFile $LogFile
    exit $exitCode
}
