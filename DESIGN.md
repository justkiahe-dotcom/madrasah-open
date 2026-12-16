# Arah Desain Madrasah Open — Arsip Madrasah

Reading this as: buku induk madrasah yang hidup di layar. Aplikasi kerja
harian operator, guru, siswa, dan orang tua dengan bahasa visual editorial
ledger: kertas hangat, garis buku, serif tegas, zamrud dan emas.
Dial ENERGY 1 / RHYTHM 2 / MOTION 1.

Dipilih pengguna 16 Desember 2026 dari tiga arah mockup (A Arsip Madrasah,
B Ruang Guru Modern, C Qalam Malam). Dari B hanya dipinjam pencarian global
Ctrl+K, panel "Perlu dikerjakan", dan efisiensi tabel.

## Identitas

- Masthead ledger: tanda lengkung mihrab + nama madrasah, tanggal dan
  semester sebagai eyebrow, sapaan serif besar di dashboard, judul halaman
  serif + breadcrumb di halaman lain. Garis bawah ganda seperti kepala buku
  induk.
- Menu samping adalah indeks buku: nomor Romawi berurutan sesuai hak peran,
  grup eyebrow huruf kapital berjarak, halaman aktif bidang zamrud teks
  kertas, angka kebutuhan tindakan dari data nyata.
- Angka ringkasan adalah strip ledger bergaris, bukan kartu statistik
  seragam. Kehadiran digambar sebagai lengkung mihrab yang terisi.
- Kertas hangat `#efe7d7`, tinta `#1e2a23`, zamrud `#234233`, emas
  `#8a6420`, garis `#d8cbb0`. Mode gelap hijau malam yang sama premiumnya.
- Tipografi lokal (tanpa aset eksternal, aman self-hosted/offline):
  Fraunces untuk judul dan angka, Source Sans 3 untuk teks kerja, Amiri
  untuk aksen Arab pada tanda mihrab.
- Tanpa gradien generik, glassmorphism, orb, atau kartu seragam. Bayangan
  hanya untuk elemen melayang (dialog pencarian, sheet menu HP).

## Aturan tampilan

- Satu titik fokus per layar: pekerjaan hari ini, bukan slogan produk.
- Panel "Perlu dikerjakan" dan badge menu selalu dari data nyata sesuai
  hak peran (tugas belum dinilai, izin menunggu, jurnal belum terisi,
  notifikasi gagal, pengumuman penting). Kosong dinyatakan jujur.
- Pencarian global Ctrl/Cmd+K lintas unit: menu sesuai peran, siswa, guru,
  rombel, mata pelajaran, pengumuman sesuai hak; keyboard penuh
  (panah, Enter, Esc); klik hasil berpindah halaman dan unit.
- Tabel rapat efisien, kepala halaman ringkas, aksi utama jelas. Halaman
  data PC lega scroll penuh; HP navigasi bawah + sheet menu indeks Romawi,
  tabel bisa digeser, label tidak overflow.
- Keadaan kosong menyebut sebabnya dan aksi utamanya tetap tampil
  (Tambah/Impor tidak hilang saat data kosong).
- Kontras teks WCAG AA di terang dan gelap, fokus keyboard terlihat,
  target sentuh memadai, gerak berhenti pada prefers-reduced-motion.
- Radius kecil (3–4px) seperti cetakan ledger; kapsul hanya untuk badge
  angka dan label status yang memang status.

Audit antislop-ui 15 Desember 2026 (v1.1.0) menghapus hero slogan, orb,
kapsul status, dan kartu seragam. Redesign Arsip Madrasah 16 Desember 2026
(v1.2.0) memberi identitas editorial yang khas madrasah dan menaikkan
kepadatan informasi. Tanda pisah panjang dalam Bahasa Indonesia
dipertahankan sebagai tanda baca yang sah, bukan pola slop.
