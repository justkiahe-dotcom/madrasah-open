import { createApp } from './app';
import { APP_DISPLAY_NAME, APP_VERSION, loadConfig } from './config';
import { closePool, getPool } from './db';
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

  const server = createApp(config);
  server.listen(config.port, config.host, () => {
    console.log(
      `${APP_DISPLAY_NAME} v${APP_VERSION} berjalan di http://${config.host}:${config.port}`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Menerima ${signal}, mematikan server...`);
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
