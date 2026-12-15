import crypto from 'node:crypto';
import { audit, requireRole, type CurrentUser } from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import {
  ADMIN_ROLES,
  institutionOrThrow,
  isUuid,
  nullableStr,
  pageParams,
  paged,
  str,
} from './master';

/*
 * Notifikasi WhatsApp orang tua (blueprint 5.3, 5.8, 5.9).
 *
 * Gateway dipilih dan dibayar madrasah sendiri; aplikasi menyediakan
 * konektornya: webhook generik, Fonnte, atau WAHA. Semua pesan melewati
 * antrean notification_outbox agar:
 * - tidak ada pesan ganda (dedupe_key unik),
 * - kegagalan kirim dicoba ulang dengan jeda 1 menit, 5 menit, 30 menit,
 *   2 jam (maksimal 5 percobaan), lalu berhenti sebagai 'failed',
 * - jam tenang 21.00-05.00 Asia/Jakarta menunda pesan biasa (pesan
 *   penting tetap jalan),
 * - admin bisa melihat antrean dan mencoba ulang dari panel,
 * - orang tua bisa berhenti berlangganan per jenis pesan.
 *
 * Token gateway disimpan terenkripsi AES-256-GCM dengan kunci dari env
 * NOTIFICATION_SECRET. Bila secret itu kosong, penyimpanan token DITOLAK
 * dengan pesan jelas — aplikasi tidak mengarang kunci turunan dari
 * DATABASE_URL atau rahasia lain. Token tidak pernah keluar lewat API,
 * hanya 4 karakter terakhirnya (masked).
 */

export const NOTIFICATION_KINDS = [
  'attendance',
  'announcement',
  'grade_published',
  'assignment',
  'leave_decision',
  'ramadhan',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number] | 'test';

export const NOTIFICATION_KIND_LABELS: Record<string, string> = {
  attendance: 'Ketidakhadiran anak',
  announcement: 'Pengumuman penting',
  grade_published: 'Nilai diterbitkan',
  assignment: 'Tugas baru',
  leave_decision: 'Keputusan izin/sakit',
  ramadhan: 'Pengingat agenda Ramadhan',
  test: 'Pesan uji',
};

export const NOTIFICATION_PROVIDERS = ['none', 'webhook', 'fonnte', 'waha'] as const;
export type NotificationProvider = (typeof NOTIFICATION_PROVIDERS)[number];

export const DEFAULT_TEMPLATES: Record<string, string> = {
  attendance:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Kami mengabarkan bahwa {namaAnak} " +
    'tercatat {status} pada {tanggal} di {madrasah}. ' +
    'Bila ada keterangan tambahan, silakan hubungi wali kelas. Terima kasih.',
  announcement:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Pengumuman penting dari {madrasah}: " +
    '{judul}. {isi}',
  grade_published:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Nilai {mapel} semester {semester} " +
    'untuk {namaAnak} sudah diterbitkan di {madrasah}. ' +
    'Silakan masuk ke portal orang tua untuk melihatnya. Terima kasih.',
  assignment:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Ada tugas baru {mapel} untuk " +
    '{namaAnak} (rombel {rombel}): "{judul}", tenggat {tenggat}. ' +
    'Mohon bantuannya mengingatkan ananda. Terima kasih.',
  leave_decision:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Pengajuan {status} untuk {namaAnak} " +
    'pada {tanggal} di {madrasah} telah {keputusan}. {catatan}',
  ramadhan:
    "Assalamu'alaikum Bapak/Ibu {namaOrangTua}. Pengingat agenda Ramadhan " +
    'dari {madrasah} untuk {namaAnak}: "{judul}" pada {tanggal}. {isi} ' +
    'Terima kasih.',
  test: 'Pesan uji dari {madrasah}. Gateway WhatsApp madrasah sudah terhubung.',
};

/** Variabel templat yang dikenal, untuk ditampilkan ke admin di web. */
export const TEMPLATE_VARIABLES = [
  'namaAnak', 'namaOrangTua', 'madrasah', 'tanggal', 'judul', 'isi',
  'rombel', 'mapel', 'status', 'keputusan', 'catatan', 'tenggat', 'semester',
];

export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export const DEFAULT_QUIET_HOURS: QuietHours = {
  enabled: true,
  start: '21:00',
  end: '05:00',
};

const MAX_ATTEMPTS = 5;
/** Jeda sebelum percobaan berikutnya: 1 menit, 5 menit, 30 menit, 2 jam. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const FONNTE_DEFAULT_URL = 'https://api.fonnte.com/send';

/* ================= Nomor telepon ================= */

/**
 * Normalisasi nomor Indonesia ke format internasional tanpa '+'.
 * 0812..., +62 812..., 62812..., dan 812... menjadi 62812...
 * Mengembalikan null bila bukan nomor ponsel Indonesia yang masuk akal.
 */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  let digits = String(input).replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.startsWith('62')) {
    // sudah internasional
  } else if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  } else {
    return null;
  }
  // Ponsel Indonesia: 628 diikuti 7-12 digit.
  if (!/^628\d{7,12}$/.test(digits)) return null;
  return digits;
}

/* ================= Enkripsi token ================= */

function resolveSecret(explicit?: string | null): string | null {
  if (explicit !== undefined) return explicit?.trim() ? explicit.trim() : null;
  const fromEnv = process.env.NOTIFICATION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  // Mode tes saja: kunci tetap agar tes tidak bergantung env mesin.
  // Produksi (NODE_ENV bukan 'test') tanpa secret = token ditolak.
  if (process.env.NODE_ENV === 'test') return 'madrasah-open-kunci-tes-saja';
  return null;
}

export function notificationSecretConfigured(explicit?: string | null): boolean {
  return resolveSecret(explicit) !== null;
}

function encryptionKey(secret: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.from('madrasah-open-notification', 'utf8'),
      Buffer.from('token-gateway-whatsapp', 'utf8'),
      32,
    ),
  );
}

