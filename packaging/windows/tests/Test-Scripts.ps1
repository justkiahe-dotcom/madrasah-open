$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$script:Passed = 0
$script:Failed = 0

function Assert-True {
    param([bool]$Condition, [string]$Name)
    if ($Condition) {
        $script:Passed++
        Write-Host "[LULUS] $Name"
    } else {
        $script:Failed++
        Write-Host "[GAGAL] $Name" -ForegroundColor Red
    }
}

function Assert-Equal {
    param($Expected, $Actual, [string]$Name)
    Assert-True ($Expected -eq $Actual) "$Name (diharapkan '$Expected', didapat '$Actual')"
}

# Parse semua skrip PowerShell.
$parseErrors = @()
Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -Filter '*.ps1' | ForEach-Object {
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$tokens, [ref]$errors)
    foreach ($parseError in @($errors)) {
        $parseErrors += "$($_.Name): $($parseError.Message)"
    }
}
Assert-True ($parseErrors.Count -eq 0) "Semua skrip PowerShell ter-parse tanpa error sintaks"
foreach ($parseError in $parseErrors) { Write-Host $parseError -ForegroundColor Red }

. (Join-Path $root 'scripts\Common.ps1')

Assert-True (Test-MoUnitLevel 'MI') 'Jenjang MI valid'
Assert-True (Test-MoUnitLevel 'MTs') 'Jenjang MTs valid'
Assert-True (Test-MoUnitLevel 'MA') 'Jenjang MA valid'
Assert-True (-not (Test-MoUnitLevel 'SD')) 'Jenjang SD ditolak'
Assert-True (-not (Test-MoUnitLevel '')) 'Jenjang kosong ditolak'

# Parsing pilihan jenjang r3: satu, banyak, rapat, nama, dan semua.
Assert-Equal 'MI' (@(ConvertFrom-MoUnitLevelSelection '1') -join ',') 'Pilihan 1 menjadi MI'
Assert-Equal 'MTs' (@(ConvertFrom-MoUnitLevelSelection '2') -join ',') 'Pilihan 2 menjadi MTs'
Assert-Equal 'MA' (@(ConvertFrom-MoUnitLevelSelection '3') -join ',') 'Pilihan 3 menjadi MA'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection '1,2,3') -join ',') 'Pilihan 1,2,3 menjadi tiga jenjang'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection '1 2 3') -join ',') 'Pilihan 1 2 3 menjadi tiga jenjang'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection '123') -join ',') 'Pilihan 123 menjadi tiga jenjang'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection 'MI,MTs,MA') -join ',') 'Pilihan MI,MTs,MA menjadi tiga jenjang'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection 'semua') -join ',') 'Pilihan semua menjadi tiga jenjang'
Assert-Equal 'MI,MTs,MA' (@(ConvertFrom-MoUnitLevelSelection '3,1,2,1') -join ',') 'Duplikat dibersihkan dan urutan selalu MI,MTs,MA'
Assert-Equal 'MI,MA' (@(ConvertFrom-MoUnitLevelSelection 'MA/MI') -join ',') 'Pilihan garis miring diurutkan MI lalu MA'
foreach ($invalid in @('', '   ', '0', '4', '1,4', 'SD', 'MI,SD', '1,,x')) {
    $rejected = $false
    try { [void](ConvertFrom-MoUnitLevelSelection $invalid) } catch { $rejected = $true }
    Assert-True $rejected "Pilihan jenjang tidak valid ditolak: '$invalid'"
}

$threeUnits = @(ConvertTo-MoSetupUnits -Units @(
    [pscustomobject]@{ level = 'MA'; name = 'MA Contoh'; code = 'ma' },
    [pscustomobject]@{ level = 'MI'; name = "MI Nurul 'Ilmi"; code = 'MI' },
    [pscustomobject]@{ level = 'MTs'; name = 'MTs Contoh'; code = 'MTS' }
))
Assert-Equal 'MI,MTs,MA' (@($threeUnits | ForEach-Object { $_.level }) -join ',') 'Tiga unit dinormalisasi berurutan'
Assert-Equal "MI Nurul 'Ilmi" $threeUnits[0].name 'Nama unit berapostrof dipertahankan'

$duplicateCodeRejected = $false
try {
    [void](ConvertTo-MoSetupUnits -Units @(
        [pscustomobject]@{ level = 'MI'; name = 'MI A'; code = 'SAMA' },
        [pscustomobject]@{ level = 'MA'; name = 'MA A'; code = 'sama' }
    ))
} catch { $duplicateCodeRejected = $_.Exception.Message -match 'sudah dipakai' }
Assert-True $duplicateCodeRejected 'Kode unit duplikat antar jenjang ditolak'

$existingCodeRejected = $false
try {
    [void](ConvertTo-MoSetupUnits -Units @(
        [pscustomobject]@{ level = 'MA'; name = 'MA A'; code = 'MTS' }
    ) -ExistingUnits @([pscustomobject]@{ level = 'MTs'; name = 'MTs Lama'; code = 'MTS' }))
} catch { $existingCodeRejected = $_.Exception.Message -match 'sudah dipakai' }
Assert-True $existingCodeRejected 'Kode unit yang bentrok dengan unit lama ditolak'

Assert-Equal 'MI,MA' (@(Get-MoMissingUnitLevels -ExistingUnits @(
    [pscustomobject]@{ level = 'MTs'; name = 'MTs Lama'; code = 'MTS' }
)) -join ',') 'Jenjang yang belum ada terdeteksi untuk mode Perbaiki'

$setupInputForState = [pscustomobject]@{
    InstitutionName = 'Lembaga Contoh'
    Units = $threeUnits
    UnitLevel = 'MI'
    UnitName = "MI Nurul 'Ilmi"
    UnitCode = 'MI'
    AdminUsername = 'admin'
    AdminName = 'Admin Contoh'
    AdminPassword = 'kata-sandi-rahasia-123'
}
$stateObject = ConvertTo-MoSetupState -SetupComplete $false -Phase 'unit-tambahan' -SetupInput $setupInputForState
Assert-Equal 'MI,MTs,MA' (@($stateObject.units | ForEach-Object { $_.level }) -join ',') 'State menyimpan daftar tiga unit untuk resume'
$stateJson = $stateObject | ConvertTo-Json -Depth 8
Assert-True ($stateJson -notmatch 'kata-sandi-rahasia') 'State tidak menyimpan kata sandi admin'
Assert-Equal 'Admin Contoh' $stateObject.adminName 'State menyimpan nama lengkap admin untuk resume (bukan kata sandi)'
Assert-True ($stateObject.setupComplete -eq $false) 'State setup terputus tidak ditandai selesai'

