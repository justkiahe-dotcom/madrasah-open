import path from 'node:path';

export const APP_NAME = 'lms-madrasah';
export const APP_DISPLAY_NAME = 'LMS Madrasah';
export const APP_VERSION = '0.3.0';

export interface Config {
  host: string;
  port: number;
  databaseUrl: string | null;
  webDist: string;
  sessionTtlDays: number;
  cookieSecure: boolean;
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
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    databaseUrl: env.DATABASE_URL?.trim() ? env.DATABASE_URL.trim() : null,
    webDist: env.WEB_DIST ?? path.resolve(__dirname, '..', '..', 'web', 'dist'),
    sessionTtlDays,
    cookieSecure: env.COOKIE_SECURE === 'true',
  };
}