/** Enkripsi AES-256-GCM. Format simpan: v1:<iv b64>:<tag b64>:<cipher b64>. */
export function encryptToken(token: string, secret?: string | null): string {
  const resolved = resolveSecret(secret);
  if (!resolved) {
    throw new ApiError(
      400,
      'notification_secret_missing',
      'NOTIFICATION_SECRET belum diatur di server, jadi token gateway tidak bisa ' +
        'disimpan dengan aman. Atur variabel itu di .env server lalu mulai ulang aplikasi.',
      { token: 'Atur NOTIFICATION_SECRET di server terlebih dahulu.' },
    );
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(resolved), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

export function decryptToken(stored: string, secret?: string | null): string {
  const resolved = resolveSecret(secret);
  if (!resolved) {
    throw new Error(
      'NOTIFICATION_SECRET belum diatur di server, token gateway tidak bisa dibaca.',
    );
  }
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format token gateway tersimpan tidak dikenal.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(resolved),
    Buffer.from(parts[1], 'base64'),
  );
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function maskedToken(last4: string | null): string | null {
  return last4 ? `••••${last4}` : null;
}

/* ================= Templat & format ================= */

export function renderTemplate(
  template: string,
  variables: Record<string, string>,
): string {
  return template
    .replace(/\{([a-zA-Z]+)\}/g, (_match, name: string) => variables[name] ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

/** '2026-12-15' -> '15 Desember 2026'. */
export function formatTanggalId(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return `${Number(match[3])} ${MONTHS_ID[Number(match[2]) - 1]} ${match[1]}`;
}

/** ISO -> '15 Desember 2026 pukul 23.59 WIB'. */
export function formatDateTimeWib(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')} pukul ${get('hour')}.${get('minute')} WIB`;
}

/* ================= Jam tenang (Asia/Jakarta) ================= */

function minutesOfDay(hhmm: string): number {
  const [hour, minute] = hhmm.split(':').map(Number);
  return (hour || 0) * 60 + (minute || 0);
}

/** Menit dalam hari menurut Asia/Jakarta (UTC+7, tanpa DST). */
function wibMinutes(now: Date): number {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return wib.getUTCHours() * 60 + wib.getUTCMinutes();
}

export function isQuietTime(now: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled) return false;
  const start = minutesOfDay(quiet.start);
  const end = minutesOfDay(quiet.end);
  if (start === end) return false;
  const current = wibMinutes(now);
  return start < end
    ? current >= start && current < end
    : current >= start || current < end;
}

/** Waktu berakhirnya jam tenang berikutnya (UTC), untuk next_attempt_at. */
export function quietEndsAt(now: Date, quiet: QuietHours): Date {
  const end = minutesOfDay(quiet.end);
  const wibNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const candidate = new Date(Date.UTC(
    wibNow.getUTCFullYear(), wibNow.getUTCMonth(), wibNow.getUTCDate(),
    Math.floor(end / 60), end % 60, 0, 0,
  ));
  if (candidate.getTime() <= wibNow.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return new Date(candidate.getTime() - 7 * 60 * 60 * 1000);
}

/* ================= Pengaturan ================= */

export interface NotificationSettingsRow {
  institution_id: string;
  provider: NotificationProvider;
  base_url: string | null;
  session_name: string;
  token_encrypted: string | null;
  token_last4: string | null;
  enabled_kinds: Record<string, boolean>;
  templates: Record<string, string>;
  quiet_hours: QuietHours;
  updated_at: string | null;
}

export async function loadSettings(
  db: Db,
  institutionId: string,
): Promise<NotificationSettingsRow> {
  const result = await db.query<NotificationSettingsRow>(
    `SELECT institution_id, provider, base_url, session_name, token_encrypted,
            token_last4, enabled_kinds, templates, quiet_hours, updated_at
     FROM notification_settings WHERE institution_id = $1`,
    [institutionId],
  );
  const row = result.rows[0];
  if (!row) {
    return {
      institution_id: institutionId,
      provider: 'none',
      base_url: null,
      session_name: 'default',
      token_encrypted: null,
      token_last4: null,
      enabled_kinds: {},
      templates: {},
      quiet_hours: { ...DEFAULT_QUIET_HOURS },
      updated_at: null,
    };
  }
  return {
    ...row,
    enabled_kinds: row.enabled_kinds ?? {},
    templates: row.templates ?? {},
    quiet_hours: { ...DEFAULT_QUIET_HOURS, ...(row.quiet_hours ?? {}) },
  };
}

export function effectiveEnabledKinds(
  settings: NotificationSettingsRow,
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const kind of NOTIFICATION_KINDS) {
    result[kind] = settings.enabled_kinds[kind] !== false;
  }
  return result;
}

export function effectiveTemplates(
  settings: NotificationSettingsRow,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const kind of [...NOTIFICATION_KINDS, 'test']) {
    const custom = settings.templates[kind];
    result[kind] = typeof custom === 'string' && custom.trim()
      ? custom
      : DEFAULT_TEMPLATES[kind];
  }
  return result;
}

function publicSettings(
  settings: NotificationSettingsRow,
  secret?: string | null,
): Record<string, unknown> {
  return {
    provider: settings.provider,
    baseUrl: settings.base_url,
    sessionName: settings.session_name,
    hasToken: Boolean(settings.token_encrypted),
    tokenMasked: maskedToken(settings.token_last4),
    enabledKinds: effectiveEnabledKinds(settings),
    templates: effectiveTemplates(settings),
    defaultTemplates: DEFAULT_TEMPLATES,
    templateVariables: TEMPLATE_VARIABLES,
    quietHours: settings.quiet_hours,
    secretConfigured: notificationSecretConfigured(secret),
    kinds: NOTIFICATION_KINDS.map((kind) => ({
      kind,
      label: NOTIFICATION_KIND_LABELS[kind],
    })),
    providers: [...NOTIFICATION_PROVIDERS],
    updatedAt: settings.updated_at,
  };
}

export async function getNotificationSettings(
  db: Db,
  user: CurrentUser,
  secret?: string | null,
) {
  requireRole(user, [...ADMIN_ROLES, 'principal']);
  const institutionId = await institutionOrThrow(db, user);
  return { data: publicSettings(await loadSettings(db, institutionId), secret) };
}

function validHttpUrl(value: string, field: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError(400, 'validation', `${label} harus alamat URL yang valid.`, {
      [field]: 'URL tidak valid.',
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ApiError(400, 'validation', `${label} harus diawali http:// atau https://.`, {
      [field]: 'Harus http:// atau https://.',
    });
  }
  return value.replace(/\/+$/, '');
}

function validClock(value: unknown, field: string, label: string): string {
  const text = str(value);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) {
    throw new ApiError(400, 'validation', `${label} harus format HH:MM.`, {
      [field]: 'Format HH:MM.',
    });
  }
  return text;
}

export async function updateNotificationSettings(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  secret?: string | null,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const current = await loadSettings(db, institutionId);

  const provider = body.provider === undefined
    ? current.provider
    : str(body.provider) as NotificationProvider;
  if (!NOTIFICATION_PROVIDERS.includes(provider)) {
    throw new ApiError(
      400, 'validation',
      'Provider harus salah satu dari: none, webhook, fonnte, waha.',
      { provider: 'Tidak dikenal.' },
    );
  }

  let baseUrl = body.baseUrl === undefined ? current.base_url : nullableStr(body.baseUrl);
  if (baseUrl) baseUrl = validHttpUrl(baseUrl, 'baseUrl', 'Alamat gateway');
  if ((provider === 'webhook' || provider === 'waha') && !baseUrl) {
    throw new ApiError(
      400, 'validation',
      provider === 'webhook'
        ? 'Alamat webhook wajib diisi untuk provider webhook.'
        : 'Alamat server WAHA wajib diisi untuk provider WAHA.',
      { baseUrl: 'Wajib diisi.' },
    );
  }

  const sessionName = body.sessionName === undefined
    ? current.session_name
    : str(body.sessionName) || 'default';
  if (sessionName.length > 100) {
    throw new ApiError(400, 'validation', 'Nama sesi WAHA terlalu panjang.');
  }

  // Token: tidak dikirim = tetap; clearToken = hapus; string = ganti.
  let tokenEncrypted = current.token_encrypted;
  let tokenLast4 = current.token_last4;
  if (body.clearToken === true) {
    tokenEncrypted = null;
    tokenLast4 = null;
  } else if (body.token !== undefined && body.token !== null && str(body.token) !== '') {
    const token = str(body.token);
    if (token.length > 1000) {
      throw new ApiError(400, 'validation', 'Token gateway terlalu panjang.');
    }
    tokenEncrypted = encryptToken(token, secret); // menolak bila secret kosong
    tokenLast4 = token.slice(-4);
  }

  if (provider === 'fonnte' && !tokenEncrypted) {
    throw new ApiError(
      400, 'validation',
      'Token Fonnte wajib diisi untuk provider Fonnte.',
      { token: 'Wajib diisi untuk Fonnte.' },
    );
  }

  const enabledKinds = { ...current.enabled_kinds };
  if (body.enabledKinds !== undefined) {
    if (typeof body.enabledKinds !== 'object' || body.enabledKinds === null) {
      throw new ApiError(400, 'validation', 'enabledKinds harus objek per jenis notifikasi.');
    }
    for (const [kind, value] of Object.entries(body.enabledKinds as Record<string, unknown>)) {
      if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) {
        throw new ApiError(400, 'validation', `Jenis notifikasi tidak dikenal: ${kind}.`);
      }
      if (typeof value !== 'boolean') {
        throw new ApiError(400, 'validation', `enabledKinds.${kind} harus true atau false.`);
      }
      enabledKinds[kind] = value;
    }
  }

  const templates = { ...current.templates };
  if (body.templates !== undefined) {
    if (typeof body.templates !== 'object' || body.templates === null) {
      throw new ApiError(400, 'validation', 'templates harus objek per jenis notifikasi.');
    }
    for (const [kind, value] of Object.entries(body.templates as Record<string, unknown>)) {
      if (![...NOTIFICATION_KINDS, 'test'].includes(kind)) {
        throw new ApiError(400, 'validation', `Jenis notifikasi tidak dikenal: ${kind}.`);
      }
      if (value === null || str(value) === '') {
        delete templates[kind]; // kosong = kembali ke templat bawaan
      } else {
        const text = str(value);
        if (text.length > 2000) {
          throw new ApiError(400, 'validation', `Templat ${kind} maksimal 2000 karakter.`);
        }
        templates[kind] = text;
      }
    }
  }

  const quietHours: QuietHours = { ...current.quiet_hours };
  if (body.quietHours !== undefined) {
    if (typeof body.quietHours !== 'object' || body.quietHours === null) {
      throw new ApiError(400, 'validation', 'quietHours harus objek {enabled, start, end}.');
    }
    const input = body.quietHours as Record<string, unknown>;
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') {
        throw new ApiError(400, 'validation', 'quietHours.enabled harus true atau false.');
      }
      quietHours.enabled = input.enabled;
    }
    if (input.start !== undefined) {
      quietHours.start = validClock(input.start, 'quietHours.start', 'Jam mulai tenang');
    }
    if (input.end !== undefined) {
      quietHours.end = validClock(input.end, 'quietHours.end', 'Jam selesai tenang');
    }
  }

  await db.query(
    `INSERT INTO notification_settings
       (institution_id, provider, base_url, session_name, token_encrypted,
        token_last4, enabled_kinds, templates, quiet_hours, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10)
     ON CONFLICT (institution_id) DO UPDATE SET
       provider = EXCLUDED.provider, base_url = EXCLUDED.base_url,
       session_name = EXCLUDED.session_name,
       token_encrypted = EXCLUDED.token_encrypted,
       token_last4 = EXCLUDED.token_last4,
       enabled_kinds = EXCLUDED.enabled_kinds,
       templates = EXCLUDED.templates,
       quiet_hours = EXCLUDED.quiet_hours,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [
      institutionId, provider, baseUrl, sessionName, tokenEncrypted, tokenLast4,
      JSON.stringify(enabledKinds), JSON.stringify(templates),
      JSON.stringify(quietHours), user.id,
    ],
  );
  const saved = await loadSettings(db, institutionId);
  // Audit tanpa token: hanya provider/alamat/jenis yang berubah.
  await audit(db, user, 'update', 'notification_settings', institutionId,
    { provider: current.provider, baseUrl: current.base_url },
    { provider: saved.provider, baseUrl: saved.base_url, hasToken: Boolean(saved.token_encrypted) });
  return publicSettings(saved, secret);
}

/* ================= Antrean (enqueue) ================= */

export interface EnqueueInput {
  institutionId: string;
  guardianId?: string | null;
  studentId?: string | null;
  phone: string | null;
  kind: NotificationKind;
  title: string;
  body: string;
  dedupeKey: string;
  relatedType?: string | null;
  relatedId?: string | null;
  important?: boolean;
  now?: Date;
  /** Lewati cek jenis aktif & preferensi (pesan uji admin). */
  bypassGates?: boolean;
  settings?: NotificationSettingsRow;
}

export interface EnqueueResult {
  id: string | null;
  status: 'queued' | 'failed' | 'skipped' | 'deduped';
  reason?: string;
}

export async function enqueueNotification(
  db: Db,
  input: EnqueueInput,
): Promise<EnqueueResult> {
  const now = input.now ?? new Date();
  const settings = input.settings ?? (await loadSettings(db, input.institutionId));

  if (!input.bypassGates && input.kind !== 'test') {
    if (settings.enabled_kinds[input.kind] === false) {
      return { id: null, status: 'skipped', reason: 'disabled_by_admin' };
    }
    if (input.guardianId) {
      const preference = await db.query<{ enabled: boolean }>(
        `SELECT enabled FROM notification_preferences
         WHERE guardian_id = $1 AND kind = $2`,
        [input.guardianId, input.kind],
      );
      if (preference.rows[0] && preference.rows[0].enabled === false) {
        return { id: null, status: 'skipped', reason: 'unsubscribed' };
      }
    }
  }

  const phone = normalizePhone(input.phone ?? '');
  const important = Boolean(input.important);
  let status: 'queued' | 'failed' = 'queued';
  let lastError: string | null = null;
  let nextAttemptAt = now;
  if (!phone) {
    // Nomor tidak valid: gagal permanen, tercatat agar admin bisa memperbaiki
    // data nomor orang tua. Tidak dicoba ulang otomatis.
    status = 'failed';
    lastError = `Nomor WhatsApp tidak valid: ${input.phone ?? '(kosong)'}. Perbaiki nomor orang tua di data master.`;
  } else if (!important && isQuietTime(now, settings.quiet_hours)) {
    nextAttemptAt = quietEndsAt(now, settings.quiet_hours);
  }

  const result = await db.query<{ id: string; status: string }>(
    `INSERT INTO notification_outbox
       (institution_id, guardian_id, student_id, phone, kind, title, body,
        dedupe_key, status, next_attempt_at, last_error, related_type,
        related_id, important)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id, status`,
    [
      input.institutionId, input.guardianId ?? null, input.studentId ?? null,
      phone ?? (String(input.phone ?? '').trim() || '-'), input.kind,
      input.title.slice(0, 300), input.body.slice(0, 4000), input.dedupeKey,
      status, nextAttemptAt, lastError, input.relatedType ?? null,
      input.relatedId ?? null, important,
    ],
  );
  if (!result.rows[0]) return { id: null, status: 'deduped', reason: 'dedupe_key' };
  return { id: result.rows[0].id, status: result.rows[0].status as 'queued' | 'failed' };
}

/* ================= Penerima & pemicu ================= */

interface GuardianChildRow {
  guardian_id: string;
  guardian_name: string;
  phone_whatsapp: string | null;
  student_id: string;
  student_name: string;
}

async function guardiansOfStudents(
  db: Db,
  studentIds: string[],
): Promise<GuardianChildRow[]> {
  if (studentIds.length === 0) return [];
  const result = await db.query<GuardianChildRow>(
    `SELECT g.id AS guardian_id, g.full_name AS guardian_name,
            g.phone_whatsapp, s.id AS student_id, s.full_name AS student_name
     FROM student_guardians sg
     JOIN guardians g ON g.id = sg.guardian_id
     JOIN students s ON s.id = sg.student_id
     WHERE sg.student_id = ANY($1::uuid[])
     ORDER BY g.full_name, s.full_name`,
    [studentIds],
  );
  return result.rows;
}

async function institutionName(db: Db, institutionId: string): Promise<string> {
  const result = await db.query<{ name: string }>(
    'SELECT name FROM institutions WHERE id = $1',
    [institutionId],
  );
  return result.rows[0]?.name ?? 'Madrasah';
}

interface GuardianGroup {
  guardianId: string;
  guardianName: string;
  phone: string | null;
  studentIds: string[];
  studentNames: string[];
}

function groupByGuardian(rows: GuardianChildRow[]): GuardianGroup[] {
  const groups = new Map<string, GuardianGroup>();
  for (const row of rows) {
    let group = groups.get(row.guardian_id);
    if (!group) {
      group = {
        guardianId: row.guardian_id,
        guardianName: row.guardian_name,
        phone: row.phone_whatsapp,
        studentIds: [],
        studentNames: [],
      };
      groups.set(row.guardian_id, group);
    }
    if (!group.studentIds.includes(row.student_id)) {
      group.studentIds.push(row.student_id);
      group.studentNames.push(row.student_name);
    }
  }
  return [...groups.values()];
}

async function enqueueToGuardians(
  db: Db,
  options: {
    institutionId: string;
    kind: NotificationKind;
    rows: GuardianChildRow[];
    title: (group: GuardianGroup) => string;
    variables: (group: GuardianGroup) => Record<string, string>;
    dedupeKey: (group: GuardianGroup) => string;
    relatedType: string;
    relatedId: string;
    important?: boolean;
    now?: Date;
  },
): Promise<EnqueueResult[]> {
  const settings = await loadSettings(db, options.institutionId);
  const template = effectiveTemplates(settings)[options.kind];
  const results: EnqueueResult[] = [];
  for (const group of groupByGuardian(options.rows)) {
    results.push(await enqueueNotification(db, {
      institutionId: options.institutionId,
      guardianId: group.guardianId,
      studentId: group.studentIds[0] ?? null,
      phone: group.phone,
      kind: options.kind,
      title: options.title(group),
      body: renderTemplate(template, options.variables(group)),
      dedupeKey: options.dedupeKey(group),
      relatedType: options.relatedType,
      relatedId: options.relatedId,
      important: options.important,
      now: options.now,
      settings,
    }));
  }
  return results;
}

const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  absent: 'alpa (tidak hadir tanpa keterangan)',
  sick: 'sakit',
  permission: 'izin',
};

/** (a) Ketidakhadiran harian: alpa/sakit/izin. */
export async function notifyAttendance(
  db: Db,
  input: {
    institutionId: string;
    studentId: string;
    date: string;
    status: string;
    now?: Date;
  },
): Promise<EnqueueResult[]> {
  const label = ATTENDANCE_STATUS_LABELS[input.status];
  if (!label) return [];
  const rows = await guardiansOfStudents(db, [input.studentId]);
  const madrasah = await institutionName(db, input.institutionId);
  return enqueueToGuardians(db, {
    institutionId: input.institutionId,
    kind: 'attendance',
    rows,
    title: (group) => `Kabar ketidakhadiran ${group.studentNames[0]}`,
    variables: (group) => ({
      namaAnak: group.studentNames.join(', '),
      namaOrangTua: group.guardianName,
      madrasah,
      tanggal: formatTanggalId(input.date),
      status: label,
    }),
    // Perubahan status membuat kunci baru; simpan ulang status sama tidak.
    dedupeKey: (group) =>
      `attendance:${input.studentId}:${input.date}:${input.status}:${group.guardianId}`,
    relatedType: 'attendance',
    relatedId: input.studentId,
    now: input.now,
  });
}

export interface AnnouncementForNotify {
  id: string;
  institution_id: string;
  unit_id: string | null;
  class_id: string | null;
  target_roles: string[];
  title: string;
  body: string;
  important: boolean;
}

/** (b) Pengumuman penting -> orang tua sasaran. */
export async function notifyAnnouncement(
  db: Db,
  announcement: AnnouncementForNotify,
  now?: Date,
): Promise<EnqueueResult[]> {
  if (!announcement.important) return [];
  if (!announcement.target_roles.includes('guardian')) return [];
  const params: unknown[] = [announcement.institution_id];
  const where = ['s.status = \'active\''];
  if (announcement.class_id) {
    params.push(announcement.class_id);
    where.push(`EXISTS (SELECT 1 FROM class_students cs
                        WHERE cs.student_id = s.id AND cs.status = 'active'
                          AND cs.class_id = $${params.length})`);
  } else if (announcement.unit_id) {
    params.push(announcement.unit_id);
    where.push(`s.unit_id = $${params.length}`);
  }
  const students = await db.query<{ id: string }>(
    `SELECT s.id FROM students s
     JOIN units u ON u.id = s.unit_id AND u.institution_id = $1
     WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await guardiansOfStudents(db, students.rows.map((row) => row.id));
  const madrasah = await institutionName(db, announcement.institution_id);
  return enqueueToGuardians(db, {
    institutionId: announcement.institution_id,
    kind: 'announcement',
    rows,
    title: () => announcement.title,
    variables: (group) => ({
      namaAnak: group.studentNames.join(', '),
      namaOrangTua: group.guardianName,
      madrasah,
      judul: announcement.title,
      isi: announcement.body,
      tanggal: formatTanggalId((now ?? new Date()).toISOString().slice(0, 10)),
    }),
    dedupeKey: (group) => `announcement:${announcement.id}:${group.guardianId}`,
    relatedType: 'announcement',
    relatedId: announcement.id,
    important: true,
    now,
  });
}

