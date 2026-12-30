# Panduan Madrasah Open untuk Windows

> Installer ini bisa memasang MI, MTs, dan MA sekaligus dalam satu
> yayasan, satu aplikasi, dan satu database. Unduh gratis dari GitHub
> Releases Madrasah Open dan periksa `SHA256SUMS.txt` sebelum memasang.

Madrasah Open versi Windows adalah aplikasi LMS lokal untuk MI, MTs, dan MA.
Aplikasi berjalan di satu PC madrasah dan dibuka guru/siswa lewat WiFi atau
kabel LAN yang sama. Versi ini **tidak online dari rumah** dan tidak memakai
Docker.

## Syarat PC server

- Windows 10 atau Windows 11, 64-bit.
- Ruang kosong minimal 2 GB. Lebih lega lebih baik untuk unggahan dan backup.
- PC terhubung ke WiFi/kabel jaringan madrasah.
- Jaringan Windows berprofil **Private**, bukan Public.
- Akun Administrator untuk memasang.
- PC server harus menyala selama guru/siswa memakai aplikasi.

Disarankan memakai satu PC khusus di ruang guru/operator. Jangan memakai PC
yang sering dimatikan di tengah ujian.

## Memasang

1. Unduh berkas `MadrasahOpen-1.2.1-Windows-x64-Setup.exe` dari GitHub
   Releases Madrasah Open.
2. Klik dua kali berkas installer.
3. Bila Windows SmartScreen muncul, periksa nama berkasnya. Installer ini belum ditandatangani digital, jadi Windows bisa menampilkan peringatan
   “Windows protected your PC”. Bila berkas memang dari GitHub Releases resmi
   Madrasah Open, klik **More info** lalu **Run anyway**.
4. Setujui permintaan Administrator.
5. Ikuti installer sampai jendela hitam setup pertama muncul.
6. Isi nama yayasan/lembaga.
7. Pilih jenjang yang ada di yayasan. Boleh lebih dari satu:
   - ketik `1,2,3` atau `semua` untuk MI, MTs, dan MA sekaligus;
   - ketik `1` untuk MI saja, `2` untuk MTs saja, atau `3` untuk MA saja;
   - bentuk `1 2 3`, `123`, dan `MI,MTs,MA` juga diterima.
8. Untuk tiap jenjang terpilih, isi nama madrasah/unit dan kode unit.
   Kode bawaan adalah `MI`, `MTS`, dan `MA`; kode tiap unit harus berbeda.
   Contoh satu yayasan:
   - MI: `MI Nurul Ilmi` kode `MI`;
   - MTs: `MTs Nurul Ilmi` kode `MTS`;
   - MA: `MA Nurul Ilmi` kode `MA`.
9. Isi nama pengguna admin, nama lengkap admin, dan kata sandi admin
   minimal 12 karakter yang diulang dua kali. Satu akun admin ini bisa
   melihat semua unit MI/MTs/MA dalam yayasan tersebut.
10. Periksa ringkasan lembaga, semua unit, dan admin. Ketik `Y`, lalu tunggu.
    Jangan tutup jendela setup.
11. Pemasangan selesai hanya bila muncul tulisan **MADRASAH OPEN SIAP DIPAKAI**
    dan alamat akses. Itu berarti pemeriksaan kesehatan aplikasi sudah lulus.

Simpan kata sandi admin di tempat aman. Jangan memakai kata sandi yang sama
dengan email atau WiFi madrasah.

## Membuka aplikasi

Di PC server, klik pintasan **Madrasah Open** di Desktop, atau buka:

```text
http://127.0.0.1:3000
```

Di HP/PC guru dan siswa yang satu WiFi/LAN, buka alamat yang ditampilkan
setelah pemasangan, contohnya:

```text
http://192.168.1.20:3000
```

Alamat contoh di atas bukan alamat madrasah Anda. Alamat sebenarnya bisa
dilihat lewat pintasan **Alamat LAN Madrasah Open** di Start Menu dan berkas:

```text
C:\ProgramData\Madrasah Open\alamat-lan.txt
```

