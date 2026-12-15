export interface User {
  id: string;
  username: string;
  displayName: string;
  role: string;
  roleLabel: string;
  institutionId: string | null;
  unitId: string | null;
  mustChangePassword: boolean;
}

export interface Unit {
  id: string;
  institutionId: string;
  level: 'MI' | 'MTs' | 'MA';
  name: string;
  code: string;
  npsn: string | null;
  address: string | null;
  isActive: boolean;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<never> {
  let message = 'Terjadi kesalahan. Coba lagi.';
  let code = 'unknown';
  try {
    const body = await res.json();
    message = body?.error?.message ?? message;
    code = body?.error?.code ?? code;
  } catch {
    // Abaikan: pakai pesan umum.
  }
  throw new ApiClientError(res.status, code, message);
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body && typeof options.body === 'string'
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...options.headers,
    },
  });
  if (!res.ok) return parseError(res);
  return (await res.json()) as T;
}

export function apiJson<T>(path: string, method: string, body?: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function downloadFile(path: string): Promise<void> {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) return parseError(res);
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = match?.[1] ?? 'unduhan';
  anchor.click();
  URL.revokeObjectURL(url);
}
