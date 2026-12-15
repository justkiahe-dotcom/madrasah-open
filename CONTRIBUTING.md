# Panduan Kontribusi

Terima kasih sudah mau membantu. Proyek ini dibuat agar madrasah MI, MTs, dan MA
punya LMS gratis yang bisa dipasang di server sendiri, dengan data anak tetap di
tangan madrasah.

## Cara mulai

1. Fork repo ini, lalu clone fork Anda.
2. Pasang dependensi: `npm install`
3. Jalankan server pengembangan: `npm run dev:server`
4. Di terminal lain, jalankan web: `npm run dev:web`
5. Sebelum membuka pull request, pastikan lulus:
   - `npm run typecheck`
   - `npm test`
   - `npm run build`

## Prinsip yang dijaga

- **Input sekali, pakai berkali-kali.** Jangan menambah form yang meminta data
  yang sudah ada di data master.
- **Ringan untuk lapangan.** Internet madrasah tidak stabil dan HP siswa spek
  rendah. Hindari aset eksternal dan dependensi berat tanpa alasan kuat.
- **Operator bukan orang IT.** Instalasi, update, dan backup harus bisa
  dilakukan tanpa SSH untuk operasi rutin.
- **Jujur soal integrasi.** Tidak ada janji sinkron otomatis EMIS/Dapodik;
  jalurnya impor/ekspor Excel. Jangan menyimpan kredensial operator EMIS.
- **Bahasa Indonesia** untuk antarmuka, pesan error, dan dokumentasi pemakai.
- **Data anak adalah data sensitif.** Jangan pernah memasukkan data siswa asli
  ke repo, issue, atau data contoh. Data contoh wajib fiktif dan ditandai jelas.

## Pull request

- Satu pull request untuk satu perubahan yang jelas.
- Jelaskan masalahnya, perubahannya, dan cara mengujinya.
- Perubahan skema database wajib lewat berkas migrasi bernomor baru di
  `apps/server/migrations/`, bukan mengubah migrasi yang sudah dirilis.
- Jangan commit berkas `.env`, kata sandi, atau token apa pun.

## Lisensi

Dengan berkontribusi, Anda setuju kontribusi Anda dilisensikan di bawah
Lisensi Madrasah Open 1.0 yang sama dengan proyek ini: kode sumber
terbuka, gratis untuk madrasah, bebas dipakai dan disebarluaskan, tetapi
tidak boleh dijual (termasuk biaya lisensi/akses/langganan untuk
perangkat lunak atau turunannya); jasa pemasangan, pelatihan, dukungan,
dan hosting berbayar diperbolehkan. Lihat [LICENSE](LICENSE). Catatan:
versi sampai dengan 0.5.0 sempat berlisensi MIT dan salinan versi itu
tetap tunduk pada MIT; lisensi baru berlaku mulai 0.6.0.
