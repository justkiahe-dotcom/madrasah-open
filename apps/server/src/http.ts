import type http from 'node:http';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

export function sendError(res: http.ServerResponse, error: ApiError): void {
  sendJson(res, error.status, {
    error: { code: error.code, message: error.message, fields: error.fields },
  });
}

export async function readBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) {
      throw new ApiError(413, 'payload_too_large', 'Berkas atau data yang dikirim terlalu besar.');
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function readJson<T = Record<string, unknown>>(
  req: http.IncomingMessage,
): Promise<T> {
  const body = await readBody(req, 1024 * 1024);
  if (body.length === 0) return {} as T;
  try {
    return JSON.parse(body.toString('utf8')) as T;
  } catch {
    throw new ApiError(400, 'invalid_json', 'Data yang dikirim tidak valid.');
  }
}

export function clientIp(req: http.IncomingMessage, trustProxy = false): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (trustProxy && typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? '';
}

/** Tolak permintaan ubah-data lintas situs (pelengkap cookie SameSite=Lax). */
export function assertSameOrigin(req: http.IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  try {
    if (new URL(origin).host !== host) {
      throw new ApiError(403, 'forbidden', 'Permintaan lintas situs ditolak.');
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(403, 'forbidden', 'Permintaan lintas situs ditolak.');
  }
}