$legacyState = [pscustomobject]@{
    institutionName = 'Lembaga Lama'
    unitLevel = 'MTs'
    unitName = 'MTs Lama'
    unitCode = 'MTS'
    adminUsername = 'admin'
    setupComplete = $false
}
Assert-Equal 'MTs' (@(Get-MoSetupUnitsFromState -State $legacyState | ForEach-Object { $_.level }) -join ',') 'State lama satu unit tetap terbaca untuk resume'

# Resume keadaan bos sesudah r3: config lama + cluster lengkap, isian tiga
# jenjang tersimpan di state, lembaga/admin belum terbentuk.
$resumeState = [pscustomobject]@{
    institutionName = 'Lembaga Contoh'
    units = @(
        [pscustomobject]@{ level = 'MI'; name = 'MI Contoh'; code = 'MI' },
        [pscustomobject]@{ level = 'MTs'; name = 'MTs Contoh'; code = 'MTS' },
        [pscustomobject]@{ level = 'MA'; name = 'MA Contoh'; code = 'MA' }
    )
    adminUsername = 'admin'
    adminName = 'Admin Contoh'
    setupComplete = $false
}
$resumeDefaults = Get-MoSetupInputDefaultsFromState -State $resumeState
Assert-True $resumeDefaults.IsCompleteExceptPassword 'State r3 cukup lengkap untuk resume tanpa mengulang isian'
Assert-Equal 'MI,MTs,MA' (@($resumeDefaults.Units | ForEach-Object { $_.level }) -join ',') 'Resume mempertahankan tiga unit tersimpan'
Assert-Equal 'Admin Contoh' $resumeDefaults.AdminName 'Resume mempertahankan nama admin tersimpan'
$partialDefaults = Get-MoSetupInputDefaultsFromState -State ([pscustomobject]@{ institutionName = 'Lembaga Saja' })
Assert-True (-not $partialDefaults.IsCompleteExceptPassword) 'State sebagian tidak dianggap lengkap untuk resume'
Assert-True ($null -eq (Get-MoSetupInputDefaultsFromState -State $null)) 'Tanpa state tidak ada bawaan resume'
$brokenDefaults = Get-MoSetupInputDefaultsFromState -State ([pscustomobject]@{
    institutionName = 'Lembaga Rusak'
    units = @([pscustomobject]@{ level = 'SD'; name = 'SD A'; code = 'SD' })
    adminUsername = 'admin'
})
Assert-True (-not $brokenDefaults.IsCompleteExceptPassword) 'State unit rusak tidak menggagalkan resume, cukup isi ulang'

# Akar kegagalan r3: baris kosong output eksternal tidak boleh menggagalkan log.
$logRoot = Join-Path ([IO.Path]::GetTempPath()) ('madrasah-open-log-' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $logRoot -Force | Out-Null
    $script:MoLogFile = Join-Path $logRoot 'setup-test.log'
    New-Item -ItemType File -Path $script:MoLogFile -Force | Out-Null
    Write-MoLog '' -NoConsole
    Write-MoLog $null -NoConsole
    Write-MoLogLines -Lines @('', $null, 'isi tengah', '') -NoConsole
    $emptyError = [System.Management.Automation.ErrorRecord]::new(
        [Exception]::new(''), 'uji', [System.Management.Automation.ErrorCategory]::NotSpecified, $null)
    Write-MoLogLines -Lines @($emptyError, 'sesudah error kosong') -Level ERROR -NoConsole
    $logLines = @(Get-Content -LiteralPath $script:MoLogFile)
    Assert-Equal 8 $logLines.Count 'Write-MoLog dan Write-MoLogLines menerima baris kosong/null/ErrorRecord kosong'
    Assert-True (($logLines -join "`n") -match 'isi tengah') 'Baris isi tetap tercatat di antara baris kosong'
    Assert-True (($logLines -join "`n") -match 'sesudah error kosong') 'Pencatatan lanjut sesudah ErrorRecord kosong'

    $initLogCopy = Join-Path $logRoot 'initdb.log'
    [IO.File]::WriteAllText($initLogCopy, "`r`nbaris pertama`r`n`r`nSuccess.`r`n`r`n", (New-Object Text.UTF8Encoding($false)))
    $copyOk = Copy-MoLogFileToMoLog -Path $initLogCopy -Header '--- isi initdb.log ---' -Footer '--- akhir initdb.log ---'
    $logText = Get-Content -LiteralPath $script:MoLogFile -Raw
    Assert-True $copyOk 'Menyalin initdb.log berbaris kosong awal/tengah/akhir berhasil'
    Assert-True ($logText -match 'Success\.') 'Isi initdb.log tersalin ke setup log'
    Assert-True ($logText -match '--- akhir initdb\.log ---') 'Penyalinan initdb.log selesai sampai penutup'
    Assert-True (-not (Copy-MoLogFileToMoLog -Path (Join-Path $logRoot 'tidak-ada.log'))) 'Log hilang dilaporkan tanpa menggagalkan setup'

    $nodeForNative = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeForNative) {
        $nativeCode = Invoke-MoNative -FilePath $nodeForNative.Source `
            -Arguments @('-e', "console.log('');console.log('isi-native');console.log('')") `
            -ErrorMessage 'Output native uji gagal'
        Assert-Equal 0 $nativeCode 'Output native berbaris kosong tidak menggagalkan Invoke-MoNative'
        Assert-True ((Get-Content -LiteralPath $script:MoLogFile -Raw) -match 'isi-native') 'Output native tetap tercatat'
        $emptyArgRejected = $false
        try {
            [void](Invoke-MoNative -FilePath $nodeForNative.Source -Arguments @('') -ErrorMessage 'uji')
        } catch { $emptyArgRejected = $_.Exception.Message -match 'Argumen kosong' }
        Assert-True $emptyArgRejected 'Argumen native kosong ditolak jelas (PowerShell 5.1 membuangnya diam-diam)'
    } else {
        Assert-True $false 'Node.js tersedia untuk tes output native berbaris kosong'
    }
} finally {
    $script:MoLogFile = $null
    Remove-Item -LiteralPath $logRoot -Recurse -Force -ErrorAction SilentlyContinue
}

