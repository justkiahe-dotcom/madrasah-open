# Panduan Madrasah Open

Madrasah Open adalah sistem informasi madrasah untuk MI, MTs, dan MA dalam
satu aplikasi: data master, jadwal, absensi, jurnal mengajar, materi, tugas,
bank soal dan CBT, buku nilai, ekspor nilai ke RDM, portal orang tua,
pengumuman, notifikasi WhatsApp, dan Program Ramadhan.

Aplikasi dipasang di server madrasah sendiri, sehingga data siswa tinggal di
madrasah. Satu instalasi dapat melayani satu yayasan dengan unit MI, MTs,
dan MA sekaligus; guru yang mengajar lintas unit memakai satu akun.

Panduan ini untuk operator, guru, dan orang tua. Semua gambar di panduan ini
adalah tampilan asli aplikasi dengan data contoh fiktif "Madrasah Contoh".

## Masuk ke aplikasi

Buka alamat aplikasi madrasah Anda di browser HP atau komputer, lalu masuk
dengan nama pengguna dan kata sandi yang diberikan admin madrasah.

![Halaman masuk](assets/01-login.jpg)

- Akun pertama dari admin wajib mengganti kata sandi saat pertama masuk.
- Lupa kata sandi: hubungi admin madrasah, kata sandi diatur ulang dari
  menu Data Master.
- Tombol bulan/matahari di kanan atas mengganti mode gelap dan terang.

## Mengenali layar utama

Setelah masuk, Anda tiba di Dashboard. Menu utama ada di sisi kiri pada
komputer dan di bagian bawah pada HP.

![Dashboard](assets/02-dashboard.jpg)

Dashboard membuka dengan catatan hari ini: angka siswa, kehadiran, jurnal,
dan tugas dalam strip ledger, jadwal yang berlangsung, serta panel
**Perlu dikerjakan** berisi pekerjaan yang menunggu Anda (tugas belum
dinilai, izin menunggu persetujuan, jurnal belum terisi, notifikasi gagal)
sesuai peran. Angka yang sama tampil sebagai penanda di menu.

Untuk menemukan apa pun dengan cepat, tekan **Ctrl+K** (atau tombol Cari):
ketik nama siswa, guru, rombel, mata pelajaran, pengumuman, atau menu,
lalu pilih dengan tombol panah dan Enter. Pencarian melintasi unit
MI/MTs/MA dan hanya menampilkan data yang menjadi hak peran Anda.

![Pencarian global Ctrl+K](assets/23-pencarian.jpg)

Dua pemilih penting di bagian atas layar:

1. **Unit madrasah (MI / MTs / MA)** — mengganti jenjang yang sedang
   dilihat. Angka dan daftar di halaman mengikuti unit terpilih.
2. **Semester** — bawaan semester aktif. Semester lampau dapat dipilih
   untuk melihat riwayat; selama melihat semester lampau, data hanya bisa
   dilihat dan ada tanda jelas di layar, dengan tombol kembali ke semester
   aktif.

![Dashboard di HP](assets/17-dashboard-hp.jpg)

Menu yang tampil mengikuti peran akun: admin melihat semua menu, guru hanya
kelas dan mata pelajarannya, siswa hanya datanya sendiri, orang tua hanya
anaknya. Kepala madrasah melihat ringkasan tanpa mengubah data.

## Urutan mencoba dalam 30 menit

Untuk admin atau operator yang baru pertama kali membuka aplikasi, urutan
ini memberi gambaran utuh alur kerja Madrasah Open:

1. **Dashboard (2 menit)** — ganti unit MI/MTs/MA dan perhatikan angka
   berubah. Ganti pemilih semester ke semester lampau lalu kembali.
2. **Data Master (5 menit)** — lihat daftar siswa, guru, rombel, dan mata
   pelajaran. Coba tombol Impor untuk melihat templat Excel/CSV.
3. **Jadwal (3 menit)** — lihat jadwal per rombel dan guru. Jadwal yang
   bentrok ditolak aplikasi.
