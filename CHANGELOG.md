# Changelog

Catatan perubahan Madrasah Open. Rilis sebelum 1.2.1 tercatat di
[GitHub Releases](https://github.com/justkiahe-dotcom/madrasah-open/releases).

## 1.2.1

Paket siap pasang tanpa build frontend di server madrasah.

- Image Docker resmi diterbitkan otomatis ke GitHub Container Registry:
  `ghcr.io/justkiahe-dotcom/madrasah-open` (tag `latest`, versi, dan sha).
- `docker-compose.yml` sekarang menarik image siap pasang itu; pemasangan
  cukup `docker compose pull && docker compose up -d`. Server madrasah
  tidak lagi membutuhkan Node.js/npm dan tidak membangun frontend.
  Versi image bisa dikunci lewat `MADRASAH_IMAGE_TAG` di `.env`.
- Yang mau membangun dari kode sumber memakai override baru
  `docker-compose.build.yml`.
- `update.sh` menarik image terbaru (bukan build ulang) dan tetap
  mengingatkan backup pengaman dulu; folder pemasangan tidak harus
  berupa clone git, cukup `docker-compose.yml` + `.env`.
- Pemasangan manual tanpa Docker yang lupa menjalankan build frontend
  sekarang mendapat pesan jelas berbahasa Indonesia (503
  `web_not_built`) yang mengarahkan ke Docker siap pasang atau
  `npm ci && npm run build`, bukan lagi halaman 404 membingungkan.