# Konfigurasi PostgreSQL terkelola: ditambah sekali, diganti bila basi.
$pgBase = "# komentar lama`r`nshared_buffers = '32MB'`r`n"
$pgOnce = ConvertTo-MoPostgresManagedConfigText -Text $pgBase -Port 55432
Assert-True ($pgOnce -match "port = 55432") 'Blok PostgreSQL terkelola ditambahkan dengan port config'
Assert-True ($pgOnce -match '# komentar lama') 'Pengaturan PostgreSQL lama dipertahankan'
$pgTwice = ConvertTo-MoPostgresManagedConfigText -Text $pgOnce -Port 55432
Assert-Equal $pgOnce $pgTwice 'Konfigurasi PostgreSQL terkelola idempoten'
$pgStale = ConvertTo-MoPostgresManagedConfigText -Text ($pgOnce -replace 'port = 55432', 'port = 5432') -Port 55432
Assert-True ($pgStale -match 'port = 55432' -and $pgStale -notmatch 'port = 5432') 'Port PostgreSQL basi diganti, bukan ditumpuk'
$pgLegacy = "# Madrasah Open managed settings`nlisten_addresses = '127.0.0.1'`nport = 5432`nmax_connections = 100`nshared_buffers = '128MB'`ntimezone = 'Asia/Jakarta'`nlog_timezone = 'Asia/Jakarta'`npassword_encryption = 'scram-sha-256'`n"
$pgLegacyFixed = ConvertTo-MoPostgresManagedConfigText -Text $pgLegacy -Port 55432
Assert-True ($pgLegacyFixed -match 'port = 55432' -and $pgLegacyFixed -match 'managed settings - END') 'Blok PostgreSQL lama r3 dikenali dan diganti'
Assert-True ((ConvertTo-MoPostgresManagedConfigText -Text '' -Port 55432) -match 'listen_addresses') 'Konfigurasi PostgreSQL kosong tetap mendapat blok terkelola'

# Regresi keadaan bos sesudah menutup setup r2 di prompt jenjang:
# program/shortcut mungkin sudah terpasang, tetapi config/database/state
# selesai belum ada. r3 harus masuk setup pertama lagi, bukan menganggap
# setup lama selesai dan bukan meminta uninstall/hapus ProgramData.
$setupSource = Get-Content -LiteralPath (Join-Path $root 'scripts\Setup.ps1') -Raw
Assert-True ($setupSource -match 'if \(\$configExists\) \{[\s\S]*?\} else \{\s*\$setupInput = Read-MoInitialSetupInput') 'Tanpa config, r3 masuk setup pertama tiga jenjang'
Assert-True ($setupSource -match "state\.setupComplete -ne \`$true") 'Resume unit hanya untuk state yang belum selesai'
Assert-True ($setupSource -match "Mode -eq 'Repair'") 'Tambah jenjang instalasi lama yang sudah selesai ditawarkan di mode Perbaiki'
Assert-True ($setupSource -notmatch 'Read-MoUnitLevel\b') 'Prompt jenjang tunggal lama sudah diganti'
Assert-True ($setupSource -notmatch 'CASE WHEN to_regclass') 'Hitung lembaga/pengguna tidak memakai subquery tabel yang mungkin belum ada'
Assert-True ($setupSource -match "to_regclass\('public\.institutions'\) IS NOT NULL") 'Keberadaan tabel lembaga dicek sebelum dihitung'
Assert-True ($setupSource -match 'melanjutkan-unit-terpilih[\s\S]*?Read-MoAdditionalUnits') 'Resume setup belum selesai menawarkan jenjang yang kurang'
Assert-True ($setupSource -match 'Setup gagal pada tahap') 'Log kegagalan menyebut tahap setup terakhir'
Assert-True ($setupSource -match 'Copy-MoLogFileToMoLog -Path \$initLog') 'Isi initdb.log disalin lewat helper tahan baris kosong'
Assert-True ($setupSource -notmatch 'Write-MoLog \(\[string\]\$_\)') 'Tidak ada lagi penyalinan log per baris yang menolak baris kosong'
Assert-True ($setupSource -match 'Read-MoInitialSetupInput -State \$state') 'Resume setup memakai isian tersimpan dari state'
Assert-True ($setupSource -match 'MELANJUTKAN SETUP MADRASAH OPEN') 'Resume menawarkan isian tersimpan, bukan mengulang semua'
Assert-True ($setupSource -match "Parameters = '-D \. -h 127\.0\.0\.1") 'Layanan database memakai -D relatif tanpa kutip tertanam'
Assert-True ($setupSource -match "indexJs = 'apps\\server\\dist\\index\.js'") 'Layanan aplikasi memakai path skrip relatif tanpa kutip tertanam'
Assert-True ($setupSource -match 'ConvertTo-Json -InputObject') 'JSON unit satu tetap array untuk helper Node'
Assert-True ($setupSource -match 'ConvertTo-MoPostgresManagedConfigText') 'Konfigurasi PostgreSQL memakai transformasi idempoten'
$commonSource = Get-Content -LiteralPath (Join-Path $root 'scripts\Common.ps1') -Raw
Assert-True ($commonSource -match 'AllowEmptyString\(\)\]\[AllowNull\(\)\]\[string\]\$Message') 'Write-MoLog menerima pesan kosong/null'
Assert-True ($commonSource -match "ObjectName', 'NT AUTHORITY\\NETWORK SERVICE'") 'ObjectName NSSM memakai nama akun kanonis'
Assert-True ($commonSource -match 'function Get-MoFirewallRules') 'Query firewall tidak menelan error selain aturan belum ada'
$lihatLogSource = Get-Content -LiteralPath (Join-Path $root 'scripts\Lihat-Log.ps1') -Raw
Assert-True ($lihatLogSource -match '/select,') 'Pintasan log memilih berkas log terbaru di Explorer'

# Regresi kegagalan initdb r2 di PC bos: config sudah ada, folder config
# satu-satunya yang berisi, database belum terinisialisasi, dan initdb.log
# tidak terbentuk. Jalur lama cmd.exe /c dengan redirect dan banyak path
# ber-spasi tidak boleh kembali.
Assert-True ($setupSource -notmatch 'cmd\.exe') 'Setup tidak memakai cmd.exe untuk initdb'
Assert-True ($setupSource -notmatch '--pwfile=[\s\S]*?>\s*"\{3\}"\s*2>&1') 'Setup tidak memakai redirect shell untuk initdb.log'
Assert-True ($setupSource -match 'InitDb-Runner\.ps1') 'Task initdb memakai InitDb-Runner.ps1'
Assert-True ($setupSource.Contains("'-File', (ConvertTo-MoQuotedArgument `$runner)")) 'Task initdb menjalankan runner dengan -File dan path dikutip'
Assert-True ($setupSource.Contains('ConvertTo-MoQuotedArgument $initDb')) 'Path initdb dikutip untuk task'
Assert-True ($setupSource.Contains('ConvertTo-MoQuotedArgument $paths.DbDir')) 'Path folder database dikutip untuk task'
Assert-True ($setupSource -match "New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\NETWORK SERVICE' -LogonType ServiceAccount") 'Task initdb tetap berjalan sebagai NetworkService'
Assert-True ($setupSource -match 'Rahasia di dalamnya tidak diganti') 'Resume memakai config lama apa adanya tanpa mengganti rahasia'
Assert-True ($setupSource.Contains('$stateWasComplete -and -not $dbInitialized')) 'Database selesai yang tidak lengkap tidak dipindah diam-diam'
Assert-True ($setupSource -match 'database-gagal-') 'Sisa initdb gagal setup belum selesai dipindah sebelum percobaan bersih'
Assert-True ($setupSource -match 'runner tidak sempat menulis') 'Kegagalan tanpa initdb.log dijelaskan sebagai runner belum sempat menulis log'