/** (c) Nilai akhir diterbitkan untuk satu rombel+mapel+semester. */
export async function notifyGradePublished(
  db: Db,
  input: {
    institutionId: string;
    classId: string;
    subjectId: string;
    subjectName: string;
    semesterId: string;
    publishEventId: string;
    now?: Date;
  },
): Promise<EnqueueResult[]> {
  const semester = await db.query<{ name: string }>(
    'SELECT name FROM semesters WHERE id = $1',
    [input.semesterId],
  );
  const students = await db.query<{ student_id: string }>(
    `SELECT student_id FROM class_students
     WHERE class_id = $1 AND status = 'active'`,
    [input.classId],
  );
  const rows = await guardiansOfStudents(
    db, students.rows.map((row) => row.student_id),
  );
  const madrasah = await institutionName(db, input.institutionId);
  return enqueueToGuardians(db, {
    institutionId: input.institutionId,
    kind: 'grade_published',
    rows,
    title: () => `Nilai ${input.subjectName} diterbitkan`,
    variables: (group) => ({
      namaAnak: group.studentNames.join(', '),
      namaOrangTua: group.guardianName,
      madrasah,
      mapel: input.subjectName,
      semester: semester.rows[0]?.name ?? '',
      tanggal: formatTanggalId((input.now ?? new Date()).toISOString().slice(0, 10)),
    }),
    dedupeKey: (group) =>
      `grade:${input.classId}:${input.subjectId}:${input.semesterId}:` +
      `${input.publishEventId}:${group.guardianId}`,
    relatedType: 'grade_settings',
    relatedId: `${input.classId}:${input.subjectId}:${input.semesterId}`,
    now: input.now,
  });
}

