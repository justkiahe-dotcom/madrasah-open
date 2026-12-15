import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { audit, resolveInstitutionId, type CurrentUser } from './auth';
import { APP_VERSION } from './config';
import type { Db } from './db';
import { crc32 } from './docx';
import { ApiError } from './http';
import { isPathInside } from './paths';

/*
 * Backup, restore, dan cek update dari dalam aplikasi.
 *
 * Mekanisme backup (keputusan jujur): ekspor LOGIS per tabel ke JSON
 * (SELECT to_jsonb) + berkas unggahan <DATA_DIR>/uploads, dikemas ZIP
 * .mopen-backup dengan manifest + checksum SHA-256 per berkas. pg_dump
 * tidak dipakai karena binary-nya tidak ada di image runtime Node Alpine
 * dan versi client/server mudah tidak cocok; ekspor logis jalan sama di
 * PostgreSQL asli maupun PGlite (teruji roundtrip di tes), dan restore
 * tidak butuh alat luar. Batasnya: arsip dibangun di memori, jadi sangat
 * besar (ratusan MB) bisa berat — dinyatakan di README.
 *
 * Tabel yang sengaja TIDAK ikut backup: sessions & login_attempts
 * (keamanan; semua orang masuk ulang setelah restore) dan
 * notification_outbox (mencegah pesan WhatsApp lama terkirim ulang).
 * schema_migrations ikut agar versi skema arsip diketahui.
 *
 * Enkripsi opsional kata sandi admin: AES-256-GCM, kunci turunan scrypt.
 * Backup terjadwal tidak terenkripsi (tidak ada kata sandi yang disimpan
 * aplikasi) — peringatan jujur di UI/README.
 *
 * Update TIDAK pernah mengunduh/menjalankan kode dari dalam aplikasi.
 * Aplikasi hanya memeriksa versi terbaru di GitHub dan memandu operator
 * menjalankan update.sh / perintah manual.
 */

export const BACKUP_FORMAT = 'madrasah-open-backup';
export const BACKUP_FORMAT_VERSION = 1;
const EXCLUDED_TABLES = ['sessions', 'login_attempts', 'notification_outbox'];
const MAX_ARCHIVE_ENTRIES = 20000;
const MAX_ARCHIVE_TOTAL_BYTES = 1024 * 1024 * 1024; // 1 GiB hasil buka
const ENCRYPTED_MAGIC = 'MOPEN-ENC-1\n';
const GITHUB_REPO = 'justkiahe-dotcom/madrasah-open';

export interface SystemContext {
  dataDir: string;
  /** Batas ukuran arsip restore yang diterima (byte). */
  maxArchiveBytes: number;
  /** Suntikan untuk tes cek update; produksi memakai fetch global. */
  fetchFn?: typeof fetch;
  now?: () => Date;
}

function nowOf(ctx: SystemContext): Date {
  return ctx.now ? ctx.now() : new Date();
}

function sha256(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function backupsDir(ctx: SystemContext): string {
  return path.join(ctx.dataDir, 'backups');
}

function uploadsDir(ctx: SystemContext): string {
  return path.join(ctx.dataDir, 'uploads');
}

const BACKUP_LOCK_MAX_AGE_MS = 12 * 60 * 60 * 1000;

async function withBackupRestoreLock<T>(
  ctx: SystemContext,
  fn: () => Promise<T>,
): Promise<T> {
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  const lockPath = path.join(ctx.dataDir, '.backup-restore.lock');
  const token = crypto.randomBytes(16).toString('hex');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(
        lockPath,
        JSON.stringify({ token, pid: process.pid, createdAt: new Date().toISOString() }),
        { flag: 'wx', mode: 0o600 },
      );
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let stale = false;
      try {
        stale = Date.now() - fs.statSync(lockPath).mtimeMs > BACKUP_LOCK_MAX_AGE_MS;
      } catch {
        stale = true;
      }
      if (stale && attempt === 0) {
        fs.rmSync(lockPath, { force: true });
        continue;
      }
      throw new ApiError(
        409,
        'backup_restore_in_progress',
        'Backup atau restore lain sedang berjalan. Tunggu sampai selesai, lalu coba lagi.',
      );
    }
  }
  try {
    return await fn();
  } finally {
    try {
      const current = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { token?: string };
      if (current.token === token) fs.rmSync(lockPath, { force: true });
    } catch {
      // Kunci sudah dibersihkan proses lain sebagai kunci basi.
    }
  }
}

/* ================= ZIP (deflate, batas longgar untuk backup) ================= */

interface ZipEntry {
  name: string;
  data: Buffer;
}

export function zipDeflate(files: ZipEntry[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const compressed = zlib.deflateRawSync(file.data, { level: 6 });
    const useDeflate = compressed.length < file.data.length;
    const stored = useDeflate ? compressed : file.data;
    const method = useDeflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, stored);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(stored.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 30 + name.length + stored.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, eocd]);
}

function invalidArchive(message: string): ApiError {
  return new ApiError(400, 'invalid_backup', message);
}

/** Baca ZIP arsip backup dengan perlindungan traversal + zip-bomb. */
export function unzipArchive(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw invalidArchive('Berkas ini bukan arsip backup Madrasah Open (.mopen-backup).');
  }
  let eocd = -1;
  const minPos = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw invalidArchive('Arsip backup rusak (direktori ZIP tidak ditemukan).');
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (totalEntries > MAX_ARCHIVE_ENTRIES) {
    throw invalidArchive('Arsip backup berisi terlalu banyak berkas.');
  }
  const entries = new Map<string, Buffer>();
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw invalidArchive('Arsip backup rusak (direktori ZIP tidak valid).');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8')
      .replace(/\\/g, '/');
    cursor += 46 + nameLength + extraLength + commentLength;

    if (flags & 0x1) throw invalidArchive('Arsip ZIP terkunci kata sandi tidak didukung.');
    // Path traversal: tolak absolut, drive Windows, dan segmen ..
    if (
      name.startsWith('/') ||
      /^[a-zA-Z]:/.test(name) ||
      name.split('/').includes('..') ||
      name.includes('\0')
    ) {
      throw invalidArchive('Arsip backup berisi jalur berkas yang tidak aman.');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ARCHIVE_TOTAL_BYTES) {
      throw invalidArchive('Arsip backup terlalu besar setelah dibuka (batas 1 GiB).');
    }
    if (name.endsWith('/')) continue;
    if (entries.has(name)) throw invalidArchive('Arsip backup berisi berkas ganda.');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw invalidArchive('Arsip backup rusak (bagian arsip tidak ditemukan).');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    if (compressed.length !== compressedSize) {
      throw invalidArchive('Arsip backup rusak (data terpotong).');
    }
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed, {
          maxOutputLength: Math.max(uncompressedSize, 1),
        });
      } catch {
        throw invalidArchive('Arsip backup rusak (data tidak bisa dibuka).');
      }
    } else {
      throw invalidArchive('Kompresi arsip backup ini tidak didukung.');
    }
    if (data.length !== uncompressedSize || crc32(data) !== expectedCrc) {
      throw invalidArchive('Arsip backup rusak (isi tidak cocok dengan daftar isi).');
    }
    entries.set(name, data);
  }
  return entries;
}