$clusterRoot = Join-Path ([IO.Path]::GetTempPath()) ('madrasah-open-cluster-' + [Guid]::NewGuid().ToString('N'))
try {
    $clusterDir = Join-Path $clusterRoot 'database'
    New-Item -ItemType Directory -Path (Join-Path $clusterDir 'global') -Force | Out-Null
    Assert-True (-not (Test-MoPostgresClusterComplete -DbDir $clusterDir)) 'Folder database kosong/sisa gagal bukan cluster lengkap'
    foreach ($relative in @('PG_VERSION', 'postgresql.conf', 'pg_hba.conf', 'global\pg_control')) {
        $file = Join-Path $clusterDir $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $file) -Force | Out-Null
        [IO.File]::WriteAllText($file, 'uji')
    }
    Assert-True (Test-MoPostgresClusterComplete -DbDir $clusterDir) 'Cluster dengan berkas inti PostgreSQL dianggap lengkap'
} finally {
    Remove-Item -LiteralPath $clusterRoot -Recurse -Force -ErrorAction SilentlyContinue
}

. (Join-Path $root 'scripts\InitDb-Runner.ps1') -LibraryOnly
$runnerRoot = Join-Path ([IO.Path]::GetTempPath()) ('madrasah open runner ' + [Guid]::NewGuid().ToString('N'))
try {
    $runnerDbDir = Join-Path $runnerRoot "database Nurul 'Ilmi"
    $runnerLog = Join-Path $runnerRoot 'logs\initdb.log'
    $runnerPw = Join-Path $runnerRoot 'temp\postgres-init-password.txt'
    $fakeInitDb = Join-Path $runnerRoot 'postgres bin\initdb.exe'
    New-Item -ItemType Directory -Path (Split-Path -Parent $runnerPw) -Force | Out-Null
    New-Item -ItemType Directory -Path (Split-Path -Parent $fakeInitDb) -Force | Out-Null
    [IO.File]::WriteAllText($runnerPw, 'rahasia-config-lama')
    [IO.File]::WriteAllText($fakeInitDb, 'bukan exe sungguhan')
    $script:RunnerHeaderExisted = $false
    $script:RunnerArguments = @()
    $runnerCode = Invoke-MoInitDbRunner -InitDb $fakeInitDb -DbDir $runnerDbDir -PasswordFile $runnerPw -LogFile $runnerLog -NativeProvider {
        param($NativeInitDb, $NativeArguments)
        $script:RunnerHeaderExisted = (Test-Path -LiteralPath $runnerLog) -and ((Get-Content -LiteralPath $runnerLog -Raw) -match 'InitDb-Runner mulai')
        $script:RunnerArguments = @($NativeArguments)
        $global:LASTEXITCODE = 7
        return @('', 'keluaran initdb mock', '')
    }
    $runnerText = Get-Content -LiteralPath $runnerLog -Raw
    Assert-Equal 7 $runnerCode 'Kode keluar initdb diteruskan runner'
    Assert-True $script:RunnerHeaderExisted 'Header initdb.log terbentuk sebelum initdb dijalankan'
    Assert-True ($runnerText -match 'Pengguna Windows:') 'Runner mencatat identitas pengguna Windows'
    Assert-True ($runnerText -match 'keluaran initdb mock') 'Output initdb masuk initdb.log'
    Assert-True ($runnerText -notmatch 'rahasia-config-lama') 'Runner tidak mencatat isi berkas kata sandi'
    Assert-True ($script:RunnerArguments -contains $runnerDbDir) 'Path database ber-spasi/apostrof diteruskan utuh sebagai argumen terpisah'
    Assert-True ($script:RunnerArguments -contains "--pwfile=$runnerPw") 'Path berkas kata sandi diteruskan sebagai argumen initdb'
    Assert-True ($script:RunnerArguments -contains '--auth-local=scram-sha-256') 'Auth lokal initdb tetap scram-sha-256'

    $missingLog = Join-Path $runnerRoot 'logs\initdb-hilang.log'
    $missingCode = Invoke-MoInitDbRunner -InitDb (Join-Path $runnerRoot 'tidak-ada.exe') -DbDir $runnerDbDir -PasswordFile $runnerPw -LogFile $missingLog
    Assert-Equal 2 $missingCode 'initdb hilang menghasilkan kode gagal jelas'
    Assert-True ((Get-Content -LiteralPath $missingLog -Raw) -match 'initdb\.exe tidak ditemukan') 'initdb hilang tetap menulis log diagnosis'

    $missingPwLog = Join-Path $runnerRoot 'logs\initdb-pw-hilang.log'
    $missingPwCode = Invoke-MoInitDbRunner -InitDb $fakeInitDb -DbDir $runnerDbDir -PasswordFile (Join-Path $runnerRoot 'temp\tidak-ada.txt') -LogFile $missingPwLog
    Assert-Equal 3 $missingPwCode 'Berkas kata sandi hilang menghasilkan kode gagal jelas'
    Assert-True ((Get-Content -LiteralPath $missingPwLog -Raw) -match 'berkas kata sandi sementara tidak ditemukan') 'Berkas kata sandi hilang tetap menulis log diagnosis'
} finally {
    Remove-Item -LiteralPath $runnerRoot -Recurse -Force -ErrorAction SilentlyContinue
}

$sanitized = Protect-MoErrorSummaryText 'DATABASE_URL=postgres://lms:rahasia123@127.0.0.1:55432/db password=abc123 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
Assert-True ($sanitized -notmatch 'rahasia123|abc123|0123456789abcdef') 'Ringkasan error menyembunyikan URL database, kata sandi, dan rahasia hex'

