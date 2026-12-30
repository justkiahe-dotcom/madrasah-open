$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
try {
    $paths = Get-MoPaths
    if (-not (Test-Path -LiteralPath $paths.LogDir)) {
        New-Item -ItemType Directory -Path $paths.LogDir -Force | Out-Null
    }
    Initialize-MoLog -Name 'uninstall' | Out-Null
    Assert-MoAdministrator -Action 'Uninstall Madrasah Open'
    Remove-MoNssmService -Name $script:MoAppServiceName
    Remove-MoNssmService -Name $script:MoDbServiceName
    Remove-MoFirewallRule
    Write-MoLog 'Layanan dan aturan firewall Madrasah Open sudah dihapus. Folder data ProgramData dipertahankan.' -Level OK
    exit 0
} catch {
    Write-Host "Uninstall layanan gagal: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Data di $((Get-MoPaths).DataRoot) tidak dihapus."
    exit 1
}
