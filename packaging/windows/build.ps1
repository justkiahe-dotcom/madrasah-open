$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) { $python = Get-Command py -ErrorAction SilentlyContinue }
if (-not $python) { throw 'Python 3 tidak ditemukan. Pasang Python 3 lalu jalankan lagi.' }
& $python.Source build.py @args
exit $LASTEXITCODE