$oldPublic = $env:PUBLIC
$oldDataRoot = $env:MADRASAH_OPEN_DATA_ROOT
try {
    $summaryRoot = Join-Path ([IO.Path]::GetTempPath()) ('madrasah-open-summary-' + [Guid]::NewGuid().ToString('N'))
    $env:PUBLIC = $summaryRoot
    $env:MADRASAH_OPEN_DATA_ROOT = Join-Path $summaryRoot 'ProgramDataContoh\Madrasah Open'
    $summaryPath = Save-MoSetupErrorSummary -Phase 'membuat database' -Message 'Gagal password=rahasia123' -LogFile (Join-Path $env:MADRASAH_OPEN_DATA_ROOT 'logs\setup-test.log')
    $summaryText = Get-Content -LiteralPath $summaryPath -Raw
    Assert-True ($summaryPath -like '*Desktop\Madrasah Open - Error Setup.txt' -or $summaryPath -like '*Desktop/Madrasah Open - Error Setup.txt') 'Ringkasan error ditulis ke Desktop publik'
    Assert-True ($summaryText -match 'Tahap : membuat database') 'Ringkasan error memuat tahap gagal'
    Assert-True ($summaryText -notmatch 'rahasia123') 'Ringkasan error Desktop tidak memuat kata sandi'
    Assert-True ($summaryText -match 'Lihat Log Madrasah Open') 'Ringkasan error menunjuk pintasan log'
    Remove-Item -LiteralPath $summaryRoot -Recurse -Force -ErrorAction SilentlyContinue
} finally {
    if ($null -eq $oldPublic) { Remove-Item Env:PUBLIC -ErrorAction SilentlyContinue } else { $env:PUBLIC = $oldPublic }
    if ($null -eq $oldDataRoot) { Remove-Item Env:MADRASAH_OPEN_DATA_ROOT -ErrorAction SilentlyContinue } else { $env:MADRASAH_OPEN_DATA_ROOT = $oldDataRoot }
}

$emptyJsonFile = Join-Path ([IO.Path]::GetTempPath()) ('madrasah-open-empty-' + [Guid]::NewGuid().ToString('N') + '.json')
try {
    [IO.File]::WriteAllText($emptyJsonFile, '')
    Assert-True ($null -eq (Read-MoJsonFile -Path $emptyJsonFile)) 'Berkas JSON kosong dibaca sebagai null tanpa error'
    [IO.File]::WriteAllText($emptyJsonFile, "  `r`n  ")
    Assert-True ($null -eq (Read-MoJsonFile -Path $emptyJsonFile)) 'Berkas JSON berisi spasi/baris kosong dibaca sebagai null'
} finally {
    Remove-Item -LiteralPath $emptyJsonFile -Force -ErrorAction SilentlyContinue
}

Assert-True (Test-MoAdminUsername 'admin') 'Username admin valid'
Assert-True (Test-MoAdminUsername 'admin.madrasah-1') 'Username dengan titik/strip valid'
Assert-True (-not (Test-MoAdminUsername 'ab')) 'Username terlalu pendek ditolak'
Assert-True (-not (Test-MoAdminUsername 'admin madrasah')) 'Username dengan spasi ditolak'

Assert-True (Test-MoAdminPassword '123456789012') 'Kata sandi 12 karakter valid'
Assert-True (-not (Test-MoAdminPassword '12345678901')) 'Kata sandi 11 karakter ditolak'
Assert-True (-not (Test-MoAdminPassword ('a' * 201))) 'Kata sandi 201 karakter ditolak'

$hex1 = New-MoRandomHex -ByteCount 32
$hex2 = New-MoRandomHex -ByteCount 32
Assert-True ($hex1 -match '^[0-9a-f]{64}$') 'Rahasia acak 32 byte menjadi 64 hex'
Assert-True ($hex1 -ne $hex2) 'Dua rahasia acak berbeda'

$url = ConvertTo-MoDatabaseUrl -User 'lms_madrasah' -Password 'a+b/c=' -Port 55432 -Database 'lms_madrasah'
Assert-Equal 'postgres://lms_madrasah:a%2Bb%2Fc%3D@127.0.0.1:55432/lms_madrasah' $url 'DATABASE_URL meng-escape kata sandi dan hanya localhost'

Assert-Equal 'C:\MadrasahOpen' (ConvertTo-MoQuotedArgument 'C:\MadrasahOpen') 'Argumen tanpa spasi tidak dikutip'
Assert-Equal '"C:\Program Files\Madrasah Open\app\index.js"' (ConvertTo-MoQuotedArgument 'C:\Program Files\Madrasah Open\app\index.js') 'Argumen dengan spasi dikutip'
Assert-Equal '""' (ConvertTo-MoQuotedArgument '') 'Argumen kosong dikutip'

$candidates = @(
    [pscustomobject]@{ IPAddress = '127.0.0.1'; InterfaceAlias = 'Loopback'; PrefixOrigin = 'Manual' },
    [pscustomobject]@{ IPAddress = '169.254.10.2'; InterfaceAlias = 'Wi-Fi'; PrefixOrigin = 'Dhcp' },
    [pscustomobject]@{ IPAddress = '172.20.10.5'; InterfaceAlias = 'VirtualBox Host-Only'; PrefixOrigin = 'Manual' },
    [pscustomobject]@{ IPAddress = '192.168.1.20'; InterfaceAlias = 'Wi-Fi'; PrefixOrigin = 'Dhcp' },
    [pscustomobject]@{ IPAddress = '10.0.0.5'; InterfaceAlias = 'Ethernet'; PrefixOrigin = 'Dhcp' }
)
Assert-Equal '192.168.1.20' (Select-MoLanAddress -Candidates $candidates) 'IP LAN WiFi 192.168 dipilih mengalahkan virtual/loopback/APIPA'
Assert-True ($null -eq (Select-MoLanAddress -Candidates @())) 'IP LAN kosong menghasilkan null'

