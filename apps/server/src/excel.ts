import { ApiError } from './http';

// Library Excel dipilih yang ringan dan terawat untuk self-host:
// read-excel-file (membaca .xlsx) dan write-excel-file (menulis .xlsx),
// bukan paket spreadsheet raksasa. Keduanya hanya dipakai di server.
//
// Batasan jujur kedua library ini (penting untuk template RDM):
// - Membaca: hanya NILAI sel yang terbaca (teks/angka/boolean/tanggal).
//   Rumus terbaca sebagai hasil hitung terakhir yang tersimpan di berkas,
//   bukan rumusnya. Warna, font, lebar kolom, sel gabungan (merge),
//   validasi data, dan format angka TIDAK terbaca.
// - Menulis: berkas .xlsx baru dibuat dari nilai sel saja. Jadi ekspor
//   template mempertahankan nama sheet, urutan baris/kolom, dan isi sel,
//   tetapi TIDAK mempertahankan gaya/format asli template.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const readXlsxFile = require('read-excel-file/node').default as (
  input: Buffer,
) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const writeXlsxFile = require('write-excel-file/node').default as (
  rows: unknown,
  options?: { sheet?: string },
) => { toBuffer(): Promise<Buffer> };

const MAX_XLSX_ENTRIES = 2000;
const MAX_XLSX_TOTAL_UNCOMPRESSED = 100 * 1024 * 1024;
const MAX_XLSX_ENTRY_UNCOMPRESSED = 50 * 1024 * 1024;
const MAX_EXCEL_SHEETS = 50;
const MAX_EXCEL_ROWS = 50000;
const MAX_EXCEL_COLUMNS = 200;
const MAX_EXCEL_CELLS = 1000000;
const MAX_EXCEL_CELL_CHARS = 20000;

function assertXlsxArchiveLimits(buffer: Buffer): void {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) return;
  let eocd = -1;
  const minPos = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) return;
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  if (totalEntries > MAX_XLSX_ENTRIES) {
    throw new ApiError(413, 'payload_too_large', 'Berkas Excel berisi terlalu banyak bagian. Pecah berkasnya.');
  }
  let totalUncompressed = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) return;
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    totalUncompressed += uncompressedSize;
    if (
      uncompressedSize > MAX_XLSX_ENTRY_UNCOMPRESSED ||
      totalUncompressed > MAX_XLSX_TOTAL_UNCOMPRESSED ||
      (compressedSize > 0 && uncompressedSize / compressedSize > 200)
    ) {
      throw new ApiError(413, 'payload_too_large', 'Berkas Excel terlalu besar setelah dibuka. Pecah berkasnya.');
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
}

function assertExcelSheetLimits(sheets: Array<{ rows: unknown[][] }>): void {
  if (sheets.length > MAX_EXCEL_SHEETS) {
    throw new ApiError(413, 'payload_too_large', 'Berkas Excel berisi terlalu banyak sheet.');
  }
  let totalRows = 0;
  let totalCells = 0;
  for (const sheet of sheets) {
    totalRows += sheet.rows.length;
    if (totalRows > MAX_EXCEL_ROWS) {
      throw new ApiError(413, 'payload_too_large', 'Berkas Excel berisi terlalu banyak baris. Pecah berkasnya.');
    }
    for (const row of sheet.rows) {
      if (row.length > MAX_EXCEL_COLUMNS) {
        throw new ApiError(413, 'payload_too_large', 'Berkas Excel berisi terlalu banyak kolom.');
      }
      totalCells += row.length;
      if (totalCells > MAX_EXCEL_CELLS) {
        throw new ApiError(413, 'payload_too_large', 'Berkas Excel terlalu kompleks. Pecah berkasnya.');
      }
      for (const cell of row) {
        if (typeof cell === 'string' && cell.length > MAX_EXCEL_CELL_CHARS) {
          throw new ApiError(413, 'payload_too_large', 'Satu sel Excel terlalu panjang.');
        }
      }
    }
  }
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** Baca sheet pertama .xlsx menjadi baris-baris teks. */
export async function readExcelRows(buffer: Buffer): Promise<string[][]> {
  assertXlsxArchiveLimits(buffer);
  const result = await readXlsxFile(buffer);
  // read-excel-file v9 mengembalikan [{ sheet, data }]; versi lama baris langsung.
  let rows: unknown[][] = [];
  if (Array.isArray(result) && result.length > 0) {
    const first = result[0] as { data?: unknown[][] };
    rows = Array.isArray(first?.data) ? first.data : (result as unknown[][]);
  }
  const mapped = rows.map((row) => (Array.isArray(row) ? row.map(cellToString) : []));
  assertExcelSheetLimits([{ rows: mapped }]);
  return mapped.filter((row) => row.some((value) => value !== ''));
}

export type ExcelCell = string | number | boolean | null;

export interface ExcelSheet {
  name: string;
  rows: ExcelCell[][];
}

function normalizeCell(value: unknown): ExcelCell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return text === '' ? null : text;
}

