import zlib from 'node:zlib';
import { ApiError } from './http';

/*
 * Pembaca .docx tanpa library luar: docx adalah ZIP berisi XML.
 * ZIP dibaca lewat direktori pusat dengan batas ketat (anti zip-bomb,
 * path traversal tidak relevan karena tidak ada entri yang ditulis ke
 * disk dengan nama aslinya; gambar disimpan ulang oleh files.ts).
 * XML diurai parser kecil di bawah (elemen/atribut/entitas/CDATA).
 * Rumus OMML Word diubah ke LaTeX sederhana $...$ yang dirender web;
 * bagian yang tidak dikenal ditandai perlu dicek, tidak dibuang diam-diam.
 */

const MAX_ENTRIES = 2000;
const MAX_TOTAL_UNCOMPRESSED = 100 * 1024 * 1024;
const MAX_ENTRY_UNCOMPRESSED = 50 * 1024 * 1024;
export const MAX_DOCX_BYTES = 20 * 1024 * 1024;
const MAX_QUESTIONS = 500;
const MAX_IMAGES = 200;
const MAX_XML_NODES = 200000;
const MAX_XML_DEPTH = 100;
const MAX_XML_ATTRS = 100;

/* ================= ZIP ================= */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

export function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function invalidDocx(message: string): ApiError {
  return new ApiError(400, 'invalid_file', message);
}

/** Baca semua entri ZIP dengan batas ukuran; hanya store/deflate. */
export function unzipEntries(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw invalidDocx(
      'Berkas ini bukan dokumen Word .docx. Simpan ulang dari Word sebagai .docx (bukan .doc).',
    );
  }
  // Cari End Of Central Directory dari belakang.
  let eocd = -1;
  const minPos = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw invalidDocx('Berkas .docx rusak (direktori ZIP tidak ditemukan).');
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (totalEntries > MAX_ENTRIES) {
    throw invalidDocx('Berkas .docx berisi terlalu banyak bagian. Pecah dokumennya.');
  }
  const entries = new Map<string, Buffer>();
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw invalidDocx('Berkas .docx rusak (direktori ZIP tidak valid).');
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

    if (flags & 0x1) throw invalidDocx('Dokumen Word terkunci kata sandi tidak bisa diimpor.');
    if (name.startsWith('/') || name.split('/').includes('..')) {
      throw invalidDocx('Berkas .docx berisi jalur yang tidak aman.');
    }
    if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED) {
      throw invalidDocx('Satu bagian dokumen terlalu besar. Kecilkan gambar di dalam Word.');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
      throw invalidDocx('Dokumen Word terlalu besar setelah dibuka. Pecah dokumennya.');
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > 200) {
      throw invalidDocx('Berkas .docx mencurigakan (rasio kompresi tidak wajar).');
    }
    if (name.endsWith('/')) continue;
    // Kepala lokal: lewati nama + extra untuk sampai ke data.
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw invalidDocx('Berkas .docx rusak (bagian dokumen tidak ditemukan).');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    if (compressed.length !== compressedSize) {
      throw invalidDocx('Berkas .docx rusak (data terpotong).');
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
        throw invalidDocx('Berkas .docx rusak (data tidak bisa dibuka).');
      }
    } else {
      throw invalidDocx('Kompresi berkas .docx ini tidak didukung. Simpan ulang dari Word.');
    }
    if (data.length !== uncompressedSize || crc32(data) !== expectedCrc) {
      throw invalidDocx('Berkas .docx rusak (isi tidak cocok dengan daftar isi).');
    }
    entries.set(name, data);
  }
  return entries;
}