# Mock health check sukses dan gagal tanpa server sungguhan.
function Invoke-WebRequest {
    param($Uri, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    return [pscustomobject]@{ StatusCode = 200 }
}
Assert-True (Wait-MoHealth -Port 3000 -TimeoutSeconds 1) 'Health check lulus pada HTTP 200 (mock)'

function Invoke-WebRequest {
    param($Uri, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    throw 'koneksi ditolak (mock)'
}
Assert-True (-not (Wait-MoHealth -Port 3000 -TimeoutSeconds 1)) 'Health check gagal rapi saat koneksi ditolak (mock)'

# Regresi bug install pertama 30 Dec 2026: PowerShell -Command inline di NSIS
# terfragmentasi oleh quoting sehingga installer gagal walau layanan belum ada.
$installerSource = Get-Content -LiteralPath (Join-Path $root 'installer.nsi') -Raw
Assert-True ($installerSource -notmatch '-Command\s+"') 'installer.nsi tidak memakai PowerShell inline'
Assert-True ($installerSource -match 'Stop-Layanan\.ps1') 'installer.nsi mengekstrak Stop-Layanan.ps1'
Assert-True ($installerSource -match 'ExecToStack') 'installer.nsi memakai ExecToStack di .onInit (belum ada jendela log)'
Assert-True ($installerSource -match 'Lihat Log Madrasah Open\.lnk') 'installer membuat pintasan Lihat Log Madrasah Open'
Assert-True ($installerSource -match 'Setup\.ps1" -Mode Auto -PauseAtEnd') 'Setup interaktif berhenti di akhir agar error terbaca'
Assert-True ($installerSource -match 'ReadEnvStr \$1 ProgramData') 'Pesan installer memakai ProgramData aktual'
Assert-True ($installerSource -notmatch 'C:\\\\ProgramData') 'Pesan installer tidak mengasumsikan C: untuk ProgramData'

. (Join-Path $root 'scripts\Stop-Layanan.ps1') -LibraryOnly

$noSleep = { param($Milliseconds) }

# Layanan belum ada (install pertama) wajib sukses.
$absentResult = Stop-MoServiceForInstall -Name 'MadrasahOpen' -TimeoutSeconds 1 `
    -GetServiceProvider { param($ServiceName) return $null } `
    -StopServiceProvider { param($ServiceName) throw 'tidak boleh dipanggil' } `
    -SleepProvider $noSleep
Assert-Equal 'absent' $absentResult 'Layanan belum ada dianggap sukses (install pertama)'

# Layanan sudah berhenti wajib sukses tanpa Stop-Service.
$stoppedResult = Stop-MoServiceForInstall -Name 'MadrasahOpen' -TimeoutSeconds 1 `
    -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = 'Stopped' } } `
    -StopServiceProvider { param($ServiceName) throw 'tidak boleh dipanggil' } `
    -SleepProvider $noSleep
Assert-Equal 'stopped' $stoppedResult 'Layanan sudah berhenti dianggap sukses'

# Layanan berjalan lalu berhenti setelah Stop-Service.
$script:MockStatus = 'Running'
$runningResult = Stop-MoServiceForInstall -Name 'MadrasahOpen' -TimeoutSeconds 5 `
    -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = $script:MockStatus } } `
    -StopServiceProvider { param($ServiceName) $script:MockStatus = 'Stopped' } `
    -SleepProvider $noSleep
Assert-Equal 'stopped' $runningResult 'Layanan berjalan dihentikan sampai Stopped'

# Stop-Service gagal wajib melempar error.
$stopFailed = $false
try {
    [void](Stop-MoServiceForInstall -Name 'MadrasahOpen' -TimeoutSeconds 1 `
        -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = 'Running' } } `
        -StopServiceProvider { param($ServiceName) throw 'akses ditolak (mock)' } `
        -SleepProvider $noSleep)
} catch { $stopFailed = $true }
Assert-True $stopFailed 'Stop-Service gagal menghasilkan error'

# Layanan tidak pernah berhenti wajib timeout dengan error.
$timedOut = $false
try {
    [void](Stop-MoServiceForInstall -Name 'MadrasahOpen' -TimeoutSeconds 0 `
        -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = 'Running' } } `
        -StopServiceProvider { param($ServiceName) } `
        -SleepProvider $noSleep)
} catch { $timedOut = $_.Exception.Message -match 'tidak berhenti' }
Assert-True $timedOut 'Layanan macet menghasilkan error timeout'

# Urutan berhenti: aplikasi dulu, baru database.
$script:StopOrder = @()
$script:MockStatuses = @{ MadrasahOpen = 'Running'; MadrasahOpenDatabase = 'Running' }
Invoke-MoStopServicesForInstall -TimeoutSeconds 5 `
    -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = $script:MockStatuses[$ServiceName] } } `
    -StopServiceProvider { param($ServiceName) $script:StopOrder += $ServiceName; $script:MockStatuses[$ServiceName] = 'Stopped' } `
    -SleepProvider $noSleep
Assert-Equal 'MadrasahOpen,MadrasahOpenDatabase' ($script:StopOrder -join ',') 'Aplikasi dihentikan sebelum database'


# Regresi r4 30 Dec 2026: NSSM/sc sukses mendaftarkan layanan, lalu
# Get-Acl provider registry gagal menemukan key layanan. Installer NSIS
# 32-bit menjalankan System32 yang ter-redirect ke SysWOW64 (PowerShell
# 32-bit), sedangkan NSSM 64-bit mendaftarkan di view Registry64.
$commonSource = Get-Content -LiteralPath (Join-Path $root 'scripts\Common.ps1') -Raw
$setupSource = Get-Content -LiteralPath (Join-Path $root 'scripts\Setup.ps1') -Raw
Assert-True ($installerSource -match 'Sysnative\\WindowsPowerShell\\v1\.0\\powershell\.exe') 'Installer menjalankan PowerShell lewat Sysnative 64-bit'
Assert-True ($installerSource -match 'POWERSHELL_SHORTCUT_EXE "\$WINDIR\\System32\\WindowsPowerShell') 'Pintasan Explorer tetap menunjuk System32 64-bit'
Assert-True (([regex]::Matches($installerSource, 'SetRegView 64')).Count -ge 4) 'Installer/uninstaller memakai SetRegView 64'
Assert-True ($installerSource -notmatch 'ExecWait.*System32\\WindowsPowerShell') 'ExecWait installer tidak memakai System32 ter-redirect'
Assert-True ($commonSource -match 'Is64BitProcess' -and $commonSource -match 'Sysnative' -and $commonSource -match 'MADRASAH_OPEN_64BIT_RELAUNCHED') 'Common punya guard relaunch 64-bit anti-loop'
Assert-True ($commonSource -match 'RegistryView\]::Registry64' -and $commonSource -match 'OpenBaseKey') 'Registry layanan memakai .NET Registry64 view eksplisit'
Assert-True ($commonSource -notmatch 'Get-Acl|Set-Acl|HKLM:') 'Registry layanan tidak memakai provider Get-Acl/Set-Acl/HKLM'
Assert-True ($commonSource -match 'key yatim tidak dibuat') 'Environment layanan menolak membuat key yatim'
Assert-True ($commonSource -match 'Wait-MoServiceRegistered -Name \$Name') 'Layanan diverifikasi sebelum environment/izin registry ditulis'
foreach ($entryScript in @('Setup.ps1','Perbaiki-MadrasahOpen.ps1','Uninstall-Layanan.ps1','Mulai-Layanan.ps1','Berhenti-Layanan.ps1','Backup-MadrasahOpen.ps1','Lihat-Log.ps1','Buka-MadrasahOpen.ps1','Alamat-LAN.ps1')) {
    $entrySource = Get-Content -LiteralPath (Join-Path $root "scripts\$entryScript") -Raw
    Assert-True ($entrySource -match 'Invoke-MoEnsure64BitProcess -ScriptPath \$PSCommandPath') "Guard 64-bit ada di $entryScript"
    Assert-True ($entrySource -notmatch 'Start-Process powershell\.exe') "$entryScript tidak meluncurkan powershell.exe tanpa path 64-bit"
}
foreach ($standaloneScript in @('Stop-Layanan.ps1','InitDb-Runner.ps1')) {
    $standaloneSource = Get-Content -LiteralPath (Join-Path $root "scripts\$standaloneScript") -Raw
    Assert-True ($standaloneSource -match 'Sysnative\\WindowsPowerShell' -and $standaloneSource -match 'MADRASAH_OPEN_64BIT_RELAUNCHED') "Guard 64-bit mandiri ada di $standaloneScript"
}
Assert-Equal 'SYSTEM\CurrentControlSet\Services\MadrasahOpenDatabase' (Get-MoServiceRegistryKeyPath -ServiceName 'MadrasahOpenDatabase') 'Path key registry layanan benar'
$envLines = @(ConvertTo-MoServiceEnvironmentLines -Environment @{ B = '2'; A = '1' })
Assert-Equal 'A=1,B=2' ($envLines -join ',') 'Environment layanan terurut untuk MultiString registry'
Assert-Equal 0 @(ConvertTo-MoServiceEnvironmentLines -Environment @{}).Count 'Environment kosong menghasilkan nol baris'