/** (d) Tugas baru diterbitkan untuk rombel. */
export async function notifyAssignment(
  db: Db,
  input: {
    institutionId: string;
    assignmentId: string;
    classId: string;
    className: string;
    subjectName: string;
    title: string;
    dueAt: string;
    now?: Date;
  },
): Promise<EnqueueResult[]> {
  const students = await db.query<{ student_id: string }>(
    `SELECT student_id FROM class_students
     WHERE class_id = $1 AND status = 'active'`,
    [input.classId],
  );
  const rows = await guardiansOfStudents(
    db, students.rows.map((row) => row.student_id),
  );
  const madrasah = await institutionName(db, input.institutionId);
  return enqueueToGuardians(db, {
    institutionId: input.institutionId,
    kind: 'assignment',
    rows,
    title: () => `Tugas baru: ${input.title}`,
    variables: (group) => ({
      namaAnak: group.studentNames.join(', '),
      namaOrangTua: group.guardianName,
      madrasah,
      mapel: input.subjectName,
      rombel: input.className,
      judul: input.title,
      tenggat: formatDateTimeWib(input.dueAt),
      tanggal: formatTanggalId(input.dueAt.slice(0, 10)),
    }),
    dedupeKey: (group) => `assignment:${input.assignmentId}:${group.guardianId}`,
    relatedType: 'assignment',
    relatedId: input.assignmentId,
    now: input.now,
  });
}