4. **Absensi (3 menit)** — buka absensi hari ini, tandai kehadiran satu
   rombel, simpan. Orang tua anak yang tidak hadir menerima kabar bila
   notifikasi WhatsApp aktif.
5. **Jurnal (2 menit)** — jurnal mengajar terisi dari jadwal hari itu;
   guru tinggal menulis materi dan catatan.
6. **Tugas dan Bank Soal (5 menit)** — buat satu tugas, lalu lihat bank
   soal dan coba impor soal dari berkas Word.
7. **CBT (3 menit)** — lihat daftar ujian dan token masuk siswa.
8. **Buku Nilai dan Ekspor RDM (4 menit)** — lihat komponen nilai satu
   mata pelajaran, lalu halaman ekspor untuk menyiapkan berkas nilai RDM.
9. **Pengumuman dan Notifikasi WhatsApp (2 menit)** — buat pengumuman
   percobaan dan lihat antrean notifikasi.
10. **Sistem & Backup (1 menit)** — buat backup pertama dan unduh berkasnya.

## Alur inti: isi sekali, mengalir ke mana-mana

Kekuatan Madrasah Open adalah data tidak diinput berulang:

**Data master → jadwal → absensi dan jurnal → materi, tugas, CBT →
buku nilai → ekspor RDM → kabar ke orang tua.**

Siswa, guru, rombel, dan mata pelajaran diisi satu kali di Data Master.
Jadwal memakai data itu, absensi dan jurnal mengikuti jadwal, nilai tugas
dan CBT masuk ke buku nilai, dan buku nilai diekspor menjadi berkas yang
siap diunggah ke RDM. Orang tua menerima kabar lewat portal dan WhatsApp
tanpa guru mengetik ulang.

## Data Master

Fondasi seluruh aplikasi. Diisi admin/operator, sekali di awal tahun ajaran
dan diperbarui bila ada perubahan.

![Data Master](assets/03-data-master.jpg)

- **Siswa, guru, rombel, mata pelajaran, unit** dikelola di sini, lengkap
  dengan pencarian dan penyaring.
- **Impor Excel/CSV**: unduh templat, isi, unggah, periksa pratinjau dan
  laporan baris yang gagal sebelum disimpan. NISN ganda terdeteksi.
- **Akun pengguna**: akun guru, siswa, dan orang tua dibuatkan admin di
  sini. Satu akun orang tua dapat terhubung ke beberapa anak, termasuk
  kakak-adik di unit berbeda.
- Satu siswa hanya berada di satu rombel pada satu tahun ajaran. Kenaikan
  kelas dilakukan dengan promosi rombel massal di menu Sistem & Backup,
  riwayat rombel lama tetap tersimpan.

## Jadwal

Jadwal pelajaran per rombel, guru, dan ruang. Aplikasi menolak jadwal yang
bentrok untuk guru, rombel, atau ruang yang sama.

![Jadwal](assets/04-jadwal.jpg)

Jadwal dapat disalin ke pekan berikutnya. Hari libur, tukar jam, dan guru
pengganti dicatat sebagai pengecualian tanpa mengubah jadwal induk.

## Absensi

Kehadiran harian dan per mata pelajaran, diisi guru/wali kelas dari HP atau
komputer.

![Absensi](assets/05-absensi.jpg)

- Simpan massal satu rombel sekaligus; menyimpan ulang tidak menggandakan.
- Bila jaringan terputus, isian tersimpan di perangkat dan terkirim saat
  jaringan kembali.
- Orang tua dapat mengajukan izin/sakit dari portal; wali kelas menyetujui
  atau menolak, dan hasilnya dikabarkan kembali.
- Rekap kehadiran per siswa dan rombel dapat diekspor.

## Jurnal Mengajar

Catatan mengajar guru yang terhubung ke jadwal hari itu, sehingga guru tidak
mengetik ulang kelas dan mata pelajaran.

![Jurnal](assets/06-jurnal.jpg)

Jurnal yang belum terisi terlihat jelas. Kepala dan waka kurikulum dapat
memantau keterisian jurnal tanpa mengubah isinya.

## Materi dan Tugas

Guru membagikan materi berupa berkas, tautan, atau teks ke rombelnya, dan
memberi tugas dengan tenggat waktu.