# Verifikasi layanan terdaftar: sukses bila layanan + key Registry64 ada,
# termasuk resume layanan database r4 yang sudah terdaftar.
$registered = Wait-MoServiceRegistered -Name 'MadrasahOpenDatabase' -TimeoutSeconds 1 `
    -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = 'Stopped' } } `
    -TestRegistryProvider { param($ServiceName) return $true } `
    -SleepProvider $noSleep
Assert-Equal 'Stopped' $registered.Status.ToString() 'Resume layanan database yang sudah terdaftar terverifikasi'

# Key registry belum ada wajib gagal jelas, bukan menulis environment yatim.
$registryMissingFailed = $false
try {
    [void](Wait-MoServiceRegistered -Name 'MadrasahOpenDatabase' -TimeoutSeconds 0 `
        -GetServiceProvider { param($ServiceName) return [pscustomobject]@{ Status = 'Stopped' } } `
        -TestRegistryProvider { param($ServiceName) return $false } `
        -SleepProvider $noSleep)
} catch { $registryMissingFailed = $_.Exception.Message -match 'key yatim' }
Assert-True $registryMissingFailed 'Key registry layanan hilang gagal tanpa key yatim'

# Regresi r5 30 Dec 2026: setup gagal "Unable to find type
# [Microsoft.Win32.RegistryRights]" di Windows PowerShell 5.1. RegistryRights
# berada di System.Security.AccessControl, bukan Microsoft.Win32. Parse lulus
# di PowerShell 7 Linux tidak membuktikan type ada di .NET Framework, jadi
# semua type literal skrip diperiksa terhadap allowlist namespace yang benar
# untuk Windows PowerShell 5.1 / .NET Framework.
$allScriptsSource = (Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -Filter '*.ps1' |
    ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) -join "`n"
Assert-True ($allScriptsSource -notmatch 'Microsoft\.Win32\.RegistryRights') 'Namespace salah Microsoft.Win32.RegistryRights tidak dipakai'
Assert-True ($allScriptsSource -match 'System\.Security\.AccessControl\.RegistryRights') 'RegistryRights memakai System.Security.AccessControl'
Assert-True ($allScriptsSource -notmatch '\[(Security|Runtime|IO|Text|Net)\.' -and $allScriptsSource -notmatch 'New-Object (Security|Text|Net)\.') 'Type .NET skrip memakai namespace lengkap System.*'
$addTypeAssemblies = @([regex]::Matches($allScriptsSource, 'Add-Type\s+-AssemblyName\s+([A-Za-z0-9_.]+)') |
    ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
Assert-Equal 'System.Windows.Forms' ($addTypeAssemblies -join ',') 'Add-Type hanya memuat assembly bawaan Windows System.Windows.Forms'

# Allowlist type literal: accelerator PowerShell, atribut parameter, dan type
# .NET Framework yang tersedia di Windows PowerShell 5.1 (mscorlib, System,
# System.Windows.Forms lewat Add-Type, System.Management.Automation).
$allowedTypeLiterals = @{}
foreach ($allowedType in @(
    'AllowEmptyString', 'AllowNull', 'BitConverter', 'bool', 'byte[]',
    'CmdletBinding', 'Environment', 'Guid', 'hashtable', 'int',
    'Microsoft.Win32.RegistryHive', 'Microsoft.Win32.RegistryKey',
    'Microsoft.Win32.RegistryKeyPermissionCheck',
    'Microsoft.Win32.RegistryValueKind', 'Microsoft.Win32.RegistryView',
    'object[]', 'ordered', 'Parameter', 'pscustomobject', 'regex',
    'scriptblock', 'string', 'string[]', 'switch', 'System.IO.File',
    'System.IO.Path', 'System.Management.Automation.ErrorRecord',
    'System.Net.IPAddress', 'System.Net.Sockets.TcpListener',
    'System.Runtime.InteropServices.Marshal',
    'System.Security.AccessControl.AccessControlSections',
    'System.Security.AccessControl.AccessControlType',
    'System.Security.AccessControl.InheritanceFlags',
    'System.Security.AccessControl.PropagationFlags',
    'System.Security.AccessControl.RegistryAccessRule',
    'System.Security.AccessControl.RegistryRights',
    'System.Security.Cryptography.RandomNumberGenerator',
    'System.Security.Principal.WindowsBuiltInRole',
    'System.Security.Principal.WindowsIdentity',
    'System.Security.Principal.WindowsPrincipal',
    'System.Security.SecureString', 'System.Text.UTF8Encoding',
    'System.Windows.Forms.DialogResult',
    'System.Windows.Forms.FolderBrowserDialog', 'Uri', 'ValidateSet', 'void'
)) { $allowedTypeLiterals[$allowedType] = $true }
$foundTypeLiterals = @{}
Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -Filter '*.ps1' | ForEach-Object {
    $typeTokens = $null
    $typeErrors = $null
    $typeAst = [System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$typeTokens, [ref]$typeErrors)
    $typeNodes = $typeAst.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.TypeExpressionAst] -or
        $node -is [System.Management.Automation.Language.TypeConstraintAst] -or
        $node -is [System.Management.Automation.Language.AttributeAst]
    }, $true)
    foreach ($typeNode in $typeNodes) { $foundTypeLiterals[$typeNode.TypeName.FullName] = $true }
    $newObjectCommands = $typeAst.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'New-Object'
    }, $true)
    foreach ($newObjectCommand in $newObjectCommands) {
        # Pola wajib r7: New-Object -TypeName <Type> [-ArgumentList @(...)].
        # Nama type adalah elemen sesudah parameter -TypeName.
        for ($elementIndex = 1; $elementIndex -lt $newObjectCommand.CommandElements.Count; $elementIndex++) {
            $element = $newObjectCommand.CommandElements[$elementIndex]
            if ($element -is [System.Management.Automation.Language.CommandParameterAst] -and
                $element.ParameterName -eq 'TypeName' -and
                ($elementIndex + 1) -lt $newObjectCommand.CommandElements.Count) {
                $typeElement = $newObjectCommand.CommandElements[$elementIndex + 1]
                if ($typeElement -is [System.Management.Automation.Language.StringConstantExpressionAst]) {
                    $foundTypeLiterals[$typeElement.Value] = $true
                }
            }
        }
    }
}
$unknownTypeLiterals = @($foundTypeLiterals.Keys | Where-Object { -not $allowedTypeLiterals.ContainsKey($_) } | Sort-Object)
Assert-True ($unknownTypeLiterals.Count -eq 0) "Semua type literal skrip ada di allowlist .NET Framework PowerShell 5.1$(if ($unknownTypeLiterals.Count -gt 0) { ': ' + ($unknownTypeLiterals -join ', ') })"
foreach ($requiredRegistryType in @(
    'Microsoft.Win32.RegistryHive', 'Microsoft.Win32.RegistryKey',
    'Microsoft.Win32.RegistryKeyPermissionCheck',
    'Microsoft.Win32.RegistryValueKind', 'Microsoft.Win32.RegistryView',
    'System.Security.AccessControl.RegistryAccessRule',
    'System.Security.AccessControl.RegistryRights'
)) {
    Assert-True $foundTypeLiterals.ContainsKey($requiredRegistryType) "Type registry/ACL benar dipakai: $requiredRegistryType"
}

