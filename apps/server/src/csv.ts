import { ApiError } from './http';

const MAX_CSV_ROWS = 20000;
const MAX_CSV_COLUMNS = 200;
const MAX_CSV_CELLS = 1000000;
const MAX_CSV_CELL_CHARS = 20000;

function assertCsvLimits(rows: string[][], row: string[], field: string): void {
  if (rows.length > MAX_CSV_ROWS || row.length > MAX_CSV_COLUMNS || field.length > MAX_CSV_CELL_CHARS) {
    throw new ApiError(413, 'payload_too_large', 'Berkas CSV terlalu besar atau terlalu kompleks. Pecah berkasnya.');
  }
}

/** Parser CSV kecil yang tahan BOM, koma di dalam kutip, dan baris baru CRLF. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  let cellCount = 0;
  for (let i = 0; i < input.length; i++) {
    if ((i & 4095) === 0) assertCsvLimits(rows, row, field);
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cellCount += 1;
      if (cellCount > MAX_CSV_CELLS) assertCsvLimits(rows, new Array(MAX_CSV_COLUMNS + 1), field);
      row.push(field);
      field = '';
      assertCsvLimits(rows, row, field);
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      cellCount += 1;
      if (cellCount > MAX_CSV_CELLS) assertCsvLimits(rows, new Array(MAX_CSV_COLUMNS + 1), field);
      row.push(field);
      field = '';
      assertCsvLimits(rows, row, field);
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  assertCsvLimits(rows, row, field);
  row.push(field);
  assertCsvLimits(rows, row, '');
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

function escapeCsv(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Netralkan formula injection saat CSV dibuka di spreadsheet.
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(escapeCsv).join(','));
  // BOM agar Excel di Windows membaca UTF-8 (nama beraksen) dengan benar.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