/** Tulis ZIP metode store (untuk templat .docx). */
export function zipStore(files: Array<{ name: string; data: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nama UTF-8
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, file.data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(file.data.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 30 + name.length + file.data.length;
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

/* ================= XML kecil ================= */

export interface XmlNode {
  tag: string;
  local: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const named: Record<string, string> = {
      amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    };
    return named[entity] ?? whole;
  });
}

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { tag: '#root', local: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let nodeCount = 0;
  let index = 0;
  while (index < source.length) {
    const lt = source.indexOf('<', index);
    if (lt === -1) {
      stack[stack.length - 1].text += decodeEntities(source.slice(index));
      break;
    }
    if (lt > index) {
      stack[stack.length - 1].text += decodeEntities(source.slice(index, lt));
    }
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt);
      index = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt);
      const stop = end === -1 ? source.length : end;
      stack[stack.length - 1].text += source.slice(lt + 9, stop);
      index = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<?', lt) || source.startsWith('<!', lt)) {
      const end = source.indexOf('>', lt);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    const gt = source.indexOf('>', lt);
    if (gt === -1) break;
    let inside = source.slice(lt + 1, gt);
    index = gt + 1;
    if (inside.startsWith('/')) {
      const tag = inside.slice(1).trim();
      // Tutup sampai elemen yang cocok (toleran terhadap XML longgar).
      for (let depth = stack.length - 1; depth >= 1; depth -= 1) {
        if (stack[depth].tag === tag) {
          stack.length = depth;
          break;
        }
      }
      continue;
    }
    const selfClosing = inside.endsWith('/');
    if (selfClosing) inside = inside.slice(0, -1);
    const spaceAt = inside.search(/\s/);
    const tag = (spaceAt === -1 ? inside : inside.slice(0, spaceAt)).trim();
    if (!tag) continue;
    nodeCount += 1;
    if (nodeCount > MAX_XML_NODES || stack.length > MAX_XML_DEPTH) {
      throw invalidDocx('Dokumen Word terlalu kompleks. Pecah dokumennya.');
    }
    const attrs: Record<string, string> = {};
    const attrSource = spaceAt === -1 ? '' : inside.slice(spaceAt);
    const attrPattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attrMatch: RegExpExecArray | null;
    let attrCount = 0;
    while ((attrMatch = attrPattern.exec(attrSource)) !== null) {
      attrCount += 1;
      if (attrCount > MAX_XML_ATTRS) {
        throw invalidDocx('Dokumen Word terlalu kompleks. Pecah dokumennya.');
      }
      attrs[attrMatch[1]] = decodeEntities(attrMatch[2] ?? attrMatch[3] ?? '');
    }
    const node: XmlNode = {
      tag,
      local: tag.includes(':') ? tag.split(':').pop()! : tag,
      attrs,
      children: [],
      text: '',
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function attr(node: XmlNode, local: string): string {
  for (const [key, value] of Object.entries(node.attrs)) {
    if (key === local || key.endsWith(`:${local}`)) return value;
  }
  return '';
}

function childrenNamed(node: XmlNode, local: string): XmlNode[] {
  return node.children.filter((child) => child.local === local);
}

function firstChild(node: XmlNode, local: string): XmlNode | undefined {
  return node.children.find((child) => child.local === local);
}

/* ================= OMML -> LaTeX sederhana ================= */

interface MathResult {
  text: string;
  unknown: boolean;
}

function mathText(node: XmlNode): MathResult {
  let unknown = false;
  const join = (nodes: XmlNode[]): string =>
    nodes
      .map((child) => {
        const result = mathText(child);
        if (result.unknown) unknown = true;
        return result.text;
      })
      .join('');
  const part = (local: string): string => {
    const child = firstChild(node, local);
    return child ? join(child.children) : '';
  };
  switch (node.local) {
    case 'oMath':
    case 'oMathPara':
    case 'e':
    case 'num':
    case 'den':
    case 'sup':
    case 'sub':
    case 'deg':
    case 'fName':
    case 'lim':
      return { text: join(node.children), unknown };
    case 'r': {
      const text = childrenNamed(node, 't').map((t) => t.text).join('');
      return { text, unknown: false };
    }
    case 'f':
      return { text: `\\frac{${part('num')}}{${part('den')}}`, unknown };
    case 'sSup':
      return { text: `{${part('e')}}^{${part('sup')}}`, unknown };
    case 'sSub':
      return { text: `{${part('e')}}_{${part('sub')}}`, unknown };
    case 'sSubSup':
      return { text: `{${part('e')}}_{${part('sub')}}^{${part('sup')}}`, unknown };
    case 'sPre':
      return { text: `_{${part('sub')}}^{${part('sup')}}{${part('e')}}`, unknown };
    case 'rad': {
      const deg = part('deg');
      return { text: deg ? `\\sqrt[${deg}]{${part('e')}}` : `\\sqrt{${part('e')}}`, unknown };
    }
    case 'nary': {
      const pr = firstChild(node, 'naryPr');
      const chr = pr ? attr(firstChild(pr, 'chr') ?? pr, 'val') : '';
      const operator =
        chr === '∫' ? '\\int' : chr === '∏' ? '\\prod' : chr === '∑' || chr === '' ? '\\sum' : chr;
      const sub = part('sub');
      const sup = part('sup');
      return {
        text: `${operator}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${part('e')}`,
        unknown,
      };
    }
    case 'd': {
      const pr = firstChild(node, 'dPr');
      const beg = pr ? attr(firstChild(pr, 'begChr') ?? pr, 'val') || '(' : '(';
      const end = pr ? attr(firstChild(pr, 'endChr') ?? pr, 'val') || ')' : ')';
      return { text: `${beg}${part('e')}${end}`, unknown };
    }
    case 'func':
      return { text: `${part('fName')}(${part('e')})`, unknown };
    case 'acc': {
      const pr = firstChild(node, 'accPr');
      const chr = pr ? attr(firstChild(pr, 'chr') ?? pr, 'val') : '';
      const command =
        chr === '̂' || chr === '^' ? '\\hat' : chr === '̄' ? '\\bar' : chr === '⃗' ? '\\vec' : '';
      if (!command) return { text: part('e'), unknown: true };
      return { text: `${command}{${part('e')}}`, unknown };
    }
    case 'bar':
      return { text: `\\overline{${part('e')}}`, unknown };
    case 'limLow':
      return { text: `{${part('e')}}_{${part('lim')}}`, unknown };
    case 'limUpp':
      return { text: `{${part('e')}}^{${part('lim')}}`, unknown };
    case 'm': {
      const rows = childrenNamed(node, 'mr').map((row) =>
        childrenNamed(row, 'e').map((cell) => join(cell.children)).join(' & '),
      );
      return { text: rows.join(' ; '), unknown: true };
    }
    case 'eqArr':
      return { text: childrenNamed(node, 'e').map((e) => join(e.children)).join(' ; '), unknown: true };
    case 'box':
    case 'borderBox':
    case 'groupChr':
      return { text: part('e'), unknown: true };
    default: {
      // Properti (…Pr) tidak menyumbang teks.
      if (node.local.endsWith('Pr')) return { text: '', unknown: false };
      const text = join(node.children) || node.text;
      return { text, unknown: text ? true : unknown };
    }
  }
}

/* ================= Paragraf dokumen ================= */

export interface DocxParagraph {
  text: string;
  /** Seluruh teks tebal (penanda kunci yang lazim dipakai guru). */
  bold: boolean;
  underline: boolean;
  /** Kunci gambar (nama entri media) yang tertanam di paragraf ini. */
  imageKeys: string[];
  /** Paragraf memakai penomoran otomatis Word. */
  autoNumbered: boolean;
  warnings: string[];
}

interface RunInfo {
  text: string;
  bold: boolean;
  underline: boolean;
  imageKeys: string[];
  warnings: string[];
}

function runInfo(node: XmlNode, rels: Map<string, string>): RunInfo {
  const info: RunInfo = { text: '', bold: false, underline: false, imageKeys: [], warnings: [] };
  const walk = (current: XmlNode, bold: boolean, underline: boolean) => {
    let runBold = bold;
    let runUnderline = underline;
    if (current.local === 'r') {
      const pr = firstChild(current, 'rPr');
      if (pr) {
        const b = firstChild(pr, 'b');
        if (b && attr(b, 'val') !== '0' && attr(b, 'val') !== 'false') runBold = true;
        const u = firstChild(pr, 'u');
        if (u && attr(u, 'val') !== 'none') runUnderline = true;
      }
    }
    if (current.local === 't') {
      info.text += current.text;
      if (current.text.trim()) {
        if (runBold) info.bold = true;
        if (runUnderline) info.underline = true;
      }
      return;
    }
    if (current.local === 'tab') info.text += ' ';
    if (current.local === 'br' || current.local === 'cr') info.text += '\n';
    if (current.local === 'noBreakHyphen') info.text += '-';
    if (current.local === 'oMath' || current.local === 'oMathPara') {
      const result = mathText(current);
      const formula = result.text.replace(/\s+/g, ' ').trim();
      if (formula) info.text += `$${formula}$`;
      if (result.unknown) {
        info.warnings.push('Sebagian rumus Word tidak bisa diubah persis; periksa rumus ini.');
      }
      return;
    }
    if (current.local === 'blip') {
      const relId = attr(current, 'embed') || attr(current, 'link');
      const target = relId ? rels.get(relId) : undefined;
      if (target) info.imageKeys.push(target);
      else info.warnings.push('Ada gambar tertaut yang tidak ikut di dalam berkas Word.');
      return;
    }
    if (current.local === 'imagedata') {
      const relId = attr(current, 'id');
      const target = relId ? rels.get(relId) : undefined;
      if (target) info.imageKeys.push(target);
      return;
    }
    if (current.local === 'object' || current.local === 'OLEObject') {
      info.warnings.push(
        'Ada objek/rumus lama (Equation Editor) yang tidak bisa dibaca; tulis ulang rumusnya sebagai teks.',
      );
      info.text += '[rumus: periksa di Word]';
      // Gambar pratinjau objek tetap diambil bila ada.
    }
    if (current.local === 'rPr' || current.local === 'pPr') return;
    for (const child of current.children) walk(child, runBold, runUnderline);
  };
  walk(node, false, false);
  return info;
}

function paragraphInfo(node: XmlNode, rels: Map<string, string>): DocxParagraph {
  const pr = firstChild(node, 'pPr');
  const autoNumbered = Boolean(pr && firstChild(pr, 'numPr'));
  const info = runInfo(node, rels);
  // bold/underline hanya bermakna bila seluruh teks berformat itu; runInfo
  // menandai bila ada run tebal — untuk opsi, guru menebalkan seluruh opsi.
  return {
    text: info.text.replace(/[ \t]+/g, ' ').trim(),
    bold: info.bold,
    underline: info.underline,
    imageKeys: info.imageKeys,
    autoNumbered,
    warnings: info.warnings,
  };
}

/** Paragraf + baris tabel (sel digabung) dalam urutan dokumen. */
function documentParagraphs(
  entries: Map<string, Buffer>,
): { paragraphs: DocxParagraph[]; rels: Map<string, string> } {
  const documentXml = entries.get('word/document.xml');
  if (!documentXml) {
    throw invalidDocx('Berkas ini bukan dokumen Word .docx (isi dokumen tidak ditemukan).');
  }
  const contentTypes = entries.get('[Content_Types].xml')?.toString('utf8') ?? '';
  if (contentTypes && !contentTypes.includes('wordprocessingml')) {
    throw invalidDocx('Berkas ini bukan dokumen Word .docx.');
  }
  const rels = new Map<string, string>();
  const relsXml = entries.get('word/_rels/document.xml.rels');
  if (relsXml) {
    const parsed = parseXml(relsXml.toString('utf8'));
    const walk = (node: XmlNode) => {
      if (node.local === 'Relationship') {
        const id = attr(node, 'Id');
        let target = attr(node, 'Target').replace(/\\/g, '/');
        if (target && !target.startsWith('word/') && !target.startsWith('/')) {
          target = `word/${target.replace(/^\.\//, '')}`;
        }
        if (id && target) rels.set(id, target.replace(/^\//, ''));
      }
      node.children.forEach(walk);
    };
    walk(parsed);
  }
  const parsed = parseXml(documentXml.toString('utf8'));
  const body = (() => {
    let found: XmlNode | undefined;
    const walk = (node: XmlNode) => {
      if (node.local === 'body' && !found) found = node;
      node.children.forEach(walk);
    };
    walk(parsed);
    return found;
  })();
  if (!body) throw invalidDocx('Isi dokumen Word tidak ditemukan.');

  const paragraphs: DocxParagraph[] = [];
  const pushTable = (table: XmlNode) => {
    for (const row of childrenNamed(table, 'tr')) {
      const cells = childrenNamed(row, 'tc').map((cell) => {
        const cellParagraphs = childrenNamed(cell, 'p').map((p) => paragraphInfo(p, rels));
        return {
          text: cellParagraphs.map((p) => p.text).filter(Boolean).join(' '),
          imageKeys: cellParagraphs.flatMap((p) => p.imageKeys),
          warnings: cellParagraphs.flatMap((p) => p.warnings),
          bold: cellParagraphs.some((p) => p.bold),
        };
      });
      const filled = cells.filter((cell) => cell.text || cell.imageKeys.length > 0);
      if (filled.length === 0) continue;
      paragraphs.push({
        // Dua sel = pasangan menjodohkan; lebih dari itu digabung apa adanya.
        text: filled.map((cell) => cell.text).join(filled.length === 2 ? ' = ' : ' | '),
        bold: filled.some((cell) => cell.bold),
        underline: false,
        imageKeys: filled.flatMap((cell) => cell.imageKeys),
        autoNumbered: false,
        warnings: filled.flatMap((cell) => cell.warnings),
      });
    }
  };
  for (const child of body.children) {
    if (child.local === 'p') paragraphs.push(paragraphInfo(child, rels));
    else if (child.local === 'tbl') pushTable(child);
    else if (child.local === 'sdt') {
      const content = firstChild(child, 'sdtContent');
      for (const inner of content?.children ?? []) {
        if (inner.local === 'p') paragraphs.push(paragraphInfo(inner, rels));
        else if (inner.local === 'tbl') pushTable(inner);
      }
    }
  }
  return { paragraphs, rels };
}

/* ================= Parser soal ================= */

export interface WordOption {
  id: string;
  text: string;
  imageKey: string | null;
}

export interface WordQuestion {
  type: string;
  stem: string;
  options: WordOption[] | { left: WordOption[]; right: WordOption[] };
  correctAnswer: Record<string, unknown> | null;
  explanation: string | null;
  difficulty: string;
  points: number;
  topic: string | null;
  imageKey: string | null;
}

export interface ParsedWordItem {
  number: number;
  status: 'siap' | 'perlu_dicek' | 'gagal';
  errors: string[];
  warnings: string[];
  question: WordQuestion;
}

export interface ParsedWordDocument {
  items: ParsedWordItem[];
  /** Kunci gambar -> berkas media di dalam docx. */
  images: Map<string, { filename: string; data: Buffer }>;
  warnings: string[];
}

const TYPE_MARKERS: Record<string, string> = {
  PG: 'multiple_choice',
  'PILIHAN GANDA': 'multiple_choice',
  'PG-KOMPLEKS': 'multiple_response',
  'PG KOMPLEKS': 'multiple_response',
  'PILIHAN GANDA KOMPLEKS': 'multiple_response',
  'BENAR-SALAH': 'true_false',
  'BENAR SALAH': 'true_false',
  PENJODOHAN: 'matching',
  MENJODOHKAN: 'matching',
  ISIAN: 'short_answer',
  'ISIAN-SINGKAT': 'short_answer',
  'ISIAN SINGKAT': 'short_answer',
  ESSAY: 'essay',
  URAIAN: 'essay',
};

interface Draft {
  number: number;
  explicitType: string | null;
  stemLines: string[];
  options: Array<{ letter: string; text: string; imageKey: string | null; starred: boolean; bold: boolean }>;
  pairs: Array<{ left: string; right: string; imageKey: string | null }>;
  keyLine: string | null;
  explanation: string | null;
  difficulty: string;
  points: number;
  topic: string | null;
  imageKeys: string[];
  passage: string | null;
  passageImageKey: string | null;
  warnings: string[];
}

function cleanStem(lines: string[]): string {
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function parseWordQuestions(buffer: Buffer, filename: string): ParsedWordDocument {
  if (buffer.length === 0) throw invalidDocx('Berkas kosong.');
  if (buffer.length > MAX_DOCX_BYTES) {
    throw new ApiError(
      413,
      'payload_too_large',
      `Berkas Word terlalu besar. Maksimal ${MAX_DOCX_BYTES / (1024 * 1024)} MB per impor.`,
    );
  }
  if (/\.doc$/i.test(filename) && !/\.docx$/i.test(filename)) {
    throw invalidDocx(
      'Format .doc lama tidak didukung. Buka di Word lalu Simpan Sebagai .docx.',
    );
  }
  const entries = unzipEntries(buffer);
  const { paragraphs } = documentParagraphs(entries);

  const images = new Map<string, { filename: string; data: Buffer }>();
  const collectImage = (key: string): string | null => {
    const data = entries.get(key);
    if (!data) return null;
    if (!images.has(key)) {
      if (images.size >= MAX_IMAGES) return null;
      images.set(key, { filename: key.split('/').pop() ?? 'gambar', data });
    }
    return key;
  };

  const drafts: Draft[] = [];
  const globalWarnings: string[] = [];
  const state: { current: Draft | null } = { current: null };
  let passageText: string | null = null;
  let passageImageKey: string | null = null;
  let passageRange: [number, number] | null = null;
  let collectingPassage = false;
  let passageLines: string[] = [];
  let nextAutoNumber = 1;

  const startQuestion = (number: number, rest: string, paragraph: DocxParagraph) => {
    let explicitType: string | null = null;
    let stem = rest.trim();
    const marker = /^\[([A-Za-z][A-Za-z\s-]{1,30})\]\s*/.exec(stem);
    if (marker) {
      const found = TYPE_MARKERS[marker[1].trim().toUpperCase()];
      if (found) {
        explicitType = found;
        stem = stem.slice(marker[0].length).trim();
      }
    }
    const inRange =
      passageText !== null &&
      (passageRange === null || (number >= passageRange[0] && number <= passageRange[1]));
    state.current = {
      number,
      explicitType,
      stemLines: stem ? [stem] : [],
      options: [],
      pairs: [],
      keyLine: null,
      explanation: null,
      difficulty: 'sedang',
      points: 1,
      topic: null,
      imageKeys: paragraph.imageKeys
        .map(collectImage)
        .filter((key): key is string => Boolean(key)),
      passage: inRange ? passageText : null,
      passageImageKey: inRange ? passageImageKey : null,
      warnings: [...paragraph.warnings],
    };
    drafts.push(state.current);
    nextAutoNumber = number + 1;
  };

  for (const paragraph of paragraphs) {
    const text = paragraph.text;
    if (!text && paragraph.imageKeys.length === 0) continue;

    // --- Bacaan bersama ---
    const passageHeading =
      /^\[BACAAN\]\s*(.*)$/i.exec(text) ??
      /^bacaan(?:\s+untuk)?\s+(?:soal\s+|nomor\s+)?(\d+)\s*(?:[-–—]|s\.?d\.?|sampai)\s*(\d+)\s*:?\s*(.*)$/i.exec(text);
    if (passageHeading && !/^\d+[.)]/.test(text)) {
      collectingPassage = true;
      passageLines = [];
      passageImageKey = paragraph.imageKeys.map(collectImage).find(Boolean) ?? null;
      if (passageHeading.length > 2 && passageHeading[1] && /^\d+$/.test(passageHeading[1])) {
        passageRange = [Number(passageHeading[1]), Number(passageHeading[2])];
        if (passageHeading[3]) passageLines.push(passageHeading[3]);
      } else {
        passageRange = null;
        if (passageHeading[1]) passageLines.push(passageHeading[1]);
      }
      state.current = null;
      continue;
    }
    if (/^\[\/?BACAAN\s*SELESAI\]|^\[\/BACAAN\]/i.test(text)) {
      collectingPassage = false;
      passageText = passageLines.join('\n').trim() || null;
      continue;
    }
    if (collectingPassage && !/^\d+\s*[.)]\s/.test(text)) {
      if (text) passageLines.push(text);
      if (!passageImageKey) {
        passageImageKey = paragraph.imageKeys.map(collectImage).find(Boolean) ?? null;
      }
      continue;
    }
    if (collectingPassage) {
      collectingPassage = false;
      passageText = passageLines.join('\n').trim() || null;
    }

    // --- Awal soal bernomor ---
    const numbered = /^(\d{1,3})\s*[.)]\s+(.*)$/.exec(text);
    const isPairLine =
      state.current?.explicitType === 'matching' && / = | -> | → /.test(text) && !numbered;
    if (numbered && !isPairLine) {
      // Baris "1. kiri = kanan" di dalam soal menjodohkan adalah pasangan.
      if (
        state.current?.explicitType === 'matching' &&
        state.current.pairs.length >= 0 &&
        / = | -> | → /.test(numbered[2]) &&
        drafts.length > 0 &&
        Number(numbered[1]) === state.current.pairs.length + 1 &&
        state.current.stemLines.length > 0 &&
        state.current.keyLine === null &&
        Number(numbered[1]) !== state.current.number + state.current.pairs.length + 1
      ) {
        const [left, ...rest] = numbered[2].split(/\s*(?:=|->|→)\s*/);
        state.current.pairs.push({
          left: left.trim(),
          right: rest.join(' = ').trim(),
          imageKey: paragraph.imageKeys.map(collectImage).find(Boolean) ?? null,
        });
        continue;
      }
      startQuestion(Number(numbered[1]), numbered[2], paragraph);
      continue;
    }
    if (paragraph.autoNumbered && text && !/^[A-Ea-e]\s*[.)]\s/.test(text)) {
      // Penomoran otomatis Word untuk soal (tanpa angka tertulis).
      const looksLikeOption = state.current !== null && state.current.options.length > 0 && text.length < 80;
      if (!looksLikeOption) {
        startQuestion(nextAutoNumber, text, paragraph);
        state.current!.warnings.push(
          'Nomor soal dari penomoran otomatis Word; periksa urutannya.',
        );
        continue;
      }
    }

    if (!state.current) {
      // Judul/kop dokumen sebelum soal pertama: abaikan, kecuali ada gambar.
      continue;
    }

    // --- Baris kunci/pembahasan/metadata ---
    const keyMatch = /^(?:kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?)\s*[:.]\s*(.+)$/i.exec(text);
    if (keyMatch) {
      state.current.keyLine = keyMatch[1].trim();
      continue;
    }
    const explanationMatch = /^(?:pembahasan|penjelasan)\s*[:.]\s*(.+)$/i.exec(text);
    if (explanationMatch) {
      state.current.explanation = explanationMatch[1].trim();
      continue;
    }
    const topicMatch = /^(?:topik|materi)\s*[:.]\s*(.+)$/i.exec(text);
    if (topicMatch) {
      state.current.topic = topicMatch[1].trim();
      continue;
    }
    const difficultyMatch = /^(?:tingkat(?:\s+kesulitan)?|kesulitan)\s*[:.]\s*(mudah|sedang|sulit)/i.exec(text);
    if (difficultyMatch) {
      state.current.difficulty = difficultyMatch[1].toLowerCase();
      continue;
    }
    const pointsMatch = /^(?:poin|skor|bobot)\s*[:.]\s*(\d+(?:[.,]\d+)?)/i.exec(text);
    if (pointsMatch) {
      state.current.points = Number(pointsMatch[1].replace(',', '.'));
      continue;
    }

    // --- Pasangan menjodohkan ---
    if (
      (state.current.explicitType === 'matching' || state.current.pairs.length > 0) &&
      / = | -> | → /.test(text) &&
      !/^[A-Ea-e]\s*[.)]\s/.test(text)
    ) {
      const [left, ...rest] = text.split(/\s*(?:=|->|→)\s*/);
      if (left.trim() && rest.join('').trim()) {
        state.current.pairs.push({
          left: left.trim(),
          right: rest.join(' = ').trim(),
          imageKey: paragraph.imageKeys.map(collectImage).find(Boolean) ?? null,
        });
        state.current.warnings.push(...paragraph.warnings);
        continue;
      }
    }

    // --- Pilihan A-E ---
    const optionMatch = /^(\*?)\s*([A-Ea-e])\s*[.)]\s+(\*?)\s*(.*)$/.exec(text);
    if (optionMatch && (state.current.explicitType === null ||
        state.current.explicitType === 'multiple_choice' ||
        state.current.explicitType === 'multiple_response' ||
        state.current.explicitType === 'matching')) {
      const letter = optionMatch[2].toUpperCase();
      let optionText = optionMatch[4].trim();
      let starred = optionMatch[1] === '*' || optionMatch[3] === '*';
      if (optionText.endsWith('*') && optionText.length > 1) {
        starred = true;
        optionText = optionText.slice(0, -1).trim();
      }
      if (state.current.explicitType === 'matching' && / = | -> | → /.test(optionText)) {
        const [left, ...rest] = optionText.split(/\s*(?:=|->|→)\s*/);
        state.current.pairs.push({
          left: left.trim(),
          right: rest.join(' = ').trim(),
          imageKey: paragraph.imageKeys.map(collectImage).find(Boolean) ?? null,
        });
        continue;
      }
      state.current.options.push({
        letter,
        text: optionText,
        imageKey: paragraph.imageKeys.map(collectImage).find(Boolean) ?? null,
        starred,
        bold: paragraph.bold || paragraph.underline,
      });
      state.current.warnings.push(...paragraph.warnings);
      continue;
    }

    // --- Lanjutan bunyi soal / pilihan terakhir ---
    const imageKeys = paragraph.imageKeys
      .map(collectImage)
      .filter((key): key is string => Boolean(key));
    if (state.current.options.length > 0 && text) {
      const last = state.current.options[state.current.options.length - 1];
      last.text = last.text ? `${last.text} ${text}` : text;
      if (!last.imageKey && imageKeys[0]) last.imageKey = imageKeys[0];
    } else {
      if (text) state.current.stemLines.push(text);
      state.current.imageKeys.push(...imageKeys);
    }
    state.current.warnings.push(...paragraph.warnings);
  }

  if (drafts.length === 0) {
    throw invalidDocx(
      'Tidak ada soal bernomor ditemukan. Tulis soal diawali nomor, mis. "1. Bunyi soal", ' +
        'pilihan "A. ..." dan kunci ditandai * atau baris "Kunci: B". Unduh templat Word untuk contohnya.',
    );
  }
  if (drafts.length > MAX_QUESTIONS) {
    throw invalidDocx(`Maksimal ${MAX_QUESTIONS} soal per impor. Pecah dokumennya.`);
  }

  const items = drafts.map((draft) => finalizeDraft(draft));
  return { items, images, warnings: globalWarnings };
}