/**
 * Baca SEMUA sheet .xlsx apa adanya: posisi baris/kolom dipertahankan
 * (baris kosong tetap ada sebagai baris kosong di tengah), tipe sel
 * dipertahankan (angka tetap angka, teks tetap teks — NISN berawalan 0
 * yang disimpan sebagai teks tidak berubah).
 */
export async function readExcelSheets(buffer: Buffer): Promise<ExcelSheet[]> {
  assertXlsxArchiveLimits(buffer);
  const result = await readXlsxFile(buffer);
  if (!Array.isArray(result) || result.length === 0) return [];
  const first = result[0] as { sheet?: unknown; data?: unknown };
  if (!Array.isArray(first?.data)) {
    // Bentuk lama: baris-baris sheet pertama langsung.
    const sheets = [
      {
        name: 'Sheet1',
        rows: (result as unknown[][]).map((row) =>
          Array.isArray(row) ? row.map(normalizeCell) : [],
        ),
      },
    ];
    assertExcelSheetLimits(sheets);
    return sheets;
  }
  const sheets = (result as Array<{ sheet?: unknown; data?: unknown[][] }>).map(
    (sheet, index) => ({
      name:
        typeof sheet.sheet === 'string' && sheet.sheet.trim()
          ? sheet.sheet
          : `Sheet${index + 1}`,
      rows: (Array.isArray(sheet.data) ? sheet.data : []).map((row) =>
        Array.isArray(row) ? row.map(normalizeCell) : [],
      ),
    }),
  );
  assertExcelSheetLimits(sheets);
  return sheets;
}

function typedCell(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { value, type: Number };
  }
  if (typeof value === 'boolean') return { value, type: Boolean };
  return { value: String(value), type: String };
}

/** Nama sheet Excel: maks 31 karakter, tanpa [ ] : * ? / \ */
export function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31).trim();
  return cleaned || 'Sheet1';
}

/**
 * Tulis .xlsx dari beberapa sheet sekaligus. Sel angka ditulis sebagai
 * angka sungguhan (bukan teks) agar bisa dihitung operator/RDM; sel teks
 * (mis. NISN) tetap teks persis. Hanya nilai yang ditulis — lihat batasan
 * format di kepala berkas ini.
 */
export async function writeExcelSheets(sheets: ExcelSheet[]): Promise<Buffer> {
  const used = new Set<string>();
  const payload = sheets.map((sheet) => {
    let name = sanitizeSheetName(sheet.name);
    if (used.has(name.toLowerCase())) {
      let suffix = 2;
      while (used.has(`${name.slice(0, 28)} ${suffix}`.toLowerCase())) suffix++;
      name = `${name.slice(0, 28)} ${suffix}`;
    }
    used.add(name.toLowerCase());
    return {
      sheet: name,
      data: sheet.rows.map((row) => row.map(typedCell)),
    };
  });
  return writeXlsxFile(payload).toBuffer();
}

export async function writeExcel(
  sheetName: string,
  headers: string[],
  rows: unknown[][],
): Promise<Buffer> {
  const data: unknown[][] = [
    headers.map((header) => ({ value: header, fontWeight: 'bold' })),
    ...rows.map((row) =>
      row.map((value) => ({
        value: value === null || value === undefined ? '' : String(value),
        type: String,
      })),
    ),
  ];
  return writeXlsxFile(data, { sheet: sheetName }).toBuffer();
}