Alamat IP bisa berubah bila router memberi IP baru setelah PC/router restart.
Agar alamat tidak berubah, minta teknisi membuat **IP statis** atau
**reservasi DHCP** untuk PC server.

## Pintasan Start Menu

Di Start Menu folder **Madrasah Open** tersedia:

- **Madrasah Open** — membuka aplikasi di browser.
- **Alamat LAN Madrasah Open** — menampilkan alamat untuk HP/PC lain.
- **Mulai Layanan** — menyalakan database dan aplikasi.
- **Berhenti Layanan** — menghentikan aplikasi dan database.
- **Backup Madrasah Open** — membuat backup ke folder/flashdisk pilihan.
- **Perbaiki Madrasah Open** — memeriksa ulang layanan, firewall, dan kesehatan
  aplikasi tanpa menghapus data. Di sini juga bisa menambah jenjang yang
  belum ada pada instalasi lama.
- **Lihat Log Madrasah Open** — membuka folder log sebagai Administrator dan
  memilih log setup terbaru. Pintasan ini juga ada di Desktop. Pakai ini,
  jangan berburu folder tersembunyi secara manual.
- **Panduan Madrasah Open** — membuka panduan ini.
- **Uninstall Madrasah Open** — menghapus aplikasi dan layanan, tetapi data
  madrasah dipertahankan.

Layanan Madrasah Open berjalan otomatis setiap PC menyala, walaupun belum ada
pengguna yang login ke Windows.

## Data dan keamanan

- Program terpasang di `C:\Program Files\Madrasah Open`.
- Data, database, unggahan, log, dan konfigurasi ada di
  `C:\ProgramData\Madrasah Open`.
- Database PostgreSQL hanya mendengar di `127.0.0.1:55432`, artinya hanya PC
  server itu sendiri. Port database tidak dibuka ke LAN dan tidak dibuatkan
  aturan firewall.
- Yang dibuka ke LAN hanya aplikasi di port `3000`, dan aturan firewall hanya
  untuk jaringan Windows berprofil **Private**.
- Kata sandi database dan kunci notifikasi dibuat acak oleh installer.
  Berkas konfigurasinya hanya boleh dibaca Administrator, SYSTEM, dan akun
  layanan Windows.
- Akses LAN memakai HTTP biasa, bukan HTTPS. Ini cocok untuk jaringan lokal
  madrasah yang dipercaya, tetapi jangan meneruskan port 3000 ke internet.
  Bila nanti butuh akses dari rumah, gunakan paket online/VPS dengan HTTPS,
  bukan membuka PC madrasah langsung ke internet.

Jangan mengubah isi folder `C:\ProgramData\Madrasah Open` secara manual,
kecuali diminta teknisi. Folder itu berisi data siswa dan rahasia database.

## Backup

Lakukan backup rutin, misalnya setiap pekan dan sebelum ujian besar:

1. Colokkan flashdisk atau siapkan folder tujuan.
2. Buka Start Menu → **Madrasah Open** → **Backup Madrasah Open**.
3. Setujui Administrator.
4. Pilih folder/flashdisk tujuan.
5. Tunggu sampai muncul **Backup selesai** dan aplikasi berjalan lagi.
6. Simpan salinan di tempat lain, jangan hanya di PC server yang sama.

Backup manual berisi dump database, folder data/unggahan, dan folder config.
Folder config berisi rahasia database, jadi backup harus disimpan aman dan
tidak dikirim ke grup chat.

Backup dari menu aplikasi di dalam Madrasah Open tetap boleh dipakai. Backup
manual Windows ini adalah salinan tambahan yang lebih lengkap untuk teknisi.

## Update dan install ulang

Jalankan installer versi baru sebagai Administrator. Installer akan:

- menghentikan layanan Madrasah Open lama;
- memperbarui program di Program Files;
- mempertahankan konfigurasi, database, unggahan, dan akun yang sudah ada;
- menyalakan lagi database dan aplikasi;
- memeriksa `http://127.0.0.1:3000/health`.