function finalizeDraft(draft: Draft): ParsedWordItem {
  const errors: string[] = [];
  const warnings = [...new Set(draft.warnings)];
  const stemBody = cleanStem(draft.stemLines);
  const stem = draft.passage ? `Bacaan:\n${draft.passage}\n\n${stemBody}` : stemBody;
  if (!stemBody) errors.push('Bunyi soal kosong.');

  const starred = draft.options.filter((option) => option.starred).map((o) => o.letter);
  const bolded = draft.options.filter((option) => option.bold && !option.starred).map((o) => o.letter);
  let type = draft.explicitType;
  if (!type) {
    if (draft.pairs.length >= 2) type = 'matching';
    else if (starred.length > 1) type = 'multiple_response';
    else if (draft.options.length >= 1) type = 'multiple_choice';
    else if (draft.keyLine && /^(benar|salah|true|false)$/i.test(draft.keyLine.trim())) {
      type = 'true_false';
    } else type = 'essay';
    if (type === 'essay' && !draft.keyLine) {
      warnings.push('Tidak ada pilihan/kunci; dianggap essay. Ubah tipe bila keliru.');
    }
  }

  // Kunci dari baris Kunci: huruf-huruf atau teks jawaban.
  const keyLetters = draft.keyLine
    ? draft.keyLine
        .toUpperCase()
        .split(/[^A-E]+/)
        .filter((letter) => /^[A-E]$/.test(letter))
    : [];

  let options: WordQuestion['options'] = [];
  let correctAnswer: Record<string, unknown> | null = null;

  if (type === 'multiple_choice' || type === 'multiple_response') {
    if (draft.options.length < 2) {
      errors.push('Pilihan jawaban kurang dari dua (tulis A. … B. … dan seterusnya).');
    }
    const expected = draft.options.map((_, index) => String.fromCharCode(65 + index));
    if (draft.options.some((option, index) => option.letter !== expected[index])) {
      warnings.push('Huruf pilihan tidak berurutan A, B, C…; periksa pilihan soal ini.');
    }
    options = draft.options.map((option) => ({
      id: option.letter,
      text: option.text,
      imageKey: option.imageKey,
    }));
    const validLetters = new Set(draft.options.map((option) => option.letter));
    let keys = keyLetters.filter((letter) => validLetters.has(letter));
    if (keys.length > 0 && starred.length > 0 &&
        keys.slice().sort().join() !== starred.slice().sort().join()) {
      warnings.push('Tanda * dan baris Kunci berbeda; yang dipakai baris Kunci. Periksa.');
    }
    if (keys.length === 0) keys = starred.filter((letter) => validLetters.has(letter));
    if (keys.length === 0 && bolded.length > 0) {
      keys = bolded.filter((letter) => validLetters.has(letter));
      if (keys.length > 0) {
        warnings.push('Kunci diambil dari pilihan yang ditebalkan/digarisbawahi; periksa.');
      }
    }
    if (type === 'multiple_choice') {
      if (keys.length === 1) correctAnswer = { optionId: keys[0] };
      else if (keys.length > 1) {
        warnings.push('Ada lebih dari satu kunci; pilih satu kunci atau ubah tipe ke PG kompleks.');
      } else warnings.push('Kunci belum ditandai; pilih kunci di pratinjau.');
    } else if (keys.length > 0) {
      correctAnswer = { optionIds: [...new Set(keys)] };
    } else {
      warnings.push('Kunci PG kompleks belum ditandai; tandai pilihan benar di pratinjau.');
    }
  } else if (type === 'true_false') {
    options = [
      { id: 'true', text: 'Benar', imageKey: null },
      { id: 'false', text: 'Salah', imageKey: null },
    ];
    const key = (draft.keyLine ?? '').trim().toLowerCase();
    if (['benar', 'true'].includes(key)) correctAnswer = { value: true };
    else if (['salah', 'false'].includes(key)) correctAnswer = { value: false };
    else warnings.push('Kunci benar-salah belum ada; pilih Benar/Salah di pratinjau.');
  } else if (type === 'matching') {
    if (draft.pairs.length < 2) {
      errors.push('Pasangan menjodohkan kurang dari dua (tulis "kiri = kanan" per baris).');
    }
    const left = draft.pairs.map((pair, index) => ({
      id: `L${index + 1}`,
      text: pair.left,
      imageKey: pair.imageKey,
    }));
    // Kolom kanan dibalik urutannya agar tidak sejajar dengan kunci.
    const right = [...draft.pairs].reverse().map((pair, index) => ({
      id: `R${draft.pairs.length - index}`,
      text: pair.right,
      imageKey: null,
    }));
    options = { left, right };
    const pairs: Record<string, string> = {};
    draft.pairs.forEach((_, index) => {
      pairs[`L${index + 1}`] = `R${index + 1}`;
    });
    correctAnswer = { pairs };
  } else if (type === 'short_answer') {
    const answers = (draft.keyLine ?? '')
      .split(/\s*(?:\||;|\/)\s*/)
      .map((answer) => answer.trim())
      .filter(Boolean);
    if (answers.length > 0) correctAnswer = { answers };
    else warnings.push('Jawaban isian belum ada; isi baris Kunci atau perbaiki di pratinjau.');
  } else {
    // Essay: baris Kunci dianggap pedoman/pembahasan bila pembahasan kosong.
    if (draft.keyLine && !draft.explanation) draft.explanation = draft.keyLine;
    correctAnswer = null;
  }

  const imageKeys = [...draft.imageKeys];
  let imageKey: string | null = imageKeys[0] ?? draft.passageImageKey;
  if (imageKeys.length > 1) {
    warnings.push('Ada lebih dari satu gambar soal; hanya gambar pertama yang dipakai.');
  }
  if (!imageKey) imageKey = null;

  const status: ParsedWordItem['status'] =
    errors.length > 0 ? 'gagal' : warnings.length > 0 ? 'perlu_dicek' : 'siap';
  return {
    number: draft.number,
    status,
    errors,
    warnings,
    question: {
      type,
      stem,
      options,
      correctAnswer,
      explanation: draft.explanation,
      difficulty: draft.difficulty,
      points: draft.points > 0 ? draft.points : 1,
      topic: draft.topic,
      imageKey,
    },
  };
}

