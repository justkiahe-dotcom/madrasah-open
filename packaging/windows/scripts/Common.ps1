# Fungsi bersama Madrasah Open untuk Windows.
# Kompatibel dengan Windows PowerShell 5.1.

$script:MoAppVersion = '1.2.1'
$script:MoAppServiceName = 'MadrasahOpen'
$script:MoDbServiceName = 'MadrasahOpenDatabase'
$script:MoFirewallRuleName = 'Madrasah Open (LAN)'
$script:MoLogFile = $null

function Get-MoWindowsSystemPath {
    param([string]$RelativePath = '')
    $systemRoot = $env:SystemRoot
    if (-not $systemRoot) { $systemRoot = 'C:\Windows' }
    # Installer NSIS adalah proses 32-bit. Dari proses 32-bit di Windows
    # 64-bit, System32 dialihkan WOW64 ke SysWOW64; Sysnative adalah alias
    # resmi untuk menjangkau System32 64-bit asli. Di proses 64-bit alias
    # itu tidak ada, jadi pakai System32 biasa.
    $folder = if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
        Join-Path $systemRoot 'Sysnative'
    } else {
        Join-Path $systemRoot 'System32'
    }
    if ($RelativePath) { return Join-Path $folder $RelativePath }
    return $folder
}

function Get-MoPowerShellExePath {
    return Get-MoWindowsSystemPath -RelativePath 'WindowsPowerShell\v1.0\powershell.exe'
}

function Invoke-MoEnsure64BitProcess {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [string[]]$Arguments = @()
    )
    if ([Environment]::Is64BitProcess -or -not [Environment]::Is64BitOperatingSystem) { return }
    if ($env:MADRASAH_OPEN_64BIT_RELAUNCHED -eq '1') {
        throw 'Skrip Madrasah Open tetap berjalan sebagai proses 32-bit sesudah relaunch 64-bit. Pemasangan dihentikan agar registry dan layanan tidak diatur dari view yang salah.'
    }
    $powerShellExe = Get-MoPowerShellExePath
    if (-not (Test-Path -LiteralPath $powerShellExe)) {
        throw "PowerShell 64-bit tidak ditemukan di $powerShellExe. Pemasangan dihentikan."
    }
    # Token/elevasi yang sama diwarisi proses anak; konsol yang sama dipakai
    # agar prompt setup tetap interaktif. Guard env mencegah loop relaunch.
    $env:MADRASAH_OPEN_64BIT_RELAUNCHED = '1'
    & $powerShellExe -NoProfile -ExecutionPolicy Bypass -File $ScriptPath @Arguments
    exit $LASTEXITCODE
}


function Get-MoInstallRoot {
    if ($env:MADRASAH_OPEN_INSTALL_ROOT) { return $env:MADRASAH_OPEN_INSTALL_ROOT }
    return (Split-Path -Parent $PSScriptRoot)
}

function Get-MoDataRoot {
    if ($env:MADRASAH_OPEN_DATA_ROOT) { return $env:MADRASAH_OPEN_DATA_ROOT }
    $programData = $env:ProgramData
    if (-not $programData) { $programData = 'C:\ProgramData' }
    return (Join-Path $programData 'Madrasah Open')
}

function Get-MoPaths {
    $install = Get-MoInstallRoot
    $dataRoot = Get-MoDataRoot
    return [pscustomobject]@{
        InstallRoot = $install
        DataRoot = $dataRoot
        AppRoot = Join-Path $install 'app'
        NodeExe = Join-Path $install 'runtime\node\node.exe'
        PostgresRoot = Join-Path $install 'runtime\postgres'
        PostgresBin = Join-Path $install 'runtime\postgres\bin'
        NssmExe = Join-Path $install 'runtime\nssm.exe'
        ScriptsRoot = Join-Path $install 'scripts'
        ConfigDir = Join-Path $dataRoot 'config'
        ConfigFile = Join-Path $dataRoot 'config\madrasah-open.json'
        StateFile = Join-Path $dataRoot 'config\status-setup.json'
        PublicInfoFile = Join-Path $dataRoot 'alamat-lan.txt'
        DbDir = Join-Path $dataRoot 'database'
        DataDir = Join-Path $dataRoot 'data'
        LogDir = Join-Path $dataRoot 'logs'
        BackupDir = Join-Path $dataRoot 'backup'
        TempDir = Join-Path $dataRoot 'temp'
    }
}

function Initialize-MoLog {
    param([Parameter(Mandatory = $true)][string]$Name)
    $paths = Get-MoPaths
    if (-not (Test-Path -LiteralPath $paths.LogDir)) {
        New-Item -ItemType Directory -Path $paths.LogDir -Force | Out-Null
    }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $script:MoLogFile = Join-Path $paths.LogDir ("{0}-{1}.log" -f $Name, $stamp)
    New-Item -ItemType File -Path $script:MoLogFile -Force | Out-Null
    return $script:MoLogFile
}

function Write-MoLog {
    param(
        # Output program eksternal dan isi berkas log sah mengandung baris
        # kosong. Parameter ini tidak boleh menolaknya: di r3, satu baris
        # kosong dari initdb.log menggagalkan setup yang sebenarnya sukses.
        [Parameter(Mandatory = $true)][AllowEmptyString()][AllowNull()][string]$Message,
        [ValidateSet('INFO', 'OK', 'PERINGATAN', 'ERROR')][string]$Level = 'INFO',
        [switch]$NoConsole
    )
    if ($null -eq $Message) { $Message = '' }
    $line = '[{0}] [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    if ($script:MoLogFile) {
        Add-Content -LiteralPath $script:MoLogFile -Value $line -Encoding UTF8
    }
    if (-not $NoConsole) {
        if ($Level -eq 'ERROR') { Write-Host $line -ForegroundColor Red }
        elseif ($Level -eq 'PERINGATAN') { Write-Host $line -ForegroundColor Yellow }
        elseif ($Level -eq 'OK') { Write-Host $line -ForegroundColor Green }
        else { Write-Host $line }
    }
}

function Write-MoLogLines {
    param(
        [AllowNull()][object[]]$Lines = @(),
        [ValidateSet('INFO', 'OK', 'PERINGATAN', 'ERROR')][string]$Level = 'INFO',
        [switch]$NoConsole
    )
    if ($null -eq $Lines) { return }
    foreach ($item in @($Lines)) {
        if ($null -eq $item) {
            Write-MoLog '' -Level $Level -NoConsole:$NoConsole
        } elseif ($item -is [System.Management.Automation.ErrorRecord]) {
            # Di Windows PowerShell 5.1, stderr program native yang ditangkap
            # dengan 2>&1 tiba sebagai ErrorRecord, termasuk baris kosong.
            $text = [string]$item.Exception.Message
            Write-MoLog $text -Level $Level -NoConsole:$NoConsole
        } else {
            Write-MoLog ([string]$item) -Level $Level -NoConsole:$NoConsole
        }
    }
}