/* ================= Enkripsi arsip (kata sandi admin) ================= */

export function encryptArchive(plain: Buffer, password: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const header = Buffer.from(
    ENCRYPTED_MAGIC +
      JSON.stringify({
        kdf: 'scrypt',
        cipher: 'aes-256-gcm',
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
      }) +
      '\n',
    'utf8',
  );
  return Buffer.concat([header, encrypted]);
}

export function isEncryptedArchive(buffer: Buffer): boolean {
  return buffer.subarray(0, ENCRYPTED_MAGIC.length).toString('utf8') === ENCRYPTED_MAGIC;
}

export function decryptArchive(buffer: Buffer, password: string): Buffer {
  if (!isEncryptedArchive(buffer)) return buffer;
  if (!password) {
    throw new ApiError(
      400,
      'backup_password_required',
      'Arsip backup ini terenkripsi. Masukkan kata sandi backup-nya.',
    );
  }
  const headerEnd = buffer.indexOf(0x0a, ENCRYPTED_MAGIC.length);
  if (headerEnd === -1) throw invalidArchive('Arsip backup terenkripsi rusak.');
  let header: { salt?: string; iv?: string; tag?: string };
  try {
    header = JSON.parse(
      buffer.subarray(ENCRYPTED_MAGIC.length, headerEnd).toString('utf8'),
    ) as typeof header;
  } catch {
    throw invalidArchive('Arsip backup terenkripsi rusak.');
  }
  try {
    const key = crypto.scryptSync(
      password,
      Buffer.from(header.salt ?? '', 'base64'),
      32,
      { N: 16384, r: 8, p: 1 },
    );
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(header.iv ?? '', 'base64'),
    );
    decipher.setAuthTag(Buffer.from(header.tag ?? '', 'base64'));
    return Buffer.concat([
      decipher.update(buffer.subarray(headerEnd + 1)),
      decipher.final(),
    ]);
  } catch {
    throw new ApiError(
      400,
      'backup_password_wrong',
      'Kata sandi backup salah atau arsip rusak. Periksa kembali kata sandinya.',
    );
  }
}

/* ================= Pengaturan sistem ================= */

export interface SystemSettings {
  backupEnabled: boolean;
  backupTime: string;
  backupRetention: number;
  updateCheckEnabled: boolean;
}

const DEFAULT_SETTINGS: SystemSettings = {
  backupEnabled: true,
  backupTime: '02:00',
  backupRetention: 7,
  updateCheckEnabled: true,
};

/**
 * Pengelola sistem instalasi: Admin Sistem, atau Admin Madrasah tingkat
 * lembaga (tanpa unit) seperti admin pertama hasil db:setup. Admin yang
 * dibatasi satu unit tidak boleh mengunduh/restore backup seluruh lembaga.
 */
export function canManageSystem(user: CurrentUser): boolean {
  return user.role === 'system_admin' ||
    (user.role === 'madrasah_admin' && user.unitId === null);
}

function requireSystemManager(user: CurrentUser): void {
  if (!canManageSystem(user)) {
    throw new ApiError(
      403,
      'forbidden',
      'Backup, restore, dan pengaturan sistem hanya untuk Admin Sistem atau Admin Madrasah tingkat lembaga.',
    );
  }
}

async function institutionId(db: Db, user: CurrentUser): Promise<string> {
  const id = await resolveInstitutionId(db, user);
  if (!id) {
    throw new ApiError(409, 'no_institution', 'Data lembaga belum dibuat di instalasi ini.');
  }
  return id;
}

export async function getSystemSettings(
  db: Db,
  instId: string | null,
): Promise<SystemSettings> {
  if (!instId) return { ...DEFAULT_SETTINGS };
  const result = await db.query<{
    backup_enabled: boolean;
    backup_time: string;
    backup_retention: number;
    update_check_enabled: boolean;
  }>('SELECT * FROM system_settings WHERE institution_id = $1', [instId]);
  const row = result.rows[0];
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    backupEnabled: row.backup_enabled,
    backupTime: row.backup_time,
    backupRetention: row.backup_retention,
    updateCheckEnabled: row.update_check_enabled,
  };
}

