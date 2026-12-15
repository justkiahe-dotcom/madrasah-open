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

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** Baca sheet pertama .xlsx menjadi baris-baris teks. */
export async function readExcelRows(buffer: Buffer): Promise<string[][]> {
  const result = await readXlsxFile(buffer);
  // read-excel-file v9 mengembalikan [{ sheet, data }]; versi lama baris langsung.
  let rows: unknown[][] = [];
  if (Array.isArray(result) && result.length > 0) {
    const first = result[0] as { data?: unknown[][] };
    rows = Array.isArray(first?.data) ? first.data : (result as unknown[][]);
  }
  return rows
    .map((row) => (Array.isArray(row) ? row.map(cellToString) : []))
    .filter((row) => row.some((value) => value !== ''));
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
  const result = await readXlsxFile(buffer);
  if (!Array.isArray(result) || result.length === 0) return [];
  const first = result[0] as { sheet?: unknown; data?: unknown };
  if (!Array.isArray(first?.data)) {
    // Bentuk lama: baris-baris sheet pertama langsung.
    return [
      {
        name: 'Sheet1',
        rows: (result as unknown[][]).map((row) =>
          Array.isArray(row) ? row.map(normalizeCell) : [],
        ),
      },
    ];
  }
  return (result as Array<{ sheet?: unknown; data?: unknown[][] }>).map(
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