Setup nama madrasah/admin tidak diminta lagi bila data lama terbaca dan
setup sebelumnya sudah selesai. Update biasa tidak menambah jenjang secara
diam-diam.

Bila pemasangan sebelumnya gagal sesudah isian setup selesai, jalankan
installer ini di atas keadaan itu. **Jangan uninstall dan jangan menghapus**
`C:\ProgramData\Madrasah Open` secara manual. Ini juga berlaku bila yang
sudah berisi baru folder `config` dan database belum terbentuk: installer memakai
berkas config lama apa adanya, tidak mengganti rahasia di dalamnya, lalu
membuat database dengan jalur initdb yang sudah diperbaiki. Ini juga berlaku
bila database/cluster sudah terbentuk tetapi setup berhenti sesudahnya
(misalnya pemasangan r3 yang gagal saat mencatat log initdb): installer tidak
membuat ulang atau memindah cluster yang lengkap, melainkan melanjutkan
registrasi layanan, pembuatan database aplikasi, setup lembaga/admin, dan
penambahan unit dari keadaan itu. Ini juga berlaku bila layanan database
sudah terdaftar oleh pemasangan r4 tetapi setup berhenti saat mengatur
izin registry layanan, pemasangan r5 berhenti dengan error type
`Microsoft.Win32.RegistryRights`, atau pemasangan r6 berhenti dengan
error positional parameter `RegistryAccessRule` saat mengatur izin
registry layanan: installer menghentikan layanan lama,
mengonfigurasi ulang secara idempoten dari PowerShell 64-bit dan view
registry 64-bit dengan namespace type yang benar, lalu membuat layanan
aplikasi dan melanjutkan tahap berikutnya. **Jangan membuka
atau mengirim isi folder config ke siapa pun**, karena berisi rahasia
database. Installer akan memakai konfigurasi/database/layanan yang sudah
terbentuk, melanjutkan tahap yang belum selesai, dan tidak menggandakan
lembaga, admin, atau unit. Bila isian lembaga, unit, dan admin dari
pemasangan sebelumnya tersimpan, installer menampilkannya dan menanyakan apakah
isian itu dipakai lagi; jawab `Y` (atau tekan Enter), lalu isi nama lengkap
admin bila belum tersimpan dan kata sandi admin. Kata sandi admin memang
tidak pernah disimpan installer. Bila baru satu jenjang yang terbentuk,
installer akan menawarkan menambah jenjang yang belum ada; jawab `Y`
lalu isi nama/kode unit barunya. Bila tidak ada isian tersimpan dan lembaga
belum terbentuk sama sekali, isian setup pertama akan diminta dan di situ
ketik `1,2,3` untuk tiga jenjang.

Untuk instalasi lama yang sudah selesai tetapi baru punya satu jenjang,
buka Start Menu → **Madrasah Open** → **Perbaiki Madrasah Open** sebagai
Administrator. Di situ akan ditawarkan menambah jenjang yang belum ada.
Jawab `Y` untuk menambah, atau `N` untuk hanya memeriksa layanan tanpa
mengubah unit.

## Uninstall

Uninstall menghapus program, layanan Windows, aturan firewall, dan pintasan.
Folder data berikut **tidak dihapus**:

```text
C:\ProgramData\Madrasah Open
```

Jadi install ulang sesudah uninstall akan membaca data lama. Bila madrasah
benar-benar ingin menghapus semua data, buat backup dulu, lalu hapus folder
tersebut secara manual sebagai Administrator. Tindakan itu tidak bisa
dibatalkan.

## Bila ada masalah

### Installer bilang port 3000 atau 55432 dipakai

Program lain sedang memakai port yang dibutuhkan. Tutup program itu atau
minta bantuan teknisi. Data Madrasah Open tidak diubah oleh kegagalan ini.
Setelah port bebas, jalankan installer lagi.

### Aplikasi tidak bisa dibuka dari HP

Periksa berurutan:

1. PC server menyala dan tidak tidur/sleep.
2. HP tersambung ke WiFi madrasah yang sama, bukan data seluler.
3. Alamat IP yang dibuka sama dengan pintasan **Alamat LAN Madrasah Open**.
4. Jaringan Windows di PC server berprofil **Private**, bukan Public.
5. Di PC server, `http://127.0.0.1:3000` bisa dibuka.
6. Jalankan **Perbaiki Madrasah Open** sebagai Administrator.

Beberapa router mengaktifkan isolasi klien/AP isolation sehingga HP tidak bisa
menghubungi PC walaupun satu WiFi. Bila itu terjadi, teknisi perlu mematikan
isolasi klien untuk jaringan madrasah atau memakai kabel LAN untuk PC server.

### Setup atau layanan gagal

Jendela setup menampilkan tahap yang gagal dan error persisnya. Ringkasan
aman tanpa kata sandi juga ditulis ke Desktop publik sebagai
`Madrasah Open - Error Setup.txt` dan dibuka otomatis. Kirim foto/isi
ringkasan itu ke teknisi bila perlu.

Untuk log lengkap, klik pintasan **Lihat Log Madrasah Open** di Desktop
atau Start Menu. Pintasan itu meminta Administrator lalu membuka folder log
sebenarnya dan memilih log setup terbaru. Folder data Windows memang bisa
tersembunyi di Explorer dan subfolder log dikunci hanya untuk Administrator,
SYSTEM, dan akun layanan, jadi tidak perlu mencari `ProgramData` manual.

Jalankan **Perbaiki Madrasah Open** bila diminta. Bila tetap gagal, catat
tahap dan pesan errornya dari ringkasan Desktop/log.

Log penting:

- `setup-*.log` — pemasangan/setup;
- `aplikasi-out.log` dan `aplikasi-error.log` — aplikasi;
- `database-out.log` dan `database-error.log` — database;
- `initdb.log` — pembuatan database pertama.

Jangan menghapus folder data hanya karena layanan gagal. Biasanya data masih
utuh dan bisa diperbaiki dari log.

### Kata sandi admin lupa

Jangan install ulang dengan database baru. Minta bantuan teknisi/pengelola
Madrasah Open untuk prosedur reset admin. Data siswa tidak perlu dihapus.

## Daftar cek tes di Windows

Lakukan berurutan dan catat hasil tiap langkah:

1. Install bersih di Windows 10/11 64-bit sebagai Administrator.
2. Selesaikan setup pertama dengan data contoh yang jelas fiktif. Ketik
   `1,2,3` pada pilihan jenjang dan isi nama/kode MI, MTs, dan MA.
3. Pastikan muncul **MADRASAH OPEN SIAP DIPAKAI** dan alamat LAN.
4. Login admin di PC server. Pastikan ketiga unit MI, MTs, dan MA muncul
   dan bisa dipilih.
5. Buka alamat LAN dari HP/PC lain satu WiFi, login, dan coba satu halaman
   guru/siswa.
6. Restart PC server. Tanpa membuka aplikasi manual, tunggu lalu buka lagi
   dari HP/PC lain. Layanan harus jalan sendiri.
7. Buat backup manual ke folder/flashdisk dan pastikan folder backup berisi
   `database-lms_madrasah.dump`, `data`, `config`, dan `BACA-SAYA.txt`.
8. Uninstall Madrasah Open. Pastikan pintasan/layanan hilang, tetapi
   `C:\ProgramData\Madrasah Open` masih ada.
9. Install ulang versi yang sama. Setup pertama tidak boleh diminta lagi,
   login admin lama harus bisa, ketiga unit harus tetap ada, dan data
   contoh harus tetap terbaca.
10. Bila menguji resume dari pemasangan sebelumnya yang gagal sesudah isian
    setup, jalankan installer ini tanpa uninstall/hapus ProgramData. Pastikan config
    lama dan cluster lengkap dipertahankan, isian tersimpan ditawarkan
    kembali, lembaga/admin/unit lama tidak ganda, dan jenjang yang kurang
    bisa ditambahkan.
11. Catat versi Windows, antivirus, profil jaringan Private/Public, alamat IP,
    dan pesan error persisnya bila ada langkah yang gagal.