export async function updateSystemSettings(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
): Promise<SystemSettings> {
  requireSystemManager(user);
  const instId = await institutionId(db, user);
  const current = await getSystemSettings(db, instId);
  const next: SystemSettings = { ...current };
  if (body.backupEnabled !== undefined) {
    if (typeof body.backupEnabled !== 'boolean') {
      throw new ApiError(400, 'validation', 'Sakelar backup otomatis tidak valid.');
    }
    next.backupEnabled = body.backupEnabled;
  }
  if (body.updateCheckEnabled !== undefined) {
    if (typeof body.updateCheckEnabled !== 'boolean') {
      throw new ApiError(400, 'validation', 'Sakelar cek update tidak valid.');
    }
    next.updateCheckEnabled = body.updateCheckEnabled;
  }
  if (body.backupTime !== undefined) {
    const value = typeof body.backupTime === 'string' ? body.backupTime.trim() : '';
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) {
      throw new ApiError(400, 'validation', 'Jam backup harus format HH:MM (mis. 02:00).');
    }
    next.backupTime = value;
  }
  if (body.backupRetention !== undefined) {
    const value = Number(body.backupRetention);
    if (!Number.isInteger(value) || value < 1 || value > 90) {
      throw new ApiError(400, 'validation', 'Retensi backup harus 1–90 backup terakhir.');
    }
    next.backupRetention = value;
  }
  await db.query(
    `INSERT INTO system_settings
       (institution_id, backup_enabled, backup_time, backup_retention,
        update_check_enabled, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (institution_id) DO UPDATE SET
       backup_enabled = EXCLUDED.backup_enabled,
       backup_time = EXCLUDED.backup_time,
       backup_retention = EXCLUDED.backup_retention,
       update_check_enabled = EXCLUDED.update_check_enabled,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [
      instId,
      next.backupEnabled,
      next.backupTime,
      next.backupRetention,
      next.updateCheckEnabled,
      user.id,
    ],
  );
  await audit(db, user, 'system_settings_update', 'system_settings', instId, current, next);
  return next;
}

/* ================= Pembuatan backup ================= */

interface TableDump {
  name: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface BackupManifest {
  format: string;
  formatVersion: number;
  appVersion: string;
  createdAt: string;
  kind: string;
  excludedTables: string[];
  tables: Array<{ name: string; columns: string[]; rowCount: number }>;
  files: Array<{ path: string; size: number; sha256: string }>;
  checksums: Record<string, string>;
}

async function listPublicTables(db: Db): Promise<string[]> {
  const result = await db.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  );
  return result.rows
    .map((row) => row.table_name)
    .filter((name) => !EXCLUDED_TABLES.includes(name));
}

function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new ApiError(500, 'internal_error', `Nama tabel tidak dikenal: ${name}`);
  }
  return `"${name}"`;
}

async function dumpDatabase(db: Db): Promise<TableDump[]> {
  const tables = await listPublicTables(db);
  const dumps: TableDump[] = [];
  for (const table of tables) {
    const columns = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position`,
      [table],
    );
    const rows = await db.query<{ row: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS row FROM ${quoteIdent(table)} t`,
    );
    dumps.push({
      name: table,
      columns: columns.rows.map((row) => row.column_name),
      rows: rows.rows.map((row) => row.row),
    });
  }
  return dumps;
}

function collectUploadFiles(ctx: SystemContext): ZipEntry[] {
  const root = uploadsDir(ctx);
  const entries: ZipEntry[] = [];
  if (!fs.existsSync(root)) return entries;
  const walk = (dir: string, prefix: string): void => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) walk(full, rel);
      else if (item.isFile()) {
        const before = fs.statSync(full);
        const data = fs.readFileSync(full);
        const after = fs.statSync(full);
        if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || data.length !== after.size) {
          throw new ApiError(
            409,
            'backup_files_changed',
            'Berkas unggahan berubah saat backup dibuat. Coba buat backup lagi.',
          );
        }
        entries.push({ name: `uploads/${rel}`, data });
      }
      // Symlink dan sejenisnya dilewati: tidak mengikuti tautan keluar.
    }
  };
  walk(root, '');
  return entries;
}

export interface BackupResult {
  id: string;
  filename: string;
  sizeBytes: number;
  checksumSha256: string;
  tableCount: number;
  rowCount: number;
  fileCount: number;
  encrypted: boolean;
  createdAt: string;
}

async function recordBackupHistory(
  db: Db,
  instId: string | null,
  kind: string,
  status: 'success' | 'failed',
  data: Partial<BackupResult> & { errorMessage?: string },
  userId: string | null,
  createdAt?: string,
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO backup_history
       (institution_id, kind, status, filename, size_bytes, checksum_sha256,
        app_version, table_count, row_count, file_count, encrypted,
        error_message, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             COALESCE($14::timestamptz, now()))
     RETURNING id`,
    [
      instId,
      kind,
      status,
      data.filename ?? null,
      data.sizeBytes ?? null,
      data.checksumSha256 ?? null,
      APP_VERSION,
      data.tableCount ?? null,
      data.rowCount ?? null,
      data.fileCount ?? null,
      data.encrypted ?? false,
      data.errorMessage ?? null,
      userId,
      createdAt ?? null,
    ],
  );
  return result.rows[0].id;
}

/**
 * Buat arsip backup dan simpan di <DATA_DIR>/backups. Dipakai tombol
 * manual, jadwal otomatis, dan pengaman sebelum restore. Kegagalan
 * tercatat di backup_history lalu dilempar lagi ke pemanggil.
 */