![Materi](assets/07-materi.jpg)

![Tugas](assets/08-tugas.jpg)

- Siswa mengumpulkan tugas berupa teks, berkas, atau foto dari HP.
- Pengumpulan terlambat dan revisi tercatat; nilai tugas mengalir ke
  buku nilai.
- Untuk siswa MI, orang tua dapat membantu mengumpulkan tugas dari portal;
  bantuan itu tercatat sebagai bantuan orang tua.

## Bank Soal dan CBT

Bank soal menampung soal pilihan ganda, pilihan ganda kompleks,
benar-salah, menjodohkan, isian singkat, dan essay — termasuk teks Arab dan
gambar pada soal maupun pilihan jawaban.

![Bank Soal](assets/09-bank-soal.jpg)

- Soal dapat diimpor dari berkas Word (.docx) atau Excel/CSV, dengan
  pratinjau per soal: siap, perlu dicek, atau gagal beserta alasannya.
  Templat Word dapat diunduh dari halaman impor.
- Soal yang sudah dipakai ujian terkunci dari perubahan; gunakan Duplikat
  untuk membuat variasi baru.

Ujian CBT memakai token masuk, soal teracak per siswa, dan jawaban tersimpan
otomatis sehingga siswa dapat melanjutkan bila terputus.

![CBT](assets/10-cbt.jpg)

Soal objektif dinilai otomatis, essay dinilai guru, dan analisis butir soal
membantu guru melihat soal yang terlalu sulit atau membingungkan. Kunci
jawaban tidak tampil ke siswa sebelum kebijakan hasil mengizinkan.

## Buku Nilai dan Ekspor RDM

Buku nilai menghimpun nilai formatif, sumatif, sumatif per tujuan
pembelajaran, SAS, tugas, dan CBT menjadi nilai akhir per mata pelajaran.

![Buku Nilai](assets/11-buku-nilai.jpg)

- Komponen nilai berbobot; nilai tugas dan CBT ditarik otomatis tanpa
  menggandakan, dan perubahan manual guru tidak tertimpa diam-diam.
- Ada KKTP, remedial, deskripsi capaian, leger rombel, dan rekap siswa.
- Nilai draf tidak tampil ke siswa dan orang tua; yang tampil hanya nilai
  yang sudah diterbitkan guru.

Dari buku nilai, berkas nilai disiapkan untuk RDM:

![Ekspor RDM](assets/12-ekspor-rdm.jpg)

Unggah templat Excel dari instalasi RDM madrasah Anda, petakan kolomnya satu
kali, lalu ekspor berikutnya tinggal klik. Antrean ekspor mencatat berkas
yang belum dan sudah diunggah ke RDM.

**Penting:** periksa berkas hasil ekspor sebelum diunggah ke RDM. Madrasah
Open menyiapkan berkas yang kompatibel dengan templat RDM; pengunggahan
tetap dilakukan operator ke instalasi RDM madrasah, dan format templat
dapat berubah mengikuti kebijakan Kementerian Agama.

## Portal Orang Tua

Orang tua masuk dengan akunnya sendiri dan melihat semua anaknya dalam satu
akun, termasuk kakak-adik yang berbeda unit.

![Portal Orang Tua](assets/18-portal-orang-tua.jpg)

- Kehadiran hari ini dan bulan ini, tugas yang belum dikumpul beserta
  tenggatnya, nilai yang sudah diterbitkan, jadwal, materi, dan pengumuman.
- Mengajukan izin/sakit untuk anak dan menerima hasil persetujuannya.
- Untuk anak MI, membantu mengumpulkan tugas.
- Mengatur notifikasi WhatsApp yang ingin diterima.

Orang tua hanya dapat melihat data anaknya sendiri.

## Sisi Siswa

Siswa masuk dengan akunnya sendiri dan hanya melihat data miliknya:
pengumuman, jadwal, kehadiran, materi, tugas, CBT, nilai yang sudah
diterbitkan, dan jurnal Ramadhan.

![Dashboard Siswa](assets/19-dashboard-siswa.jpg)