/** (e) Izin/sakit disetujui atau ditolak. */
export async function notifyLeaveDecision(
  db: Db,
  input: {
    institutionId: string;
    leaveRequestId: string;
    studentId: string;
    kind: string;
    startsOn: string;
    endsOn: string;
    status: string;
    decisionNote: string | null;
    requestedByUserId: string | null;
    now?: Date;
  },
): Promise<EnqueueResult[]> {
  let rows = await guardiansOfStudents(db, [input.studentId]);
  // Fokus ke orang tua pengaju bila pengajuannya dari akun orang tua;
  // bila dicatat admin/guru, kabari semua orang tua anak itu.
  if (input.requestedByUserId) {
    const requester = await db.query<{ id: string }>(
      'SELECT id FROM guardians WHERE user_id = $1',
      [input.requestedByUserId],
    );
    if (requester.rows[0]) {
      rows = rows.filter((row) => row.guardian_id === requester.rows[0].id);
    }
  }
  const madrasah = await institutionName(db, input.institutionId);
  const tanggal = input.startsOn === input.endsOn
    ? formatTanggalId(input.startsOn)
    : `${formatTanggalId(input.startsOn)} sampai ${formatTanggalId(input.endsOn)}`;
  return enqueueToGuardians(db, {
    institutionId: input.institutionId,
    kind: 'leave_decision',
    rows,
    title: (group) => `Keputusan izin ${group.studentNames[0]}`,
    variables: (group) => ({
      namaAnak: group.studentNames.join(', '),
      namaOrangTua: group.guardianName,
      madrasah,
      status: input.kind === 'sick' ? 'sakit' : 'izin',
      keputusan: input.status === 'approved' ? 'disetujui' : 'ditolak',
      tanggal,
      catatan: input.decisionNote ? `Catatan: ${input.decisionNote}` : '',
    }),
    dedupeKey: (group) =>
      `leave:${input.leaveRequestId}:${input.status}:${group.guardianId}`,
    relatedType: 'leave_request',
    relatedId: input.leaveRequestId,
    now: input.now,
  });
}

