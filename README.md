# LMS Madrasah

LMS **gratis dan open source** untuk madrasah **MI, MTs, dan MA** dalam satu
sistem, dipasang di **server madrasah sendiri** (self-hosted) sehingga data
anak tetap di tangan madrasah.

> Nama "lms-madrasah" adalah nama kerja sementara. Nama produk final belum
> diputuskan.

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

Ini **fondasi awal (Fase 0)**, belum bisa dipakai madrasah sungguhan.

Sudah ada:

- Struktur repo monorepo: aplikasi web React + Vite + TypeScript (`apps/web`)
  dan server Node + TypeScript (`apps/server`) yang dalam produksi menyajikan
  build web, sehingga self-host cukup satu container aplikasi + PostgreSQL.
- Skema database awal: yayasan, unit MI/MTs/MA, tahun ajaran, pengguna dan
  role, guru, siswa, orang tua, rombel, mata pelajaran (termasuk katalog PAI),
  penugasan mengajar, dan log audit.
- Migrasi database bernomor yang dijalankan server saat start.
- Data contoh fiktif satu yayasan dengan unit MI, MTs, MA untuk mencoba.
- Endpoint `GET /health` dan `GET /api/info`.
- Dashboard web modern berbahasa Indonesia: sidebar dan kartu statistik,
  mode unit MI/MTs/MA, mode gelap/terang, responsif HP (navigasi bawah) dan
  PC (lega memanfaatkan lebar layar), status koneksi API tampil jujur.
  Angka di dashboard saat ini **data demo** dan modul yang belum dibangun
  ditandai **pratinjau/segera** — bukan fitur yang sudah berfungsi.
- Paket Docker Compose (aplikasi + PostgreSQL).
- Tes server dan CI GitHub Actions.

Belum ada (langkah berikutnya, urut):

1. Autentikasi dan otorisasi sungguhan (struktur pengguna/role sudah siap;
   sengaja belum dibuat setengah jadi).
2. Data master dan impor Excel siswa/guru/rombel.
3. Jadwal, absensi, jurnal mengajar.
4. Materi/tugas, bank soal dan CBT.
5. Buku nilai dan ekspor template RDM.
6. Portal orang tua dan notifikasi WhatsApp.
7. Update dan backup dari dalam aplikasi.

## Cara pasang (Docker, untuk server madrasah)

Syarat: server/VPS kecil dengan Docker dan Docker Compose.

```bash
git clone <alamat-repo-ini> lms-madrasah
cd lms-madrasah
cp .env.example .env
# Edit .env: ganti POSTGRES_PASSWORD dengan kata sandi acak yang kuat.
docker compose up -d --build
```

Lalu buka `http://alamat-server:3000`. Server menjalankan migrasi database
otomatis saat start.

Data contoh (fiktif) hanya dimasukkan bila diminta, tidak otomatis:

```bash
docker compose exec app npm run db:seed --workspace=@lms-madrasah/server
```

Data contoh membuat akun admin demo `admin` dengan kata sandi
`admin-demo-123`. Akun ini **hanya untuk mencoba di lokal/demo, wajib diganti
atau dihapus** sebelum instalasi dipakai sungguhan. Jangan jalankan seed di
server produksi yang sudah berisi data asli.

Untuk pemakaian sungguhan, pasang reverse proxy HTTPS di depan aplikasi
(misalnya Caddy atau Nginx) dan jadwalkan backup volume database.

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

MIT — bebas dipakai siapa saja, termasuk untuk keperluan komersial. Lihat
[LICENSE](LICENSE). Panduan berkontribusi ada di [CONTRIBUTING.md](CONTRIBUTING.md).