Tugas dari guru tampil urut tenggat terdekat. Siswa mengumpulkan teks,
foto, atau berkas langsung dari HP.

![Tugas Siswa](assets/20-tugas-siswa.jpg)

Ujian CBT untuk rombelnya tampil di menu CBT. Siswa masuk dengan token
dari guru saat jendela ujian terbuka; jawaban tersimpan otomatis.

![CBT Siswa](assets/21-cbt-siswa.jpg)

Di menu Nilai Saya, hanya nilai yang sudah diterbitkan guru yang tampil.
Nilai yang masih draf tidak ditampilkan ke siswa.

![Nilai Siswa](assets/22-nilai-siswa.jpg)

## Pengumuman

Pengumuman dibuat admin, kepala, atau wali kelas dengan sasaran yang jelas:
seluruh lembaga, satu unit, satu rombel, atau peran tertentu.

![Pengumuman](assets/13-pengumuman.jpg)

Pengumuman dapat dijadwalkan tampilnya, diberi tanggal kedaluwarsa, dilampiri
berkas, dan ditandai penting agar dikirim juga lewat WhatsApp.

## Notifikasi WhatsApp

Kabar penting dikirim ke nomor WhatsApp orang tua: anak tidak hadir,
pengumuman penting, nilai diterbitkan, tugas baru, dan hasil pengajuan izin.

![Notifikasi WhatsApp](assets/14-notifikasi-whatsapp.jpg)

- Setiap jenis kabar dapat dimatikan admin, dan orang tua dapat berhenti
  berlangganan per jenis dari portal.
- Pesan masuk antrean dengan pengiriman ulang otomatis bila gagal, dan
  tidak dikirim pada jam tenang malam hari kecuali yang penting.
- Halaman ini menampilkan status gateway, antrean, riwayat terkirim dan
  gagal, serta tombol kirim ulang.

**Perlu diketahui:** pengiriman WhatsApp memakai gateway pilihan madrasah
sendiri (webhook generik, Fonnte, atau WAHA yang dipasang sendiri). Biaya
gateway, bila ada, ditanggung madrasah. Jalur WhatsApp tidak resmi berisiko
nomor dibatasi oleh Meta; gunakan nomor khusus madrasah, bukan nomor pribadi
guru. Bila gateway belum diatur, pesan tetap tercatat di antrean dan
aplikasi menyatakannya apa adanya, tidak mengklaim terkirim.

## Program Ramadhan

Modul khusus bulan Ramadhan: agenda pesantren kilat per unit dan rombel,
absensi kegiatan, kelompok tadarus, dan jurnal mutaba'ah harian siswa.

![Program Ramadhan](assets/15-ramadhan.jpg)

- Templat agenda per jenjang: MI lebih pendek dan dibantu orang tua, MTs
  blok harian dengan kultum siswa, MA dengan kepanitiaan dan i'tikaf.
- Jurnal mutaba'ah berisi puasa, shalat, tarawih dan tema kultum, tadarus,
  sedekah, dan membantu orang tua; dapat diisi tanpa jaringan dan
  diverifikasi orang tua setiap pekan.
- Catatan ibadah anak bersifat pribadi: hanya siswa, orang tuanya, dan
  wali/pembimbing terkait yang dapat melihat. Tidak ada peringkat atau skor
  kesalehan, tidak ada GPS atau swafoto ibadah, dan status berhalangan
  dicatat tanpa alasan dan tanpa hukuman.
- Siswa non-Muslim mengikuti jalur kegiatan alternatif yang setara.
- Rekap akhir program dapat diekspor dan sertifikat peserta dicetak.
- Pencatatan zakat fitrah dan infak belum tersedia; kepanitiaan zakat
  dicatat sebagai agenda kegiatan.

## Sistem & Backup

Halaman admin sistem untuk menjaga instalasi tetap sehat.

![Sistem & Backup](assets/16-sistem-backup.jpg)

- **Backup**: buat arsip cadangan database dan berkas unggahan, unduh, dan
  simpan di tempat aman di luar server. Backup terjadwal harian dapat
  dihidupkan dengan retensi otomatis. Arsip dapat dilindungi kata sandi.