function Copy-MoLogFileToMoLog {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [string]$Header = '',
        [string]$Footer = '',
        [ValidateSet('INFO', 'OK', 'PERINGATAN', 'ERROR')][string]$Level = 'INFO'
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        Write-MoLog "Log tidak ditemukan: $Path" -Level PERINGATAN
        return $false
    }
    if ($Header) { Write-MoLog $Header -Level $Level }
    try {
        $lines = @(Get-Content -LiteralPath $Path -ErrorAction Stop)
    } catch {
        Write-MoLog "Log $Path tidak bisa dibaca: $($_.Exception.Message)" -Level PERINGATAN
        if ($Footer) { Write-MoLog $Footer -Level $Level }
        return $false
    }
    Write-MoLogLines -Lines $lines -Level $Level
    if ($Footer) { Write-MoLog $Footer -Level $Level }
    return $true
}

function Write-MoLogTail {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [int]$LineCount = 30
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        Write-MoLog "Log tidak ditemukan: $Path" -Level PERINGATAN
        return
    }
    Write-MoLog "--- $LineCount baris terakhir $Path ---"
    try {
        $lines = @(Get-Content -LiteralPath $Path -Tail $LineCount -ErrorAction Stop)
        Write-MoLogLines -Lines $lines
    } catch {
        Write-MoLog "Log $Path tidak bisa dibaca: $($_.Exception.Message)" -Level PERINGATAN
    }
    Write-MoLog "--- akhir $Path ---"
}

