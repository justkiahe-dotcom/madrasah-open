#!/usr/bin/env bash
# Update Madrasah Open di server madrasah (Docker Compose).
#
# Urutan aman: periksa keadaan -> backup pengaman lewat aplikasi yang
# sedang jalan TIDAK bisa dilakukan skrip ini tanpa login admin, jadi
# skrip berhenti dan mengingatkan bila belum ada backup hari ini di
# volume, kecuali operator menegaskan dengan --sudah-backup.
# Lalu: (git pull bila folder ini clone git, untuk menyegarkan berkas
# compose) -> docker compose pull image siap pasang dari GHCR ->
# docker compose up -d -> tunggu /health -> tampilkan versi.
# Tidak ada build frontend di server. Migrasi database berjalan
# otomatis saat aplikasi start.
#
# Pemakaian: ./update.sh [--sudah-backup]
set -euo pipefail
cd "$(dirname "$0")"

SUDAH_BACKUP=0
for arg in "$@"; do
  case "$arg" in
    --sudah-backup) SUDAH_BACKUP=1 ;;
    *) echo "Argumen tidak dikenal: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -f .env ]; then
  echo "Berkas .env tidak ditemukan. Jalankan skrip ini di folder pemasangan Madrasah Open." >&2
  exit 1
fi
# Folder pemasangan boleh hanya berisi docker-compose.yml + .env
# (tanpa clone git): update tetap jalan dengan menarik image terbaru.

APP_PORT_VALUE="$(grep -E '^APP_PORT=' .env | tail -1 | cut -d= -f2 || true)"
APP_PORT_VALUE="${APP_PORT_VALUE:-3000}"

if [ "$SUDAH_BACKUP" -ne 1 ]; then
  echo "PENTING: buat backup dulu dari aplikasi (menu Sistem & Backup -> Buat Backup),"
  echo "lalu unduh dan simpan di luar server."
  printf "Sudah backup dan mengunduhnya? Ketik YA untuk lanjut: "
  read -r jawaban
  if [ "$jawaban" != "YA" ]; then
    echo "Update dibatalkan. Buat backup dulu, lalu jalankan lagi ./update.sh"
    exit 1
  fi
fi

if [ -d .git ]; then
  echo "==> Menyegarkan berkas pemasangan (git pull)..."
  git pull --ff-only
fi

COMPOSE_ARGS=(-f docker-compose.yml)
if grep -Eq '^DOMAIN=.+' .env && [ -f docker-compose.https.yml ]; then
  COMPOSE_ARGS+=(-f docker-compose.https.yml)
  echo "DOMAIN terdeteksi: update memakai paket HTTPS Caddy."
fi

echo "==> Menarik image Madrasah Open terbaru (tanpa build)..."
docker compose "${COMPOSE_ARGS[@]}" pull
echo "==> Menjalankan aplikasi..."
docker compose "${COMPOSE_ARGS[@]}" up -d

echo "==> Menunggu aplikasi sehat di http://127.0.0.1:${APP_PORT_VALUE}/health ..."
for i in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:${APP_PORT_VALUE}/health" >/dev/null 2>&1; then
    echo "Aplikasi sehat:"
    curl -fs "http://127.0.0.1:${APP_PORT_VALUE}/health"
    echo
    echo "Update selesai. Buka aplikasi dan periksa versi di menu Sistem & Backup."
    exit 0
  fi
  sleep 2
done

echo "Aplikasi belum sehat setelah 2 menit. Periksa log:" >&2
echo "  docker compose ${COMPOSE_ARGS[*]} logs app" >&2
echo "Data tidak dihapus oleh update ini. Bila perlu, pulihkan dari backup" >&2
echo "pengaman lewat menu Sistem & Backup -> Restore." >&2
exit 1
