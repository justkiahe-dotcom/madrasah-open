import { createApp } from './app';
import { APP_DISPLAY_NAME, APP_VERSION, loadConfig } from './config';
import { closePool, createPgDb, getPool } from './db';
import { processOutbox } from './notifications';
import { runMigrations } from './migrations';

async function main(): Promise<void> {
  const config = loadConfig();

  if (config.databaseUrl) {
    const applied = await runMigrations(getPool(config.databaseUrl));
    if (applied.length > 0) {
      console.log(`Migrasi database dijalankan: ${applied.join(', ')}`);
    } else {
      console.log('Database sudah mutakhir, tidak ada migrasi baru.');
    }
  } else {
    console.warn(
      'DATABASE_URL belum diatur: server jalan tanpa database (mode pengembangan tampilan).',
    );
  }

  // Worker antrean WhatsApp: berkala mengirim pesan yang sudah waktunya
  // (termasuk menyapu pengumuman penting terjadwal). Satu proses server
  // saja yang menjalankan worker ini; klaim baris di processOutbox
  // mencegah kiriman ganda bila interval tumpang tindih.
  let workerTimer: NodeJS.Timeout | null = null;
  const workerIntervalMs = config.notificationWorkerIntervalMs ?? 60000;
  if (config.databaseUrl && workerIntervalMs > 0) {
    const db = createPgDb(config.databaseUrl);
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const summary = await processOutbox(db, undefined, {
          secret: config.notificationSecret,
        });
        if (summary.sent > 0 || summary.failed > 0) {
          console.log(
            `Antrean WhatsApp: ${summary.sent} terkirim, ${summary.failed} gagal, ` +
            `${summary.retried} dijadwalkan ulang.`,
          );
        }
      } catch (error) {
        console.error('Worker antrean WhatsApp gagal:', error);
      } finally {
        running = false;
      }
    };
    workerTimer = setInterval(tick, workerIntervalMs);
    workerTimer.unref();
    void tick();
  }

  const server = createApp(config);
  server.listen(config.port, config.host, () => {
    console.log(
      `${APP_DISPLAY_NAME} v${APP_VERSION} berjalan di http://${config.host}:${config.port}`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Menerima ${signal}, mematikan server...`);
    if (workerTimer) clearInterval(workerTimer);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('Server gagal start:', error);
  process.exit(1);
});
