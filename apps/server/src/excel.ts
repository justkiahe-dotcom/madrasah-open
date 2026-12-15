// Library Excel dipilih yang ringan dan terawat untuk self-host:
// read-excel-file (membaca .xlsx) dan write-excel-file (menulis .xlsx),
// bukan paket spreadsheet raksasa. Keduanya hanya dipakai di server.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const readXlsxFile = require('read-excel-file/node').default as (
  input: Buffer,
) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const writeXlsxFile = require('write-excel-file/node').default as (
  rows: unknown[][],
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
