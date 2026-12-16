# HTTPS produksi dan uji beban lokal

Panduan ini untuk operator yang memasang Madrasah Open di VPS/server
madrasah dan ingin pengguna membuka aplikasi lewat HTTPS, bukan
`http://alamat-server:3000`.

## Syarat HTTPS

1. Madrasah mempunyai domain/subdomain, misalnya `lms.madrasah.sch.id`.
2. DNS domain itu menunjuk ke alamat IP publik server.
3. Port **80** dan **443** terbuka ke server. Port 80 dipakai Caddy untuk
   mengambil dan memperbarui sertifikat HTTPS otomatis.
4. Docker dan Docker Compose sudah terpasang.

Jangan membuka port database PostgreSQL ke internet. Paket ini juga
mengikat port aplikasi hanya ke `127.0.0.1`, jadi dari internet aplikasi
hanya bisa diakses lewat Caddy HTTPS.

## Menyalakan HTTPS

Di berkas `.env`, tambahkan:

```dotenv
DOMAIN=lms.madrasah.sch.id
```

Lalu jalankan:

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml pull
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Buka `https://lms.madrasah.sch.id`. Paket HTTPS otomatis mengaktifkan
`COOKIE_SECURE=true` dan `TRUST_PROXY=true` untuk aplikasi. Sertifikat
disimpan di volume Docker `caddy_data`; jangan hapus volume itu saat
membersihkan Docker, atau Caddy harus mengambil sertifikat baru.

Setup admin pertama tetap memakai perintah yang sama seperti panduan
utama:

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml exec app npm run db:setup --workspace=@madrasah-open/server
```

Setelah berhasil, hapus `SETUP_ADMIN_PASSWORD` dari `.env`.

## Update bila memakai HTTPS

`./update.sh` mengenali `DOMAIN=` di `.env` dan otomatis memakai kedua
berkas Compose. Tetap buat backup dari menu **Sistem & Backup** sebelum
update, lalu unduh arsipnya ke luar server.

## Bila HTTPS belum bisa dibuka

- Periksa DNS sudah menunjuk ke server yang benar.
- Periksa firewall VPS/router membuka port 80 dan 443.
- Lihat log Caddy:

  ```bash
  docker compose -f docker-compose.yml -f docker-compose.https.yml logs caddy
  ```

- Pastikan tidak ada program lain memakai port 80/443 di server.
- Aplikasi lokal tetap bisa dicek dari server sendiri:

  ```bash
  curl http://127.0.0.1:3000/health
  ```

## Uji beban lokal

Skrip bawaan tidak butuh paket tambahan:

```bash
npm run load:test -- --url http://127.0.0.1:3000 --requests 500 --concurrency 50
```

Skrip menguji `/health`, `/ready`, dan `/api/info`, lalu melaporkan
permintaan/detik, jumlah galat, status HTTP, serta p50/p95/p99 waktu
respons. Target selain localhost ditolak kecuali operator menambahkan
`--saya-paham-ini-produksi`; jangan menguji beban server orang lain.

Batas jujur: hasil skrip ini **bukan** bukti aplikasi sanggup CBT
ratusan siswa bersamaan. Endpoint publik tidak mewakili login massal,
membuka soal bergambar, autosave jawaban, dan submit serentak. Sebelum
ujian besar, lakukan gladi di server dan jaringan yang mirip produksi
dengan akun serta soal contoh, naikkan jumlah peserta bertahap, dan
catat galat serta waktu responsnya. Jangan menjanjikan angka kapasitas
hanya dari uji endpoint publik.