function Test-MoAdministrator {
    try {
        $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object -TypeName System.Security.Principal.WindowsPrincipal -ArgumentList @($identity)
        return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Assert-MoAdministrator {
    param([string]$Action = 'Tindakan ini')
    if (-not (Test-MoAdministrator)) {
        throw "$Action harus dijalankan sebagai Administrator. Klik kanan pintasannya, lalu pilih 'Run as administrator'."
    }
}

function New-MoRandomHex {
    param([int]$ByteCount = 32)
    if ($ByteCount -lt 16) { throw 'Jumlah byte acak minimal 16.' }
    $bytes = New-Object -TypeName 'byte[]' -ArgumentList @($ByteCount)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}

function Test-MoUnitLevel {
    param([AllowEmptyString()][string]$Value)
    return @('MI', 'MTs', 'MA') -contains $Value
}

function Get-MoUnitLevelOrder {
    return @('MI', 'MTs', 'MA')
}

function Get-MoDefaultUnitCode {
    param([Parameter(Mandatory = $true)][string]$Level)
    switch ($Level) {
        'MI' { return 'MI' }
        'MTs' { return 'MTS' }
        'MA' { return 'MA' }
        default { throw "Jenjang tidak dikenal: $Level" }
    }
}

function ConvertFrom-MoUnitLevelSelection {
    param([AllowEmptyString()][string]$Value)

    $text = ([string]$Value).Trim()
    if (-not $text) {
        throw 'Pilihan jenjang kosong. Ketik 1, 2, 3, 1,2,3, atau semua.'
    }
    if ($text -match '^(?i:semua)$') {
        return (Get-MoUnitLevelOrder)
    }

    # Terima pemisah yang wajar diketik operator: koma, titik koma, garis
    # miring, tanda tambah, dan spasi. Contoh: 1,2,3 / 1 2 3 / MI,MTs,MA.
    $normalized = $text -replace '[,;/+]+', ' '
    $tokens = @($normalized -split '\s+' | Where-Object { $_ -ne '' })
    if ($tokens.Count -eq 0) {
        throw 'Pilihan jenjang kosong. Ketik 1, 2, 3, 1,2,3, atau semua.'
    }

    # Bentuk rapat seperti 123, 321, atau 111 juga diterima.
    if ($tokens.Count -eq 1 -and $tokens[0] -match '^[123]+$' -and $tokens[0].Length -gt 1) {
        $tokens = @($tokens[0].ToCharArray() | ForEach-Object { [string]$_ })
    }

    $selected = @{}
    foreach ($token in $tokens) {
        $level = $null
        switch -Regex ($token) {
            '^1$' { $level = 'MI'; break }
            '^2$' { $level = 'MTs'; break }
            '^3$' { $level = 'MA'; break }
            '^(?i:MI)$' { $level = 'MI'; break }
            '^(?i:MTS)$' { $level = 'MTs'; break }
            '^(?i:MA)$' { $level = 'MA'; break }
            default {
                throw "Pilihan jenjang '$token' tidak valid. Ketik 1, 2, 3, 1,2,3, MI,MTs,MA, atau semua."
            }
        }
        $selected[$level] = $true
    }

    $result = @()
    foreach ($level in (Get-MoUnitLevelOrder)) {
        if ($selected.ContainsKey($level)) { $result += $level }
    }
    if ($result.Count -eq 0) {
        throw 'Pilihan jenjang kosong. Ketik 1, 2, 3, 1,2,3, atau semua.'
    }
    return $result
}

function Test-MoUnitCode {
    param([AllowEmptyString()][string]$Value)
    return ($Value -match '^[A-Z0-9-]{2,20}$')
}

function ConvertTo-MoSetupUnits {
    param(
        [Parameter(Mandatory = $true)][object[]]$Units,
        [object[]]$ExistingUnits = @()
    )

    $byLevel = @{}
    $codes = @{}
    foreach ($existing in @($ExistingUnits)) {
        if ($null -eq $existing) { continue }
        $existingCode = ([string]$existing.code).Trim().ToUpperInvariant()
        if ($existingCode) { $codes[$existingCode] = [string]$existing.level }
    }

    foreach ($unit in @($Units)) {
        if ($null -eq $unit) { throw 'Data unit kosong.' }
        $level = [string]$unit.level
        if (-not $level) { $level = [string]$unit.Level }
        if (-not (Test-MoUnitLevel $level)) {
            throw "Jenjang unit '$level' tidak valid. Jenjang harus MI, MTs, atau MA."
        }
        if ($byLevel.ContainsKey($level)) {
            throw "Jenjang $level dipilih lebih dari satu kali."
        }

        $name = [string]$unit.name
        if (-not $name) { $name = [string]$unit.Name }
        $name = $name.Trim()
        if (-not $name) { throw "Nama madrasah/unit $level wajib diisi." }
        if ($name.Length -gt 200) { throw "Nama madrasah/unit $level terlalu panjang. Maksimal 200 karakter." }

        $code = [string]$unit.code
        if (-not $code) { $code = [string]$unit.Code }
        $code = $code.Trim().ToUpperInvariant()
        if (-not (Test-MoUnitCode $code)) {
            throw "Kode unit $level harus 2-20 karakter huruf, angka, atau strip."
        }
        if ($codes.ContainsKey($code)) {
            throw "Kode unit '$code' sudah dipakai unit $($codes[$code]). Pakai kode lain untuk $level."
        }
        $codes[$code] = $level
        $byLevel[$level] = [pscustomobject]@{
            level = $level
            name = $name
            code = $code
        }
    }

    if ($byLevel.Count -eq 0) { throw 'Minimal satu unit madrasah harus dipilih.' }
    $result = @()
    foreach ($level in (Get-MoUnitLevelOrder)) {
        if ($byLevel.ContainsKey($level)) { $result += $byLevel[$level] }
    }
    return $result
}

function Get-MoSetupUnitsFromState {
    param($State)
    if ($null -eq $State) { return @() }
    if ($State.units -and @($State.units).Count -gt 0) {
        return @(ConvertTo-MoSetupUnits -Units @($State.units))
    }
    if ($State.unitLevel -and $State.unitName -and $State.unitCode) {
        return @(ConvertTo-MoSetupUnits -Units @([pscustomobject]@{
            level = [string]$State.unitLevel
            name = [string]$State.unitName
            code = [string]$State.unitCode
        }))
    }
    return @()
}

function Get-MoMissingUnitLevels {
    param([object[]]$ExistingUnits = @())
    $existingLevels = @{}
    foreach ($unit in @($ExistingUnits)) {
        if ($unit -and $unit.level) { $existingLevels[[string]$unit.level] = $true }
    }
    $missing = @()
    foreach ($level in (Get-MoUnitLevelOrder)) {
        if (-not $existingLevels.ContainsKey($level)) { $missing += $level }
    }
    return $missing
}

function ConvertTo-MoSetupState {
    param(
        [Parameter(Mandatory = $true)][bool]$SetupComplete,
        [string]$Phase,
        $SetupInput = $null,
        $OldState = $null,
        [string]$LastError = ''
    )

    $units = @()
    if ($SetupInput -and $SetupInput.Units -and @($SetupInput.Units).Count -gt 0) {
        $units = @(ConvertTo-MoSetupUnits -Units @($SetupInput.Units))
    } elseif ($SetupInput -and $SetupInput.UnitLevel) {
        $units = @(ConvertTo-MoSetupUnits -Units @([pscustomobject]@{
            level = [string]$SetupInput.UnitLevel
            name = [string]$SetupInput.UnitName
            code = [string]$SetupInput.UnitCode
        }))
    } elseif ($OldState) {
        $units = @(Get-MoSetupUnitsFromState -State $OldState)
    }

    $first = if ($units.Count -gt 0) { $units[0] } else { $null }
    # Kata sandi admin sengaja tidak pernah masuk state. State hanya untuk
    # melanjutkan setup yang terputus dan mengingat unit yang dipilih.
    return [ordered]@{
        schemaVersion = 2
        appVersion = $script:MoAppVersion
        setupComplete = $SetupComplete
        phase = $Phase
        institutionName = if ($SetupInput -and $SetupInput.InstitutionName) { $SetupInput.InstitutionName } elseif ($OldState) { $OldState.institutionName } else { $null }
        units = @($units | ForEach-Object {
            [ordered]@{ level = $_.level; name = $_.name; code = $_.code }
        })
        unitLevel = if ($first) { $first.level } else { $null }
        unitName = if ($first) { $first.name } else { $null }
        unitCode = if ($first) { $first.code } else { $null }
        adminUsername = if ($SetupInput -and $SetupInput.AdminUsername) { $SetupInput.AdminUsername } elseif ($OldState) { $OldState.adminUsername } else { $null }
        adminName = if ($SetupInput -and $SetupInput.AdminName) { $SetupInput.AdminName } elseif ($OldState) { $OldState.adminName } else { $null }
        updatedAt = (Get-Date).ToString('o')
        lastError = $LastError
    }
}

function Get-MoSetupInputDefaultsFromState {
    param($State)
    if ($null -eq $State) { return $null }
    $institution = ([string]$State.institutionName).Trim()
    $adminUsername = ([string]$State.adminUsername).Trim()
    $adminName = ([string]$State.adminName).Trim()
    $units = @()
    try {
        $units = @(Get-MoSetupUnitsFromState -State $State)
    } catch {
        # State rusak/sebagian tidak boleh menggagalkan resume; operator
        # cukup mengisi ulang bagian yang tidak terbaca.
        $units = @()
    }
    if (-not $institution -and $units.Count -eq 0 -and -not $adminUsername -and -not $adminName) {
        return $null
    }
    return [pscustomobject]@{
        InstitutionName = $institution
        Units = $units
        AdminUsername = $adminUsername
        AdminName = $adminName
        # Cukup lengkap untuk ditawarkan sebagai isian tersimpan: operator
        # tinggal mengonfirmasi, mengisi nama admin bila belum tersimpan,
        # lalu kata sandi admin (yang memang tidak pernah disimpan).
        IsCompleteExceptPassword = [bool]($institution -and $units.Count -gt 0 -and $adminUsername)
    }
}

function Test-MoPostgresClusterComplete {
    param([Parameter(Mandatory = $true)][string]$DbDir)
    if (-not (Test-Path -LiteralPath $DbDir)) { return $false }
    foreach ($relative in @('PG_VERSION', 'postgresql.conf', 'pg_hba.conf', 'global\pg_control')) {
        if (-not (Test-Path -LiteralPath (Join-Path $DbDir $relative))) {
            return $false
        }
    }
    return $true
}

function ConvertTo-MoPostgresManagedConfigText {
    param(
        [AllowEmptyString()][AllowNull()][string]$Text,
        [Parameter(Mandatory = $true)][int]$Port
    )
    $block = @"
# Madrasah Open managed settings - BEGIN
listen_addresses = '127.0.0.1'
port = $Port
max_connections = 100
shared_buffers = '128MB'
timezone = 'Asia/Jakarta'
log_timezone = 'Asia/Jakarta'
password_encryption = 'scram-sha-256'
# Madrasah Open managed settings - END
"@ + "`r`n"
    $current = [string]$Text
    # Blok lama r3 tidak punya penanda END; kenali dan ganti juga agar
    # resume/update tidak menumpuk pengaturan atau mempertahankan port basi.
    $pattern = '(?ms)^# Madrasah Open managed settings(?: - BEGIN)?\r?\n.*?^password_encryption = ''scram-sha-256''\r?\n(?:# Madrasah Open managed settings - END(?:\r?\n|$))?'
    if ($current -match $pattern) {
        return [regex]::Replace($current, $pattern, ($block -replace '\$', '$$$$'), 1)
    }
    if ($current -and -not $current.EndsWith("`n")) { $current += "`r`n" }
    if ($current) { $current += "`r`n" }
    return $current + $block
}

function Test-MoAdminUsername {
    param([AllowEmptyString()][string]$Value)
    return ($Value -match '^[A-Za-z0-9._-]{3,64}$')
}

function Test-MoAdminPassword {
    param([AllowEmptyString()][string]$Value)
    return ($Value.Length -ge 12 -and $Value.Length -le 200)
}

function ConvertTo-MoDatabaseUrl {
    param(
        [Parameter(Mandatory = $true)][string]$User,
        [Parameter(Mandatory = $true)][string]$Password,
        [Parameter(Mandatory = $true)][int]$Port,
        [Parameter(Mandatory = $true)][string]$Database
    )
    $escapedUser = [Uri]::EscapeDataString($User)
    $escapedPassword = [Uri]::EscapeDataString($Password)
    $escapedDatabase = [Uri]::EscapeDataString($Database)
    return "postgres://${escapedUser}:${escapedPassword}@127.0.0.1:${Port}/${escapedDatabase}"
}

function ConvertTo-MoQuotedArgument {
    param([AllowEmptyString()][string]$Value)
    if ($Value -eq '') { return '""' }
    if ($Value -notmatch '[\s"]') { return $Value }
    $escaped = $Value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

function Select-MoLanAddress {
    param([object[]]$Candidates)
    $usable = @()
    foreach ($candidate in @($Candidates)) {
        if ($null -eq $candidate) { continue }
        $ip = [string]$candidate.IPAddress
        if (-not $ip) { continue }
        if ($ip -like '127.*' -or $ip -like '169.254.*' -or $ip -eq '0.0.0.0') { continue }
        if ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { continue }
        $score = 0
        if ($ip -like '192.168.*') { $score += 40 }
        elseif ($ip -like '10.*') { $score += 30 }
        elseif ($ip -match '^172\.(1[6-9]|2\d|3[0-1])\.') { $score += 20 }
        $alias = [string]$candidate.InterfaceAlias
        if ($alias -match 'Wi-?Fi|WLAN|Ethernet') { $score += 10 }
        if ($alias -match 'Virtual|VMware|VirtualBox|Hyper-V|Loopback|Tailscale|VPN') { $score -= 50 }
        if ($candidate.PrefixOrigin -eq 'Dhcp') { $score += 2 }
        $usable += [pscustomobject]@{ IPAddress = $ip; InterfaceAlias = $alias; Score = $score }
    }
    if ($usable.Count -eq 0) { return $null }
    return ($usable | Sort-Object Score -Descending | Select-Object -First 1).IPAddress
}

function Get-MoLanAddress {
    try {
        $candidates = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object { $_.AddressState -eq 'Preferred' } |
            Select-Object IPAddress, InterfaceAlias, PrefixOrigin
        return Select-MoLanAddress -Candidates @($candidates)
    } catch {
        return $null
    }
}

function Read-MoJsonFile {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $text = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
    if (-not $text -or -not $text.Trim()) { return $null }
    return ($text | ConvertFrom-Json)
}

function Save-MoJsonFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)]$Value
    )
    $folder = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $folder)) {
        New-Item -ItemType Directory -Path $folder -Force | Out-Null
    }
    $temp = "$Path.tmp-$PID"
    $json = $Value | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText($temp, $json + "`r`n", (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    Move-Item -LiteralPath $temp -Destination $Path -Force
}

function Invoke-MoNative {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [Parameter(Mandatory = $true)][string]$ErrorMessage,
        [switch]$AllowFailure,
        [switch]$HideArguments
    )
    if (-not (Test-Path -LiteralPath $FilePath)) {
        throw "Berkas program tidak ditemukan: $FilePath"
    }
    foreach ($argument in @($Arguments)) {
        if ($null -eq $argument -or [string]$argument -eq '') {
            # Windows PowerShell 5.1 membuang argumen string kosong untuk
            # program native, sehingga argumen berikutnya bergeser diam-diam.
            throw "Argumen kosong tidak boleh diteruskan ke program $FilePath."
        }
    }
    if ($HideArguments) {
        Write-MoLog "Menjalankan: $FilePath (argumen disembunyikan)"
    } else {
        Write-MoLog "Menjalankan: $FilePath $($Arguments -join ' ')"
    }
    $oldPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $output = & $FilePath @Arguments 2>&1
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $oldPreference
    }
    Write-MoLogLines -Lines @($output)
    if ($exitCode -ne 0 -and -not $AllowFailure) {
        throw "$ErrorMessage (kode keluar $exitCode)."
    }
    return $exitCode
}