- **Restore**: mengembalikan data dari arsip backup, dengan pemeriksaan
  keutuhan berkas, konfirmasi tertulis, dan backup pengaman otomatis
  sebelum data ditimpa.
- **Cek update**: aplikasi memeriksa versi terbaru dan menampilkan panduan
  memperbarui langkah demi langkah. Aplikasi tidak mengunduh dan
  menjalankan kode sendiri; pembaruan dijalankan operator di server,
  didahului backup.
- **Tahun ajaran dan semester**: membuat tahun ajaran baru beserta semester
  ganjil/genap, mengaktifkan semester, membuka kunci semester lampau bila
  perlu perbaikan, dan promosi rombel massal saat kenaikan kelas.

Backup adalah tanggung jawab madrasah: unduh berkala dan simpan salinannya
di luar server, karena backup yang hanya ada di server yang sama ikut hilang
bila server rusak.

## Siapa memakai apa

| Peran | Menu utama |
| --- | --- |
| Admin sistem / operator | Semua menu, Data Master, Sistem & Backup, Notifikasi WhatsApp |
| Kepala madrasah | Dashboard, pengumuman, ringkasan dan rekap (hanya melihat) |
| Waka kurikulum | Jadwal, jurnal, buku nilai sesuai cakupannya |
| Guru / wali kelas | Jadwal, absensi, jurnal, materi, tugas, bank soal, CBT, buku nilai kelasnya |
| Siswa | Jadwal, materi, tugas, CBT, nilai terbit, jurnal mutaba'ah |
| Orang tua | Portal Anak, pengumuman, izin, nilai anak |
| Bendahara | Terbatas pada area keuangan; tidak mengakses nilai dan jurnal ibadah |

## Tanya jawab

**Apakah aplikasi ini menggantikan RDM dan EMIS?**
Tidak. Rapor resmi tetap di RDM dan data pokok tetap di EMIS. Madrasah Open
mengurangi input dobel guru sehari-hari dan menyiapkan berkas nilai yang
kompatibel dengan templat RDM untuk diunggah operator.

**Apakah harus punya server sendiri?**
Aplikasi dipasang di server/VPS madrasah sendiri dengan Docker. Satu server
kecil cukup untuk satu madrasah; data anak tidak dikirim ke layanan pihak
ketiga.

**Bisa dipasang di shared hosting?**
Shared hosting biasa yang hanya PHP/MySQL tidak bisa. Madrasah Open
membutuhkan Docker, atau Node.js dan PostgreSQL yang berjalan terus.
VPS 1–2 GB RAM sudah cukup untuk awal, dan pemasangannya memakai paket
siap pasang tanpa perlu membangun frontend sendiri.

**Bagaimana bila internet madrasah tidak stabil?**
Absensi dan jurnal mutaba'ah dapat diisi tanpa jaringan dan terkirim saat
jaringan kembali. Halaman dibuat ringan untuk HP dan hemat kuota.

**Apakah orang tua harus memasang aplikasi?**
Tidak. Portal orang tua dibuka dari browser HP, dan kabar penting juga
dikirim lewat WhatsApp.

**Siapa yang membuatkan akun guru, siswa, dan orang tua?**
Admin madrasah dari menu Data Master. Aktivasi mandiri tidak disediakan
agar akun data anak tidak dapat diambil alih orang lain.

**Apa yang belum tersedia?**
Pencatatan zakat/infak, SPP dan pembayaran, PPDB online, tahfidz, serta
integrasi langsung ke database RDM/EMIS (tidak ada jalur resmi terbuka
untuk itu; yang disediakan ekspor berkas yang jujur).

## Lisensi

Madrasah Open bebas dipakai dan disebar untuk madrasah di bawah Lisensi
Madrasah Open 1.0: perangkat lunaknya tidak boleh dijual atau dipungut
biaya lisensi/akses/langganan, sedangkan jasa pemasangan, pelatihan,
dukungan, dan hosting berbayar diperbolehkan. Teks lengkap ada di berkas
[LICENSE](../LICENSE) dan [README](../README.md).
