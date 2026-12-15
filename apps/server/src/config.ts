import path from 'node:path';

export const APP_NAME = 'madrasah-open';
export const APP_DISPLAY_NAME = 'Madrasah Open';
export const APP_VERSION = '0.5.0';

export interface Config {
  host: string;
  port: number;
  databaseUrl: string | null;
  webDist: string;
  sessionTtlDays: number;
  cookieSecure: boolean;
  /** Folder data persisten (unggahan di <dataDir>/uploads). */
  dataDir: string;
  /** Batas ukuran satu berkas unggahan, dalam byte. */
  maxUploadBytes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT tidak valid: ${env.PORT}`);
  }
  const sessionTtlDays = Number(env.SESSION_TTL_DAYS ?? 7);
  if (!Number.isFinite(sessionTtlDays) || sessionTtlDays < 1 || sessionTtlDays > 90) {
    throw new Error(`SESSION_TTL_DAYS tidak valid: ${env.SESSION_TTL_DAYS}`);
  }
  const maxUploadMb = Number(env.MAX_UPLOAD_MB ?? 20);
  if (!Number.isFinite(maxUploadMb) || maxUploadMb < 1 || maxUploadMb > 200) {
    throw new Error(`MAX_UPLOAD_MB tidak valid: ${env.MAX_UPLOAD_MB}`);
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    databaseUrl: env.DATABASE_URL?.trim() ? env.DATABASE_URL.trim() : null,
    webDist: env.WEB_DIST ?? path.resolve(__dirname, '..', '..', 'web', 'dist'),
    sessionTtlDays,
    cookieSecure: env.COOKIE_SECURE === 'true',
    // Di Docker DATA_DIR=/data (volume app_data). Untuk pengembangan lokal
    // bawaan ./data relatif folder kerja server (sudah di .gitignore).
    dataDir: env.DATA_DIR?.trim()
      ? path.resolve(env.DATA_DIR.trim())
      : path.resolve(process.cwd(), 'data'),
    maxUploadBytes: Math.round(maxUploadMb * 1024 * 1024),
  };
}