function Get-MoService {
    param([Parameter(Mandatory = $true)][string]$Name)
    return Get-Service -Name $Name -ErrorAction SilentlyContinue
}

function Wait-MoServiceStatus {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][ValidateSet('Running', 'Stopped')][string]$Status,
        [int]$TimeoutSeconds = 60
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $service = Get-MoService -Name $Name
        if ($null -eq $service) { return $false }
        if ($service.Status.ToString() -eq $Status) { return $true }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    return $false
}

function Stop-MoServiceIfExists {
    param([Parameter(Mandatory = $true)][string]$Name, [int]$TimeoutSeconds = 60)
    $service = Get-MoService -Name $Name
    if ($null -eq $service) { return }
    if ($service.Status.ToString() -ne 'Stopped') {
        Write-MoLog "Menghentikan layanan $Name..."
        Stop-Service -Name $Name -Force -ErrorAction Stop
        if (-not (Wait-MoServiceStatus -Name $Name -Status Stopped -TimeoutSeconds $TimeoutSeconds)) {
            throw "Layanan $Name tidak berhenti dalam $TimeoutSeconds detik. Tutup aplikasi yang sedang memakai Madrasah Open, lalu coba lagi."
        }
    }
}

function Start-MoServiceChecked {
    param([Parameter(Mandatory = $true)][string]$Name, [int]$TimeoutSeconds = 90)
    $service = Get-MoService -Name $Name
    if ($null -eq $service) { throw "Layanan $Name tidak ditemukan." }
    try {
        if ($service.Status.ToString() -ne 'Running') {
            Write-MoLog "Memulai layanan $Name..."
            Start-Service -Name $Name -ErrorAction Stop
        }
    } catch {
        $paths = Get-MoPaths
        $current = Get-MoService -Name $Name
        $status = if ($current) { $current.Status.ToString() } else { 'tidak ditemukan' }
        Write-MoLog "Layanan $Name gagal dimulai (status: $status): $($_.Exception.Message)" -Level ERROR
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'database-error.log')
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'aplikasi-error.log')
        throw
    }
    if (-not (Wait-MoServiceStatus -Name $Name -Status Running -TimeoutSeconds $TimeoutSeconds)) {
        $paths = Get-MoPaths
        $current = Get-MoService -Name $Name
        $status = if ($current) { $current.Status.ToString() } else { 'tidak ditemukan' }
        Write-MoLog "Layanan $Name tidak mencapai Running dalam $TimeoutSeconds detik (status: $status)." -Level ERROR
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'database-error.log')
        Write-MoLogTail -Path (Join-Path $paths.LogDir 'aplikasi-error.log')
        throw "Layanan $Name gagal berjalan dalam $TimeoutSeconds detik (status: $status). Lihat log di $($paths.LogDir) lewat pintasan Lihat Log Madrasah Open."
    }
}