export async function createBackup(
  db: Db,
  ctx: SystemContext,
  options: {
    kind: 'manual' | 'scheduled' | 'pre_restore';
    user: CurrentUser | null;
    password?: string;
    lockHeld?: boolean;
  },
): Promise<BackupResult> {
  if (!options.lockHeld) {
    return withBackupRestoreLock(ctx, () =>
      createBackup(db, ctx, { ...options, lockHeld: true }),
    );
  }
  const instId = options.user
    ? await resolveInstitutionId(db, options.user)
    : (await db.query<{ id: string }>('SELECT id FROM institutions ORDER BY created_at LIMIT 1'))
        .rows[0]?.id ?? null;
  try {
    const password = options.password?.trim() ? options.password : '';
    if (password && password.length < 8) {
      throw new ApiError(
        400,
        'validation',
        'Kata sandi backup minimal 8 karakter. Kosongkan bila tidak ingin enkripsi.',
      );
    }
    const { dumps, uploadEntries } = await db.transaction(async (tx) => {
      await tx.query(
        'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY',
      );
      const snapshotDumps = await dumpDatabase(tx);
      const snapshotUploads = collectUploadFiles(ctx);
      const uploaded = new Set(snapshotUploads.map((entry) => entry.name));
      const filesDump = snapshotDumps.find((dump) => dump.name === 'files');
      for (const row of filesDump?.rows ?? []) {
        const relativePath = row.relative_path;
        if (typeof relativePath === 'string' && relativePath.startsWith('uploads/') && !uploaded.has(relativePath)) {
          throw new ApiError(
            409,
            'backup_files_changed',
            'Ada berkas unggahan yang berubah atau hilang saat backup dibuat. Coba buat backup lagi.',
          );
        }
      }
      return { dumps: snapshotDumps, uploadEntries: snapshotUploads };
    });
    const databaseJson = Buffer.from(
      JSON.stringify({ tables: dumps }),
      'utf8',
    );
    const createdAt = nowOf(ctx).toISOString();
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: APP_VERSION,
      createdAt,
      kind: options.kind,
      excludedTables: [...EXCLUDED_TABLES],
      tables: dumps.map((dump) => ({
        name: dump.name,
        columns: dump.columns,
        rowCount: dump.rows.length,
      })),
      files: uploadEntries.map((entry) => ({
        path: entry.name,
        size: entry.data.length,
        sha256: sha256(entry.data),
      })),
      checksums: { 'database.json': sha256(databaseJson) },
    };
    const plain = zipDeflate([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
      { name: 'database.json', data: databaseJson },
      ...uploadEntries,
    ]);
    const archive = password ? encryptArchive(plain, password) : plain;
    const stamp = createdAt.replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const filename =
      `madrasah-open-backup-${stamp}-${crypto.randomBytes(6).toString('hex')}` +
      '.mopen-backup';
    fs.mkdirSync(backupsDir(ctx), { recursive: true });
    const target = path.join(backupsDir(ctx), filename);
    // Tulis ke berkas sementara lalu rename: tidak ada arsip setengah jadi.
    const temp = `${target}.tmp-${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(temp, archive, { mode: 0o600 });
    fs.renameSync(temp, target);
    const result: BackupResult = {
      id: '',
      filename,
      sizeBytes: archive.length,
      checksumSha256: sha256(archive),
      tableCount: dumps.length,
      rowCount: dumps.reduce((sum, dump) => sum + dump.rows.length, 0),
      fileCount: uploadEntries.length,
      encrypted: Boolean(password),
      createdAt,
    };
    result.id = await recordBackupHistory(
      db, instId, options.kind, 'success', result, options.user?.id ?? null,
      createdAt,
    );
    if (options.user) {
      await audit(db, options.user, 'backup_create', 'backup', result.id, null, {
        kind: options.kind,
        filename,
        sizeBytes: result.sizeBytes,
        encrypted: result.encrypted,
      });
    }
    return result;
  } catch (error) {
    await recordBackupHistory(
      db,
      instId,
      options.kind,
      'failed',
      { errorMessage: error instanceof Error ? error.message : String(error) },
      options.user?.id ?? null,
      nowOf(ctx).toISOString(),
    ).catch(() => undefined);
    throw error;
  }
}

export async function createBackupForAdmin(
  db: Db,
  user: CurrentUser,
  ctx: SystemContext,
  body: Record<string, unknown>,
): Promise<BackupResult> {
  requireSystemManager(user);
  const password = typeof body.password === 'string' ? body.password : '';
  const result = await createBackup(db, ctx, { kind: 'manual', user, password });
  const settings = await getSystemSettings(db, await resolveInstitutionId(db, user));
  await applyRetention(db, ctx, settings.backupRetention);
  return result;
}

/** Hapus backup sukses terlama melebihi retensi (berkas + riwayat tetap). */
export async function applyRetention(
  db: Db,
  ctx: SystemContext,
  retention: number,
): Promise<number> {
  const result = await db.query<{ id: string; filename: string }>(
    `SELECT id, filename FROM backup_history
     WHERE status = 'success' AND filename IS NOT NULL
     ORDER BY created_at DESC, id DESC OFFSET $1`,
    [retention],
  );
  let removed = 0;
  for (const row of result.rows) {
    const target = path.join(backupsDir(ctx), path.basename(row.filename));
    if (isPathInside(backupsDir(ctx), target) && fs.existsSync(target)) {
      fs.rmSync(target);
      removed += 1;
    }
    await db.query('UPDATE backup_history SET filename = NULL WHERE id = $1', [row.id]);
  }
  return removed;
}

interface BackupHistoryRow {
  id: string;
  kind: string;
  status: string;
  filename: string | null;
  size_bytes: string | number | null;
  checksum_sha256: string | null;
  app_version: string | null;
  table_count: number | null;
  row_count: string | number | null;
  file_count: number | null;
  encrypted: boolean;
  error_message: string | null;
  created_at: string | Date;
}

function publicBackup(row: BackupHistoryRow, ctx: SystemContext) {
  const exists = row.filename
    ? fs.existsSync(path.join(backupsDir(ctx), path.basename(row.filename)))
    : false;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    filename: row.filename,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    checksumSha256: row.checksum_sha256,
    appVersion: row.app_version,
    tableCount: row.table_count,
    rowCount: row.row_count === null ? null : Number(row.row_count),
    fileCount: row.file_count,
    encrypted: row.encrypted,
    errorMessage: row.error_message,
    downloadable: Boolean(row.filename && exists),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function listBackups(db: Db, user: CurrentUser, ctx: SystemContext) {
  requireSystemManager(user);
  const result = await db.query<BackupHistoryRow>(
    'SELECT * FROM backup_history ORDER BY created_at DESC LIMIT 100',
  );
  return { data: result.rows.map((row) => publicBackup(row, ctx)) };
}

async function backupRowOrThrow(db: Db, id: string): Promise<BackupHistoryRow> {
  const result = await db.query<BackupHistoryRow>(
    'SELECT * FROM backup_history WHERE id = $1',
    [id],
  );
  const row = result.rows[0];
  if (!row || !row.filename) {
    throw new ApiError(404, 'not_found', 'Backup tidak ditemukan atau berkasnya sudah dihapus.');
  }
  return row;
}

export async function downloadBackup(
  db: Db,
  user: CurrentUser,
  ctx: SystemContext,
  id: string,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  requireSystemManager(user);
  const row = await backupRowOrThrow(db, id);
  const target = path.join(backupsDir(ctx), path.basename(row.filename as string));
  if (!isPathInside(backupsDir(ctx), target) || !fs.existsSync(target)) {
    throw new ApiError(404, 'not_found', 'Berkas backup sudah tidak ada di server.');
  }
  await audit(db, user, 'backup_download', 'backup', id, null, {
    filename: row.filename,
  });
  return {
    buffer: fs.readFileSync(target),
    contentType: 'application/octet-stream',
    filename: path.basename(row.filename as string),
  };
}

export async function deleteBackup(
  db: Db,
  user: CurrentUser,
  ctx: SystemContext,
  id: string,
): Promise<{ deleted: true }> {
  requireSystemManager(user);
  const row = await backupRowOrThrow(db, id);
  const target = path.join(backupsDir(ctx), path.basename(row.filename as string));
  if (isPathInside(backupsDir(ctx), target) && fs.existsSync(target)) {
    fs.rmSync(target);
  }
  await db.query('UPDATE backup_history SET filename = NULL WHERE id = $1', [id]);
  await audit(db, user, 'backup_delete', 'backup', id, { filename: row.filename }, null);
  return { deleted: true };
}

/* ================= Restore ================= */

export function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value.replace(/^v/i, '').split('-')[0].split('.').map((part) => Number(part) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

interface ParsedArchive {
  manifest: BackupManifest;
  dumps: TableDump[];
  files: Map<string, Buffer>;
}

export function parseBackupArchive(buffer: Buffer, password: string): ParsedArchive {
  const plain = decryptArchive(buffer, password);
  const entries = unzipArchive(plain);
  const manifestRaw = entries.get('manifest.json');
  const databaseRaw = entries.get('database.json');
  if (!manifestRaw || !databaseRaw) {
    throw invalidArchive('Arsip backup tidak lengkap (manifest/database tidak ada).');
  }
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(manifestRaw.toString('utf8')) as BackupManifest;
  } catch {
    throw invalidArchive('Manifest arsip backup rusak.');
  }
  if (manifest.format !== BACKUP_FORMAT || manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw invalidArchive('Format arsip backup tidak dikenal aplikasi ini.');
  }
  if (compareVersions(manifest.appVersion, APP_VERSION) > 0) {
    throw new ApiError(
      400,
      'backup_newer_version',
      `Backup ini dibuat aplikasi versi ${manifest.appVersion}, lebih baru dari ` +
        `versi terpasang ${APP_VERSION}. Update aplikasi dulu, baru restore.`,
    );
  }
  const expectedChecksum = manifest.checksums?.['database.json'];
  if (!expectedChecksum || sha256(databaseRaw) !== expectedChecksum) {
    throw invalidArchive(
      'Checksum database di arsip tidak cocok. Arsip rusak atau diubah; restore dibatalkan.',
    );
  }
  let parsed: { tables?: TableDump[] };
  try {
    parsed = JSON.parse(databaseRaw.toString('utf8')) as { tables?: TableDump[] };
  } catch {
    throw invalidArchive('Isi database di arsip backup rusak.');
  }
  const dumps = parsed.tables ?? [];
  const manifestTables = new Map((manifest.tables ?? []).map((table) => [table.name, table]));
  for (const dump of dumps) {
    const meta = manifestTables.get(dump.name);
    if (!meta || meta.rowCount !== dump.rows.length) {
      throw invalidArchive(`Jumlah baris tabel ${dump.name} tidak cocok dengan manifest.`);
    }
  }
  // Setiap berkas unggahan wajib ada dan checksum-nya cocok; berkas
  // tambahan yang tidak terdaftar di manifest ditolak.
  const files = new Map<string, Buffer>();
  for (const file of manifest.files ?? []) {
    const data = entries.get(file.path);
    if (!data || data.length !== file.size || sha256(data) !== file.sha256) {
      throw invalidArchive(`Berkas ${file.path} di arsip rusak atau tidak cocok checksum-nya.`);
    }
    files.set(file.path, data);
  }
  for (const name of entries.keys()) {
    if (name !== 'manifest.json' && name !== 'database.json' && !files.has(name)) {
      throw invalidArchive(`Arsip berisi berkas tak terdaftar: ${name}. Restore dibatalkan.`);
    }
  }
  return { manifest, dumps, files };
}

async function currentColumns(
  db: Db,
): Promise<Map<string, Array<{ name: string; type: string }>>> {
  const result = await db.query<{
    table_name: string;
    column_name: string;
    udt_name: string;
  }>(
    `SELECT table_name, column_name, udt_name FROM information_schema.columns
     WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  );
  const map = new Map<string, Array<{ name: string; type: string }>>();
  for (const row of result.rows) {
    const list = map.get(row.table_name) ?? [];
    list.push({ name: row.column_name, type: row.udt_name });
    map.set(row.table_name, list);
  }
  return map;
}