# Regresi r6 30 Dec 2026: setup gagal di Protect-MoServiceRegistry dengan
# "A positional parameter cannot be found that accepts argument
# 'System.Security.AccessControl.RegistryAccessRule'". Konstruktor
# multi-argumen bentuk kurung di dalam array @(...) terparse sebagai argumen
# posisional tambahan di Windows PowerShell 5.1. Semua New-Object di skrip
# wajib pola tegas -TypeName/-ArgumentList, tanpa pengecualian.
$badNewObjectPatterns = @()
$newObjectTotal = 0
$registryRuleArgumentListCount = 0
$tcpListenerArgumentListCount = 0
Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -Filter '*.ps1' | ForEach-Object {
    $scriptFile = $_
    $parseTokens = $null
    $parseErrors = $null
    $scriptAst = [System.Management.Automation.Language.Parser]::ParseFile($scriptFile.FullName, [ref]$parseTokens, [ref]$parseErrors)
    $commands = $scriptAst.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'New-Object'
    }, $true)
    foreach ($command in $commands) {
        $newObjectTotal++
        $parameterNames = @($command.CommandElements |
            Where-Object { $_ -is [System.Management.Automation.Language.CommandParameterAst] } |
            ForEach-Object { $_.ParameterName })
        if ($parameterNames -notcontains 'TypeName') {
            $badNewObjectPatterns += "$($scriptFile.Name):$($command.Extent.StartLineNumber) tanpa -TypeName: $($command.Extent.Text)"
        }
        foreach ($element in $command.CommandElements) {
            if ($element -is [System.Management.Automation.Language.ParenExpressionAst]) {
                $badNewObjectPatterns += "$($scriptFile.Name):$($command.Extent.StartLineNumber) konstruktor kurung: $($command.Extent.Text)"
            }
        }
        if ($command.Extent.Text -match 'RegistryAccessRule' -and $parameterNames -contains 'ArgumentList') {
            $registryRuleArgumentListCount++
        }
        if ($command.Extent.Text -match 'TcpListener' -and $parameterNames -contains 'ArgumentList') {
            $tcpListenerArgumentListCount++
        }
    }
}
Assert-True ($newObjectTotal -gt 0) 'Audit New-Object menemukan pemakaian di skrip'
Assert-True ($badNewObjectPatterns.Count -eq 0) "Semua New-Object memakai -TypeName/-ArgumentList, tanpa konstruktor kurung multi-argumen$(if ($badNewObjectPatterns.Count -gt 0) { ': ' + ($badNewObjectPatterns -join ' | ') })"
Assert-Equal 3 $registryRuleArgumentListCount 'Tiga RegistryAccessRule dibuat dengan -ArgumentList'
Assert-Equal 1 $tcpListenerArgumentListCount 'TcpListener dibuat dengan -ArgumentList'
Assert-True ($allScriptsSource -notmatch 'New-Object\s+[A-Za-z]') 'Tidak ada New-Object type posisional di skrip'

# Tes helper Node Ensure-Units (parameterisasi, idempotensi, rollback).
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
    $nodeOutput = & $nodeCommand.Source (Join-Path $root 'tests\Test-EnsureUnits.js') 2>&1
    $nodeCode = $LASTEXITCODE
    foreach ($line in @($nodeOutput)) { Write-Host ([string]$line) }
    Assert-True ($nodeCode -eq 0) 'Tes helper Ensure-Units lulus'
    if ($nodeCode -eq 0) {
        $summaryLine = @($nodeOutput | Where-Object { [string]$_ -match '^Hasil tes Ensure-Units: (\d+) lulus' } | Select-Object -Last 1)
        if ($summaryLine -match '(\d+) lulus') {
            # Kurangi satu Assert pembungkus di atas, tambahkan jumlah tes JS asli.
            $script:Passed += ([int]$Matches[1] - 1)
        }
    }
} else {
    Assert-True $false 'Node.js tersedia untuk tes helper Ensure-Units'
}

Write-Host ''
Write-Host "Hasil: $script:Passed lulus, $script:Failed gagal."
if ($script:Failed -gt 0) { exit 1 }
exit 0