function Test-MoPortInUse {
    param([Parameter(Mandatory = $true)][int]$Port)
    try {
        $connections = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop
        return @($connections).Count -gt 0
    } catch {
        # Cadangan untuk Windows yang cmdlet NetTCPIP-nya bermasalah.
        $listener = $null
        try {
            $listener = New-Object -TypeName System.Net.Sockets.TcpListener -ArgumentList @([System.Net.IPAddress]::Any, $Port)
            $listener.Start()
            return $false
        } catch {
            return $true
        } finally {
            if ($listener) { $listener.Stop() }
        }
    }
}

function Assert-MoPortFree {
    param([Parameter(Mandatory = $true)][int]$Port, [Parameter(Mandatory = $true)][string]$Label)
    if (Test-MoPortInUse -Port $Port) {
        throw "Port $Port untuk $Label sedang dipakai program lain. Tutup program itu atau minta bantuan teknisi, lalu jalankan pemasangan lagi. Data Madrasah Open tidak diubah."
    }
}

function Wait-MoHealth {
    param(
        [int]$Port = 3000,
        [int]$TimeoutSeconds = 90
    )
    $url = "http://127.0.0.1:$Port/health"
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $lastError = ''
    do {
        try {
            $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) {
                Write-MoLog "Pemeriksaan kesehatan lulus: $url" -Level OK
                return $true
            }
            $lastError = "HTTP $($response.StatusCode)"
        } catch {
            $lastError = $_.Exception.Message
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    Write-MoLog "Pemeriksaan kesehatan gagal di $url. Kesalahan terakhir: $lastError" -Level ERROR
    return $false
}

function Set-MoDirectoryAcl {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string[]]$Grants,
        [switch]$RemoveInheritance
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
    $args = @($Path)
    if ($RemoveInheritance) { $args += '/inheritance:r' }
    foreach ($grant in $Grants) { $args += @('/grant:r', $grant) }
    $args += @('/C', '/Q')
    Invoke-MoNative -FilePath (Get-MoWindowsSystemPath -RelativePath 'icacls.exe') -Arguments $args `
        -ErrorMessage "Gagal mengatur izin folder $Path" | Out-Null
}

function Set-MoFileAcl {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string[]]$Grants
    )
    $args = @($Path, '/inheritance:r')
    foreach ($grant in $Grants) { $args += @('/grant:r', $grant) }
    $args += @('/C', '/Q')
    Invoke-MoNative -FilePath (Get-MoWindowsSystemPath -RelativePath 'icacls.exe') -Arguments $args `
        -ErrorMessage "Gagal mengatur izin berkas $Path" | Out-Null
}

function Protect-MoDataFolders {
    $paths = Get-MoPaths
    foreach ($folder in @($paths.DataRoot, $paths.ConfigDir, $paths.DbDir, $paths.DataDir, $paths.LogDir, $paths.BackupDir, $paths.TempDir)) {
        if (-not (Test-Path -LiteralPath $folder)) {
            New-Item -ItemType Directory -Path $folder -Force | Out-Null
        }
    }
    # Folder akar boleh dibaca pengguna lokal hanya untuk alamat-lan.txt.
    Set-MoDirectoryAcl -Path $paths.DataRoot -RemoveInheritance -Grants @(
        'NT AUTHORITY\SYSTEM:(OI)(CI)F',
        'BUILTIN\Administrators:(OI)(CI)F',
        'NT AUTHORITY\NetworkService:(OI)(CI)M',
        'BUILTIN\Users:(OI)(CI)RX'
    )
    foreach ($folder in @($paths.ConfigDir, $paths.DbDir, $paths.DataDir, $paths.LogDir, $paths.BackupDir, $paths.TempDir)) {
        Set-MoDirectoryAcl -Path $folder -RemoveInheritance -Grants @(
            'NT AUTHORITY\SYSTEM:(OI)(CI)F',
            'BUILTIN\Administrators:(OI)(CI)F',
            'NT AUTHORITY\NetworkService:(OI)(CI)M'
        )
    }
    if (Test-Path -LiteralPath $paths.ConfigFile) {
        Set-MoFileAcl -Path $paths.ConfigFile -Grants @(
            'NT AUTHORITY\SYSTEM:F',
            'BUILTIN\Administrators:F',
            'NT AUTHORITY\NetworkService:R'
        )
    }
    if (Test-Path -LiteralPath $paths.PublicInfoFile) {
        Set-MoFileAcl -Path $paths.PublicInfoFile -Grants @(
            'NT AUTHORITY\SYSTEM:F',
            'BUILTIN\Administrators:F',
            'NT AUTHORITY\NetworkService:R',
            'BUILTIN\Users:R'
        )
    }
}