const ALLOWED_COLUMN_TYPES = new Set([
  'uuid', 'text', 'varchar', 'bpchar', 'bool', 'int2', 'int4', 'int8',
  'numeric', 'float4', 'float8', 'date', 'time', 'timetz', 'timestamp',
  'timestamptz', 'jsonb', 'json', '_text',
]);

/**
 * Restore database dalam satu transaksi: kosongkan semua tabel (termasuk
 * sesi/outbox), lalu isi dari arsip. FK dimatikan sementara lewat
 * session_replication_role bila diizinkan; bila tidak, urutan tabel
 * manifest dipakai apa adanya dan kegagalan membatalkan transaksi.
 */
async function restoreDatabase(db: Db, dumps: TableDump[]): Promise<void> {
  const columnsByTable = await currentColumns(db);
  const knownTables = [...columnsByTable.keys()];
  for (const dump of dumps) {
    if (!columnsByTable.has(dump.name)) {
      throw new ApiError(
        400,
        'backup_unknown_table',
        `Arsip berisi tabel ${dump.name} yang tidak dikenal versi ini. ` +
          'Update aplikasi dulu, baru restore.',
      );
    }
  }
  await db.transaction(async (tx) => {
    let replica = false;
    try {
      await tx.query("SET LOCAL session_replication_role = 'replica'");
      replica = true;
    } catch {
      replica = false;
    }
    const truncateList = knownTables.map(quoteIdent).join(', ');
    await tx.query(`TRUNCATE TABLE ${truncateList} RESTART IDENTITY CASCADE`);
    // schema_migrations diisi dari arsip apa adanya; tabel sistem riwayat
    // backup/update ikut tertimpa isi arsip (itu memang keadaan saat backup).
    for (const dump of dumps) {
      if (dump.rows.length === 0) continue;
      const current = columnsByTable.get(dump.name) ?? [];
      const usable = current.filter((column) => dump.columns.includes(column.name));
      for (const column of usable) {
        if (!ALLOWED_COLUMN_TYPES.has(column.type)) {
          throw new ApiError(
            400,
            'backup_unsupported_type',
            `Tipe kolom ${dump.name}.${column.name} (${column.type}) belum didukung restore.`,
          );
        }
      }
      const columnList = usable.map((column) => quoteIdent(column.name)).join(', ');
      const recordDef = usable
        .map((column) => `${quoteIdent(column.name)} ${column.type === '_text' ? 'text[]' : column.type}`)
        .join(', ');
      // jsonb_to_recordset mengonversi tipe dengan benar (uuid, timestamptz,
      // numeric, jsonb, array). Kolom baru yang tidak ada di arsip memakai
      // nilai bawaan tabel karena tidak ikut disebut.
      await tx.query(
        `INSERT INTO ${quoteIdent(dump.name)} (${columnList})
         SELECT ${columnList} FROM jsonb_to_recordset($1::jsonb) AS x(${recordDef})`,
        [JSON.stringify(dump.rows)],
      );
    }
    if (replica) {
      await tx.query("SET LOCAL session_replication_role = 'origin'");
    }
  });
}