/**
 * Pemicu tidak boleh menggagalkan aksi utamanya (absensi tersimpan, nilai
 * terbit, dst). Kegagalan enqueue dicatat ke log server, bukan disembunyikan
 * dari operator yang membaca log, dan tidak mengubah hasil aksi utama.
 */
export async function safeNotify(
  label: string,
  fn: () => Promise<unknown>,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.error(`Notifikasi ${label} gagal diantrekan:`, error);
  }
}

/* ================= Pengiriman (worker) ================= */

export type FetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface ProcessOutboxOptions {
  now?: Date;
  limit?: number;
  secret?: string | null;
  timeoutMs?: number;
  onlyIds?: string[];
  /** Sapu pengumuman penting terjadwal yang sudah waktunya terbit. */
  sweepAnnouncements?: boolean;
}

export interface ProcessOutboxSummary {
  processed: number;
  sent: number;
  failed: number;
  retried: number;
  deferredQuietHours: number;
  skippedNoProvider: number;
}

interface OutboxRow {
  id: string;
  institution_id: string;
  guardian_id: string | null;
  student_id: string | null;
  phone: string;
  kind: string;
  title: string;
  body: string;
  dedupe_key: string;
  status: string;
  attempts: number;
  important: boolean;
}

function scrubSecret(text: string, token: string | null): string {
  let result = text;
  if (token && token.length >= 4) result = result.split(token).join('••••');
  return result.slice(0, 500);
}

