# Keputusan Awal

Dicatat 15 Desember 2026 dari keputusan pemilik proyek.

| Hal | Keputusan |
|---|---|
| Sasaran | Madrasah MI, MTs, dan MA sekaligus dalam satu sistem |
| Harga | Gratis untuk madrasah |
| Pemasangan | Self-hosted — madrasah pasang di server sendiri |
| Kode | Kode sumber terbuka; awalnya lisensi MIT, diganti keputusan pemilik 15 Des 2026 menjadi Lisensi Madrasah Open 1.0 mulai v0.6.0 (bebas dipakai/disebar gratis, tidak boleh dijual; jasa pasang/hosting berbayar boleh). Salinan s.d. v0.5.0 tetap MIT |
| Nama | Madrasah Open (keputusan user 15 Des 2026), repo justkiahe-dotcom/madrasah-open |
| Nilai utama | Guru input sekali → absensi, jurnal, tugas/CBT, buku nilai → ekspor template RDM → notifikasi WhatsApp orang tua |

## Alasan teknis fondasi

- **Satu aplikasi web PWA** untuk semua role (admin, guru, siswa, orang tua),
  responsif HP dan PC, tanpa aset eksternal agar ringan di koneksi madrasah.
- **Satu layanan server Node + TypeScript** yang menyajikan API dan build
  statis web, sehingga pemasangan self-host cukup satu container aplikasi
  ditambah PostgreSQL.
- **PostgreSQL** dengan migrasi SQL bernomor yang dijalankan server saat
  start dan aman dijalankan ulang.
- **Tanpa layanan cloud berbayar**: autentikasi, database, dan penyimpanan
  file harus bisa jalan penuh di server madrasah, termasuk jaringan lokal.
- **Data contoh tidak otomatis**: seed fiktif hanya dimasukkan bila operator
  memintanya, dan akun admin demo ditandai wajib diganti.

## Yang sengaja belum dibuat

- Autentikasi setengah jadi. Struktur pengguna dan role sudah siap di skema;
  login, sesi, dan otorisasi dibuat utuh sebagai langkah berikutnya.
- Janji sinkronisasi otomatis EMIS/Dapodik. Jalurnya impor/ekspor Excel.
- Fitur uang (SPP/payment gateway) sebelum inti akademik terbukti dipakai.