function prepareStagedUploads(
  ctx: SystemContext,
  files: Map<string, Buffer>,
): string {
  const staging = path.join(ctx.dataDir, `.uploads-restore-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(staging, { recursive: true });
  try {
    for (const [name, data] of files) {
      const rel = name.replace(/^uploads\//, '');
      const target = path.resolve(staging, ...rel.split('/'));
      if (!isPathInside(staging, target)) {
        throw invalidArchive('Arsip backup berisi jalur berkas yang tidak aman.');
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data, { mode: 0o600 });
    }
    return staging;
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function commitStagedUploads(
  ctx: SystemContext,
  staging: string,
): string | null {
  const root = uploadsDir(ctx);
  const previous = path.join(ctx.dataDir, `.uploads-previous-${crypto.randomBytes(4).toString('hex')}`);
  let movedPrevious = false;
  if (fs.existsSync(root)) {
    fs.renameSync(root, previous);
    movedPrevious = true;
  }
  try {
    fs.renameSync(staging, root);
  } catch (error) {
    if (movedPrevious && !fs.existsSync(root)) fs.renameSync(previous, root);
    throw error;
  }
  return movedPrevious ? previous : null;
}

function rollbackUploads(ctx: SystemContext, previous: string | null): void {
  const root = uploadsDir(ctx);
  if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  if (previous && fs.existsSync(previous)) fs.renameSync(previous, root);
}

export interface RestoreResult {
  restoredTables: number;
  restoredRows: number;
  restoredFiles: number;
  backupAppVersion: string;
  backupCreatedAt: string;
  safetyBackupFilename: string;
  note: string;
}

export async function restoreBackup(
  db: Db,
  user: CurrentUser,
  ctx: SystemContext,
  archive: Buffer,
  options: { confirm: string; password: string; lockHeld?: boolean },
): Promise<RestoreResult> {
  if (!options.lockHeld) {
    return withBackupRestoreLock(ctx, () =>
      restoreBackup(db, user, ctx, archive, { ...options, lockHeld: true }),
    );
  }
  requireSystemManager(user);
  if (options.confirm.trim().toUpperCase() !== 'RESTORE') {
    throw new ApiError(
      400,
      'restore_confirmation_required',
      'Restore menimpa seluruh data. Ketik RESTORE sebagai konfirmasi untuk melanjutkan.',
    );
  }
  if (archive.length === 0) {
    throw invalidArchive('Berkas backup kosong. Pilih arsip .mopen-backup yang benar.');
  }
  if (archive.length > ctx.maxArchiveBytes) {
    throw new ApiError(
      413,
      'payload_too_large',
      `Arsip backup melebihi batas ${Math.round(ctx.maxArchiveBytes / 1024 / 1024)} MB. ` +
        'Naikkan BACKUP_MAX_MB di server bila memang perlu.',
    );
  }
  // Validasi penuh SEBELUM menyentuh data apa pun.
  const parsed = parseBackupArchive(archive, options.password);
  // Backup pengaman keadaan sekarang, wajib berhasil dulu.
  const safety = await createBackup(db, ctx, {
    kind: 'pre_restore', user, lockHeld: true,
  });
  const staging = prepareStagedUploads(ctx, parsed.files);
  let previousUploads: string | null = null;
  try {
    await restoreDatabase(db, parsed.dumps);
    previousUploads = commitStagedUploads(ctx, staging);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (previousUploads !== null || fs.existsSync(uploadsDir(ctx))) {
      try {
        const safetyArchive = fs.readFileSync(path.join(backupsDir(ctx), safety.filename));
        const safetyParsed = parseBackupArchive(safetyArchive, '');
        await restoreDatabase(db, safetyParsed.dumps);
        rollbackUploads(ctx, previousUploads);
      } catch {
        throw new ApiError(
          500,
          'restore_rollback_failed',
          `Restore gagal dan rollback otomatis tidak berhasil. Gunakan backup pengaman ${safety.filename} untuk memulihkan data.`,
        );
      }
    }
    throw error;
  }
  if (previousUploads) {
    fs.rmSync(previousUploads, { recursive: true, force: true });
  }
  const restoredFiles = parsed.files.size;
  // Riwayat backup ikut tertimpa isi arsip; catat ulang backup pengaman
  // agar berkasnya tetap terdaftar dan bisa diunduh/dipakai rollback.
  const safetyId = await recordBackupHistory(
    db,
    await resolveInstitutionId(db, user).catch(() => null),
    'pre_restore',
    'success',
    safety,
    null,
    safety.createdAt,
  ).catch(() => safety.id);
  const result: RestoreResult = {
    restoredTables: parsed.dumps.length,
    restoredRows: parsed.dumps.reduce((sum, dump) => sum + dump.rows.length, 0),
    restoredFiles,
    backupAppVersion: parsed.manifest.appVersion,
    backupCreatedAt: parsed.manifest.createdAt,
    safetyBackupFilename: safety.filename,
    note:
      'Restore selesai. Semua sesi login dicabut demi keamanan; masuk ulang ' +
      'dengan akun dari data hasil restore. Backup pengaman keadaan sebelum ' +
      'restore tersimpan di daftar backup.',
  };
  // Audit setelah restore: baris audit lama ikut tertimpa arsip, jadi
  // catatan restore ditulis ke keadaan baru. actor bisa saja tidak ada di
  // data hasil restore; FK actor SET NULL tidak menolong INSERT, jadi
  // periksa dulu keberadaannya.
  const actor = await db.query('SELECT id FROM users WHERE id = $1', [user.id]);
  if (actor.rows.length > 0) {
    await audit(db, user, 'backup_restore', 'backup', safetyId, null, {
      backupAppVersion: result.backupAppVersion,
      backupCreatedAt: result.backupCreatedAt,
      restoredRows: result.restoredRows,
      restoredFiles: result.restoredFiles,
      safetyBackupFilename: safety.filename,
    }).catch(() => undefined);
  }
  return result;
}

/* ================= Backup terjadwal ================= */

function jakartaParts(date: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

/**
 * Jalankan backup terjadwal bila sudah waktunya (Asia/Jakarta) dan belum
 * ada backup terjadwal hari ini. Dipanggil berkala dari index.ts.
 */
export async function runScheduledBackupIfDue(
  db: Db,
  ctx: SystemContext,
): Promise<{ ran: boolean; reason: string }> {
  const inst = await db.query<{ id: string }>(
    'SELECT id FROM institutions ORDER BY created_at LIMIT 1',
  );
  const instId = inst.rows[0]?.id ?? null;
  const settings = await getSystemSettings(db, instId);
  if (!settings.backupEnabled) return { ran: false, reason: 'backup otomatis mati' };
  const now = jakartaParts(nowOf(ctx));
  if (now.time < settings.backupTime) return { ran: false, reason: 'belum waktunya' };
  const last = await db.query<{ created_at: string | Date }>(
    `SELECT created_at FROM backup_history
     WHERE kind = 'scheduled' ORDER BY created_at DESC LIMIT 1`,
  );
  if (last.rows[0]) {
    const lastDate = jakartaParts(new Date(last.rows[0].created_at)).date;
    if (lastDate === now.date) return { ran: false, reason: 'sudah backup hari ini' };
  }
  await createBackup(db, ctx, { kind: 'scheduled', user: null });
  await applyRetention(db, ctx, settings.backupRetention);
  return { ran: true, reason: 'backup terjadwal dibuat' };
}

/* ================= Cek update ================= */

export interface UpdateInfo {
  status: 'ok' | 'failed' | 'never';
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  errorMessage: string | null;
  checkedAt: string | null;
}

async function fetchJson(
  ctx: SystemContext,
  url: string,
): Promise<{ status: number; body: unknown }> {
  const fetchFn = ctx.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetchFn(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `madrasah-open/${APP_VERSION}`,
      },
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Periksa versi terbaru: GitHub Releases dulu; bila repo belum punya
 * release (404), bandingkan versi package.json di branch main secara
 * jujur (source dicatat 'main'). Tidak mengunduh/menjalankan kode apa pun.
 */
export async function checkForUpdate(
  db: Db,
  user: CurrentUser | null,
  ctx: SystemContext,
): Promise<UpdateInfo> {
  if (user) requireSystemManager(user);
  const instId = user
    ? await resolveInstitutionId(db, user)
    : (await db.query<{ id: string }>('SELECT id FROM institutions ORDER BY created_at LIMIT 1'))
        .rows[0]?.id ?? null;
  const info: UpdateInfo = {
    status: 'failed',
    currentVersion: APP_VERSION,
    latestVersion: null,
    updateAvailable: false,
    source: null,
    releaseName: null,
    releaseNotes: null,
    releaseUrl: null,
    errorMessage: null,
    checkedAt: nowOf(ctx).toISOString(),
  };
  try {
    const release = await fetchJson(
      ctx,
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    );
    if (release.status === 200 && release.body && typeof release.body === 'object') {
      const body = release.body as Record<string, unknown>;
      const tag = typeof body.tag_name === 'string' ? body.tag_name : '';
      info.latestVersion = tag.replace(/^v/i, '') || null;
      info.source = 'release';
      info.releaseName = typeof body.name === 'string' ? body.name : tag;
      info.releaseNotes =
        typeof body.body === 'string' ? body.body.slice(0, 4000) : null;
      info.releaseUrl = typeof body.html_url === 'string' ? body.html_url : null;
    } else if (release.status === 404) {
      const pkg = await fetchJson(
        ctx,
        `https://raw.githubusercontent.com/${GITHUB_REPO}/main/package.json`,
      );
      if (pkg.status !== 200 || !pkg.body || typeof pkg.body !== 'object') {
        throw new Error(`GitHub menjawab ${pkg.status} saat membaca versi di main.`);
      }
      const version = (pkg.body as Record<string, unknown>).version;
      info.latestVersion = typeof version === 'string' ? version : null;
      info.source = 'main';
      info.releaseName = 'Belum ada rilis resmi; dibandingkan dengan kode terbaru di main.';
      info.releaseUrl = `https://github.com/${GITHUB_REPO}`;
    } else {
      throw new Error(`GitHub menjawab ${release.status} saat memeriksa rilis.`);
    }
    if (!info.latestVersion) throw new Error('Versi terbaru tidak terbaca dari GitHub.');
    info.status = 'ok';
    info.updateAvailable = compareVersions(info.latestVersion, APP_VERSION) > 0;
  } catch (error) {
    info.status = 'failed';
    info.errorMessage =
      'Tidak bisa memeriksa update saat ini (jaringan/GitHub tidak terjangkau). ' +
      'Aplikasi tetap berjalan normal; coba lagi nanti. ' +
      `Detail: ${error instanceof Error ? error.message : String(error)}`;
  }
  await db.query(
    `INSERT INTO update_checks
       (institution_id, status, current_version, latest_version,
        update_available, source, release_name, release_notes, release_url,
        error_message, checked_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      instId,
      info.status,
      info.currentVersion,
      info.latestVersion,
      info.updateAvailable,
      info.source,
      info.releaseName,
      info.releaseNotes,
      info.releaseUrl,
      info.errorMessage,
      user?.id ?? null,
    ],
  );
  if (user) {
    await audit(db, user, 'update_check', 'system', null, null, {
      status: info.status,
      latestVersion: info.latestVersion,
      updateAvailable: info.updateAvailable,
    }).catch(() => undefined);
  }
  return info;
}

/** Cek update berkala (maksimal sekali sehari) bila sakelarnya hidup. */
export async function runUpdateCheckIfDue(
  db: Db,
  ctx: SystemContext,
): Promise<{ ran: boolean; reason: string }> {
  const inst = await db.query<{ id: string }>(
    'SELECT id FROM institutions ORDER BY created_at LIMIT 1',
  );
  const settings = await getSystemSettings(db, inst.rows[0]?.id ?? null);
  if (!settings.updateCheckEnabled) return { ran: false, reason: 'cek update berkala mati' };
  const last = await db.query<{ created_at: string | Date }>(
    'SELECT created_at FROM update_checks ORDER BY created_at DESC LIMIT 1',
  );
  if (last.rows[0]) {
    const ageMs = nowOf(ctx).getTime() - new Date(last.rows[0].created_at).getTime();
    if (ageMs < 24 * 60 * 60 * 1000) return { ran: false, reason: 'sudah dicek hari ini' };
  }
  await checkForUpdate(db, null, ctx);
  return { ran: true, reason: 'cek update dijalankan' };
}

async function latestUpdateInfo(db: Db): Promise<UpdateInfo> {
  const result = await db.query<{
    status: string;
    current_version: string;
    latest_version: string | null;
    update_available: boolean;
    source: string | null;
    release_name: string | null;
    release_notes: string | null;
    release_url: string | null;
    error_message: string | null;
    created_at: string | Date;
  }>('SELECT * FROM update_checks ORDER BY created_at DESC LIMIT 1');
  const row = result.rows[0];
  if (!row) {
    return {
      status: 'never',
      currentVersion: APP_VERSION,
      latestVersion: null,
      updateAvailable: false,
      source: null,
      releaseName: null,
      releaseNotes: null,
      releaseUrl: null,
      errorMessage: null,
      checkedAt: null,
    };
  }
  return {
    status: row.status === 'ok' ? 'ok' : 'failed',
    currentVersion: APP_VERSION,
    latestVersion: row.latest_version,
    updateAvailable: row.update_available,
    source: row.source,
    releaseName: row.release_name,
    releaseNotes: row.release_notes,
    releaseUrl: row.release_url,
    errorMessage: row.error_message,
    checkedAt: new Date(row.created_at).toISOString(),
  };
}

/* ================= Status sistem ================= */

function dirSize(dir: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dir)) return { bytes, files };
  const walk = (current: string): void => {
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, item.name);
      if (item.isDirectory()) walk(full);
      else if (item.isFile()) {
        bytes += fs.statSync(full).size;
        files += 1;
      }
    }
  };
  walk(dir);
  return { bytes, files };
}

export async function systemStatus(db: Db, user: CurrentUser, ctx: SystemContext) {
  // Kepala hanya-lihat ringkasan; pengelola sistem melihat semuanya.
  if (!canManageSystem(user) && user.role !== 'principal') {
    throw new ApiError(403, 'forbidden', 'Status sistem hanya untuk pengelola sistem dan Kepala Madrasah.');
  }
  const isAdmin = canManageSystem(user);
  const instId = await resolveInstitutionId(db, user);
  const settings = await getSystemSettings(db, instId);
  const dbSize = await db
    .query<{ bytes: string }>('SELECT pg_database_size(current_database())::text AS bytes')
    .then((result) => Number(result.rows[0]?.bytes ?? 0))
    .catch(() => null);
  const tableCount = (await listPublicTables(db)).length + EXCLUDED_TABLES.length;
  const lastBackup = await db.query<BackupHistoryRow>(
    `SELECT * FROM backup_history WHERE status = 'success'
     ORDER BY created_at DESC LIMIT 1`,
  );
  const lastFailure = await db.query<BackupHistoryRow>(
    `SELECT * FROM backup_history WHERE status = 'failed'
     ORDER BY created_at DESC LIMIT 1`,
  );
  const uploads = dirSize(uploadsDir(ctx));
  const backups = dirSize(backupsDir(ctx));
  const update = await latestUpdateInfo(db);
  const history = isAdmin
    ? (
        await db.query<BackupHistoryRow>(
          'SELECT * FROM backup_history ORDER BY created_at DESC LIMIT 20',
        )
      ).rows.map((row) => publicBackup(row, ctx))
    : [];
  const updateHistory = isAdmin
    ? (
        await db.query<{
          status: string;
          latest_version: string | null;
          update_available: boolean;
          error_message: string | null;
          created_at: string | Date;
        }>('SELECT * FROM update_checks ORDER BY created_at DESC LIMIT 10')
      ).rows.map((row) => ({
        status: row.status,
        latestVersion: row.latest_version,
        updateAvailable: row.update_available,
        errorMessage: row.error_message,
        checkedAt: new Date(row.created_at).toISOString(),
      }))
    : [];
  return {
    version: APP_VERSION,
    role: user.role,
    canManage: isAdmin,
    database: { status: 'connected', sizeBytes: dbSize, tableCount },
    storage: {
      uploadsBytes: uploads.bytes,
      uploadsFiles: uploads.files,
      backupsBytes: backups.bytes,
      backupsFiles: backups.files,
    },
    settings,
    lastBackup: lastBackup.rows[0] ? publicBackup(lastBackup.rows[0], ctx) : null,
    lastBackupFailure:
      lastFailure.rows[0] &&
      (!lastBackup.rows[0] ||
        new Date(lastFailure.rows[0].created_at) >
          new Date(lastBackup.rows[0].created_at))
        ? publicBackup(lastFailure.rows[0], ctx)
        : null,
    update,
    history,
    updateHistory,
    updateGuide: {
      warning:
        'Aplikasi tidak mengunduh atau menjalankan kode update sendiri. ' +
        'Update dijalankan operator di server agar aman dan terkendali.',
      steps: [
        'Buat backup dulu dari halaman ini, lalu unduh dan simpan di tempat aman (di luar server).',
        'Masuk ke server (SSH), lalu masuk folder madrasah-open.',
        'Jalankan: ./update.sh  (skrip membuat backup pengaman, mengambil kode terbaru, membangun ulang, dan memeriksa kesehatan aplikasi).',
        'Bila tidak memakai skrip: git pull lalu docker compose up -d --build.',
        'Buka aplikasi dan periksa versi di halaman Sistem. Migrasi database berjalan otomatis saat aplikasi start.',
        'Bila ada masalah: docker compose logs app untuk melihat sebabnya; data bisa dipulihkan dari backup pengaman lewat halaman ini.',
      ],
    },
  };
}