async function sendViaProvider(
  settings: NotificationSettingsRow,
  row: OutboxRow,
  fetchFn: FetchFn,
  timeoutMs: number,
  secret?: string | null,
): Promise<{ ok: boolean; detail: string }> {
  const token = settings.token_encrypted
    ? decryptToken(settings.token_encrypted, secret)
    : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: { ok: boolean; status: number; text: () => Promise<string> };
    if (settings.provider === 'webhook') {
      response = await fetchFn(settings.base_url as string, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          to: row.phone,
          phone: row.phone,
          message: row.body,
          text: row.body,
          title: row.title,
          kind: row.kind,
          dedupeKey: row.dedupe_key,
          guardianId: row.guardian_id,
          studentId: row.student_id,
        }),
        signal: controller.signal,
      });
    } else if (settings.provider === 'fonnte') {
      const form = new URLSearchParams({ target: row.phone, message: row.body });
      response = await fetchFn(settings.base_url ?? FONNTE_DEFAULT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          ...(token ? { Authorization: token } : {}),
        },
        body: form.toString(),
        signal: controller.signal,
      });
    } else if (settings.provider === 'waha') {
      const base = (settings.base_url as string).replace(/\/+$/, '');
      response = await fetchFn(`${base}/api/sendText`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-Api-Key': token } : {}),
        },
        body: JSON.stringify({
          chatId: `${row.phone}@c.us`,
          text: row.body,
          session: settings.session_name || 'default',
        }),
        signal: controller.signal,
      });
    } else {
      return { ok: false, detail: 'Gateway WhatsApp belum diaktifkan.' };
    }
    const detail = scrubSecret(await response.text().catch(() => ''), token);
    return response.ok
      ? { ok: true, detail }
      : { ok: false, detail: `Gateway menjawab HTTP ${response.status}. ${detail}`.trim() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, detail: scrubSecret(`Gagal menghubungi gateway: ${message}`, token) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pengumuman penting yang terjadwal: saat waktunya tiba, orang tua sasaran
 * tetap dikabari walau tidak ada yang membuka aplikasi. Jendela 7 hari agar
 * pengumuman lama tidak tiba-tiba terkirim saat fitur pertama diaktifkan;
 * dedupe_key mencegah kiriman ganda.
 */
async function sweepDueAnnouncements(db: Db, now: Date): Promise<void> {
  const due = await db.query<AnnouncementForNotify>(
    `SELECT id, institution_id, unit_id, class_id, target_roles, title, body,
            important
     FROM announcements
     WHERE important AND publish_at <= $1
       AND publish_at > $1::timestamptz - interval '7 days'
       AND (expires_at IS NULL OR expires_at > $1)
       AND 'guardian' = ANY(target_roles)
     ORDER BY publish_at
     LIMIT 50`,
    [now],
  );
  for (const announcement of due.rows) {
    await safeNotify('pengumuman terjadwal', () =>
      notifyAnnouncement(db, announcement, now));
  }
}

/**
 * Proses antrean yang sudah waktunya. Dipanggil berkala dari index.ts dan
 * langsung oleh tes (dengan fetchFn mock / server HTTP lokal).
 * Gateway belum aktif (provider 'none') = pesan tetap antre apa adanya,
 * tidak ditandai gagal dan percobaannya tidak dihitung.
 */
export async function processOutbox(
  db: Db,
  fetchFn?: FetchFn,
  options: ProcessOutboxOptions = {},
): Promise<ProcessOutboxSummary> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const doFetch: FetchFn = fetchFn
    ?? ((url, init) => fetch(url, init) as ReturnType<FetchFn>);
  const summary: ProcessOutboxSummary = {
    processed: 0, sent: 0, failed: 0, retried: 0,
    deferredQuietHours: 0, skippedNoProvider: 0,
  };

  if (options.sweepAnnouncements !== false && !options.onlyIds) {
    await sweepDueAnnouncements(db, now).catch((error) => {
      console.error('Sapu pengumuman terjadwal gagal:', error);
    });
  }

  const params: unknown[] = [now, limit];
  let onlyFilter = '';
  if (options.onlyIds && options.onlyIds.length > 0) {
    params.push(options.onlyIds);
    onlyFilter = `AND id = ANY($${params.length}::uuid[])`;
  }
  const due = await db.query<OutboxRow>(
    `SELECT id, institution_id, guardian_id, student_id, phone, kind, title,
            body, dedupe_key, status, attempts, important
     FROM notification_outbox
     WHERE status = 'queued' AND next_attempt_at <= $1 ${onlyFilter}
     ORDER BY next_attempt_at, created_at
     LIMIT $2`,
    params,
  );

  const settingsCache = new Map<string, NotificationSettingsRow>();
  for (const row of due.rows) {
    let settings = settingsCache.get(row.institution_id);
    if (!settings) {
      settings = await loadSettings(db, row.institution_id);
      settingsCache.set(row.institution_id, settings);
    }
    if (settings.provider === 'none') {
      summary.skippedNoProvider += 1;
      continue;
    }
    if (!normalizePhone(row.phone)) {
      await db.query(
        `UPDATE notification_outbox
         SET status = 'failed', attempts = attempts + 1,
             last_error = $2, updated_at = now()
         WHERE id = $1 AND status = 'queued'`,
        [row.id, `Nomor WhatsApp tidak valid: ${row.phone}.`],
      );
      summary.processed += 1;
      summary.failed += 1;
      continue;
    }
    if (!row.important && isQuietTime(now, settings.quiet_hours)) {
      await db.query(
        `UPDATE notification_outbox SET next_attempt_at = $2, updated_at = now()
         WHERE id = $1 AND status = 'queued'`,
        [row.id, quietEndsAt(now, settings.quiet_hours)],
      );
      summary.deferredQuietHours += 1;
      continue;
    }
    // Klaim baris agar worker lain tidak mengirim pesan yang sama:
    // geser next_attempt_at 10 menit; hasil akhir menimpanya lagi.
    const claimed = await db.query(
      `UPDATE notification_outbox
       SET next_attempt_at = $2, updated_at = now()
       WHERE id = $1 AND status = 'queued' AND next_attempt_at <= $3
       RETURNING id`,
      [row.id, new Date(now.getTime() + 10 * 60_000), now],
    );
    if (claimed.rows.length === 0) continue;
    summary.processed += 1;

    let outcome: { ok: boolean; detail: string };
    try {
      outcome = await sendViaProvider(settings, row, doFetch, timeoutMs, options.secret);
    } catch (error) {
      outcome = {
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
    const attempts = row.attempts + 1;
    if (outcome.ok) {
      await db.query(
        `UPDATE notification_outbox
         SET status = 'sent', attempts = $2, sent_at = $3,
             last_error = NULL, updated_at = now()
         WHERE id = $1`,
        [row.id, attempts, now],
      );
      summary.sent += 1;
    } else if (attempts >= MAX_ATTEMPTS) {
      await db.query(
        `UPDATE notification_outbox
         SET status = 'failed', attempts = $2, last_error = $3, updated_at = now()
         WHERE id = $1`,
        [row.id, attempts, outcome.detail.slice(0, 500)],
      );
      summary.failed += 1;
    } else {
      const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
      await db.query(
        `UPDATE notification_outbox
         SET attempts = $2, next_attempt_at = $3, last_error = $4, updated_at = now()
         WHERE id = $1`,
        [row.id, attempts, new Date(now.getTime() + delay), outcome.detail.slice(0, 500)],
      );
      summary.retried += 1;
    }
  }
  return summary;
}

/* ================= API admin: uji kirim & antrean ================= */

function publicOutbox(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    guardianId: row.guardian_id ?? null,
    guardianName: row.guardian_name ?? null,
    studentId: row.student_id ?? null,
    studentName: row.student_name ?? null,
    phone: row.phone,
    kind: row.kind,
    kindLabel: NOTIFICATION_KIND_LABELS[String(row.kind)] ?? row.kind,
    title: row.title,
    body: row.body,
    dedupeKey: row.dedupe_key,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error ?? null,
    relatedType: row.related_type ?? null,
    relatedId: row.related_id ?? null,
    important: Boolean(row.important),
    sentAt: row.sent_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const OUTBOX_SELECT = `
  o.id, o.guardian_id, g.full_name AS guardian_name,
  o.student_id, s.full_name AS student_name,
  o.phone, o.kind, o.title, o.body, o.dedupe_key, o.status, o.attempts,
  o.next_attempt_at, o.last_error, o.related_type, o.related_id,
  o.important, o.sent_at, o.created_at, o.updated_at`;
const OUTBOX_FROM = `
  FROM notification_outbox o
  LEFT JOIN guardians g ON g.id = o.guardian_id
  LEFT JOIN students s ON s.id = o.student_id`;

/** Admin ber-unit hanya melihat antrean anak unitnya (+ pesan uji). */
function outboxUnitFilter(user: CurrentUser, params: unknown[]): string {
  if (!user.unitId) return '';
  params.push(user.unitId);
  const index = params.length;
  return `AND (
    (o.student_id IS NULL AND o.guardian_id IS NULL)
    OR EXISTS (SELECT 1 FROM students su
               WHERE su.id = o.student_id AND su.unit_id = $${index})
    OR EXISTS (SELECT 1 FROM student_guardians sg
               JOIN students su ON su.id = sg.student_id
               WHERE sg.guardian_id = o.guardian_id AND su.unit_id = $${index})
  )`;
}

export async function listOutbox(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...ADMIN_ROLES, 'principal']);
  const institutionId = await institutionOrThrow(db, user);
  const params: unknown[] = [institutionId];
  const where = ['o.institution_id = $1'];
  const status = url.searchParams.get('status');
  if (status) {
    if (!['queued', 'sent', 'failed'].includes(status)) {
      throw new ApiError(400, 'validation', 'Status antrean harus queued, sent, atau failed.');
    }
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }
  const kind = url.searchParams.get('kind');
  if (kind) {
    params.push(kind);
    where.push(`o.kind = $${params.length}`);
  }
  const query = url.searchParams.get('q')?.trim();
  if (query) {
    params.push(`%${query}%`);
    where.push(
      `(o.phone ILIKE $${params.length} OR o.title ILIKE $${params.length} ` +
      `OR o.body ILIKE $${params.length} OR g.full_name ILIKE $${params.length} ` +
      `OR s.full_name ILIKE $${params.length})`,
    );
  }
  const unitFilter = outboxUnitFilter(user, params);
  const page = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) AS count ${OUTBOX_FROM}
     WHERE ${where.join(' AND ')} ${unitFilter}`,
    params,
  );
  const rows = await db.query(
    `SELECT ${OUTBOX_SELECT} ${OUTBOX_FROM}
     WHERE ${where.join(' AND ')} ${unitFilter}
     ORDER BY o.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, page.pageSize, page.offset],
  );
  const statsParams: unknown[] = [institutionId];
  const statsUnitFilter = outboxUnitFilter(user, statsParams);
  const stats = await db.query<{ status: string; count: string }>(
    `SELECT o.status, count(*) AS count ${OUTBOX_FROM}
     WHERE o.institution_id = $1 ${statsUnitFilter}
     GROUP BY o.status`,
    statsParams,
  );
  const byStatus: Record<string, number> = { queued: 0, sent: 0, failed: 0 };
  for (const row of stats.rows) byStatus[row.status] = Number(row.count);
  return {
    ...paged(
      (rows.rows as Array<Record<string, unknown>>).map(publicOutbox),
      Number(total.rows[0].count),
      page,
    ),
    stats: byStatus,
  };
}

