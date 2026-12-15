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
  nsm: string | null;
  address: string | null;
  isActive: boolean;
}

/** Satu semester dari GET /api/semesters (kontrak server). */
export interface Semester {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  isUnlocked: boolean;
  academicYearId: string;
  academicYearName: string;
  academicYearIsActive: boolean;
  label: string;
}

export interface SemestersResponse {
  data: Semester[];
  activeSemesterId: string | null;
}

/** Label semester yang aman ditampilkan meski label server kosong. */
export function semesterLabel(semester: Semester): string {
  if (semester.label?.trim()) return semester.label.trim();
  const parts = [semester.academicYearName, semester.name].filter(
    (part) => part && part.trim(),
  );
  return parts.length > 0 ? parts.join(' · ') : 'Semester';
}

const SELECTED_SEMESTER_KEY = 'madrasah-open-semester-id';

/**
 * Dipancarkan setelah admin mengubah daftar semester (buat tahun ajaran,
 * buka/tutup kunci, promosi) agar pemilih global di header memuat ulang
 * daftarnya tanpa memuat ulang halaman.
 */
export const SEMESTERS_CHANGED_EVENT = 'madrasah-open-semesters-changed';

export function notifySemestersChanged(): void {
  window.dispatchEvent(new Event(SEMESTERS_CHANGED_EVENT));
}

export function getSelectedSemesterId(): string | null {
  try {
    const value = localStorage.getItem(SELECTED_SEMESTER_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function setSelectedSemesterId(id: string | null): void {
  try {
    if (id) localStorage.setItem(SELECTED_SEMESTER_KEY, id);
    else localStorage.removeItem(SELECTED_SEMESTER_KEY);
  } catch {
    // Penyimpanan tidak tersedia (mode privat dsb.): pilihan hanya berlaku
    // selama halaman ini terbuka; server memakai semester aktif.
  }
}

/**
 * Endpoint yang tidak boleh dibatasi semester terpilih: daftar semester itu
 * sendiri (termasuk aktifkan/buka kunci/promosi — admin harus tetap bisa
 * mengubahnya saat sedang melihat semester lampau) dan autentikasi.
 */
function isSemesterExemptPath(path: string): boolean {
  return (
    path === '/api/semesters' ||
    path.startsWith('/api/semesters/') ||
    path.startsWith('/api/semesters?') ||
    path.startsWith('/api/auth/')
  );
}

/** Tambahkan ?semesterId=… ke path GET bila ada semester terpilih. */
function withSelectedSemesterQuery(path: string): string {
  const semesterId = getSelectedSemesterId();
  if (!semesterId) return path;
  if (!path.startsWith('/api/') || isSemesterExemptPath(path)) return path;
  if (/[?&]semesterId=/.test(path)) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}semesterId=${encodeURIComponent(semesterId)}`;
}

/** Header semester terpilih untuk permintaan tulis (non-GET). */
function selectedSemesterHeader(path: string): Record<string, string> {
  const semesterId = getSelectedSemesterId();
  if (!semesterId) return {};
  if (!path.startsWith('/api/') || isSemesterExemptPath(path)) return {};
  return { 'x-selected-semester-id': semesterId };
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
  const method = (options.method ?? 'GET').toUpperCase();
  const isGet = method === 'GET';
  const res = await fetch(isGet ? withSelectedSemesterQuery(path) : path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body && typeof options.body === 'string'
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...options.headers,
      // Semester terpilih selalu dari penyimpanan lokal, tidak bisa ditimpa
      // pemanggil: GET lewat query, tulis lewat header agar server bisa
      // menolak perubahan pada semester lampau yang terkunci.
      ...(isGet ? {} : selectedSemesterHeader(path)),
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
  const res = await fetch(withSelectedSemesterQuery(path), {
    credentials: 'same-origin',
  });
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

/** Unggah multipart dengan progres nyata (XMLHttpRequest). */
export function uploadWithProgress<T>(
  path: string,
  method: string,
  form: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, path);
    xhr.withCredentials = true;
    // Unggahan adalah permintaan tulis: kirim semester terpilih seperti
    // apiFetch non-GET agar semester lampau terkunci tetap terlindungi.
    for (const [name, value] of Object.entries(selectedSemesterHeader(path))) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as T);
        return;
      }
      const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
      reject(
        new ApiClientError(
          xhr.status,
          error?.code ?? 'unknown',
          error?.message ?? 'Unggahan gagal. Coba lagi.',
        ),
      );
    };
    xhr.onerror = () =>
      reject(new ApiClientError(0, 'network', 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.'));
    xhr.send(form);
  });
}

/** Kirim berkas mentah sebagai body (impor bank soal CSV/XLSX). */
export async function apiRawFile<T>(path: string, file: File): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      ...selectedSemesterHeader(path),
    },
    body: file,
  });
  if (!res.ok) return parseError(res);
  return (await res.json()) as T;
}
