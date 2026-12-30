# Madrasah Open

[![CI](https://github.com/justkiahe-dotcom/madrasah-open/actions/workflows/ci.yml/badge.svg)](https://github.com/justkiahe-dotcom/madrasah-open/actions/workflows/ci.yml)

LMS **berkode sumber terbuka, gratis untuk madrasah MI, MTs, dan MA** dalam
satu sistem, dipasang di **server madrasah sendiri** (self-hosted) sehingga
data anak tetap di tangan madrasah. Perangkat lunaknya **tidak boleh
dijual**; jasa pemasangan, pelatihan, dukungan, dan hosting berbayar
diperbolehkan (lihat [Lisensi](#lisensi)).

Baru pertama kali melihat Madrasah Open? Baca
**[Panduan Pengguna](docs/panduan-pengguna.md)** — urutan mencoba 30 menit,
penjelasan tiap menu untuk operator, guru, dan orang tua, lengkap dengan
tangkapan layar asli aplikasi. Mau memasang? Tonton
**[video tutorial instalasi](https://justkiahe-dotcom.github.io/madrasah-open/tutorial-instalasi.html)**
(2 menit 21 detik), dari syarat server sampai aplikasi berjalan.

## Tampilan aplikasi

| Dashboard | Portal orang tua |
| --- | --- |
| ![Dashboard Madrasah Open](docs/assets/02-dashboard.jpg) | ![Portal orang tua](docs/assets/18-portal-orang-tua.jpg) |
| **Absensi** | **Buku nilai** |
| ![Absensi](docs/assets/05-absensi.jpg) | ![Buku nilai](docs/assets/11-buku-nilai.jpg) |
| **Bank soal** | **Program Ramadhan** |
| ![Bank soal](docs/assets/09-bank-soal.jpg) | ![Program Ramadhan](docs/assets/15-ramadhan.jpg) |
| **Ekspor RDM** | **Tampilan HP** |
| ![Ekspor RDM](docs/assets/12-ekspor-rdm.jpg) | ![Dashboard di HP](docs/assets/17-dashboard-hp.jpg) |
| **Dashboard siswa** | **Tugas siswa** |
| ![Dashboard siswa](docs/assets/19-dashboard-siswa.jpg) | ![Tugas siswa](docs/assets/20-tugas-siswa.jpg) |
| **CBT siswa** | **Nilai siswa** |
| ![CBT siswa](docs/assets/21-cbt-siswa.jpg) | ![Nilai siswa](docs/assets/22-nilai-siswa.jpg) |

Tangkapan layar lengkap semua menu ada di
[Panduan Pengguna](docs/panduan-pengguna.md).

## Kenapa dibuat

Google Classroom dan E-Learning Madrasah dari Kemenag sudah gratis. Proyek ini
tidak berusaha menjadi "LMS lain", tetapi mengurangi **input dobel guru
madrasah**:

1. Data master siswa, guru, rombel, dan mata pelajaran diisi **sekali**
   (impor Excel dari data yang sudah dimiliki operator, termasuk salinan data
   EMIS).
2. Data itu mengalir ke absensi, jurnal mengajar, materi/tugas, CBT, dan buku
   nilai.
3. Nilai akhir keluar sebagai berkas Excel mengikuti **template Rapor Digital
   Madrasah (RDM)**, siap diunggah operator.
4. Orang tua menerima kabar kehadiran dan pengumuman lewat **WhatsApp**.

Satu instalasi melayani satu yayasan/lembaga yang bisa punya unit MI, MTs, dan
MA sekaligus. Mata pelajaran PAI dirinci sejak awal: Al-Qur'an Hadis, Akidah
Akhlak, Fikih, SKI, dan Bahasa Arab.

Integrasi dinyatakan apa adanya: tidak ada API cloud resmi terbuka EMIS/Dapodik
untuk vendor, jadi jalurnya impor/ekspor Excel yang rapi. Proyek ini tidak
menyimpan kredensial operator EMIS dan tidak melakukan scraping.

## Status proyek — jujur apa adanya

Fondasi + **autentikasi, otorisasi, data master, jadwal pelajaran, absensi,
jurnal mengajar, materi, tugas, bank soal, CBT, buku nilai, ekspor
kompatibel template RDM, pengumuman, portal orang tua, notifikasi
WhatsApp, dan Program Ramadhan sudah berfungsi** (materi/tugas/bank
soal/CBT termasuk ruang ujian siswa, buku nilai, wizard ekspor RDM,
portal orang tua, pengumuman, dan panel notifikasi WhatsApp). Nilai tugas dan CBT mengalir ke buku nilai
sampai berkas ekspor untuk operator, dan orang tua menerima kabar
ketidakhadiran, pengumuman penting, tugas baru, nilai terbit, serta
keputusan izin lewat WhatsApp bila gateway madrasah diatur.

Sudah ada:

- Struktur repo monorepo: aplikasi web React + Vite + TypeScript (`apps/web`)
  dan server Node + TypeScript (`apps/server`) yang dalam produksi menyajikan
  build web, sehingga self-host cukup satu container aplikasi + PostgreSQL.
- Skema database: yayasan, unit MI/MTs/MA, tahun ajaran, pengguna dan role,
  guru, siswa, orang tua, rombel, mata pelajaran (termasuk katalog PAI),
  penugasan mengajar, sesi login, dan log audit. Migrasi bernomor dijalankan
  server saat start.
- **Login sungguhan**: nama pengguna + kata sandi (hash scrypt), sesi cookie
  httpOnly dengan token ter-hash di database, kedaluwarsa dan bisa dicabut
  saat keluar, pembatasan percobaan masuk yang gagal, dan kata sandi awal
  wajib diganti pada login pertama.
- **Otorisasi per peran**: admin sistem, admin madrasah, kepala madrasah
  (read-only), wakil kurikulum, guru (hanya siswa kelas/mapelnya), siswa
  (hanya dirinya), orang tua (hanya anaknya), bendahara. Guard ditegakkan
  di server pada setiap endpoint, bukan hanya disembunyikan di tampilan.
- **Data master**: siswa, guru, rombel, dan mata pelajaran dengan cari,
  filter unit, dan halaman (pagination) dari server. Siswa tidak dihapus
  permanen — statusnya diubah menjadi lulus/pindah/keluar agar riwayat tetap
  ada. Semua perubahan tercatat di log audit.
- **Impor siswa dan guru** dari Excel (.xlsx) dan CSV: template unduhan,
  pratinjau baris valid/gagal beserta alasan berbahasa Indonesia, deteksi
  duplikat NISN, dan pembuatan akun siswa massal opsional (nama pengguna
  NISN, kata sandi awal ditampilkan sekali, wajib diganti). Ekspor data
  master ke Excel/CSV juga tersedia.
- **Jadwal pelajaran** mingguan per rombel dan per guru (grid PC, per hari di
  HP), warna per kategori mata pelajaran termasuk PAI, deteksi bentrok guru/
  rombel/ruang dengan pesan jelas, salin jadwal antar-rombel, dan perubahan
  insidental (libur, tukar jam, guru berhalangan, guru pengganti) yang tampil
  pada jadwal tanggal terkait. Menyusun jadwal otomatis menyinkronkan
  penugasan mengajar guru.
- **Absensi** harian oleh wali kelas dan per mata pelajaran oleh guru
  pengampu: satu layar per rombel, tombol Semua Hadir, status
  hadir/terlambat/sakit/izin/alpa, simpan massal idempoten, rekap per siswa
  per bulan, ekspor Excel/CSV, dan **antrean offline** — bila jaringan putus
  absensi mengantre di perangkat dan terkirim otomatis saat tersambung,
  dengan status jujur belum tersimpan di server. Pengajuan izin/sakit orang
  tua menunggu persetujuan wali kelas/admin lalu menjadi status awal roster.
  Orang tua dan siswa melihat kehadiran anak/dirinya sendiri.
  Ketidakhadiran harian (alpa/sakit/izin) mengantrekan kabar WhatsApp ke
  orang tua (lihat butir portal orang tua & WhatsApp di bawah).
- **Jurnal mengajar** dari jadwal hari itu: kartu slot terisi/belum, materi,
  kegiatan, kendala, tindak lanjut, jumlah hadir terisi dari absensi, unik
  per guru+slot+tanggal, terkunci untuk guru setelah 7 hari (admin tetap bisa
  mengoreksi), rekap keterisian per guru untuk supervisi kepala/waka, dan
  ekspor Excel/CSV.
- **Materi** per mapel/rombel (atau semua rombel satu tingkat, atau satu
  unit): berkas PDF/gambar/dokumen, tautan, atau teks; draf vs terbit. Guru
  menulis untuk mapel/rombel yang diajar, siswa/orang tua membaca materi
  rombelnya, kepala/waka read-only. Halaman web: kartu lega dengan filter
  mapel/rombel/unit, ukuran berkas tampil sebelum unduh (hemat kuota),
  unggahan dengan indikator progres.
- **Tugas** per rombel (bisa dibuat untuk beberapa rombel sekaligus) dengan
  lampiran, tenggat, dan tanda terlambat otomatis: siswa mengumpulkan
  teks/file/foto dari HP dan boleh revisi, orang tua boleh membantu
  mengumpulkan atas nama anak MI (ditandai jelas), guru memberi nilai +
  umpan balik individual/massal dari layar pengumpulan semua siswa rombel,
  nilai siap mengalir ke buku nilai.
- **Bank soal** per mapel + jenjang (pribadi guru atau bersama unit): pilihan
  ganda, PG kompleks, benar-salah, menjodohkan, isian singkat, essay; teks
  Arab RTL, gambar soal dan gambar pilihan, topik per soal, impor/ekspor
  Excel/CSV serta **impor Word (.docx)** dengan templat yang bisa diunduh
  dan pratinjau siap/perlu dicek/gagal yang bisa diperbaiki guru sebelum
  disimpan (formatnya di bawah). Editor web per tipe soal dengan pratinjau tampilan
  siswa. Rumus LaTeX dasar `$...$` dirender sederhana (pangkat, indeks,
  pecahan/akar sederhana, simbol umum) tanpa library berat — rumus kompleks
  tampil apa adanya. Soal yang sudah dipakai ujian terkunci dan bisa
  diduplikat.
- **CBT**: ujian terjadwal multi-rombel, soal dipilih manual/acak dari bank
  lalu di-snapshot, token masuk tampil besar untuk dibagikan guru, durasi +
  jendela waktu, acak soal/pilihan per siswa, ruang ujian siswa dengan
  navigasi nomor, penanda ragu-ragu, timer terkoreksi jam server, autosave
  berindikator jujur, lanjut setelah refresh/putus, koreksi otomatis soal
  objektif (PG kompleks dan menjodohkan berskor parsial), essay dinilai
  guru, kebijakan tampil hasil, analisis butir persen benar, rekap + ekspor
  Excel/CSV, reset sesi, dan catatan keluar tab untuk guru.
- **Buku nilai** (halaman web per peran: guru/admin mengisi grid
  siswa×komponen yang lega di PC dan kartu per siswa di HP, kepala/waka
  read-only, wali kelas melihat leger rombelnya, siswa/orang tua hanya nilai
  terbit, bendahara tidak melihat menu ini) per rombel+mapel+semester: komponen fleksibel berbobot
  (formatif, sumatif per TP Kurikulum Merdeka dengan label TP dan KKTP per
  komponen, SAS, tugas, PTS/PAS, praktik, proyek), nilai dinormalisasi ke
  skala 100, KKTP per mapel dengan daftar siswa di bawah KKTP, pembulatan
  dan kebijakan nilai kosong bisa diatur, nilai tugas/CBT ditarik menjadi
  komponen tanpa dobel (ubahan manual guru tidak tertimpa sinkronisasi),
  impor nilai Excel/CSV dengan pratinjau baris gagal, remedial
  (hasil akhir paling tinggi KKTP, tidak menurunkan nilai), deskripsi
  capaian dengan templat kalimat bantu, terbit/cabut terbit sebagai
  snapshot yang dilihat siswa/orang tua (draf tidak bocor), kunci buku
  nilai oleh admin dengan alasan, log audit setiap perubahan nilai, leger
  rombel semua mapel, dan rekap per siswa.
- **Ekspor kompatibel template RDM** (wizard web 5 langkah: pilih
  rombel/mapel → unggah/pilih template atau unduh contoh fiktif berlabel
  bukan resmi → pilih sheet/baris header → petakan kolom → pratinjau 5 baris
  + laporan kecocokan dua arah + peringatan batasan format sebelum unduh;
  antrean ekspor belum/sudah diunggah dengan tandai selesai, catatan, dan
  unduh ulang): template Excel RDM berubah per
  semester dan datang dari operator, jadi aplikasi tidak mengarang format
  resmi — operator/guru mengunggah template dari instalasi RDM madrasah
  sendiri, memetakan kolomnya ke field buku nilai (NISN, nilai per
  komponen TP, KKTP, SAS, nilai akhir, predikat, deskripsi), pemetaan
  tersimpan per unit+semester+mapel, pratinjau dengan laporan kecocokan
  siswa, lalu ekspor mengisi baris template yang cocok. Setiap ekspor
  tercatat di antrean ekspor (belum/sudah diunggah) agar alur guru →
  operator jelas; operator mengunggah dan memverifikasi berkasnya sendiri
  ke RDM. Tidak ada API resmi RDM/EMIS dan aplikasi ini tidak menulis
  database RDM atau mengotomasi login. Batasan jujur: ekspor
  mempertahankan sheet, urutan baris/kolom, dan isi sel template, tetapi
  gaya/format asli (warna, lebar kolom, sel gabungan, rumus, validasi)
  tidak dipertahankan library Excel — periksa berkas hasil ekspor sebelum
  diunggah. Ekspor bawaan per mapel juga ada dan dinyatakan jelas **bukan
  format resmi RDM**. Bridge tulis langsung ke database RDM **belum**
  dibangun: itu fase terpisah yang menunggu contoh database RDM staging
  dari madrasah untuk dipetakan dulu; ekspor template Excel di atas adalah
  jalur yang didukung sekarang. Kontrak API lengkap:
  [docs/api-buku-nilai-rdm.md](docs/api-buku-nilai-rdm.md).
- **Pengumuman, portal orang tua, dan notifikasi WhatsApp**: pengumuman
  per lembaga/unit/rombel dengan sasaran role, jadwal terbit, masa
  berakhir, dan lampiran berkas terautorisasi; dibuat admin, kepala
  madrasah (unitnya), atau wali kelas (rombel perwaliannya). Portal orang
  tua menampilkan semua anak satu akun lintas unit: kehadiran hari ini dan
  bulan ini, tugas belum terkumpul beserta tenggat terdekat, nilai terbit
  terbaru, jadwal hari ini, dan pengumuman relevan; anak orang lain
  ditolak server. Akun orang tua dibuatkan admin dari data master
  (nama pengguna bawaan nomor WhatsApp, kata sandi awal acak tampil
  sekali, wajib diganti) — tidak ada aktivasi mandiri. Notifikasi
  WhatsApp melewati antrean dengan anti-ganda, coba ulang berjeda
  (1/5/30 menit, 2 jam, maksimal 5 kali), jam tenang 21.00–05.00 WIB
  (pesan penting tetap jalan), templat bahasa Indonesia yang bisa diubah
  admin, sakelar per jenis, dan berhenti berlangganan per jenis oleh
  orang tua. Pemicunya: ketidakhadiran harian, pengumuman penting, nilai
  diterbitkan, tugas baru, dan keputusan izin/sakit. Gateway dipilih dan
  dibayar madrasah sendiri — konektor yang disediakan: **webhook
  generik, Fonnte, dan WAHA**; tanpa gateway, pesan tetap antre apa
  adanya dan terlihat di panel admin. Token gateway disimpan terenkripsi
  (AES-256-GCM, kunci `NOTIFICATION_SECRET` di `.env` server; tanpa kunci
  itu penyimpanan token ditolak) dan tidak pernah tampil utuh di API.
  Kontrak API lengkap: [docs/api-portal-whatsapp.md](docs/api-portal-whatsapp.md).
  Halaman webnya: orang tua masuk langsung ke **Portal Anak** (pemilih anak
  lintas unit, kehadiran hari ini/bulan ini, tugas belum kumpul, nilai terbit
  terbaru, jadwal hari ini, pengumuman, ajukan izin/sakit, bantu kumpul tugas
  anak MI, dan berhenti berlangganan WhatsApp per jenis); **Pengumuman** untuk
  semua role sesuai sasaran (buat/ubah/hapus admin, kepala unitnya, wali kelas
  rombelnya; tampil juga di dashboard); **Notifikasi WhatsApp** untuk admin
  (kepala hanya lihat): pengaturan gateway dengan token tersamar, sakelar per
  jenis, templat, jam tenang, uji kirim, serta antrean/riwayat/gagal dengan
  kirim ulang dan statistik — status "gateway belum aktif" dinyatakan apa
  adanya dan pesan tetap antre. Akun orang tua dikelola admin di Data Master
  tab "Orang Tua & Akun Portal" (buat/hubungkan/atur ulang, kata sandi awal
  tampil sekali dengan tombol salin).
- **Program Ramadhan** (server/API + halaman web semua role): program per
  unit MI/MTs/MA per tahun ajaran per tahun Hijriah dengan fase (belajar
  mandiri, kegiatan di madrasah, libur Idulfitri, masuk kembali),
  penyesuaian tampilan Hijriah -2..+2 hari mengikuti penetapan resmi
  (aplikasi tidak mengarang kalender Hijriah; tanggal Masehi diisi
  admin), agenda kegiatan (pesantren kilat, tadarus, kultum, dhuha/zuhur
  berjamaah, hafalan, buka bersama, lomba, santunan, i'tikaf terbimbing,
  kajian) dengan penanggung jawab guru, templat agenda contoh satu pekan
  per jenjang yang bisa diubah/dihapus admin (MI tanpa i'tikaf; MA ada
  i'tikaf opsional dan kepanitiaan siswa), absensi kegiatan per agenda
  (hadir/izin/sakit/alpa/berhalangan, simpan massal idempoten), kelompok
  tadarus/halaqah dengan mentor, target juz/halaman, dan capaian bacaan
  kelompok/perorangan, serta jurnal mutaba'ah harian siswa (puasa
  penuh/setengah/berhalangan/tidak, shalat lima waktu
  jamaah/sendiri/berhalangan/tidak, tarawih + rakaat, tema/ringkasan
  kultum, masjid/penceramah, tadarus surat/ayat, sedekah, membantu orang
  tua, kebaikan, refleksi) dengan verifikasi pekanan orang tua (atau guru
  wali, atau dimatikan, sesuai mode program). Privasi jurnal ketat di
  server: siswa hanya dirinya, orang tua hanya anaknya, guru hanya wali
  rombel/mentor tadarus siswa itu, kepala/waka read-only unitnya,
  bendahara tidak punya akses Ramadhan. Siswa non-Muslim mengikuti
  **jalur alternatif** yang setara (agenda bimbingan rohani & jurnal
  kebaikan/refleksi) — jalur adalah pilihan program, aplikasi **tidak
  menyimpan kolom agama**. Status **berhalangan tidak pernah mewajibkan
  alasan dan tidak mengurangi apa pun**: rekap bersifat deskriptif per
  siswa (kehadiran agenda, jurnal terisi, puasa, tarawih, capaian
  tadarus, pekan terverifikasi) **tanpa skor, tanpa peringkat/
  leaderboard ibadah anak**, dan bisa diekspor CSV/Excel beserta ekspor
  absensi per agenda×siswa; data sertifikat program per siswa tersedia
  untuk dicetak. Pengingat agenda ke orang tua roster lewat antrean
  WhatsApp jenis baru "Pengingat agenda Ramadhan" (sakelar admin,
  berhenti berlangganan per orang tua, jam tenang, anti-duplikat per
  agenda). **Tanpa GPS dan tanpa selfie.** Jurnal kertas tetap jalan:
  guru wali/mentor atau orang tua (anak MI) bisa membantu input, dan
  pengisinya tercatat apa adanya. Pencatatan **zakat fitrah, zakat maal, infak, dan sedekah** tersedia
  untuk penerimaan/penyaluran uang maupun barang, dengan ringkasan saldo
  dan ekspor CSV/Excel khusus admin serta kepala/waka. Yang belum ada:
  kalender Hijriah otomatis.
  Halaman webnya: admin mengelola program/agenda/kelompok/absensi/rekap,
  kepala/waka read-only, guru absensi + matriks jurnal rombelnya, siswa
  mengisi jurnal dari HP (antrean offline saat jaringan putus), orang tua
  membantu anak MI dan memverifikasi pekanan satu tombol, sertifikat
  program dicetak dari rekap.
- **Identitas madrasah**: unit MI/MTs/MA menyimpan NSM (12 digit) dan NPSN
  (8 digit) dengan validasi format, tampil dan bisa diubah admin di Data
  Master tab "Unit & NSM/NPSN"; NISN siswa menjadi kunci pencocokan utama
  pemetaan RDM.
- **Unggahan berkas** multipart dengan batas ukuran (`MAX_UPLOAD_MB`, bawaan
  20 MB), validasi tipe + isi berkas, disimpan bernama acak di `DATA_DIR`
  (volume `/data` di Docker) dan hanya bisa diunduh lewat endpoint
  terautorisasi — folder unggahan tidak disajikan publik. Kontrak API
  lengkap: [docs/api-pembelajaran.md](docs/api-pembelajaran.md).
- Dashboard modern berbahasa Indonesia dengan **angka asli dari database**
  termasuk kehadiran dan jurnal terisi hari ini,
  per unit MI/MTs/MA, mode gelap/terang, responsif HP (navigasi bawah, tabel
  menjadi kartu) dan PC (lega memanfaatkan lebar layar). Database kosong
  menampilkan keadaan kosong dan panduan langkah pertama, bukan angka demo.
- Data contoh fiktif "Madrasah Contoh" satu yayasan MI/MTs/MA untuk mencoba.
- Paket Docker Compose (aplikasi + PostgreSQL), teruji di CI GitHub
  Actions sampai seed + login; uji pasang di VPS sungguhan belum dilakukan.
- Tes server dan CI GitHub Actions.

- **Tahun ajaran & semester**: pemilih semester global di header (HP dan PC)
  untuk melihat semester lampau — jadwal, absensi, jurnal, materi/tugas,
  CBT, buku nilai/leger/ekspor RDM, portal, dan dashboard mengikuti
  semester terpilih, dengan banner jelas dan tombol kembali ke semester
  aktif. Semester lampau **hanya-lihat**: server menolak perubahan data
  selama melihat semester bukan aktif, kecuali admin membuka kunci semester
  itu secara eksplisit di menu Sistem. Admin membuat tahun ajaran baru
  beserta semester ganjil/genap, mengaktifkan semester, dan menjalankan
  promosi rombel massal (siswa naik kelas, tingkat akhir lulus, riwayat
  rombel lama tersimpan dan tidak tertimpa).

Belum ada:

1. Uji pasang di VPS sungguhan, template RDM asli diterima instalasi RDM,
   dan madrasah pilot satu semester — versi 1.0.0 berarti lima batch
   fitur urutan pengembangan selesai dan teruji otomatis, bukan sudah
   terbukti di madrasah sungguhan.

Modul yang belum dibangun ditandai **pratinjau/segera** di tampilan — bukan
fitur yang sudah berfungsi.

## Impor soal dari Word (.docx)

Di halaman Bank Soal → **Impor Soal** → tab **Dari Word (.docx)**. Unduh
templat Word dari aplikasi untuk contoh semua tipe, atau pakai dokumen soal
yang sudah ada. Unggah berkas (maks 20 MB), periksa pratinjau
**siap / perlu dicek / gagal** per nomor, perbaiki kunci/tipe/teks di
pratinjau, lalu simpan ke bank tujuan (mapel + jenjang mengikuti bank;
topik dan tingkat bisa diatur per soal atau sekaligus). Soal duplikat
terhadap bank ditandai dan secara bawaan dilewati. Format yang didukung:

- Soal diawali nomor `1. Bunyi soal` (penomoran otomatis Word juga dibaca).
  Teks sebelum soal nomor 1 (kop/judul) diabaikan.
- Pilihan `A.` sampai `E.`. Kunci ditandai `*` di depan pilihan benar
  (`*B. …`), pilihan yang ditebalkan/digarisbawahi (ditandai perlu dicek),
  atau baris `Kunci: B`. PG kompleks: beberapa `*` atau `Kunci: A,C`.
- Tipe khusus ditandai sesudah nomor: `[PG-KOMPLEKS]`, `[BENAR-SALAH]`
  dengan `Kunci: Benar`/`Kunci: Salah`, `[PENJODOHAN]` dengan baris
  `kiri = kanan` (tabel dua kolom juga dibaca), `[ISIAN]` dengan
  `Kunci: jawaban` (alternatif dipisah `|`), dan `[ESSAY]`.
- Bacaan bersama: awali `Bacaan untuk nomor 1-3:` lalu isi bacaan sebelum
  soal 1; bacaan ditempel ke soal-soal dalam rentang itu. Bentuk
  `[BACAAN] … [/BACAAN]` berlaku untuk soal-soal berikutnya sampai
  `[BACAAN SELESAI]`.
- Per soal boleh ditambah baris `Topik:`, `Tingkat: mudah/sedang/sulit`,
  `Poin:`, dan `Pembahasan:`.
- Gambar tertanam (JPG/PNG/GIF/WebP) di bunyi soal maupun di pilihan
  jawaban ikut tersimpan dan tampil di editor, pratinjau, dan player CBT.
  Satu gambar soal per nomor (gambar pertama); gambar pilihan satu per
  pilihan. Gambar format lain (mis. EMF) dilewati dengan peringatan.
- Teks Arab RTL utuh. Rumus Equation Word (OMML) diubah menjadi LaTeX
  sederhana `$...$` (pecahan, pangkat, indeks, akar, jumlah/integral,
  kurung); bagian yang tidak bisa diubah persis ditandai perlu dicek,
  bukan dibuang diam-diam. Rumus Equation Editor lama (objek OLE) tidak
  bisa dibaca dan ditandai untuk ditulis ulang.
- Format `.doc` lama tidak didukung — simpan ulang sebagai `.docx`.
  Maksimal 500 soal per impor.

## Cara pasang di Windows (PC madrasah, tanpa Docker)

Untuk madrasah yang punya PC Windows tetapi tidak punya server/VPS:
unduh gratis `MadrasahOpen-1.2.1-Windows-x64-Setup.exe`,
`PANDUAN-WINDOWS.md`, dan `SHA256SUMS.txt` dari
[GitHub Releases](https://github.com/justkiahe-dotcom/madrasah-open/releases),
periksa SHA-256-nya, lalu jalankan installer sebagai Administrator di
Windows 10/11 64-bit. Setup bisa memilih MI, MTs, dan MA sekaligus dalam
satu yayasan. Aplikasi berjalan sebagai layanan Windows dan dibuka guru/
siswa lewat WiFi/LAN madrasah yang sama; versi ini **tidak online dari
rumah**. Data tersimpan di `C:\ProgramData\Madrasah Open` dan tidak
dihapus saat uninstall. Installer belum ditandatangani digital, jadi
Windows SmartScreen bisa menampilkan peringatan — baca panduan Windows-nya
sebelum memilih **More info → Run anyway**. Source packaging ada di
[`packaging/windows/`](packaging/windows/).

## Cara pasang (Docker, untuk server madrasah)

Syarat: server/VPS kecil dengan Docker dan Docker Compose. **Tidak perlu
Node.js, npm, atau build frontend** — image aplikasi siap pasang
(`ghcr.io/justkiahe-dotcom/madrasah-open`) ditarik langsung dari GitHub
Container Registry.

Cukup dua berkas: `docker-compose.yml` dan `.env.example`. Unduh keduanya
ke folder kosong di server, atau clone repo ini bila lebih suka:

```bash
mkdir madrasah-open && cd madrasah-open
curl -O https://raw.githubusercontent.com/justkiahe-dotcom/madrasah-open/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/justkiahe-dotcom/madrasah-open/main/.env.example
# Edit .env: ganti POSTGRES_PASSWORD dengan kata sandi acak yang kuat.
# Isi juga NOTIFICATION_SECRET (string acak panjang, mis. hasil
# `openssl rand -hex 32`) bila madrasah akan memakai gateway WhatsApp;
# tanpa itu token gateway tidak bisa disimpan.
docker compose pull
docker compose up -d
```

Lalu buka `http://alamat-server:3000`. Server menjalankan migrasi database
otomatis saat start.

Versi image mengikuti tag `latest`. Untuk mengunci versi tertentu, isi
`MADRASAH_IMAGE_TAG=1.2.1` di `.env` (atau versi lain yang tersedia),
lalu `docker compose pull && docker compose up -d`.

Yang mau membangun image dari kode sumber sendiri (misalnya mengubah kode)
memakai override build:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

### Pasang manual tanpa Docker (pengembang)

Butuh Node.js 22+ dan PostgreSQL. Frontend **wajib di-build dulu**;
tanpa itu server menampilkan pesan bahwa frontend belum ter-build:

```bash
git clone https://github.com/justkiahe-dotcom/madrasah-open.git
cd madrasah-open
npm ci
npm run build
# Atur DATABASE_URL dan variabel lain, lalu jalankan server:
node apps/server/dist/index.js
```

Untuk instalasi sungguhan, **jangan memakai seed demo**. Isi variabel
`SETUP_*` di `.env` (lihat `.env.example`), lalu buat lembaga, unit pertama,
tahun ajaran, katalog mapel dasar, dan admin pertama satu kali:

```bash
docker compose exec app npm run db:setup --workspace=@madrasah-open/server
```

Setup hanya bisa jalan saat database belum mempunyai lembaga dan pengguna.
Setelah berhasil, hapus `SETUP_ADMIN_PASSWORD` dari `.env`.

Data contoh (fiktif) hanya untuk demo dan ditolak di produksi kecuali
diminta secara eksplisit:

```bash
docker compose exec -e ALLOW_DEMO_SEED=true app npm run db:seed --workspace=@madrasah-open/server
```

Admin dapat mengelola akun di Data Master tab **Akun Pengguna** (API `/api/master/accounts`): membuat akun
guru/siswa/orang tua/staf, menautkannya ke data guru/siswa/orang tua,
mengubah peran/unit, menonaktifkan akun, mereset kata sandi, dan mencabut
semua sesi. Kata sandi sementara yang dibuat server hanya tampil sekali pada
respons pembuatan/reset dan pengguna wajib menggantinya saat masuk.

Bila admin terkunci, reset dari server dengan `RESET_ADMIN_USERNAME` dan
`RESET_ADMIN_PASSWORD`, lalu hapus variabel kata sandi itu setelah selesai:

```bash
docker compose exec -e RESET_ADMIN_USERNAME=admin -e RESET_ADMIN_PASSWORD='kata-sandi-baru-minimal-12' app npm run db:reset-admin --workspace=@madrasah-open/server
```

Data contoh membuat akun admin demo `admin` dengan kata sandi
`admin-demo-123`. Saat pertama masuk, aplikasi **memaksa kata sandi itu
diganti**. Akun ini **hanya untuk mencoba di lokal/demo** dan tetap wajib
dihapus/diganti sebelum instalasi dipakai sungguhan. Jangan jalankan seed di
server produksi yang sudah berisi data asli.

Untuk pemakaian sungguhan lewat internet, pakai paket HTTPS Caddy yang
sudah disediakan: isi `DOMAIN` di `.env`, arahkan DNS ke server, buka
port 80/443, lalu jalankan
`docker compose -f docker-compose.yml -f docker-compose.https.yml pull` lalu
`docker compose -f docker-compose.yml -f docker-compose.https.yml up -d`.
Paket itu mengikat aplikasi hanya ke localhost, mengaktifkan cookie aman
dan trust-proxy, dan mengambil sertifikat HTTPS otomatis. Langkah lengkap,
pemecahan masalah, dan uji beban lokal ada di
[`docs/https-dan-uji-beban.md`](docs/https-dan-uji-beban.md). Aktifkan juga
backup otomatis di menu **Sistem & Backup** (lihat panduan di bawah).

### Tanya jawab pemasangan

**Bisa dipasang di shared hosting?**
Shared hosting biasa yang hanya menyediakan PHP dan MySQL tidak bisa.
Madrasah Open membutuhkan Docker, atau Node.js 22+ yang berjalan terus
dengan PostgreSQL, penyimpanan berkas unggahan/backup, dan proses latar
untuk notifikasi serta backup terjadwal. Pemasangan resminya di VPS atau
server madrasah sendiri memakai Docker; kebutuhannya ringan, VPS 1–2 GB
RAM cukup untuk pemakaian awal. Bila paket hosting yang sudah dimiliki
menyediakan Docker, atau Node.js dan PostgreSQL, aplikasi bisa dipasang
di sana — periksa fitur paketnya dulu.

**Muncul pesan frontend belum ter-build?**
Itu terjadi pada pemasangan manual tanpa Docker yang belum menjalankan
`npm run build`. Cara paling mudah: pakai paket siap pasang di atas
(`docker compose pull` lalu `docker compose up -d`), frontend sudah
termasuk di dalam image. Bila tetap manual, jalankan `npm ci` lalu
`npm run build` sebelum menjalankan server.

## Backup, restore, dan update (menu Sistem & Backup)

Menu **Sistem & Backup** untuk Admin Sistem atau Admin Madrasah tingkat lembaga, termasuk admin pertama hasil `db:setup` (Kepala Madrasah melihat
ringkasannya saja). Dashboard admin juga menampilkan status backup terakhir
dan pemberitahuan bila update tersedia.

### Backup

- **Buat Backup Sekarang** membuat arsip `.mopen-backup` berisi seluruh
  Backup membaca database dalam snapshot konsisten dan backup/restore
  dikunci agar tidak berjalan bersamaan.
  database (ekspor logis per tabel) dan berkas unggahan, lengkap dengan
  manifest dan checksum SHA-256. Sesi login dan antrean WhatsApp sengaja
  tidak ikut (keamanan; pesan lama tidak terkirim ulang setelah restore).
- Kata sandi opsional mengenkripsi arsip dengan AES-256-GCM. Lupa kata
  sandi berarti arsip tidak bisa dibuka — catat di tempat aman.
- **Backup otomatis harian** (bawaan hidup, jam 02.00 WIB, simpan 7
  terakhir) tersimpan di volume server dan **tidak terenkripsi**.
  Unduh arsip secara berkala ke luar server (komputer kantor/hard disk/
  penyimpanan awan milik madrasah): backup yang hanya ada di server yang
  sama ikut hilang bila server rusak. Arsip berisi data anak — jangan
  kirim lewat chat biasa dan jangan simpan di tempat publik.
- Daftar backup menampilkan riwayat manual/terjadwal/gagal, unduh, dan
  hapus. Retensi menghapus berkas tertua melebihi jumlah yang diatur.

### Restore

Restore menimpa **seluruh** data dengan isi arsip. Aplikasi memvalidasi
manifest/checksum/versi dulu, mewajibkan ketik `RESTORE`, dan membuat
backup pengaman keadaan sekarang sebelum menimpa. Arsip dari versi
aplikasi yang lebih baru ditolak (update dulu). Setelah restore semua
orang masuk ulang dengan akun dari data hasil restore. Batas ukuran
arsip bawaan 512 MB (`BACKUP_MAX_MB`).

Batas jujur: arsip dibangun di memori server. Untuk instalasi yang
berkas unggahannya sudah ratusan MB, backup/restore bisa berat; naikkan
memori server atau arsipkan berkas besar di luar aplikasi.

### Update

Aplikasi memeriksa versi terbaru di GitHub (rilis resmi; bila belum ada,
dibandingkan dengan kode terbaru di branch `main`) dan menampilkannya di
menu Sistem & Backup. Aplikasi **tidak** mengunduh atau menjalankan kode
update sendiri — itu berbahaya. Update dijalankan operator di server:

```bash
cd madrasah-open
./update.sh
```

Skrip mengingatkan backup dulu, menarik image siap pasang terbaru
(`docker compose pull`, tanpa build di server), menjalankan ulang
aplikasi, lalu menunggu aplikasi sehat. Bila folder pemasangan adalah
clone git, skrip juga menyegarkan berkas pemasangan dengan `git pull`.
Migrasi database berjalan otomatis saat aplikasi start. Cara manual
tanpa skrip: backup dari aplikasi, lalu
`docker compose pull && docker compose up -d`. Bila aplikasi tidak sehat,
lihat `docker compose logs app`; data bisa dipulihkan dari backup
pengaman lewat menu Sistem & Backup → Restore.

## Menghubungkan gateway WhatsApp (opsional, biaya madrasah)

Notifikasi WhatsApp bersifat opsional: tanpa gateway, aplikasi tetap jalan dan
pesan kabar tetap masuk antrean (terlihat di panel admin), hanya belum
terkirim. Gateway dipilih dan **dibayar madrasah sendiri** — aplikasi ini
menyediakan konektornya, bukan menanggung biaya pesan/langganan layanan
pengirim.

1. Operator server mengisi `NOTIFICATION_SECRET` (string acak panjang) di
   `.env` lalu memulai ulang aplikasi. Tanpa kunci ini token gateway tidak
   bisa disimpan (token disimpan terenkripsi AES-256-GCM dan tidak pernah
   tampil utuh di web/API, hanya 4 karakter terakhir).
2. Admin madrasah membuka menu **Notifikasi WhatsApp**, memilih provider:
   - **Webhook generik**: isi Base URL tujuan POST JSON dan token bila ada.
   - **Fonnte**: tempel token dari dashboard Fonnte madrasah (Base URL boleh
     kosong).
   - **WAHA**: isi Base URL server WAHA milik madrasah, nama sesi, dan API key
     bila ada.
3. Atur sakelar per jenis kabar, templat pesan, dan jam tenang
   (bawaan 21.00–05.00 WIB; pengumuman penting tetap jalan), simpan, lalu
   **Uji Kirim** ke nomor admin sendiri dan pantau antrean/riwayatnya.
4. Buatkan akun portal orang tua di Data Master tab "Orang Tua & Akun Portal"
   dan pastikan nomor WhatsApp orang tua valid; orang tua bisa berhenti
   berlangganan per jenis dari portalnya.

**Peringatan jalur tidak resmi:** Fonnte/WAHA/webhook pihak ketiga umumnya
memakai nomor WhatsApp biasa, bukan WhatsApp Business Platform resmi Meta.
Nomor seperti itu berisiko dibatasi atau diblokir Meta bila terdeteksi
spam/broadcast massal. Gunakan nomor khusus madrasah, kirim hanya kabar yang
relevan untuk orang tua anak itu, hormati berhenti berlangganan, dan
pertimbangkan jalur resmi Meta untuk volume besar. Biaya serta risiko nomor
tersebut ditanggung madrasah sebagai pemilik gateway/nomor.

## Cara jalan untuk pengembangan

Syarat: Node.js 22 atau lebih baru.

```bash
npm install
npm run dev:server   # API di http://localhost:3000
npm run dev:web      # web di http://localhost:5173 (proxy API ke server)
```

Tanpa `DATABASE_URL`, server tetap jalan untuk pengembangan tampilan dan
`/api/info` melaporkan database belum dikonfigurasi. Dengan PostgreSQL lokal:

```bash
npm run build
DATABASE_URL=postgres://lms_madrasah:kata-sandi@localhost:5432/lms_madrasah npm run db:migrate
DATABASE_URL=postgres://lms_madrasah:kata-sandi@localhost:5432/lms_madrasah npm run db:seed
DATABASE_URL=postgres://lms_madrasah:kata-sandi@localhost:5432/lms_madrasah npm run dev:server
```

Perintah pemeriksaan:

```bash
npm run typecheck
npm test
npm run build
```

## Struktur repo

```
apps/
  web/      Aplikasi web React + Vite + TypeScript (PWA-ready)
  server/   Server Node + TypeScript, API + menyajikan build web
    migrations/   Migrasi SQL bernomor
    seed.sql      Data contoh fiktif
docs/       Dokumen keputusan dan catatan teknis
docker-compose.yml
Dockerfile
```

## Lisensi

**Lisensi Madrasah Open 1.0** — kode sumber terbuka, gratis untuk
madrasah: bebas dipakai, disalin, diubah, dan disebarluaskan tanpa biaya,
tetapi **tidak boleh dijual** (termasuk biaya lisensi/akses/langganan per
siswa untuk perangkat lunak atau turunannya, dan ganti nama lalu dijual).
Bayaran untuk **jasa** pemasangan, pelatihan, dukungan, serta
hosting/operasional **diperbolehkan** selama perangkat lunaknya gratis
dan penerima menerima hak lisensi yang sama. Atribusi dan teks lisensi
wajib dipertahankan; tanpa garansi. Lihat [LICENSE](LICENSE).

Catatan jujur: versi sampai dengan 0.5.0 sempat dirilis di bawah lisensi
MIT, dan salinan versi tersebut yang sudah diterima tetap tunduk pada
MIT. Lisensi Madrasah Open 1.0 berlaku mulai versi 0.6.0. Dependensi
pihak ketiga tetap tunduk pada lisensinya masing-masing.

Panduan berkontribusi ada di [CONTRIBUTING.md](CONTRIBUTING.md).
