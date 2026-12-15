import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { APP_DISPLAY_NAME, APP_NAME, APP_VERSION, type Config } from './config';
import { checkDatabase } from './db';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendError(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(res, status, { error: { code, message } });
}

function serveStatic(config: Config, urlPath: string, res: http.ServerResponse): boolean {
  const indexFile = path.join(config.webDist, 'index.html');
  if (!fs.existsSync(indexFile)) return false;

  const requested = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(config.webDist, requested));
  // Cegah path traversal keluar dari folder build web.
  if (!filePath.startsWith(path.normalize(config.webDist))) {
    sendError(res, 403, 'forbidden', 'Akses ditolak.');
    return true;
  }

  const target =
    fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : indexFile;
  const ext = path.extname(target);
  const isIndex = target === indexFile;
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    // index.html tidak boleh di-cache agar update langsung terlihat;
    // aset ber-hash dari Vite aman di-cache lama.
    'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(target).pipe(res);
  return true;
}

export function createApp(config: Config): http.Server {
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === '/health' || pathname === '/api/info') {
        if (req.method !== 'GET') {
          sendError(res, 405, 'method_not_allowed', 'Metode tidak diizinkan.');
          return;
        }
        if (pathname === '/health') {
          sendJson(res, 200, {
            status: 'ok',
            service: APP_NAME,
            version: APP_VERSION,
            time: new Date().toISOString(),
          });
          return;
        }
        const database = await checkDatabase(config.databaseUrl);
        sendJson(res, 200, {
          name: APP_NAME,
          displayName: APP_DISPLAY_NAME,
          version: APP_VERSION,
          description:
            'LMS gratis dan open source untuk madrasah MI, MTs, dan MA, dipasang di server madrasah sendiri.',
          database: { status: database },
          auth: 'belum_tersedia',
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendError(res, 404, 'not_found', 'Endpoint tidak ditemukan.');
        return;
      }

      if (req.method === 'GET' && serveStatic(config, pathname, res)) {
        return;
      }

      sendError(
        res,
        404,
        'not_found',
        'Halaman tidak ditemukan. Build web belum tersedia di server ini.',
      );
    } catch (error) {
      console.error('Kesalahan server:', error);
      if (!res.headersSent) {
        sendError(res, 500, 'internal_error', 'Terjadi kesalahan di server.');
      } else {
        res.end();
      }
    }
  });
}
