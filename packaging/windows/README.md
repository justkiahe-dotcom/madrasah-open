# Paket Installer Windows Madrasah Open

Folder ini adalah source packaging installer Windows lokal Madrasah Open.
Tujuannya agar madrasah kecil bisa memasang LMS di PC Windows sendiri tanpa
Docker dan tanpa biaya VPS/domain. Aplikasi hanya berjalan di LAN madrasah.

## Unduh untuk madrasah

Madrasah tidak perlu membangun installer sendiri. Unduh gratis berkas
`MadrasahOpen-<versi>-Windows-x64-Setup.exe`, `PANDUAN-WINDOWS.md`, dan
`SHA256SUMS.txt` dari
[GitHub Releases Madrasah Open](https://github.com/justkiahe-dotcom/madrasah-open/releases),
lalu ikuti panduannya. Installer berjalan di Windows 10/11 64-bit, meminta
Administrator, dan hanya melayani jaringan lokal (LAN) madrasah — tidak
online dari rumah. Installer belum ditandatangani digital, jadi Windows
SmartScreen bisa menampilkan peringatan; periksa nama berkas dan SHA-256
sebelum memilih **More info → Run anyway**.

Berkas `.exe` diterbitkan sebagai aset GitHub Releases, bukan dicommit
sebagai binary besar ke repo. Workflow
`.github/workflows/windows-installer.yml` membangunnya di Windows,
menjalankan tes skrip, dan melampirkannya ke release pada tag `v*`.

## Isi paket

- `installer.nsi` — definisi installer NSIS.
- `scripts/` — setup pertama, update/perbaikan, layanan, firewall, backup,
  uninstall, dan skrip bantu Bahasa Indonesia.
- `tools/fetch_payload.py` — mengambil payload `/app` dari image GHCR resmi
  terpin digest, memverifikasi index/manifest/config/layer, tanpa menjalankan
  image atau kode aplikasi saat build.
- `build.py` — build berulang dari Linux/Windows: unduh runtime resmi terpin
  checksum, saring payload produksi, jalankan tes PowerShell bila tersedia,
  compile NSIS, dan tulis checksum artefak.
- `build.sh` / `build.ps1` — pembungkus build.
- `scripts/Ensure-Units.js` — memastikan unit MI/MTs/MA terpilih ada di
  database dengan query terparameterisasi, transaksi, dan idempotensi.
- `tests/Test-Scripts.ps1` — tes fungsi PowerShell murni, parsing pilihan
  jenjang, state resume, mock health check, dan pemanggilan tes helper Node.
- `tests/Test-EnsureUnits.js` — tes parameterisasi, idempotensi, konflik,
  dan rollback penambahan unit dengan mock database.
- `docs/PANDUAN-WINDOWS.md` — panduan operator dan daftar cek tes Windows.

## Payload aplikasi

Build tidak menjalankan kode dari checkout repo. Payload diambil dari image
rilis resmi:

```text
ghcr.io/justkiahe-dotcom/madrasah-open:1.2.1
index:    sha256:ec4a90e0e6c8c45ad1664c9a83c02d9f12c985b49a72f17a1250ae9559604dd9
manifest: sha256:b8e06b05a88660ae31b4768fac73d444659a07e08c848a43a52e8521352d905b
```

Hanya `/app` yang diekstrak. `node_modules` disaring ke closure dependensi
produksi server (`pg`, `read-excel-file`, `write-excel-file` dan
transitifnya). Build gagal bila ditemukan `.node`, `.so`, atau binary Linux
lain di payload akhir.

## Runtime terpin

- Node.js 22.23.5 LTS win-x64 dari nodejs.org, SHA-256 terpin.
- PostgreSQL 16.16-2 windows-x64 binaries dari EnterpriseDB, SHA-256 terpin.
- NSSM 2.24-101 win64 dari nssm.cc, SHA-256 terpin.

Semua unduhan disimpan di `.cache/` dan hasil staging di `.stage/`. Keduanya
tidak boleh dicommit.

## Build lokal

Di Linux:

```bash
./build.sh
```

Di Windows, pasang Python 3 dan NSIS, lalu:

```powershell
.\build.ps1
```

Hasil bawaan ditulis ke `dist/`:

- `MadrasahOpen-1.2.1-Windows-x64-Setup.exe`
- `PANDUAN-WINDOWS.md`
- `SHA256SUMS.txt`
- `LAPORAN-BUILD.json`


## Batas pembuktian

Build membuktikan digest/checksum, isi payload, parse dan tes PowerShell,
compile NSIS, serta bentuk berkas PE installer. Pemasangan sungguhan tetap
wajib dites di Windows mengikuti daftar cek di `docs/PANDUAN-WINDOWS.md`:
install bersih, setup, login, akses HP satu WiFi, restart PC, backup,
uninstall data tetap, dan install ulang data lama terbaca. Installer
1.2.1 sudah terbukti terpasang dan terbuka di localhost pada Windows asli;
daftar cek lengkapnya tetap dipakai untuk setiap rilis berikutnya.