/* ================= Templat .docx ================= */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function paragraphXml(text: string, options: { bold?: boolean; size?: number } = {}): string {
  const size = options.size ?? 24;
  const bold = options.bold ? '<w:b/>' : '';
  const rtl = /[\u0600-\u06FF]/.test(text) ? '<w:rtl/>' : '';
  return (
    `<w:p><w:pPr><w:spacing w:after="120"/>${rtl ? '<w:bidi/>' : ''}</w:pPr>` +
    `<w:r><w:rPr>${bold}${rtl}<w:sz w:val="${size}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
  );
}

/** PNG 1x1 hijau untuk contoh gambar tertanam pada templat. */
const TEMPLATE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

export function wordTemplateFile(): {
  buffer: Buffer;
  contentType: string;
  filename: string;
} {
  const lines: Array<{ text: string; bold?: boolean; size?: number }> = [
    { text: 'Template Impor Soal Madrasah Open', bold: true, size: 32 },
    { text: 'Hapus petunjuk ini sebelum mengimpor, atau biarkan — teks sebelum soal nomor 1 diabaikan.' },
    { text: 'Aturan: soal diawali nomor (1. …), pilihan A. sampai E., kunci ditandai * di depan pilihan benar atau baris "Kunci: B". Tipe khusus ditandai [PG-KOMPLEKS], [BENAR-SALAH], [PENJODOHAN], [ISIAN], [ESSAY] sesudah nomor. Baris Topik:, Tingkat:, Poin:, dan Pembahasan: boleh ditambah per soal. Gambar boleh ditempel di bunyi soal atau di pilihan.' },
    { text: 'Bacaan untuk nomor 1-2:' },
    { text: 'Rasulullah SAW bersabda bahwa kebersihan adalah sebagian dari iman. Madrasah yang bersih membuat belajar nyaman.' },
    { text: '1. Menurut bacaan, kebersihan adalah …' },
    { text: '*A. Sebagian dari iman' },
    { text: 'B. Bukan urusan iman' },
    { text: 'C. Hanya tugas petugas kebersihan' },
    { text: 'D. Tidak penting' },
    { text: 'Kunci: A' },
    { text: 'Pembahasan: Hadis menyebut kebersihan sebagian dari iman.' },
    { text: '2. Madrasah yang bersih membuat belajar …' },
    { text: '*A. Nyaman' },
    { text: 'B. Terganggu' },
    { text: 'C. Lambat' },
    { text: 'D. Mahal' },
    { text: '3. [PG-KOMPLEKS] Yang termasuk rukun wudhu adalah …' },
    { text: '*A. Membasuh wajah' },
    { text: 'B. Membasuh telinga' },
    { text: '*C. Membasuh kedua tangan' },
    { text: 'D. Berkumur' },
    { text: '4. [BENAR-SALAH] Puasa Ramadhan hukumnya wajib bagi Muslim yang mampu.' },
    { text: 'Kunci: Benar' },
    { text: '5. [PENJODOHAN] Jodohkan istilah berikut dengan artinya.' },
    { text: 'Shalat = ibadah wajib lima waktu' },
    { text: 'Zakat = mengeluarkan sebagian harta' },
    { text: 'Haji = ibadah ke Baitullah' },
    { text: '6. [ISIAN] Ibu kota Indonesia adalah …' },
    { text: 'Kunci: Jakarta' },
    { text: '7. [ESSAY] Jelaskan hikmah puasa Ramadhan bagi kehidupan sehari-hari.' },
    { text: 'Poin: 5' },
    { text: '8. مَا هُوَ أَوَّلُ أَرْكَانِ الْإِسْلَامِ؟' },
    { text: '*A. الشَّهَادَةُ' },
    { text: 'B. الصَّلَاةُ' },
    { text: 'C. الزَّكَاةُ' },
    { text: 'D. الصَّوْمُ' },
    { text: '9. Hasil dari $3^2 + 4^2$ adalah … (rumus juga boleh memakai Insert > Equation di Word)' },
    { text: 'A. 12' },
    { text: 'B. 14' },
    { text: '*C. 25' },
    { text: 'D. 49' },
    { text: 'Topik: Bilangan berpangkat' },
    { text: 'Tingkat: mudah' },
  ];
  const imageParagraph =
    '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    '<wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Contoh gambar"/>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:nvPicPr><pic:cNvPr id="0" name="contoh.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:ext cx="914400" cy="914400"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const body =
    lines.map((line) => paragraphXml(line.text, line)).join('') +
    paragraphXml('10. Gambar berikut adalah contoh gambar tertanam. Warna dominannya adalah …') +
    imageParagraph +
    paragraphXml('*A. Hijau') +
    paragraphXml('B. Merah') +
    paragraphXml('C. Biru') +
    paragraphXml('D. Kuning');
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const documentRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/contoh.png"/>' +
    '</Relationships>';
  return {
    buffer: zipStore([
      { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
      { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
      { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') },
      { name: 'word/_rels/document.xml.rels', data: Buffer.from(documentRels, 'utf8') },
      { name: 'word/media/contoh.png', data: TEMPLATE_PNG },
    ]),
    contentType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    filename: 'template-impor-soal-word.docx',
  };
}
