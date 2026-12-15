import path from 'node:path';

export const APP_NAME = 'lms-madrasah';
export const APP_DISPLAY_NAME = 'LMS Madrasah';
export const APP_VERSION = '0.1.0';

export interface Config {
  host: string;
  port: number;
  databaseUrl: string | null;
  webDist: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT tidak valid: ${env.PORT}`);
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    databaseUrl: env.DATABASE_URL?.trim() ? env.DATABASE_URL.trim() : null,
    // Produksi: server menyajikan build web dari apps/web/dist.
    // dist/index.js ada di apps/server/dist, jadi naik dua tingkat ke apps/.
    webDist: env.WEB_DIST ?? path.resolve(__dirname, '..', '..', 'web', 'dist'),
  };
}
