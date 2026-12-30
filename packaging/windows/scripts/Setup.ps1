[CmdletBinding()]
param(
    [ValidateSet('Auto', 'Update', 'Repair')]
    [string]$Mode = 'Auto',
    [switch]$NonInteractive,
    [switch]$PauseAtEnd
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
$setupArguments = @('-Mode', $Mode)
if ($NonInteractive) { $setupArguments += '-NonInteractive' }
if ($PauseAtEnd) { $setupArguments += '-PauseAtEnd' }
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath -Arguments $setupArguments
$script:MoSetupPhase = 'awal'

function Set-MoSetupPhase {
    param([Parameter(Mandatory = $true)][string]$Phase)
    $script:MoSetupPhase = $Phase
    Write-MoLog "Tahap setup: $Phase"
}

function Read-MoRequiredText {
    param(
        [Parameter(Mandatory = $true)][string]$Prompt,
        [string]$Default = '',
        [int]$MaxLength = 200
    )
    while ($true) {
        $label = $Prompt
        if ($Default) { $label = "$Prompt [$Default]" }
        $value = Read-Host $label
        if (-not $value.Trim() -and $Default) { $value = $Default }
        $value = $value.Trim()
        if (-not $value) {
            Write-Host 'Bagian ini wajib diisi.' -ForegroundColor Yellow
            continue
        }
        if ($value.Length -gt $MaxLength) {
            Write-Host "Terlalu panjang. Maksimal $MaxLength karakter." -ForegroundColor Yellow
            continue
        }
        return $value
    }
}

function Read-MoUnitLevels {
    param(
        [string[]]$AllowedLevels = @('MI', 'MTs', 'MA'),
        [string[]]$DefaultLevels = @()
    )
    while ($true) {
        Write-Host ''
        Write-Host 'Jenjang madrasah dalam yayasan ini:'
        Write-Host '  1. MI'
        Write-Host '  2. MTs'
        Write-Host '  3. MA'
        Write-Host 'Boleh pilih lebih dari satu. Contoh: ketik 1,2,3 untuk tiga-tiganya,'
        Write-Host 'atau ketik semua. Satu jenjang saja juga boleh, misalnya ketik 2.'
        $defaultText = (@($DefaultLevels) -join ',')
        $prompt = 'Pilih jenjang (contoh: 1,2,3 atau semua)'
        if ($defaultText) { $prompt = "$prompt [$defaultText]" }
        $choice = Read-Host $prompt
        if (-not $choice.Trim() -and $defaultText) { $choice = $defaultText }
        try {
            $levels = @(ConvertFrom-MoUnitLevelSelection -Value $choice)
        } catch {
            Write-Host $_.Exception.Message -ForegroundColor Yellow
            continue
        }
        $notAllowed = @($levels | Where-Object { $AllowedLevels -notcontains $_ })
        if ($notAllowed.Count -gt 0) {
            Write-Host "Jenjang $($notAllowed -join ', ') sudah ada atau tidak bisa ditambahkan di langkah ini. Pilih hanya: $($AllowedLevels -join ', ')." -ForegroundColor Yellow
            continue
        }
        return $levels
    }
}

function Read-MoUnits {
    param(
        [Parameter(Mandatory = $true)][string[]]$Levels,
        [object[]]$ExistingUnits = @(),
        [object[]]$DefaultUnits = @()
    )
    $defaultsByLevel = @{}
    foreach ($defaultUnit in @($DefaultUnits)) {
        if ($defaultUnit -and $defaultUnit.level) { $defaultsByLevel[[string]$defaultUnit.level] = $defaultUnit }
    }
    $units = @()
    foreach ($level in $Levels) {
        Write-Host ''
        Write-Host "Unit ${level}:"
        $defaultUnit = $defaultsByLevel[$level]
        $defaultName = if ($defaultUnit) { [string]$defaultUnit.name } else { '' }
        $defaultCode = if ($defaultUnit -and $defaultUnit.code) { [string]$defaultUnit.code } else { Get-MoDefaultUnitCode $level }
        $unitName = Read-MoRequiredText "Nama madrasah/unit $level" -Default $defaultName
        while ($true) {
            $unitCode = (Read-MoRequiredText "Kode unit $level" -Default $defaultCode -MaxLength 20).ToUpperInvariant()
            if (-not (Test-MoUnitCode $unitCode)) {
                Write-Host 'Kode unit harus 2-20 karakter huruf, angka, atau strip.' -ForegroundColor Yellow
                continue
            }
            try {
                $candidate = @($units) + @([pscustomobject]@{ level = $level; name = $unitName; code = $unitCode })
                [void](ConvertTo-MoSetupUnits -Units $candidate -ExistingUnits $ExistingUnits)
                break
            } catch {
                Write-Host $_.Exception.Message -ForegroundColor Yellow
            }
        }
        $units += [pscustomobject]@{ level = $level; name = $unitName; code = $unitCode }
    }
    return @(ConvertTo-MoSetupUnits -Units $units -ExistingUnits $ExistingUnits)
}

function ConvertFrom-MoSecureString {
    param([Parameter(Mandatory = $true)][System.Security.SecureString]$Secure)
    $ptr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try {
        return [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    }
}

function Read-MoAdminPassword {
    while ($true) {
        $first = ConvertFrom-MoSecureString (Read-Host 'Kata sandi admin (minimal 12 karakter)' -AsSecureString)
        if (-not (Test-MoAdminPassword $first)) {
            Write-Host 'Kata sandi admin harus 12-200 karakter.' -ForegroundColor Yellow
            continue
        }
        $second = ConvertFrom-MoSecureString (Read-Host 'Ulangi kata sandi admin' -AsSecureString)
        if ($first -cne $second) {
            Write-Host 'Kata sandi tidak sama. Ulangi dari awal.' -ForegroundColor Yellow
            continue
        }
        return $first
    }
}

function Read-MoInitialSetupInput {
    param($State = $null)
    if ($NonInteractive) {
        throw 'Setup pertama membutuhkan isian nama madrasah dan admin, jadi tidak bisa dijalankan diam-diam. Jalankan installer secara biasa, bukan mode silent.'
    }
    $defaults = Get-MoSetupInputDefaultsFromState -State $State
    if ($defaults -and $defaults.IsCompleteExceptPassword) {
        # Resume dari pemasangan yang terputus (mis. r3 gagal sesudah isian
        # tiga jenjang): jangan suruh operator mengulang semuanya. Kata
        # sandi admin memang tidak pernah disimpan, jadi hanya itu yang
        # diminta lagi, plus nama lengkap admin bila belum tersimpan.
        Write-Host ''
        Write-Host '============================================================'
        Write-Host 'MELANJUTKAN SETUP MADRASAH OPEN'
        Write-Host '============================================================'
        Write-Host 'Isian setup sebelumnya ditemukan:'
        Write-Host "  Lembaga : $($defaults.InstitutionName)"
        foreach ($unit in @($defaults.Units)) {
            Write-Host "  Unit $($unit.level) : $($unit.name) ($($unit.code))"
        }
        Write-Host "  Admin   : $($defaults.AdminUsername)"
        $useSaved = (Read-Host 'Pakai isian tersimpan ini? Ketik Y untuk pakai, N untuk isi ulang [Y]').Trim()
        if (-not $useSaved -or $useSaved -match '^[Yy]$') {
            $adminName = $defaults.AdminName
            if (-not $adminName) {
                $adminName = Read-MoRequiredText 'Nama lengkap admin'
            }
            Write-Host 'Kata sandi admin tidak disimpan installer, jadi isi lagi kata sandi admin yang akan dipakai.'
            $adminPassword = Read-MoAdminPassword
            $units = @($defaults.Units)
            return [pscustomobject]@{
                InstitutionName = $defaults.InstitutionName
                Units = $units
                UnitLevel = $units[0].level
                UnitName = $units[0].name
                UnitCode = $units[0].code
                AdminUsername = $defaults.AdminUsername
                AdminName = $adminName
                AdminPassword = $adminPassword
            }
        }
        Write-Host 'Baik, kita isi ulang. Isian lama tetap ditampilkan sebagai bawaan, tekan Enter untuk memakainya.'
    }
    while ($true) {
        Write-Host ''
        Write-Host '============================================================'
        Write-Host 'SETUP PERTAMA MADRASAH OPEN'
        Write-Host '============================================================'
        Write-Host 'Isi data berikut. Data ini hanya diminta sekali.'
        Write-Host ''
        $institution = Read-MoRequiredText 'Nama yayasan/lembaga' -Default $(if ($defaults) { $defaults.InstitutionName } else { '' })
        $defaultLevels = if ($defaults) { @($defaults.Units | ForEach-Object { $_.level }) } else { @() }
        $levels = @(Read-MoUnitLevels -DefaultLevels $defaultLevels)
        $units = @(Read-MoUnits -Levels $levels -DefaultUnits $(if ($defaults) { @($defaults.Units) } else { @() }))
        while ($true) {
            $defaultAdmin = if ($defaults -and $defaults.AdminUsername) { $defaults.AdminUsername } else { 'admin' }
            $adminUsername = Read-MoRequiredText 'Nama pengguna admin (contoh: admin)' -Default $defaultAdmin -MaxLength 64
            if (Test-MoAdminUsername $adminUsername) { break }
            Write-Host 'Nama pengguna harus 3-64 karakter huruf, angka, titik, garis bawah, atau strip. Jangan pakai spasi.' -ForegroundColor Yellow
        }
        $adminName = Read-MoRequiredText 'Nama lengkap admin' -Default $(if ($defaults) { $defaults.AdminName } else { '' })
        $adminPassword = Read-MoAdminPassword

        Write-Host ''
        Write-Host 'Periksa kembali:'
        Write-Host "  Lembaga : $institution"
        foreach ($unit in $units) {
            Write-Host "  Unit $($unit.level) : $($unit.name) ($($unit.code))"
        }
        Write-Host "  Admin   : $adminName ($adminUsername)"
        Write-Host 'Satu akun admin ini bisa melihat semua unit di atas.'
        $confirm = (Read-Host 'Sudah benar? Ketik Y untuk lanjut, N untuk mengulang').Trim()
        if ($confirm -match '^[Yy]$') {
            return [pscustomobject]@{
                InstitutionName = $institution
                Units = $units
                UnitLevel = $units[0].level
                UnitName = $units[0].name
                UnitCode = $units[0].code
                AdminUsername = $adminUsername
                AdminName = $adminName
                AdminPassword = $adminPassword
            }
        }
        Write-Host 'Baik, kita ulangi isiannya.' -ForegroundColor Yellow
    }
}

function Assert-MoPayload {
    $paths = Get-MoPaths
    $required = @(
        $paths.NodeExe,
        $paths.NssmExe,
        (Join-Path $paths.PostgresBin 'postgres.exe'),
        (Join-Path $paths.PostgresBin 'initdb.exe'),
        (Join-Path $paths.PostgresBin 'psql.exe'),
        (Join-Path $paths.PostgresBin 'pg_isready.exe'),
        (Join-Path $paths.PostgresBin 'pg_dump.exe'),
        (Join-Path $paths.AppRoot 'package.json'),
        (Join-Path $paths.AppRoot 'apps\server\dist\index.js'),
        (Join-Path $paths.AppRoot 'apps\server\dist\setup-cli.js'),
        (Join-Path $paths.AppRoot 'apps\web\dist\index.html'),
        (Join-Path $paths.ScriptsRoot 'Ensure-Units.js'),
        (Join-Path $paths.ScriptsRoot 'InitDb-Runner.ps1'),
        (Join-Path $paths.ScriptsRoot 'Lihat-Log.ps1'),
        (Join-Path $paths.AppRoot 'node_modules\pg\package.json')
    )
    foreach ($file in $required) {
        if (-not (Test-Path -LiteralPath $file)) {
            throw "Berkas pemasangan tidak lengkap: $file tidak ditemukan. Unduh ulang installer Madrasah Open, lalu coba lagi."
        }
    }
    $migrations = @(Get-ChildItem -LiteralPath (Join-Path $paths.AppRoot 'apps\server\migrations') -Filter '*.sql' -ErrorAction SilentlyContinue)
    if ($migrations.Count -eq 0) {
        throw 'Berkas migrasi database tidak ditemukan. Unduh ulang installer Madrasah Open, lalu coba lagi.'
    }
    $package = Read-MoJsonFile -Path (Join-Path $paths.AppRoot 'package.json')
    if ($package.version -ne $script:MoAppVersion) {
        throw "Versi aplikasi di installer tidak cocok. Diharapkan $script:MoAppVersion, ditemukan $($package.version)."
    }
}

function Assert-MoWindows {
    if (-not [Environment]::Is64BitOperatingSystem) {
        throw 'Madrasah Open versi Windows ini membutuhkan Windows 64-bit.'
    }
    $version = [Environment]::OSVersion.Version
    if ($version.Major -lt 10) {
        throw 'Madrasah Open membutuhkan Windows 10 atau Windows 11 64-bit.'
    }
}

function Assert-MoDiskSpace {
    $paths = Get-MoPaths
    $root = [System.IO.Path]::GetPathRoot($paths.DataRoot)
    $drive = Get-PSDrive -Name $root.Substring(0, 1) -ErrorAction SilentlyContinue
    if ($drive -and $drive.Free -lt 2GB) {
        throw 'Ruang kosong di drive data kurang dari 2 GB. Kosongkan ruang dulu, lalu jalankan pemasangan lagi.'
    }
}

function New-MoConfig {
    return [ordered]@{
        schemaVersion = 1
        appVersion = $script:MoAppVersion
        appPort = 3000
        dbPort = 55432
        dbName = 'lms_madrasah'
        dbUser = 'lms_madrasah'
        dbPassword = New-MoRandomHex -ByteCount 32
        postgresPassword = New-MoRandomHex -ByteCount 32
        notificationSecret = New-MoRandomHex -ByteCount 32
        createdAt = (Get-Date).ToString('o')
    }
}

function Assert-MoConfig {
    param($Config)
    if ($null -eq $Config) { throw 'Berkas konfigurasi Madrasah Open kosong atau rusak.' }
    foreach ($field in @('appPort', 'dbPort', 'dbName', 'dbUser', 'dbPassword', 'postgresPassword', 'notificationSecret')) {
        if (-not $Config.$field) {
            throw "Konfigurasi Madrasah Open tidak lengkap: $field kosong. Data tidak diubah. Pulihkan berkas konfigurasi dari backup atau minta bantuan teknisi."
        }
    }
    if ([int]$Config.appPort -ne 3000 -or [int]$Config.dbPort -ne 55432) {
        throw 'Port pada konfigurasi lama tidak sesuai paket ini. Data tidak diubah. Minta bantuan teknisi sebelum melanjutkan.'
    }
}

function Save-MoState {
    param(
        [Parameter(Mandatory = $true)][bool]$SetupComplete,
        [string]$Phase,
        $SetupInput = $null,
        [string]$LastError = ''
    )
    $paths = Get-MoPaths
    $old = Read-MoJsonFile -Path $paths.StateFile
    $state = ConvertTo-MoSetupState -SetupComplete $SetupComplete -Phase $Phase `
        -SetupInput $SetupInput -OldState $old -LastError $LastError
    Save-MoJsonFile -Path $paths.StateFile -Value $state
}

function Invoke-MoInitDb {
    param([Parameter(Mandatory = $true)]$Config)
    $paths = Get-MoPaths
    $initDb = Join-Path $paths.PostgresBin 'initdb.exe'
    $runner = Join-Path $paths.ScriptsRoot 'InitDb-Runner.ps1'
    $pwFile = Join-Path $paths.TempDir 'postgres-init-password.txt'
    $initLog = Join-Path $paths.LogDir 'initdb.log'

    foreach ($folder in @($paths.DbDir, $paths.TempDir, $paths.LogDir)) {
        if (-not (Test-Path -LiteralPath $folder)) {
            New-Item -ItemType Directory -Path $folder -Force | Out-Null
        }
    }
    Protect-MoDataFolders

    # Sisa berkas kata sandi dari percobaan r2 yang gagal tidak boleh dipakai
    # ulang. Isinya ditulis lagi dari config lama yang dipertahankan apa
    # adanya; rahasia config tidak diganti saat resume.
    Remove-Item -LiteralPath $pwFile -Force -ErrorAction SilentlyContinue
    [System.IO.File]::WriteAllText($pwFile, [string]$Config.postgresPassword, (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    Set-MoFileAcl -Path $pwFile -Grants @(
        'NT AUTHORITY\SYSTEM:F',
        'BUILTIN\Administrators:F',
        'NT AUTHORITY\NetworkService:R'
    )

    if (Test-Path -LiteralPath $initLog) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $oldInitLog = Join-Path $paths.LogDir "initdb-$stamp.log"
        Move-Item -LiteralPath $initLog -Destination $oldInitLog -Force
        Write-MoLog "Log initdb lama dipindah ke $oldInitLog."
    }

    $powerShellExe = Get-MoPowerShellExePath
    $arguments = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', (ConvertTo-MoQuotedArgument $runner),
        '-InitDb', (ConvertTo-MoQuotedArgument $initDb),
        '-DbDir', (ConvertTo-MoQuotedArgument $paths.DbDir),
        '-PasswordFile', (ConvertTo-MoQuotedArgument $pwFile),
        '-LogFile', (ConvertTo-MoQuotedArgument $initLog)
    ) -join ' '

    $taskName = 'MadrasahOpenInitDb-' + [Guid]::NewGuid().ToString('N')
    try {
        Write-MoLog 'Membuat database pertama sebagai akun layanan Windows...'
        Write-MoLog "Task initdb menjalankan PowerShell runner: $runner"
        Write-MoLog "Task initdb principal: NT AUTHORITY\NETWORK SERVICE; folder kerja: $($paths.PostgresBin); log: $initLog"
        $action = New-ScheduledTaskAction -Execute $powerShellExe -Argument $arguments -WorkingDirectory $paths.PostgresBin
        $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\NETWORK SERVICE' -LogonType ServiceAccount -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings -Force | Out-Null
        $taskStartedAt = Get-Date
        Start-ScheduledTask -TaskName $taskName
        $deadline = (Get-Date).AddMinutes(5)
        do {
            Start-Sleep -Seconds 1
            $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            $info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
            if ($task -and $task.State.ToString() -ne 'Running' -and $info -and $info.LastRunTime -ge $taskStartedAt.AddSeconds(-2)) {
                break
            }
        } while ((Get-Date) -lt $deadline)
        $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        $info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
        $result = if ($info) { $info.LastTaskResult } else { -1 }
        $taskState = if ($task) { $task.State.ToString() } else { 'tidak ditemukan' }
        $lastRun = if ($info) { $info.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss') } else { '-' }
        Write-MoLog "Task initdb selesai/diperiksa: status=$taskState, kode hasil=$result, terakhir jalan=$lastRun."
        if (Test-Path -LiteralPath $initLog) {
            [void](Copy-MoLogFileToMoLog -Path $initLog -Header '--- isi initdb.log ---' -Footer '--- akhir initdb.log ---')
        } else {
            Write-MoLog "Log initdb tidak ditemukan: $initLog. Runner belum sempat menulis log." -Level PERINGATAN
        }
        if ($result -ne 0 -or -not (Test-MoPostgresClusterComplete -DbDir $paths.DbDir)) {
            if (-not (Test-Path -LiteralPath $initLog)) {
                throw "Pembuatan database pertama gagal pada tahap initdb: task berstatus $taskState dengan kode $result dan runner tidak sempat menulis $initLog. Config lama tidak diganti. Lihat ringkasan error Desktop atau pintasan Lihat Log Madrasah Open."
            }
            throw "Pembuatan database pertama gagal pada tahap initdb (status task $taskState, kode $result). Isi initdb.log sudah disalin ke log setup ini; lihat juga $initLog lewat pintasan Lihat Log Madrasah Open."
        }
        Write-MoLog 'Database pertama berhasil dibuat.' -Level OK
    } finally {
        Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $pwFile -Force -ErrorAction SilentlyContinue
    }
}

function Configure-MoPostgres {
    param([Parameter(Mandatory = $true)]$Config)
    $paths = Get-MoPaths
    $conf = Join-Path $paths.DbDir 'postgresql.conf'
    $hba = Join-Path $paths.DbDir 'pg_hba.conf'
    if (-not (Test-Path -LiteralPath $conf) -or -not (Test-Path -LiteralPath $hba)) {
        throw 'Berkas konfigurasi PostgreSQL tidak lengkap. Database tidak diubah lebih lanjut.'
    }
    $text = Get-Content -LiteralPath $conf -Raw
    $managed = ConvertTo-MoPostgresManagedConfigText -Text $text -Port ([int]$Config.dbPort)
    if ($managed -ne $text) {
        # Tulis UTF-8 tanpa BOM; Add-Content -Encoding UTF8 di Windows
        # PowerShell 5.1 bisa menyisipkan BOM yang tidak dikenal PostgreSQL.
        [System.IO.File]::WriteAllText($conf, $managed, (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    }
    $hbaText = Get-Content -LiteralPath $hba -Raw
    if ($hbaText -match '(?m)^\s*(local|host)\s+.*\btrust\b') {
        throw 'Konfigurasi keamanan database mengandung metode trust. Pemasangan dihentikan agar database tidak terbuka tanpa kata sandi.'
    }
}

function Install-MoDatabaseService {
    param([Parameter(Mandatory = $true)]$Config)
    $paths = Get-MoPaths
    $postgres = Join-Path $paths.PostgresBin 'postgres.exe'
    # Folder kerja layanan adalah folder database, jadi -D cukup relatif.
    # Path absolut ber-spasi akan membutuhkan kutip tertanam di AppParameters,
    # dan Windows PowerShell 5.1 merusak kutip tertanam argumen native.
    $parameters = '-D . -h 127.0.0.1 -p {0}' -f $Config.dbPort
    Install-MoNssmService -Name $script:MoDbServiceName `
        -DisplayName 'Madrasah Open Database' `
        -Description 'Database PostgreSQL lokal Madrasah Open. Hanya mendengar di 127.0.0.1.' `
        -Application $postgres -Parameters $parameters -WorkingDirectory $paths.DbDir `
        -Environment @{ PGDATA = $paths.DbDir } `
        -StdoutLog (Join-Path $paths.LogDir 'database-out.log') `
        -StderrLog (Join-Path $paths.LogDir 'database-error.log')
}

function Install-MoAppService {
    param([Parameter(Mandatory = $true)]$Config)
    $paths = Get-MoPaths
    # Folder kerja layanan adalah AppRoot, jadi path skrip cukup relatif
    # tanpa kutip tertanam (lihat catatan di Install-MoDatabaseService).
    $indexJs = 'apps\server\dist\index.js'
    $databaseUrl = ConvertTo-MoDatabaseUrl -User $Config.dbUser -Password $Config.dbPassword -Port ([int]$Config.dbPort) -Database $Config.dbName
    $environment = @{
        NODE_ENV = 'production'
        HOST = '0.0.0.0'
        PORT = [string]$Config.appPort
        DATABASE_URL = $databaseUrl
        DATA_DIR = $paths.DataDir
        WEB_DIST = Join-Path $paths.AppRoot 'apps\web\dist'
        COOKIE_SECURE = 'false'
        TRUST_PROXY = 'false'
        NOTIFICATION_SECRET = [string]$Config.notificationSecret
        SESSION_TTL_DAYS = '7'
        MAX_UPLOAD_MB = '20'
        BACKUP_MAX_MB = '512'
    }
    Install-MoNssmService -Name $script:MoAppServiceName `
        -DisplayName 'Madrasah Open' `
        -Description 'Aplikasi LMS Madrasah Open untuk jaringan lokal madrasah.' `
        -Application $paths.NodeExe -Parameters $indexJs `
        -WorkingDirectory $paths.AppRoot -Environment $environment `
        -DependsOn $script:MoDbServiceName `
        -StdoutLog (Join-Path $paths.LogDir 'aplikasi-out.log') `
        -StderrLog (Join-Path $paths.LogDir 'aplikasi-error.log')
}

function Wait-MoDatabaseReady {
    param([Parameter(Mandatory = $true)]$Config, [int]$TimeoutSeconds = 90)
    $paths = Get-MoPaths
    $pgIsReady = Join-Path $paths.PostgresBin 'pg_isready.exe'
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $oldPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            & $pgIsReady -h 127.0.0.1 -p ([string]$Config.dbPort) -U postgres -d postgres *> $null
            $code = $LASTEXITCODE
        } finally { $ErrorActionPreference = $oldPreference }
        if ($code -eq 0) {
            Write-MoLog 'Database siap menerima koneksi lokal.' -Level OK
            return
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    $dbService = Get-MoService -Name $script:MoDbServiceName
    $dbStatus = if ($dbService) { $dbService.Status.ToString() } else { 'tidak ditemukan' }
    Write-MoLog "Database belum siap; status layanan database: $dbStatus." -Level ERROR
    Write-MoLogTail -Path (Join-Path $paths.LogDir 'database-error.log')
    Write-MoLogTail -Path (Join-Path $paths.LogDir 'database-out.log')
    throw "Database tidak siap dalam $TimeoutSeconds detik (status layanan: $dbStatus). Lihat log di $($paths.LogDir) lewat pintasan Lihat Log Madrasah Open."
}

function Invoke-MoPsql {
    param(
        [Parameter(Mandatory = $true)]$Config,
        [Parameter(Mandatory = $true)][string]$User,
        [Parameter(Mandatory = $true)][string]$Password,
        [Parameter(Mandatory = $true)][string]$Database,
        [string]$Sql = '',
        [string]$SqlFile = '',
        [switch]$TuplesOnly,
        [string]$Purpose = 'perintah database'
    )
    if ((-not $Sql -and -not $SqlFile) -or ($Sql -and $SqlFile)) {
        throw 'Perintah database harus memakai tepat satu dari SQL atau berkas SQL.'
    }
    $paths = Get-MoPaths
    Write-MoLog "Menjalankan psql: $Purpose (database $Database, pengguna $User)."
    $psql = Join-Path $paths.PostgresBin 'psql.exe'
    $oldPassword = $env:PGPASSWORD
    $oldPreference = $ErrorActionPreference
    try {
        $env:PGPASSWORD = $Password
        $psqlArgs = @('-h', '127.0.0.1', '-p', [string]$Config.dbPort, '-U', $User, '-d', $Database, '-v', 'ON_ERROR_STOP=1')
        if ($TuplesOnly) { $psqlArgs += @('-t', '-A') }
        if ($SqlFile) { $psqlArgs += @('-f', $SqlFile) } else { $psqlArgs += @('-c', $Sql) }
        $ErrorActionPreference = 'Continue'
        $output = & $psql @psqlArgs 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $oldPreference
        if ($null -eq $oldPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
        else { $env:PGPASSWORD = $oldPassword }
    }
    if ($code -ne 0) {
        Write-MoLogLines -Lines @($output) -Level ERROR
        throw "Perintah database gagal saat $Purpose (kode $code). Lihat baris log psql di atas."
    }
    return @($output | ForEach-Object { [string]$_ })
}

function Ensure-MoAppDatabase {
    param([Parameter(Mandatory = $true)]$Config)
    $paths = Get-MoPaths
    $sqlFile = Join-Path $paths.TempDir 'buat-database-aplikasi.sql'
    $sql = @"
DO `$`$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$($Config.dbUser)') THEN
        CREATE ROLE $($Config.dbUser) LOGIN PASSWORD '$($Config.dbPassword)';
    END IF;
END
`$`$;
ALTER ROLE $($Config.dbUser) WITH LOGIN PASSWORD '$($Config.dbPassword)' NOSUPERUSER NOCREATEDB NOCREATEROLE;
SELECT 'CREATE DATABASE $($Config.dbName) OWNER $($Config.dbUser)'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$($Config.dbName)')\gexec
ALTER DATABASE $($Config.dbName) OWNER TO $($Config.dbUser);
REVOKE ALL ON DATABASE $($Config.dbName) FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE $($Config.dbName) TO $($Config.dbUser);
"@
    try {
        [System.IO.File]::WriteAllText($sqlFile, $sql, (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
        Set-MoFileAcl -Path $sqlFile -Grants @('NT AUTHORITY\SYSTEM:F', 'BUILTIN\Administrators:F')
        Invoke-MoPsql -Config $Config -User 'postgres' -Password $Config.postgresPassword -Database 'postgres' -SqlFile $sqlFile -Purpose 'membuat database dan pengguna aplikasi' | Out-Null
        Write-MoLog 'Database dan pengguna aplikasi siap.' -Level OK
    } finally {
        Remove-Item -LiteralPath $sqlFile -Force -ErrorAction SilentlyContinue
    }
}

function Get-MoInitialSetupCounts {
    param([Parameter(Mandatory = $true)]$Config)
    # Jangan mereferensikan institutions/users dalam subquery sebelum tabelnya
    # ada: PostgreSQL tetap mem-parse subquery di dalam CASE, jadi query
    # seperti itu gagal pada database baru yang belum dimigrasi. Cek dulu
    # keberadaan tabelnya, baru hitung tabel yang benar-benar ada.
    $existsSql = "SELECT to_regclass('public.institutions') IS NOT NULL, to_regclass('public.users') IS NOT NULL;"
    $existsLines = Invoke-MoPsql -Config $Config -User $Config.dbUser -Password $Config.dbPassword -Database $Config.dbName -Sql $existsSql -TuplesOnly -Purpose 'memeriksa tabel lembaga/pengguna'
    $existsLine = ($existsLines | Where-Object { $_ -match '^[tf]\|[tf]$' } | Select-Object -First 1)
    if (-not $existsLine) { throw 'Status setup pertama tidak bisa dibaca dari database.' }
    $existsParts = $existsLine.Split('|')
    $institutions = 0
    $users = 0
    if ($existsParts[0] -eq 't') {
        $lines = Invoke-MoPsql -Config $Config -User $Config.dbUser -Password $Config.dbPassword -Database $Config.dbName -Sql 'SELECT count(*) FROM institutions;' -TuplesOnly -Purpose 'menghitung lembaga'
        $line = ($lines | Where-Object { $_ -match '^\d+$' } | Select-Object -First 1)
        if (-not $line) { throw 'Jumlah lembaga tidak bisa dibaca dari database.' }
        $institutions = [int]$line
    }
    if ($existsParts[1] -eq 't') {
        $lines = Invoke-MoPsql -Config $Config -User $Config.dbUser -Password $Config.dbPassword -Database $Config.dbName -Sql 'SELECT count(*) FROM users;' -TuplesOnly -Purpose 'menghitung pengguna'
        $line = ($lines | Where-Object { $_ -match '^\d+$' } | Select-Object -First 1)
        if (-not $line) { throw 'Jumlah pengguna tidak bisa dibaca dari database.' }
        $users = [int]$line
    }
    return [pscustomobject]@{ Institutions = $institutions; Users = $users }
}

function Invoke-MoInitialSetup {
    param(
        [Parameter(Mandatory = $true)]$Config,
        [Parameter(Mandatory = $true)]$SetupInput
    )
    $paths = Get-MoPaths
    $names = @('DATABASE_URL', 'SETUP_INSTITUTION_NAME', 'SETUP_UNIT_LEVEL', 'SETUP_UNIT_NAME', 'SETUP_UNIT_CODE', 'SETUP_ADMIN_USERNAME', 'SETUP_ADMIN_NAME', 'SETUP_ADMIN_PASSWORD')
    $old = @{}
    foreach ($name in $names) { $old[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    try {
        $env:DATABASE_URL = ConvertTo-MoDatabaseUrl -User $Config.dbUser -Password $Config.dbPassword -Port ([int]$Config.dbPort) -Database $Config.dbName
        $env:SETUP_INSTITUTION_NAME = $SetupInput.InstitutionName
        $env:SETUP_UNIT_LEVEL = $SetupInput.UnitLevel
        $env:SETUP_UNIT_NAME = $SetupInput.UnitName
        $env:SETUP_UNIT_CODE = $SetupInput.UnitCode
        $env:SETUP_ADMIN_USERNAME = $SetupInput.AdminUsername
        $env:SETUP_ADMIN_NAME = $SetupInput.AdminName
        $env:SETUP_ADMIN_PASSWORD = $SetupInput.AdminPassword
        Push-Location $paths.AppRoot
        try {
            Invoke-MoNative -FilePath $paths.NodeExe `
                -Arguments @((Join-Path $paths.AppRoot 'apps\server\dist\setup-cli.js')) `
                -ErrorMessage 'Setup pertama Madrasah Open gagal' -HideArguments | Out-Null
        } finally { Pop-Location }
    } finally {
        foreach ($name in $names) {
            if ($null -eq $old[$name]) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
            else { Set-Item "Env:$name" $old[$name] }
        }
        $SetupInput.AdminPassword = $null
    }
    Write-MoLog 'Setup lembaga dan admin pertama selesai.' -Level OK
}

function Invoke-MoEnsureUnits {
    param(
        [Parameter(Mandatory = $true)]$Config,
        [object[]]$Units = @(),
        [switch]$ListOnly
    )
    $paths = Get-MoPaths
    $helper = Join-Path $paths.ScriptsRoot 'Ensure-Units.js'
    $unitsFile = Join-Path $paths.TempDir 'unit-terpilih.json'
    $oldDatabaseUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
    $oldPreference = $ErrorActionPreference
    try {
        $arguments = @($helper)
        if ($ListOnly) {
            $arguments += '--list'
        } else {
            $normalized = @(ConvertTo-MoSetupUnits -Units $Units)
            # -InputObject wajib: pipeline ConvertTo-Json membuka array
            # satu unit menjadi objek tunggal, yang ditolak helper Node.
            $json = ConvertTo-Json -InputObject @($normalized | ForEach-Object {
                [ordered]@{ level = $_.level; name = $_.name; code = $_.code }
            }) -Depth 4
            [System.IO.File]::WriteAllText($unitsFile, $json, (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
            Set-MoFileAcl -Path $unitsFile -Grants @('NT AUTHORITY\SYSTEM:F', 'BUILTIN\Administrators:F')
            $arguments += @('--file', $unitsFile)
        }
        $env:DATABASE_URL = ConvertTo-MoDatabaseUrl -User $Config.dbUser -Password $Config.dbPassword -Port ([int]$Config.dbPort) -Database $Config.dbName
        $ErrorActionPreference = 'Continue'
        $output = & $paths.NodeExe @arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $oldPreference
        if ($null -eq $oldDatabaseUrl) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
        else { $env:DATABASE_URL = $oldDatabaseUrl }
        Remove-Item -LiteralPath $unitsFile -Force -ErrorAction SilentlyContinue
    }
    $lines = @($output | ForEach-Object { [string]$_ } | Where-Object { $_.Trim() -ne '' })
    if ($code -ne 0) {
        Write-MoLogLines -Lines @($output) -Level ERROR
        throw "Penambahan/pemeriksaan unit madrasah gagal (kode $code). Data lama tidak diubah; lihat log di $($paths.LogDir)."
    }
    $jsonLine = $lines | Where-Object { $_.Trim().StartsWith('{') } | Select-Object -Last 1
    if (-not $jsonLine) { throw 'Hasil penambahan unit tidak bisa dibaca. Data tidak dinyatakan selesai.' }
    return ($jsonLine | ConvertFrom-Json)
}

function Ensure-MoSelectedUnits {
    param(
        [Parameter(Mandatory = $true)]$Config,
        [Parameter(Mandatory = $true)][object[]]$Units
    )
    Set-MoSetupPhase 'memastikan unit MI/MTs/MA terpilih'
    $result = Invoke-MoEnsureUnits -Config $Config -Units $Units
    $levels = @($result.units | ForEach-Object { $_.level }) -join ', '
    if (@($result.inserted).Count -gt 0) {
        Write-MoLog "Unit tambahan dibuat: $(@($result.inserted) -join ', '). Unit aktif sekarang: $levels." -Level OK
    } else {
        Write-MoLog "Semua unit terpilih sudah ada, tidak digandakan: $levels." -Level OK
    }
    return $result
}

function Read-MoAdditionalUnits {
    param(
        [Parameter(Mandatory = $true)]$Config,
        $State = $null
    )
    if ($NonInteractive) { return $null }
    $current = Invoke-MoEnsureUnits -Config $Config -ListOnly
    $existingUnits = @($current.units)
    $missingLevels = @(Get-MoMissingUnitLevels -ExistingUnits $existingUnits)
    if ($missingLevels.Count -eq 0) {
        Write-MoLog 'MI, MTs, dan MA sudah ada semua. Tidak ada jenjang yang perlu ditambahkan.' -Level OK
        return $null
    }

    Write-Host ''
    Write-Host "Unit yang sudah ada: $(@($existingUnits | ForEach-Object { "$($_.level) ($($_.code))" }) -join ', ')"
    Write-Host "Jenjang yang belum ada: $($missingLevels -join ', ')"
    $answer = (Read-Host 'Tambah jenjang yang belum ada sekarang? Ketik Y untuk tambah, N untuk lewati').Trim()
    if ($answer -notmatch '^[Yy]$') {
        Write-Host 'Baik, jenjang tidak ditambah. Data lama tidak diubah.'
        return $null
    }

    while ($true) {
        $levels = @(Read-MoUnitLevels -AllowedLevels $missingLevels)
        $newUnits = @(Read-MoUnits -Levels $levels -ExistingUnits $existingUnits)
        Write-Host ''
        Write-Host 'Unit yang akan ditambahkan:'
        foreach ($unit in $newUnits) {
            Write-Host "  Unit $($unit.level) : $($unit.name) ($($unit.code))"
        }
        $confirm = (Read-Host 'Sudah benar? Ketik Y untuk lanjut, N untuk mengulang').Trim()
        if ($confirm -match '^[Yy]$') { break }
        Write-Host 'Baik, kita ulangi isiannya.' -ForegroundColor Yellow
    }

    $allUnits = @(ConvertTo-MoSetupUnits -Units (@($existingUnits) + @($newUnits)))
    return [pscustomobject]@{
        InstitutionName = if ($State) { $State.institutionName } else { $current.institutionName }
        Units = $allUnits
        UnitLevel = $allUnits[0].level
        UnitName = $allUnits[0].name
        UnitCode = $allUnits[0].code
        AdminUsername = if ($State) { $State.adminUsername } else { $null }
        AdminName = if ($State) { $State.adminName } else { $null }
        AdminPassword = $null
    }
}

function Warn-MoPublicNetwork {
    try {
        $profiles = @(Get-NetConnectionProfile -ErrorAction Stop)
        foreach ($profile in $profiles) {
            if ($profile.NetworkCategory.ToString() -eq 'Public') {
                Write-MoLog "Jaringan '$($profile.Name)' masih berprofil Public. Aturan firewall Madrasah Open hanya untuk Private, jadi HP/PC lain mungkin belum bisa masuk. Ubah jaringan madrasah menjadi Private di Pengaturan Windows." -Level PERINGATAN
            }
        }
    } catch {
        Write-MoLog 'Profil jaringan Windows tidak bisa diperiksa otomatis. Pastikan jaringan madrasah berprofil Private.' -Level PERINGATAN
    }
}

function Complete-MoStartAndHealth {
    param(
        [Parameter(Mandatory = $true)]$Config,
        $SetupInput = $null
    )
    $paths = Get-MoPaths
    Set-MoSetupPhase 'membuat aturan firewall jaringan lokal'
    Set-MoFirewallRule -Port ([int]$Config.appPort)
    Set-MoSetupPhase 'menyalakan layanan aplikasi'
    Start-MoServiceChecked -Name $script:MoAppServiceName -TimeoutSeconds 60
    Set-MoSetupPhase 'pemeriksaan kesehatan aplikasi'
    if (-not (Wait-MoHealth -Port ([int]$Config.appPort) -TimeoutSeconds 90)) {
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'aplikasi-error.log')
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'aplikasi-out.log')
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'database-error.log')
        Stop-MoServiceIfExists -Name $script:MoAppServiceName
        Save-MoState -SetupComplete $false -Phase 'health-check-gagal' -SetupInput $SetupInput -LastError 'Health check aplikasi gagal.'
        throw "Aplikasi terpasang tetapi belum sehat di http://127.0.0.1:$($Config.appPort)/health. Layanan aplikasi dihentikan agar tidak restart berulang. Lihat log $($paths.LogDir), perbaiki penyebabnya, lalu jalankan pintasan Perbaiki Madrasah Open."
    }
    Protect-MoDataFolders
    $lan = Update-MoPublicInfo -Port ([int]$Config.appPort)
    Protect-MoDataFolders
    Warn-MoPublicNetwork
    Save-MoState -SetupComplete $true -Phase 'selesai' -SetupInput $SetupInput
    Remove-MoSetupErrorSummary
    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host 'MADRASAH OPEN SIAP DIPAKAI' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host "Di PC ini: http://127.0.0.1:$($Config.appPort)"
    if ($lan) {
        Write-Host "Di HP/PC lain satu WiFi/LAN: http://${lan}:$($Config.appPort)"
    } else {
        Write-Host 'Alamat LAN belum ditemukan. Periksa WiFi/kabel PC ini, lalu buka pintasan "Alamat LAN Madrasah Open".' -ForegroundColor Yellow
    }
    Write-Host 'PC server harus menyala selama aplikasi dipakai.'
    Write-Host "Alamat juga disimpan di: $($paths.PublicInfoFile)"
}

$setupInput = $null
$stateWasComplete = $false
$pendingUnitChange = $false
try {
    $paths = Get-MoPaths
    foreach ($folder in @($paths.DataRoot, $paths.ConfigDir, $paths.DataDir, $paths.LogDir, $paths.BackupDir, $paths.TempDir)) {
        if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }
    }
    $logFile = Initialize-MoLog -Name 'setup'
    Write-MoLog "Memulai setup Madrasah Open $script:MoAppVersion mode $Mode. Log: $logFile"
    Write-MoLog "Proses PowerShell: $(if ([Environment]::Is64BitProcess) { '64-bit' } else { '32-bit' }); PowerShell exe: $(Get-MoPowerShellExePath)"
    Assert-MoAdministrator -Action 'Pemasangan Madrasah Open'
    Assert-MoWindows
    Assert-MoPayload
    Assert-MoDiskSpace

    $configExists = Test-Path -LiteralPath $paths.ConfigFile
    $dbInitialized = Test-MoPostgresClusterComplete -DbDir $paths.DbDir
    $dbHasFiles = (Test-Path -LiteralPath $paths.DbDir) -and (@(Get-ChildItem -LiteralPath $paths.DbDir -Force -ErrorAction SilentlyContinue).Count -gt 0)
    $state = Read-MoJsonFile -Path $paths.StateFile
    $stateWasComplete = ($state -and $state.setupComplete -eq $true)

    if ($dbInitialized -and -not $configExists) {
        throw "Database lama ditemukan di $($paths.DbDir), tetapi berkas konfigurasi rahasia tidak ada. Pemasangan dihentikan agar data lama tidak tertimpa. Pulihkan folder config dari backup atau minta bantuan teknisi."
    }
    if ($dbHasFiles -and -not $dbInitialized -and -not $configExists) {
        throw "Folder database $($paths.DbDir) berisi berkas tetapi tidak dikenali sebagai database Madrasah Open. Pemasangan dihentikan agar berkas itu tidak tertimpa."
    }
    if ($stateWasComplete -and -not $dbInitialized) {
        throw "Setup lama tercatat selesai, tetapi cluster database di $($paths.DbDir) tidak lengkap. Database tidak dipindah atau dihapus otomatis. Pulihkan backup terakhir atau minta bantuan teknisi; log bisa dibuka lewat pintasan Lihat Log Madrasah Open."
    }

    # Hentikan hanya layanan milik Madrasah Open sebelum memeriksa port/update.
    Stop-MoServiceIfExists -Name $script:MoAppServiceName
    Stop-MoServiceIfExists -Name $script:MoDbServiceName
    Assert-MoPortFree -Port 3000 -Label 'aplikasi Madrasah Open'
    Assert-MoPortFree -Port 55432 -Label 'database Madrasah Open'

    $config = $null
    if ($configExists) {
        $config = Read-MoJsonFile -Path $paths.ConfigFile
        Assert-MoConfig $config
        Write-MoLog 'Konfigurasi lama ditemukan dan dipakai apa adanya. Rahasia di dalamnya tidak diganti dan tidak dicatat ke log.'
    } else {
        $setupInput = Read-MoInitialSetupInput
        $config = New-MoConfig
        Protect-MoDataFolders
        Save-MoJsonFile -Path $paths.ConfigFile -Value $config
        Protect-MoDataFolders
        Save-MoState -SetupComplete $false -Phase 'konfigurasi-dibuat' -SetupInput $setupInput
        Write-MoLog 'Konfigurasi rahasia baru dibuat dengan kata sandi acak.' -Level OK
    }

    Protect-MoDataFolders

    if (-not $dbInitialized) {
        if ($dbHasFiles) {
            $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
            $failedDir = Join-Path $paths.DataRoot "database-gagal-$stamp"
            Write-MoLog "Folder database belum selesai dari percobaan sebelumnya dipindah ke $failedDir agar percobaan baru bersih." -Level PERINGATAN
            Move-Item -LiteralPath $paths.DbDir -Destination $failedDir
            New-Item -ItemType Directory -Path $paths.DbDir -Force | Out-Null
            Protect-MoDataFolders
        }
        if ($null -eq $setupInput) {
            # Konfigurasi ada tetapi cluster belum jadi: ini resume setup pertama.
            $setupInput = Read-MoInitialSetupInput -State $state
            Save-MoState -SetupComplete $false -Phase 'melanjutkan-setup-pertama' -SetupInput $setupInput
        }
        Set-MoSetupPhase 'membuat database pertama (initdb)'
        Invoke-MoInitDb -Config $config
        $dbInitialized = $true
    }

    Set-MoSetupPhase 'mengatur PostgreSQL lokal'
    Configure-MoPostgres -Config $config
    Protect-MoDataFolders
    Set-MoSetupPhase 'mendaftarkan layanan database dan aplikasi'
    Install-MoDatabaseService -Config $config
    Install-MoAppService -Config $config
    Set-MoSetupPhase 'menyalakan layanan database'
    Start-MoServiceChecked -Name $script:MoDbServiceName -TimeoutSeconds 90
    Wait-MoDatabaseReady -Config $config -TimeoutSeconds 90
    Set-MoSetupPhase 'membuat database dan pengguna aplikasi'
    Ensure-MoAppDatabase -Config $config

    Set-MoSetupPhase 'memeriksa data lembaga dan pengguna'
    $counts = Get-MoInitialSetupCounts -Config $config
    Write-MoLog "Data terbaca: lembaga=$($counts.Institutions), pengguna=$($counts.Users)."
    $alreadySetup = ($counts.Institutions -gt 0 -and $counts.Users -gt 0)
    if ($alreadySetup) {
        Write-MoLog 'Data lembaga dan pengguna lama ditemukan. Setup pertama dilewati, data dipertahankan.' -Level OK
        $stateUnits = @(Get-MoSetupUnitsFromState -State $state)
        if ($state -and ($state.adminUsername -or $stateUnits.Count -gt 0)) {
            $setupInput = [pscustomobject]@{
                InstitutionName = $state.institutionName
                Units = $stateUnits
                UnitLevel = if ($stateUnits.Count -gt 0) { $stateUnits[0].level } else { $state.unitLevel }
                UnitName = if ($stateUnits.Count -gt 0) { $stateUnits[0].name } else { $state.unitName }
                UnitCode = if ($stateUnits.Count -gt 0) { $stateUnits[0].code } else { $state.unitCode }
                AdminUsername = $state.adminUsername
                AdminName = $state.adminName
                AdminPassword = $null
            }
        }

        if ($state -and $state.setupComplete -ne $true) {
            # Resume setup yang terputus sesudah setup-cli, termasuk r2 satu
            # jenjang yang gagal di tahap berikutnya: pastikan unit yang
            # sudah dipilih benar-benar ada tanpa menggandakan
            # lembaga/admin/unit, lalu tawarkan jenjang yang belum ada.
            # Ini bukan update diam-diam: operator tetap harus menjawab Y
            # dan mengisi nama/kode unit baru.
            $pendingUnitChange = $true
            Save-MoState -SetupComplete $false -Phase 'melanjutkan-unit-terpilih' -SetupInput $setupInput
            if ($stateUnits.Count -gt 0) {
                [void](Ensure-MoSelectedUnits -Config $config -Units $stateUnits)
            }
            if (-not $NonInteractive) {
                $additionalInput = Read-MoAdditionalUnits -Config $config -State $state
                if ($additionalInput) {
                    $setupInput = $additionalInput
                    Save-MoState -SetupComplete $false -Phase 'menambah-jenjang' -SetupInput $setupInput
                    [void](Ensure-MoSelectedUnits -Config $config -Units @($setupInput.Units))
                }
            }
        } elseif ($Mode -eq 'Repair') {
            # Update biasa tidak menambah jenjang diam-diam. Hanya mode
            # Perbaiki yang menawarkan, dan operator harus menjawab Y.
            $additionalInput = Read-MoAdditionalUnits -Config $config -State $state
            if ($additionalInput) {
                $setupInput = $additionalInput
                $pendingUnitChange = $true
                Save-MoState -SetupComplete $false -Phase 'menambah-jenjang' -SetupInput $setupInput
                [void](Ensure-MoSelectedUnits -Config $config -Units @($setupInput.Units))
            }
        }
    } else {
        if ($counts.Institutions -gt 0 -or $counts.Users -gt 0) {
            throw 'Database berisi data lembaga/pengguna sebagian, jadi setup pertama tidak aman dijalankan. Data tidak diubah. Pulihkan backup terakhir atau minta bantuan teknisi.'
        }
        if ($null -eq $setupInput) {
            # Cluster lengkap tetapi lembaga/admin belum terbentuk (keadaan
            # sesudah r3 gagal menyalin initdb.log): pakai isian tersimpan.
            $setupInput = Read-MoInitialSetupInput -State $state
        }
        Save-MoState -SetupComplete $false -Phase 'setup-pertama' -SetupInput $setupInput
        Set-MoSetupPhase 'setup lembaga, unit pertama, dan admin'
        Invoke-MoInitialSetup -Config $config -SetupInput $setupInput
        $pendingUnitChange = $true
        Save-MoState -SetupComplete $false -Phase 'unit-tambahan' -SetupInput $setupInput
        [void](Ensure-MoSelectedUnits -Config $config -Units @($setupInput.Units))
        Save-MoState -SetupComplete $false -Phase 'unit-selesai' -SetupInput $setupInput
    }

    Complete-MoStartAndHealth -Config $config -SetupInput $setupInput
    if ($PauseAtEnd -and -not $NonInteractive) { Read-Host 'Tekan Enter untuk menutup' }
    exit 0
} catch {
    $message = $_.Exception.Message
    try {
        Write-MoLog "Setup gagal pada tahap: $script:MoSetupPhase" -Level ERROR
        Write-MoLog $message -Level ERROR
        Write-MoLog "Jenis error: $($_.Exception.GetType().FullName)" -Level ERROR
        Write-MoLogLines -Lines @($_.ScriptStackTrace -split "`r?`n") -Level ERROR
    } catch {}
    if ($setupInput -and (-not $stateWasComplete -or $pendingUnitChange)) {
        try {
            Save-MoState -SetupComplete $false -Phase 'gagal' -SetupInput $setupInput -LastError $message
        } catch {}
    }
    $summaryPath = ''
    try {
        $summaryPath = Save-MoSetupErrorSummary -Phase $script:MoSetupPhase -Message $message -LogFile ([string]$script:MoLogFile)
        Write-MoLog "Ringkasan error aman ditulis ke Desktop: $summaryPath" -Level PERINGATAN
    } catch {
        try { Write-MoLog "Ringkasan error Desktop gagal ditulis: $($_.Exception.Message)" -Level PERINGATAN } catch {}
    }
    Show-MoFailureHelp -Message $message -Phase $script:MoSetupPhase -SummaryPath $summaryPath
    if ($summaryPath -and -not $NonInteractive) {
        try { Start-Process (Get-MoWindowsSystemPath -RelativePath 'notepad.exe') -ArgumentList @("`"$summaryPath`"") } catch {}
    }
    if ($PauseAtEnd -and -not $NonInteractive) { Read-Host 'Tekan Enter untuk menutup' }
    exit 1
}