export async function retryOutbox(db: Db, user: CurrentUser, id: string) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Pesan antrean tidak ditemukan.');
  const params: unknown[] = [id, institutionId];
  const unitFilter = outboxUnitFilter(user, params);
  const existing = await db.query<{
    status: string; guardian_id: string | null; phone: string;
  }>(
    `SELECT o.status, o.guardian_id, o.phone ${OUTBOX_FROM}
     WHERE o.id = $1 AND o.institution_id = $2 ${unitFilter}`,
    params,
  );
  if (!existing.rows[0]) {
    throw new ApiError(404, 'not_found', 'Pesan antrean tidak ditemukan.');
  }
  if (existing.rows[0].status === 'sent') {
    throw new ApiError(409, 'conflict', 'Pesan ini sudah terkirim, tidak perlu dicoba ulang.');
  }
  // Nomor mungkin sudah diperbaiki admin di data master sejak pesan
  // gagal; retry memakai nomor guardian terbaru bila valid.
  let phone = existing.rows[0].phone;
  if (existing.rows[0].guardian_id) {
    const guardian = await db.query<{ phone_whatsapp: string | null }>(
      'SELECT phone_whatsapp FROM guardians WHERE id = $1',
      [existing.rows[0].guardian_id],
    );
    const refreshed = normalizePhone(guardian.rows[0]?.phone_whatsapp ?? '');
    if (refreshed) phone = refreshed;
  }
  await db.query(
    `UPDATE notification_outbox
     SET status = 'queued', attempts = 0, next_attempt_at = now(),
         last_error = NULL, phone = $2, updated_at = now()
     WHERE id = $1`,
    [id, phone],
  );
  const row = await db.query(
    `SELECT ${OUTBOX_SELECT} ${OUTBOX_FROM} WHERE o.id = $1`,
    [id],
  );
  await audit(db, user, 'retry', 'notification_outbox', id, existing.rows[0], { status: 'queued' });
  return publicOutbox(row.rows[0] as Record<string, unknown>);
}

export async function testSendNotification(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  secret?: string | null,
  fetchFn?: FetchFn,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const phone = str(body.phone);
  if (!phone) {
    throw new ApiError(400, 'validation', 'Nomor WhatsApp tujuan wajib diisi.', {
      phone: 'Wajib diisi.',
    });
  }
  const settings = await loadSettings(db, institutionId);
  const madrasah = await institutionName(db, institutionId);
  const message = nullableStr(body.message)
    ?? renderTemplate(effectiveTemplates(settings).test, { madrasah });
  const enqueued = await enqueueNotification(db, {
    institutionId,
    phone,
    kind: 'test',
    title: 'Pesan uji WhatsApp',
    body: message,
    dedupeKey: `test:${crypto.randomUUID()}`,
    relatedType: 'test',
    important: true, // uji kirim admin tidak ditunda jam tenang
    bypassGates: true,
    settings,
  });
  let summary: ProcessOutboxSummary | null = null;
  if (enqueued.id && enqueued.status === 'queued') {
    summary = await processOutbox(db, fetchFn, {
      onlyIds: [enqueued.id],
      secret,
      sweepAnnouncements: false,
    });
  }
  const row = enqueued.id
    ? await db.query(`SELECT ${OUTBOX_SELECT} ${OUTBOX_FROM} WHERE o.id = $1`, [enqueued.id])
    : { rows: [] };
  await audit(db, user, 'test_send', 'notification_outbox', enqueued.id,
    null, { provider: settings.provider, status: enqueued.status });
  return {
    data: row.rows[0] ? publicOutbox(row.rows[0] as Record<string, unknown>) : null,
    provider: settings.provider,
    gatewayActive: settings.provider !== 'none',
    processSummary: summary,
    message: settings.provider === 'none'
      ? 'Gateway WhatsApp belum diaktifkan, pesan uji masuk antrean dan akan terkirim setelah gateway diatur.'
      : undefined,
  };
}

/* ================= Preferensi orang tua ================= */

export async function guardianRecordOf(
  db: Db,
  user: CurrentUser,
): Promise<{ id: string; full_name: string; phone_whatsapp: string | null } | null> {
  const result = await db.query<{
    id: string; full_name: string; phone_whatsapp: string | null;
  }>(
    'SELECT id, full_name, phone_whatsapp FROM guardians WHERE user_id = $1',
    [user.id],
  );
  return result.rows[0] ?? null;
}

export async function requireGuardianRecord(db: Db, user: CurrentUser) {
  requireRole(user, ['guardian']);
  const guardian = await guardianRecordOf(db, user);
  if (!guardian) {
    throw new ApiError(
      403, 'forbidden',
      'Akun orang tua belum terhubung ke data orang tua/wali. Hubungi admin madrasah.',
    );
  }
  return guardian;
}

export async function getNotificationPreferences(db: Db, user: CurrentUser) {
  const guardian = await requireGuardianRecord(db, user);
  const rows = await db.query<{ kind: string; enabled: boolean }>(
    'SELECT kind, enabled FROM notification_preferences WHERE guardian_id = $1',
    [guardian.id],
  );
  const saved = new Map(rows.rows.map((row) => [row.kind, row.enabled]));
  return {
    data: NOTIFICATION_KINDS.map((kind) => ({
      kind,
      label: NOTIFICATION_KIND_LABELS[kind],
      enabled: saved.get(kind) !== false,
    })),
    phoneWhatsapp: guardian.phone_whatsapp,
  };
}

export async function updateNotificationPreferences(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  const guardian = await requireGuardianRecord(db, user);
  const updates: Record<string, boolean> = {};
  if (body.preferences && typeof body.preferences === 'object') {
    for (const [kind, value] of Object.entries(body.preferences as Record<string, unknown>)) {
      if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) {
        throw new ApiError(400, 'validation', `Jenis notifikasi tidak dikenal: ${kind}.`);
      }
      if (typeof value !== 'boolean') {
        throw new ApiError(400, 'validation', `preferences.${kind} harus true atau false.`);
      }
      updates[kind] = value;
    }
  } else if (body.kind !== undefined) {
    const kind = str(body.kind);
    if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) {
      throw new ApiError(400, 'validation', `Jenis notifikasi tidak dikenal: ${kind}.`);
    }
    if (typeof body.enabled !== 'boolean') {
      throw new ApiError(400, 'validation', 'enabled harus true atau false.');
    }
    updates[kind] = body.enabled;
  }
  if (Object.keys(updates).length === 0) {
    throw new ApiError(
      400, 'validation',
      'Kirim preferences sebagai objek {jenis: true/false} atau {kind, enabled}.',
    );
  }
  for (const [kind, enabled] of Object.entries(updates)) {
    await db.query(
      `INSERT INTO notification_preferences (guardian_id, kind, enabled)
       VALUES ($1, $2, $3)
       ON CONFLICT (guardian_id, kind)
       DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
      [guardian.id, kind, enabled],
    );
  }
  return getNotificationPreferences(db, user);
}
