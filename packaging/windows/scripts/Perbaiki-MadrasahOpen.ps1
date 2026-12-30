$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')
Invoke-MoEnsure64BitProcess -ScriptPath $PSCommandPath
if (-not (Test-MoAdministrator)) {
    $args = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    Start-Process (Get-MoPowerShellExePath) -Verb RunAs -ArgumentList $args
    exit 0
}
$setup = Join-Path $PSScriptRoot 'Setup.ps1'
$process = Start-Process (Get-MoPowerShellExePath) -Wait -PassThru -NoNewWindow -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$setup`"", '-Mode', 'Repair', '-PauseAtEnd'
)
exit $process.ExitCode