function Get-MoFirewallRules {
    try {
        return @(Get-NetFirewallRule -DisplayName $script:MoFirewallRuleName -ErrorAction Stop)
    } catch {
        # Aturan belum ada adalah keadaan normal install pertama. Error lain
        # (layanan firewall mati, akses ditolak) tidak boleh tertelan.
        if ($_.Exception.Message -match 'No MSFT_NetFirewallRule|objects found|tidak ditemukan|tidak ada.*aturan') {
            return @()
        }
        throw
    }
}

function Set-MoFirewallRule {
    param([int]$Port = 3000)
    try {
        foreach ($rule in @(Get-MoFirewallRules)) {
            Remove-NetFirewallRule -Name $rule.Name -ErrorAction Stop
        }
        New-NetFirewallRule -DisplayName $script:MoFirewallRuleName `
            -Description 'Mengizinkan guru dan siswa di jaringan lokal madrasah membuka Madrasah Open.' `
            -Direction Inbound -Action Allow -Enabled True -Profile Private `
            -Protocol TCP -LocalPort $Port -ErrorAction Stop | Out-Null
    } catch {
        throw "Aturan firewall Madrasah Open gagal dibuat untuk TCP $Port profil Private: $($_.Exception.Message). Periksa layanan Windows Defender Firewall, lalu jalankan Perbaiki Madrasah Open."
    }
    Write-MoLog "Aturan firewall dibuat untuk TCP $Port profil Private saja." -Level OK
}

function Remove-MoFirewallRule {
    try {
        foreach ($rule in @(Get-MoFirewallRules)) {
            Remove-NetFirewallRule -Name $rule.Name -ErrorAction Stop
        }
    } catch {
        throw "Aturan firewall Madrasah Open gagal dihapus: $($_.Exception.Message)"
    }
}

function Get-MoServiceRegistryKeyPath {
    param([Parameter(Mandatory = $true)][string]$ServiceName)
    return "SYSTEM\CurrentControlSet\Services\$ServiceName"
}

function Open-MoServiceRegistryKey {
    param(
        [Parameter(Mandatory = $true)][string]$ServiceName,
        [System.Security.AccessControl.RegistryRights]$Rights = [System.Security.AccessControl.RegistryRights]::ReadKey
    )
    # View Registry64 eksplisit: NSSM 64-bit mendaftarkan layanan di view
    # 64-bit. Provider registry PowerShell dari proses
    # 32-bit hasil redirect System32->SysWOW64 gagal menemukan key itu di
    # r4 walau NSSM dan sc.exe sukses.
    $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
        [Microsoft.Win32.RegistryHive]::LocalMachine,
        [Microsoft.Win32.RegistryView]::Registry64
    )
    try {
        $permissionCheck = if ($Rights -eq [System.Security.AccessControl.RegistryRights]::ReadKey) {
            [Microsoft.Win32.RegistryKeyPermissionCheck]::Default
        } else {
            [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree
        }
        return $baseKey.OpenSubKey(
            (Get-MoServiceRegistryKeyPath -ServiceName $ServiceName),
            $permissionCheck,
            $Rights
        )
    } finally {
        $baseKey.Close()
    }
}

function Test-MoServiceRegistryKeyExists {
    param([Parameter(Mandatory = $true)][string]$ServiceName)
    $key = $null
    try {
        $key = Open-MoServiceRegistryKey -ServiceName $ServiceName
        return ($null -ne $key)
    } finally {
        if ($null -ne $key) { $key.Close() }
    }
}

function Wait-MoServiceRegistered {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [int]$TimeoutSeconds = 10,
        [scriptblock]$GetServiceProvider = $null,
        [scriptblock]$TestRegistryProvider = $null,
        [scriptblock]$SleepProvider = $null
    )
    if ($null -eq $GetServiceProvider) {
        $GetServiceProvider = { param($ServiceName) Get-MoService -Name $ServiceName }
    }
    if ($null -eq $TestRegistryProvider) {
        $TestRegistryProvider = { param($ServiceName) Test-MoServiceRegistryKeyExists -ServiceName $ServiceName }
    }
    if ($null -eq $SleepProvider) {
        $SleepProvider = { param($Milliseconds) Start-Sleep -Milliseconds $Milliseconds }
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $service = $null
    $keyExists = $false
    do {
        $service = & $GetServiceProvider $Name
        $keyExists = [bool](& $TestRegistryProvider $Name)
        if ($null -ne $service -and $keyExists) {
            Write-MoLog "Layanan $Name terverifikasi terdaftar (status $($service.Status), key registry Registry64 ada)." -Level OK
            return $service
        }
        if ((Get-Date) -lt $deadline) { & $SleepProvider 500 }
    } while ((Get-Date) -lt $deadline)
    $status = if ($null -ne $service) { $service.Status.ToString() } else { 'tidak ditemukan' }
    throw "Layanan $Name belum terverifikasi terdaftar sesudah NSSM install/set (status layanan: $status; key registry Registry64 ada: $keyExists). Environment dan izin registry tidak ditulis agar tidak membuat key yatim. Lihat log setup ini."
}

function ConvertTo-MoServiceEnvironmentLines {
    param([hashtable]$Environment)
    if ($null -eq $Environment -or $Environment.Count -eq 0) { return @() }
    $lines = @()
    foreach ($name in ($Environment.Keys | Sort-Object)) {
        $lines += ("{0}={1}" -f $name, [string]$Environment[$name])
    }
    return $lines
}

function Set-MoServiceEnvironment {
    param(
        [Parameter(Mandatory = $true)][string]$ServiceName,
        [hashtable]$Environment
    )
    $rights = [System.Security.AccessControl.RegistryRights]::ReadKey -bor
        [System.Security.AccessControl.RegistryRights]::WriteKey -bor
        [System.Security.AccessControl.RegistryRights]::CreateSubKey -bor
        [System.Security.AccessControl.RegistryRights]::SetValue
    $serviceKey = $null
    $parametersKey = $null
    try {
        $serviceKey = Open-MoServiceRegistryKey -ServiceName $ServiceName -Rights $rights
        if ($null -eq $serviceKey) {
            throw "Key registry layanan $ServiceName tidak ada di view Registry64, jadi environment layanan tidak ditulis dan key yatim tidak dibuat."
        }
        $parametersKey = $serviceKey.OpenSubKey(
            'Parameters',
            [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree,
            $rights
        )
        if ($null -eq $parametersKey) {
            $parametersKey = $serviceKey.CreateSubKey(
                'Parameters',
                [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree
            )
        }
        $lines = @(ConvertTo-MoServiceEnvironmentLines -Environment $Environment)
        if ($lines.Count -eq 0) {
            if ($null -ne $parametersKey.GetValue('AppEnvironmentExtra', $null)) {
                $parametersKey.DeleteValue('AppEnvironmentExtra', $false)
            }
            return
        }
        $parametersKey.SetValue(
            'AppEnvironmentExtra',
            [string[]]$lines,
            [Microsoft.Win32.RegistryValueKind]::MultiString
        )
    } finally {
        if ($null -ne $parametersKey) { $parametersKey.Close() }
        if ($null -ne $serviceKey) { $serviceKey.Close() }
    }
}

function Protect-MoServiceRegistry {
    param([Parameter(Mandatory = $true)][string]$ServiceName)
    # Environment layanan aplikasi berisi DATABASE_URL dan kunci notifikasi.
    # Kunci registry layanan bawaan Windows bisa dibaca pengguna lokal,
    # jadi batasi hanya SYSTEM, Administrator, dan akun layanan. Akses
    # memakai .NET Registry64, bukan provider registry PowerShell.
    Write-MoLog "Membatasi izin registry layanan $ServiceName (view Registry64)..."
    $rights = [System.Security.AccessControl.RegistryRights]::ReadKey -bor
        [System.Security.AccessControl.RegistryRights]::ReadPermissions -bor
        [System.Security.AccessControl.RegistryRights]::ChangePermissions
    $key = $null
    try {
        $key = Open-MoServiceRegistryKey -ServiceName $ServiceName -Rights $rights
        if ($null -eq $key) {
            throw "Key registry layanan $ServiceName tidak ada di view Registry64, jadi izin registry tidak diubah."
        }
        $acl = $key.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
        $acl.SetAccessRuleProtection($true, $false)
        foreach ($rule in @($acl.Access)) {
            [void]$acl.RemoveAccessRuleSpecific($rule)
        }
        $inheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit
        $propagation = [System.Security.AccessControl.PropagationFlags]::None
        $allow = [System.Security.AccessControl.AccessControlType]::Allow
        # Aturan dibuat satu-satu dengan -TypeName/-ArgumentList. Bentuk
        # Bentuk konstruktor kurung multi-argumen di dalam array terparse
        # sebagai argumen posisional tambahan di Windows PowerShell 5.1 dan
        # menggagalkan setup r6 (ParameterBindingException di baris ini).
        $ruleSystem = New-Object -TypeName System.Security.AccessControl.RegistryAccessRule -ArgumentList @('NT AUTHORITY\SYSTEM', 'FullControl', $inheritance, $propagation, $allow)
        $ruleAdmins = New-Object -TypeName System.Security.AccessControl.RegistryAccessRule -ArgumentList @('BUILTIN\Administrators', 'FullControl', $inheritance, $propagation, $allow)
        $ruleNetwork = New-Object -TypeName System.Security.AccessControl.RegistryAccessRule -ArgumentList @('NT AUTHORITY\NETWORK SERVICE', 'ReadKey', $inheritance, $propagation, $allow)
        $rules = @($ruleSystem, $ruleAdmins, $ruleNetwork)
        foreach ($rule in $rules) { $acl.AddAccessRule($rule) }
        $key.SetAccessControl($acl)
    } finally {
        if ($null -ne $key) { $key.Close() }
    }
}

function Install-MoNssmService {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$DisplayName,
        [Parameter(Mandatory = $true)][string]$Description,
        [Parameter(Mandatory = $true)][string]$Application,
        [string]$Parameters = '',
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [hashtable]$Environment = @{},
        [string]$DependsOn = '',
        [Parameter(Mandatory = $true)][string]$StdoutLog,
        [Parameter(Mandatory = $true)][string]$StderrLog
    )
    $paths = Get-MoPaths
    Write-MoLog "Mendaftarkan/mengatur layanan $Name sebagai NetworkService..."
    $existing = Get-MoService -Name $Name
    if ($null -eq $existing) {
        Invoke-MoNative -FilePath $paths.NssmExe -Arguments @('install', $Name, $Application) `
            -ErrorMessage "Gagal membuat layanan $Name" | Out-Null
    } else {
        Stop-MoServiceIfExists -Name $Name
    }

    $settings = @(
        @('Application', $Application),
        @('AppParameters', $Parameters),
        @('AppDirectory', $WorkingDirectory),
        @('DisplayName', $DisplayName),
        @('Description', $Description),
        @('Start', 'SERVICE_AUTO_START'),
        @('ObjectName', 'NT AUTHORITY\NETWORK SERVICE'),
        @('AppStdout', $StdoutLog),
        @('AppStderr', $StderrLog),
        @('AppRotateFiles', '1'),
        @('AppRotateOnline', '1'),
        @('AppRotateBytes', '10485760'),
        @('AppRestartDelay', '5000'),
        @('AppThrottle', '10000'),
        @('AppStopMethodConsole', '15000'),
        @('AppStopMethodWindow', '5000'),
        @('AppStopMethodThreads', '5000'),
        @('AppNoConsole', '1')
    )
    foreach ($setting in $settings) {
        Invoke-MoNative -FilePath $paths.NssmExe -Arguments @('set', $Name, $setting[0], [string]$setting[1]) `
            -ErrorMessage "Gagal mengatur layanan $Name ($($setting[0]))" | Out-Null
    }
    Invoke-MoNative -FilePath $paths.NssmExe -Arguments @('set', $Name, 'AppExit', 'Default', 'Restart') `
        -ErrorMessage "Gagal mengatur restart layanan $Name" | Out-Null
    if ($DependsOn) {
        Invoke-MoNative -FilePath $paths.NssmExe -Arguments @('set', $Name, 'DependOnService', $DependsOn) `
            -ErrorMessage "Gagal mengatur dependensi layanan $Name" | Out-Null
    }
    [void](Wait-MoServiceRegistered -Name $Name -TimeoutSeconds 10)
    Set-MoServiceEnvironment -ServiceName $Name -Environment $Environment

    # Pemulihan Windows bila NSSM sendiri berhenti tidak normal.
    Invoke-MoNative -FilePath (Get-MoWindowsSystemPath -RelativePath 'sc.exe') `
        -Arguments @('failure', $Name, 'reset=', '86400', 'actions=', 'restart/5000/restart/15000/restart/60000') `
        -ErrorMessage "Gagal mengatur pemulihan layanan $Name" -AllowFailure | Out-Null
    Protect-MoServiceRegistry -ServiceName $Name
}

function Remove-MoNssmService {
    param([Parameter(Mandatory = $true)][string]$Name)
    $paths = Get-MoPaths
    $existing = Get-MoService -Name $Name
    if ($null -eq $existing) { return }
    Stop-MoServiceIfExists -Name $Name
    if (Test-Path -LiteralPath $paths.NssmExe) {
        Invoke-MoNative -FilePath $paths.NssmExe -Arguments @('remove', $Name, 'confirm') `
            -ErrorMessage "Gagal menghapus layanan $Name" | Out-Null
    } else {
        Invoke-MoNative -FilePath (Get-MoWindowsSystemPath -RelativePath 'sc.exe') -Arguments @('delete', $Name) `
            -ErrorMessage "Gagal menghapus layanan $Name" | Out-Null
    }
}

function Update-MoPublicInfo {
    param([int]$Port = 3000)
    $paths = Get-MoPaths
    $lan = Get-MoLanAddress
    $lines = @(
        'Madrasah Open - Alamat Akses',
        '============================',
        '',
        "Di PC server ini: http://127.0.0.1:$Port"
    )
    if ($lan) {
        $lines += "Di HP/PC lain satu WiFi/LAN: http://${lan}:$Port"
    } else {
        $lines += 'Alamat LAN belum ditemukan. Periksa kabel/WiFi PC server, lalu jalankan pintasan "Alamat LAN Madrasah Open".'
    }
    $lines += @(
        '',
        'PC server harus menyala selama Madrasah Open dipakai.',
        'Alamat IP bisa berubah bila router memberi IP baru. Minta teknisi membuat IP statis/reservasi DHCP untuk PC ini.'
    )
    [System.IO.File]::WriteAllText($paths.PublicInfoFile, ($lines -join "`r`n") + "`r`n", (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    return $lan
}

function Get-MoPublicDesktopPath {
    if ($env:PUBLIC) {
        return (Join-Path $env:PUBLIC 'Desktop')
    }
    $commonDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if ($commonDesktop) { return $commonDesktop }
    return (Join-Path (Get-MoDataRoot) 'Desktop')
}

function Protect-MoErrorSummaryText {
    param([AllowEmptyString()][string]$Text)
    $safe = [string]$Text
    $safe = $safe -replace '(?i)(postgres(?:ql)?://[^:\s/@]+:)[^@\s]+(@)', '$1***$2'
    $safe = $safe -replace '(?i)\b(DATABASE_URL|PGPASSWORD|SETUP_ADMIN_PASSWORD|dbPassword|postgresPassword|notificationSecret)\s*[:=]\s*\S+', '$1=***'
    $safe = $safe -replace '(?i)\b(password|kata sandi)\s*[:=]\s*\S+', '$1=***'
    $safe = $safe -replace '\b[0-9a-fA-F]{64}\b', '***'
    return $safe
}

function Save-MoSetupErrorSummary {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][AllowNull()][string]$Phase,
        [Parameter(Mandatory = $true)][AllowEmptyString()][AllowNull()][string]$Message,
        [string]$LogFile = ''
    )
    if (-not $Phase) { $Phase = '(tahap tidak tercatat)' }
    if (-not $Message) { $Message = '(pesan error kosong)' }
    $paths = Get-MoPaths
    $desktop = Get-MoPublicDesktopPath
    if (-not (Test-Path -LiteralPath $desktop)) {
        New-Item -ItemType Directory -Path $desktop -Force | Out-Null
    }
    $summaryPath = Join-Path $desktop 'Madrasah Open - Error Setup.txt'
    $lines = @(
        'Madrasah Open - Ringkasan Error Setup',
        '=====================================',
        '',
        "Waktu : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
        "Tahap : $(Protect-MoErrorSummaryText $Phase)",
        "Error : $(Protect-MoErrorSummaryText $Message)",
        '',
        "Log setup lengkap: $LogFile",
        "Folder log      : $($paths.LogDir)",
        '',
        'Cara membuka log tanpa mencari folder tersembunyi:',
        'Start Menu > Madrasah Open > Lihat Log Madrasah Open',
        '',
        'Data madrasah yang sudah ada tidak dihapus oleh kegagalan ini.',
        'Kirim foto/isi berkas ringkasan ini ke teknisi bila perlu.',
        'Ringkasan ini tidak berisi kata sandi database atau kata sandi admin.'
    )
    [System.IO.File]::WriteAllText($summaryPath, ($lines -join "`r`n") + "`r`n", (New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)))
    try {
        Set-MoFileAcl -Path $summaryPath -Grants @(
            'NT AUTHORITY\SYSTEM:F',
            'BUILTIN\Administrators:F',
            'BUILTIN\Users:R'
        )
    } catch {
        # Desktop publik pada sebagian Windows tidak mengizinkan ACL khusus;
        # berkas ringkasannya sendiri sudah tanpa rahasia.
    }
    return $summaryPath
}

function Remove-MoSetupErrorSummary {
    $summaryPath = Join-Path (Get-MoPublicDesktopPath) 'Madrasah Open - Error Setup.txt'
    Remove-Item -LiteralPath $summaryPath -Force -ErrorAction SilentlyContinue
}

function Show-MoFailureHelp {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][AllowNull()][string]$Message,
        [string]$Phase = '',
        [string]$SummaryPath = ''
    )
    if (-not $Message) { $Message = '(pesan error kosong)' }
    $paths = Get-MoPaths
    Write-Host ''
    Write-Host 'PEMASANGAN BELUM BERHASIL' -ForegroundColor Red
    if ($Phase) { Write-Host "Tahap yang gagal: $Phase" -ForegroundColor Red }
    Write-Host "Error persisnya: $Message" -ForegroundColor Red
    Write-Host ''
    Write-Host 'Data madrasah yang sudah ada tidak dihapus oleh kegagalan ini.'
    if ($SummaryPath) { Write-Host "Ringkasan error di Desktop: $SummaryPath" }
    if ($script:MoLogFile) { Write-Host "Log pemasangan: $script:MoLogFile" }
    Write-Host "Folder log: $($paths.LogDir)"
    Write-Host 'Untuk membuka log tanpa mencari folder tersembunyi, pakai Start Menu > Madrasah Open > Lihat Log Madrasah Open.'
    Write-Host 'Perbaiki penyebabnya, lalu jalankan installer lagi atau pintasan "Perbaiki Madrasah Open" di Start Menu.'
}
