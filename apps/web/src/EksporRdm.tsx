import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  apiFetch,
  apiJson,
  downloadFile,
  uploadWithProgress,
  type Unit,
  type User,
} from './api';
import { PageHead, errText, fmtDateTime, num, s, type Row } from './Pembelajaran';
import {
  SelectionBar,
  useGradeSelection,
  type GradeComponent,
} from './BukuNilai';

const FORMAT_WARNING =
  'Ekspor mempertahankan nama sheet, urutan baris/kolom, dan isi sel template, tetapi tidak mempertahankan warna/font, lebar kolom, sel gabungan (merge), rumus (terbaca sebagai hasil hitung terakhir), format angka, dan validasi data. Periksa berkas hasil ekspor sebelum mengunggahnya ke instalasi RDM madrasah.';

const BASE_FIELDS: Array<[string, string]> = [
  ['keep', 'Pertahankan isi template'],
  ['empty', 'Kosongkan kolom'],
  ['nisn', 'NISN'],
  ['nis', 'NIS'],
  ['nama', 'Nama siswa'],
  ['rombel', 'Rombel'],
  ['nilai_akhir', 'Nilai akhir'],
  ['predikat', 'Predikat'],
  ['deskripsi', 'Deskripsi capaian'],
  ['kktp', 'KKTP mata pelajaran'],
  ['sas', 'Nilai SAS'],
  ['constant', 'Nilai tetap (ketik sendiri)'],
];

function guessField(header: string): string {
  const normalized = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalized.includes('nisn')) return 'nisn';
  if (normalized === 'nis' || normalized.includes('nomorinduk')) return 'nis';
  if (normalized.includes('nama')) return 'nama';
  if (normalized.includes('rombel') || normalized.includes('kelas')) return 'rombel';
  if (normalized.includes('deskripsi')) return 'deskripsi';
  if (normalized.includes('predikat')) return 'predikat';
  if (normalized.includes('kktp') || normalized.includes('kkm')) return 'kktp';
  if (normalized.includes('sas')) return 'sas';
  if (
    normalized.includes('nilaiakhir') ||
    normalized === 'nilai' ||
    normalized.includes('rapor')
  ) {
    return 'nilai_akhir';
  }
  return 'keep';
}

interface MappingColumn {
  index: number;
  header: string;
  field: string;
  constant: string;
}

const STEPS = [
  'Pilih Rombel & Mapel',
  'Template RDM',
  'Sheet & Baris Header',
  'Petakan Kolom',
  'Pratinjau & Unduh',
];

export function EksporRdmPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const selection = useGradeSelection(user, units, initialUnitId);
  const { unitId, classId, subjectId } = selection;
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [templates, setTemplates] = useState<Row[]>([]);
  const [fieldLabels, setFieldLabels] = useState<Record<string, string>>({});
  const [templateId, setTemplateId] = useState('');
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadScope, setUploadScope] = useState<'subject' | 'general'>('subject');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState('');

  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState('1');

  const [components, setComponents] = useState<GradeComponent[]>([]);
  const [matchField, setMatchField] = useState('nisn');
  const [columns, setColumns] = useState<MappingColumn[]>([]);
  const [mappingSaved, setMappingSaved] = useState(false);

  const [preview, setPreview] = useState<Row | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const [exportsList, setExportsList] = useState<Row[]>([]);
  const [exportStatus, setExportStatus] = useState('');
  const [marking, setMarking] = useState<Row | null>(null);

  const template = useMemo(
    () => templates.find((item) => s(item.id) === templateId) ?? null,
    [templates, templateId],
  );
  const headers = useMemo(
    () => (Array.isArray(template?.headers) ? template.headers.map(String) : []),
    [template],
  );
  const sheets = useMemo(
    () => (Array.isArray(template?.sheets) ? (template.sheets as Row[]) : []),
    [template],
  );
  const readOnly = user.role === 'principal' || user.role === 'vice_curriculum';

  const loadTemplates = useCallback(async () => {
    if (!unitId) return;
    setTemplatesLoading(true);
    try {
      const params = new URLSearchParams({ unitId });
      if (subjectId) params.set('subjectId', subjectId);
      const result = await apiFetch<{ data: Row[]; fieldLabels?: Record<string, string> }>(
        `/api/rdm/templates?${params}`,
      );
      setTemplates(result.data);
      if (result.fieldLabels) setFieldLabels(result.fieldLabels);
      setTemplateId((current) =>
        result.data.some((item) => s(item.id) === current)
          ? current
          : s(result.data[0]?.id),
      );
    } catch (err) {
      setError(errText(err, 'Gagal memuat template RDM.'));
    } finally {
      setTemplatesLoading(false);
    }
  }, [unitId, subjectId]);

  const loadExports = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (unitId) params.set('unitId', unitId);
      if (exportStatus) params.set('status', exportStatus);
      const result = await apiFetch<{ data: Row[] }>(`/api/rdm/exports?${params}`);
      setExportsList(result.data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat antrean ekspor.'));
    }
  }, [unitId, exportStatus]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    void loadExports();
  }, [loadExports]);

  useEffect(() => {
    if (!template) return;
    setSheetName(s(template.sheetName));
    setHeaderRow(String(num(template.headerRow) ?? 1));
  }, [template]);

  // Komponen buku nilai untuk pilihan field component:* pada pemetaan.
  useEffect(() => {
    if (!classId || !subjectId) {
      setComponents([]);
      return;
    }
    let active = true;
    apiFetch<{ data: GradeComponent[] }>(
      `/api/grades/components?classId=${classId}&subjectId=${subjectId}`,
    )
      .then((result) => {
        if (active) setComponents(result.data);
      })
      .catch(() => {
        if (active) setComponents([]);
      });
    return () => {
      active = false;
    };
  }, [classId, subjectId]);

  // Muat pemetaan tersimpan; bila belum ada, tebak dari nama header.
  useEffect(() => {
    if (!template || headers.length === 0) {
      setColumns([]);
      return;
    }
    let active = true;
    const params = new URLSearchParams({ unitId });
    if (subjectId) params.set('subjectId', subjectId);
    apiFetch<{ data: Row | null; fieldLabels?: Record<string, string> }>(
      `/api/rdm/mappings?${params}`,
    )
      .then((result) => {
        if (!active) return;
        if (result.fieldLabels) setFieldLabels(result.fieldLabels);
        const saved = result.data;
        const savedColumns =
          saved && Array.isArray(saved.columns) ? (saved.columns as Row[]) : [];
        if (saved && s(saved.templateId) === s(template.id) && savedColumns.length > 0) {
          setMatchField(s(saved.matchField) || 'nisn');
          setColumns(
            headers.map((header, index) => {
              const found = savedColumns.find((column) => num(column.index) === index);
              return {
                index,
                header,
                field: found ? s(found.field) || 'keep' : 'keep',
                constant: found ? s(found.constant) : '',
              };
            }),
          );
          setMappingSaved(true);
        } else {
          setColumns(
            headers.map((header, index) => ({
              index,
              header,
              field: guessField(header),
              constant: '',
            })),
          );
          setMappingSaved(false);
        }
      })
      .catch(() => {
        if (!active) return;
        setColumns(
          headers.map((header, index) => ({
            index,
            header,
            field: guessField(header),
            constant: '',
          })),
        );
        setMappingSaved(false);
      });
    return () => {
      active = false;
    };
    // headers berubah saat template/sheet/header berubah — pemetaan disusun ulang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, headers.join('|'), unitId, subjectId]);

  async function uploadTemplate() {
    if (!uploadFile || !unitId) return;
    setBusy('upload');
    setError('');
    setUploadProgress(0);
    try {
      const form = new FormData();
      form.set('file', uploadFile);
      form.set('unitId', unitId);
      if (uploadScope === 'subject' && subjectId) form.set('subjectId', subjectId);
      if (uploadName.trim()) form.set('name', uploadName.trim());
      const result = await uploadWithProgress<{ data: Row }>(
        '/api/rdm/templates',
        'POST',
        form,
        setUploadProgress,
      );
      setNotice(
        `Template "${s(result.data.name) || uploadFile.name}" tersimpan. Lanjut pilih sheet dan baris header.`,
      );
      setUploadFile(null);
      setUploadName('');
      await loadTemplates();
      setTemplateId(s(result.data.id));
      setStep(3);
    } catch (err) {
      setError(errText(err, 'Unggah template gagal. Pastikan berkas .xlsx dari RDM madrasah.'));
    } finally {
      setBusy('');
      setUploadProgress(null);
    }
  }

  async function deleteTemplate(item: Row) {
    if (
      !window.confirm(
        `Hapus template "${s(item.name)}" beserta pemetaannya? Berkas ekspor yang sudah dibuat tidak ikut terhapus.`,
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/rdm/templates/${s(item.id)}`, { method: 'DELETE' });
      setNotice('Template dihapus.');
      await loadTemplates();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus template.'));
    }
  }

  async function saveSheetHeader() {
    if (!template) return;
    setBusy('sheet');
    setError('');
    try {
      const result = await apiJson<{ data: Row }>(`/api/rdm/templates/${s(template.id)}`, 'PUT', {
        sheetName,
        headerRow: Number(headerRow) || 1,
      });
      setTemplates((current) =>
        current.map((item) => (s(item.id) === s(template.id) ? result.data : item)),
      );
      setNotice('Sheet dan baris header disimpan — header kolom dibaca ulang dari template.');
      setStep(4);
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan sheet/baris header.'));
    } finally {
      setBusy('');
    }
  }

  async function saveMapping() {
    if (!template) return;
    if (!columns.some((column) => column.field === matchField)) {
      setError(
        `Satu kolom wajib dipetakan ke field pencocokan (${matchField.toUpperCase()}) agar baris template bisa dicocokkan ke siswa.`,
      );
      return;
    }
    setBusy('mapping');
    setError('');
    try {
      await apiJson('/api/rdm/mappings', 'PUT', {
        templateId: s(template.id),
        unitId,
        subjectId: subjectId || undefined,
        matchField,
        columns: columns.map((column) => ({
          index: column.index,
          header: column.header,
          field: column.field,
          constant: column.field === 'constant' ? column.constant : undefined,
        })),
      });
      setMappingSaved(true);
      setNotice('Pemetaan kolom tersimpan untuk unit, semester terpilih, dan mapel ini.');
      setStep(5);
      await loadPreview();
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan pemetaan kolom.'));
    } finally {
      setBusy('');
    }
  }

  const loadPreview = useCallback(async () => {
    if (!templateId || !classId || !subjectId) return;
    setBusy('preview');
    setError('');
    try {
      const result = await apiFetch<Row>(
        `/api/rdm/preview?templateId=${templateId}&classId=${classId}&subjectId=${subjectId}`,
      );
      setPreview(result);
    } catch (err) {
      setPreview(null);
      setError(errText(err, 'Gagal membuat pratinjau ekspor.'));
    } finally {
      setBusy('');
    }
  }, [templateId, classId, subjectId]);

  async function downloadExport() {
    if (!templateId) return;
    setBusy('export');
    setError('');
    try {
      await downloadFile(
        `/api/rdm/export?templateId=${templateId}&classId=${classId}&subjectId=${subjectId}`,
      );
      setNotice(
        'Berkas hasil ekspor diunduh dan masuk antrean berstatus "belum diunggah". Operator mengunggahnya ke RDM lalu menandainya selesai di antrean bawah.',
      );
      await loadExports();
    } catch (err) {
      setError(errText(err, 'Ekspor template RDM gagal.'));
    } finally {
      setBusy('');
    }
  }

  async function downloadDefault(format: 'xlsx' | 'csv') {
    setBusy(`default-${format}`);
    setError('');
    try {
      await downloadFile(
        `/api/rdm/export-default?classId=${classId}&subjectId=${subjectId}&format=${format}`,
      );
      setNotice('Rekap bawaan diunduh dan tercatat di antrean. Ini bukan format resmi RDM.');
      await loadExports();
    } catch (err) {
      setError(errText(err, 'Ekspor bawaan gagal.'));
    } finally {
      setBusy('');
    }
  }

  const fieldOptions = useMemo(() => {
    const options = [...BASE_FIELDS];
    for (const component of components) {
      options.push([`component:${component.id}`, `Nilai komponen: ${component.name}`]);
      options.push([`component_tp:${component.id}`, `Label TP: ${component.name}`]);
      options.push([`component_kktp:${component.id}`, `KKTP komponen: ${component.name}`]);
    }
    return options;
  }, [components]);

  const matchReport = (preview?.matchReport ?? {}) as Row;
  const warnings = Array.isArray(preview?.warnings) ? preview.warnings.map(String) : [];
  const previewRows = Array.isArray(preview?.previewRows)
    ? (preview.previewRows as Row[])
    : [];
  const previewHeaders = Array.isArray(preview?.headers)
    ? preview.headers.map(String)
    : headers;

  return (
    <section className="master grade-page" aria-labelledby="ekspor-rdm">
      <PageHead
        title="Ekspor Kompatibel Template RDM"
        description="Nilai akhir diisikan ke template Excel dari instalasi RDM madrasah Anda, lalu operator mengunggah dan memverifikasinya sendiri. Ini bukan integrasi resmi RDM/EMIS — tidak ada API resmi, aplikasi tidak menulis database RDM dan tidak mengotomasi login."
      />

      <ol className="wizard-steps" aria-label="Langkah ekspor RDM">
        {STEPS.map((label, index) => {
          const number = index + 1;
          return (
            <li key={label} className={step === number ? 'aktif' : step > number ? 'done' : ''}>
              <button
                type="button"
                aria-current={step === number ? 'step' : undefined}
                onClick={() => setStep(number)}
              >
                <span>{step > number ? '✓' : number}</span>
                <span className="ellipsis">{label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {readOnly && (
        <p className="alert alert-warn" role="status">
          Peran Anda hanya bisa melihat, mempratinjau, dan mengekspor — unggah template dan ubah
          pemetaan dilakukan admin/guru pengampu.
        </p>
      )}

      {step === 1 && (
        <section className="panel grade-panel" aria-labelledby="langkah-1">
          <header>
            <h2 id="langkah-1">1 · Pilih unit, rombel, mapel, semester</h2>
          </header>
          <SelectionBar units={units} selection={selection} />
          {selection.error && <p className="alert alert-error" role="alert">{selection.error}</p>}
          {!classId || !subjectId ? (
            <div className="empty-state">
              <h3>Belum ada rombel atau mata pelajaran</h3>
              <p>Buat rombel dan mata pelajaran dulu di Data Master, isi buku nilai, lalu ekspor dari sini.</p>
            </div>
          ) : (
            <p className="panel-note">
              Nilai yang diekspor adalah snapshot bila sudah terbit/terkunci, selain itu hitungan
              live dari komponen terbit. Pastikan buku nilai sudah diterbitkan sebelum ekspor final.
            </p>
          )}
          <div className="grade-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!classId || !subjectId}
              onClick={() => setStep(2)}
            >
              Lanjut ke Template
            </button>
          </div>
          <div className="default-export">
            <h3>Ekspor bawaan — bukan format resmi RDM</h3>
            <p className="panel-note">
              Rekap buku nilai biasa per mapel untuk arsip/pemeriksaan. Berkas ini tidak mengikuti
              template RDM dan tidak untuk diunggah ke RDM.
            </p>
            <div className="grade-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={!classId || !subjectId || busy !== ''}
                onClick={() => void downloadDefault('xlsx')}
              >
                Rekap Bawaan Excel
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={!classId || !subjectId || busy !== ''}
                onClick={() => void downloadDefault('csv')}
              >
                Rekap Bawaan CSV
              </button>
            </div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="panel grade-panel" aria-labelledby="langkah-2">
          <header>
            <h2 id="langkah-2">2 · Template Excel dari RDM madrasah</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() =>
                void downloadFile('/api/rdm/example-template').catch((err) =>
                  setError(errText(err, 'Gagal mengunduh template contoh.')),
                )
              }
            >
              Unduh Template Contoh Fiktif
            </button>
          </header>
          <p className="panel-note">
            Template contoh berlabel "BUKAN FORMAT RESMI RDM" hanya untuk mencoba pemetaan. Untuk
            ekspor sungguhan, unggah template .xlsx dari instalasi RDM madrasah Anda — formatnya
            berubah per semester dan datang dari operator.
          </p>
          {templatesLoading ? (
            <p className="loading-note" role="status">Memuat template tersimpan…</p>
          ) : templates.length === 0 ? (
            <div className="empty-state">
              <h3>Belum ada template tersimpan</h3>
              <p>Unggah template .xlsx dari RDM madrasah di bawah ini untuk mulai memetakan kolom.</p>
            </div>
          ) : (
            <ul className="template-list">
              {templates.map((item) => (
                <li key={s(item.id)} className={s(item.id) === templateId ? 'aktif' : ''}>
                  <label className="template-choice">
                    <input
                      type="radio"
                      name="template-rdm"
                      checked={s(item.id) === templateId}
                      onChange={() => setTemplateId(s(item.id))}
                    />
                    <span className="template-text">
                      <strong className="ellipsis">{s(item.name) || s(item.originalFilename)}</strong>
                      <small>
                        sheet {s(item.sheetName)} · header baris {num(item.headerRow) ?? 1} ·{' '}
                        {num(item.dataRowCount) ?? 0} baris data
                        {item.isExample ? ' · contoh fiktif — bukan format resmi' : ''}
                        {item.subjectId ? '' : ' · template umum unit'}
                      </small>
                      {item.exampleNote ? <small>{s(item.exampleNote)}</small> : null}
                    </span>
                  </label>
                  {!readOnly && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-small btn-danger"
                      onClick={() => void deleteTemplate(item)}
                    >
                      Hapus
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!readOnly && (
            <div className="upload-template">
              <h3>Unggah template baru</h3>
              <div className="grade-selectors">
                <label>
                  Nama template (opsional)
                  <input
                    value={uploadName}
                    onChange={(event) => setUploadName(event.target.value)}
                    placeholder="mis. Template Nilai MTs Ganjil 2026/2027"
                  />
                </label>
                <label>
                  Berlaku untuk
                  <select
                    value={uploadScope}
                    onChange={(event) => setUploadScope(event.target.value as 'subject' | 'general')}
                  >
                    <option value="subject">Mata pelajaran terpilih</option>
                    <option value="general">Umum untuk unit ini (semua mapel)</option>
                  </select>
                </label>
                <label className="file-field">
                  Berkas template (.xlsx wajib)
                  <input
                    type="file"
                    accept=".xlsx"
                    onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              {uploadProgress !== null && (
                <p role="status">Mengunggah… {uploadProgress}%</p>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={!uploadFile || busy !== ''}
                onClick={() => void uploadTemplate()}
              >
                {busy === 'upload' ? 'Mengunggah…' : 'Unggah Template'}
              </button>
            </div>
          )}

          <div className="grade-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>
              Kembali
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!template}
              onClick={() => setStep(3)}
            >
              Lanjut Pilih Sheet
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="panel grade-panel" aria-labelledby="langkah-3">
          <header>
            <h2 id="langkah-3">3 · Pilih sheet dan baris header</h2>
          </header>
          {!template ? (
            <div className="empty-state">
              <h3>Template belum dipilih</h3>
              <p>Pilih atau unggah template dulu pada langkah 2.</p>
              <div className="empty-actions">
                <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                  Ke Langkah Template
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grade-selectors">
                <label>
                  Sheet
                  <select
                    value={sheetName}
                    disabled={readOnly}
                    onChange={(event) => setSheetName(event.target.value)}
                  >
                    {sheets.map((sheet) => (
                      <option key={s(sheet.name)} value={s(sheet.name)}>
                        {s(sheet.name)} ({num(sheet.rowCount) ?? 0} baris)
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Baris header (1 = baris pertama)
                  <input
                    type="number"
                    min={1}
                    value={headerRow}
                    disabled={readOnly}
                    onChange={(event) => setHeaderRow(event.target.value)}
                  />
                </label>
              </div>
              <p className="panel-note">
                Baris sebelum header dipertahankan apa adanya. Header kolom yang terbaca saat ini:
              </p>
              {headers.length === 0 ? (
                <p className="alert alert-warn" role="alert">
                  Belum ada header terbaca — periksa pilihan sheet dan nomor baris header.
                </p>
              ) : (
                <div className="header-chips">
                  {headers.map((header, index) => (
                    <span className="chip chip-small" key={`${index}-${header}`}>
                      {index + 1}. {header || '(kosong)'}
                    </span>
                  ))}
                </div>
              )}
              {Array.isArray(template.previewRows) && template.previewRows.length > 0 && (
                <div className="grade-table-wrap">
                  <table className="grade-table">
                    <thead>
                      <tr>
                        {headers.map((header, index) => (
                          <th scope="col" key={index}>{header || `Kolom ${index + 1}`}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(template.previewRows as unknown[][]).map((row, rowIndex) => (
                        <tr key={rowIndex}>
                          {headers.map((_, columnIndex) => (
                            <td key={columnIndex}>{s(row[columnIndex]) || '—'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="grade-actions">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(2)}>
                  Kembali
                </button>
                {readOnly ? (
                  <button type="button" className="btn btn-primary" onClick={() => setStep(4)}>
                    Lanjut Petakan Kolom
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy !== ''}
                    onClick={() => void saveSheetHeader()}
                  >
                    {busy === 'sheet' ? 'Menyimpan…' : 'Simpan & Lanjut'}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {step === 4 && (
        <section className="panel grade-panel" aria-labelledby="langkah-4">
          <header>
            <h2 id="langkah-4">4 · Petakan kolom template ke field buku nilai</h2>
            {mappingSaved && <span className="chip chip-small chip-ok">pemetaan tersimpan</span>}
          </header>
          {!template || headers.length === 0 ? (
            <div className="empty-state">
              <h3>Header template belum terbaca</h3>
              <p>Pilih template serta sheet/baris header yang benar pada langkah sebelumnya.</p>
              <div className="empty-actions">
                <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                  Ke Langkah Template
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grade-selectors">
                <label>
                  Kunci pencocokan baris template ke siswa
                  <select
                    value={matchField}
                    disabled={readOnly}
                    onChange={(event) => setMatchField(event.target.value)}
                  >
                    <option value="nisn">NISN (disarankan)</option>
                    <option value="nis">NIS</option>
                    <option value="nama">Nama siswa</option>
                  </select>
                </label>
              </div>
              <p className="panel-note">
                Satu kolom wajib dipetakan ke field pencocokan yang sama. Kolom "pertahankan isi
                template" tidak diubah. Nilai komponen per TP/KKTP komponen tersedia dari komponen
                buku nilai rombel+mapel terpilih
                {components.length === 0
                  ? ' — saat ini belum ada komponen, buat dulu di Buku Nilai bila perlu kolom per komponen'
                  : ''}
                .
              </p>
              <div className="mapping-list">
                {columns.map((column) => (
                  <div className="mapping-row" key={column.index}>
                    <span className="mapping-header ellipsis" title={column.header}>
                      {column.index + 1}. {column.header || '(header kosong)'}
                    </span>
                    <label>
                      <span className="sr-only">Field untuk kolom {column.header}</span>
                      <select
                        value={column.field}
                        disabled={readOnly}
                        onChange={(event) =>
                          setColumns((current) =>
                            current.map((item) =>
                              item.index === column.index
                                ? { ...item, field: event.target.value }
                                : item,
                            ),
                          )
                        }
                      >
                        {fieldOptions.map(([value, label]) => (
                          <option key={value} value={value}>
                            {fieldLabels[value] ?? label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {column.field === 'constant' && (
                      <label>
                        <span className="sr-only">Nilai tetap kolom {column.header}</span>
                        <input
                          value={column.constant}
                          disabled={readOnly}
                          placeholder="Nilai tetap"
                          onChange={(event) =>
                            setColumns((current) =>
                              current.map((item) =>
                                item.index === column.index
                                  ? { ...item, constant: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                ))}
              </div>
              <div className="grade-actions">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(3)}>
                  Kembali
                </button>
                {readOnly ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setStep(5);
                      void loadPreview();
                    }}
                  >
                    Lanjut Pratinjau
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy !== ''}
                    onClick={() => void saveMapping()}
                  >
                    {busy === 'mapping' ? 'Menyimpan…' : 'Simpan Pemetaan & Pratinjau'}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {step === 5 && (
        <section className="panel grade-panel" aria-labelledby="langkah-5">
          <header>
            <h2 id="langkah-5">5 · Pratinjau, laporan kecocokan, dan unduh</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={busy !== '' || !template}
              onClick={() => void loadPreview()}
            >
              {busy === 'preview' ? 'Memuat…' : 'Muat Pratinjau'}
            </button>
          </header>
          <p className="alert alert-warn" role="alert">
            <strong>Peringatan format:</strong> {FORMAT_WARNING}
          </p>
          {!preview ? (
            <div className="empty-state">
              <h3>Pratinjau belum dibuat</h3>
              <p>
                Pemetaan harus tersimpan dulu (langkah 4). Setelah itu pratinjau 5 baris pertama dan
                laporan kecocokan dua arah tampil di sini sebelum berkas diunduh.
              </p>
              <div className="empty-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== '' || !template}
                  onClick={() => void loadPreview()}
                >
                  Buat Pratinjau
                </button>
              </div>
            </div>
          ) : (
            <>
              {warnings.length > 0 && (
                <div className="alert alert-warn" role="alert">
                  <strong>Perhatian sebelum ekspor:</strong>
                  <ul className="warning-list">
                    {warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="grade-status" role="status">
                <span className="chip chip-ok">{num(matchReport.matched) ?? 0} baris cocok</span>
                <span className="chip">{num(preview.totalRows) ?? 0} total baris hasil</span>
                <span className="chip chip-warn">
                  {Array.isArray(matchReport.appStudentsNotInTemplate)
                    ? matchReport.appStudentsNotInTemplate.length
                    : 0}{' '}
                  siswa aplikasi ditambahkan di akhir
                </span>
                <span className="chip chip-warn">
                  {Array.isArray(matchReport.templateRowsNotInApp)
                    ? matchReport.templateRowsNotInApp.length
                    : 0}{' '}
                  baris template tidak ada di aplikasi (dipertahankan)
                </span>
                {Array.isArray(matchReport.duplicateTemplateKeys) &&
                  matchReport.duplicateTemplateKeys.length > 0 && (
                    <span className="chip chip-danger">
                      {matchReport.duplicateTemplateKeys.length} kunci ganda di template
                    </span>
                  )}
              </div>
              <MatchDetails report={matchReport} />
              <div className="grade-table-wrap">
                <table className="grade-table">
                  <thead>
                    <tr>
                      <th scope="col">Baris</th>
                      {previewHeaders.map((header, index) => (
                        <th scope="col" key={index}>{header || `Kolom ${index + 1}`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row) => (
                      <tr key={s(row.rowNumber)}>
                        <td>
                          {s(row.rowNumber)}
                          {row.appended ? ' (baru)' : ''}
                        </td>
                        {(Array.isArray(row.values) ? row.values : []).map(
                          (value: unknown, index: number) => (
                            <td key={index}>{s(value) || '—'}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="panel-note">
                Menampilkan 5 baris terisi pertama dari {num(preview.totalRows) ?? 0} baris. Nilai
                akhir memakai snapshot bila terbit/terkunci, selain itu hitungan live.
              </p>
              <label className="check-label acknowledge">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>
                  Saya paham warna/font/merge/rumus template tidak dipertahankan dan berkas hasil
                  wajib diperiksa manusia sebelum diunggah ke RDM.
                </span>
              </label>
              <div className="grade-actions">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(4)}>
                  Kembali ke Pemetaan
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!acknowledged || busy !== ''}
                  onClick={() => void downloadExport()}
                >
                  {busy === 'export' ? 'Menyiapkan berkas…' : 'Unduh Hasil Ekspor (.xlsx)'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <section className="panel grade-panel" aria-labelledby="antrean-ekspor">
        <header>
          <h2 id="antrean-ekspor">Antrean Ekspor untuk Operator</h2>
          <label className="select-field">
            <span className="sr-only">Filter status antrean</span>
            <select value={exportStatus} onChange={(event) => setExportStatus(event.target.value)}>
              <option value="">Semua status</option>
              <option value="belum_diunggah">Belum diunggah</option>
              <option value="sudah_diunggah">Sudah diunggah</option>
            </select>
          </label>
        </header>
        <p className="panel-note">
          Setiap ekspor tercatat di sini. Aplikasi tidak mengunggah apa pun ke RDM — operator
          mengunggah berkasnya sendiri, memverifikasi, lalu menandai selesai dengan catatan.
        </p>
        {exportsList.length === 0 ? (
          <div className="empty-state">
            <h3>Belum ada ekspor tercatat</h3>
            <p>
              {exportStatus
                ? 'Tidak ada ekspor dengan status itu. Ganti filter atau buat ekspor baru lewat langkah di atas.'
                : 'Selesaikan langkah 1–5 di atas; berkas yang diunduh otomatis masuk antrean ini.'}
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setStep(1)}>
                Mulai Ekspor
              </button>
            </div>
          </div>
        ) : (
          <ul className="export-queue">
            {exportsList.map((item) => (
              <li key={s(item.id)}>
                <div className="export-text">
                  <strong className="ellipsis">
                    {s(item.subjectCode)} {s(item.subjectName)} · {s(item.className)}
                  </strong>
                  <small>
                    {item.kind === 'default'
                      ? 'Rekap bawaan (bukan format resmi RDM)'
                      : `Template: ${s(item.templateName) || '—'}`}
                    {' · '}
                    {num(item.rowCount) ?? 0} baris · oleh {s(item.createdByName) || '—'} ·{' '}
                    {fmtDateTime(item.createdAt)}
                  </small>
                  <small>
                    {item.status === 'sudah_diunggah'
                      ? `Sudah diunggah${item.markedByName ? ` · ditandai ${s(item.markedByName)}` : ''}${
                          item.markedAt ? ` · ${fmtDateTime(item.markedAt)}` : ''
                        }${item.note ? ` · catatan: ${s(item.note)}` : ''}`
                      : 'Belum diunggah ke RDM'}
                  </small>
                </div>
                <span
                  className={
                    item.status === 'sudah_diunggah'
                      ? 'chip chip-small chip-ok'
                      : 'chip chip-small chip-warn'
                  }
                >
                  {item.status === 'sudah_diunggah' ? 'sudah diunggah' : 'belum diunggah'}
                </span>
                <span className="export-tools">
                  {item.kind === 'template' && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() =>
                        void downloadFile(`/api/rdm/exports/${s(item.id)}/download`).catch((err) =>
                          setError(errText(err, 'Gagal mengunduh ulang berkas ekspor.')),
                        )
                      }
                    >
                      Unduh Ulang
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => setMarking(item)}
                    >
                      {item.status === 'sudah_diunggah' ? 'Ubah Status' : 'Tandai Selesai'}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {marking && (
        <MarkExportDialog
          item={marking}
          onClose={() => setMarking(null)}
          onDone={(message) => {
            setMarking(null);
            setNotice(message);
            void loadExports();
          }}
          onError={setError}
        />
      )}
    </section>
  );
}

function MatchDetails({ report }: { report: Row }) {
  const appended = Array.isArray(report.appStudentsNotInTemplate)
    ? (report.appStudentsNotInTemplate as Row[])
    : [];
  const orphaned = Array.isArray(report.templateRowsNotInApp)
    ? (report.templateRowsNotInApp as Row[])
    : [];
  const duplicates = Array.isArray(report.duplicateTemplateKeys)
    ? report.duplicateTemplateKeys.map(String)
    : [];
  if (appended.length === 0 && orphaned.length === 0 && duplicates.length === 0) {
    return (
      <p className="panel-note" role="status">
        Semua baris template cocok dengan siswa aplikasi dan tidak ada siswa yang tertinggal.
      </p>
    );
  }
  return (
    <div className="match-details">
      {appended.length > 0 && (
        <div>
          <h4>Siswa aplikasi tidak ada di template — ditambahkan sebagai baris baru di akhir</h4>
          <ul>
            {appended.map((item, index) => (
              <li key={index}>
                {s(item.studentName) || s(item.nama) || s(item.name) || 'Siswa'}
                {item.nisn ? ` · NISN ${s(item.nisn)}` : ''}
                {item.nis ? ` · NIS ${s(item.nis)}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {orphaned.length > 0 && (
        <div>
          <h4>Baris template tidak ada di aplikasi — dipertahankan apa adanya</h4>
          <ul>
            {orphaned.map((item, index) => (
              <li key={index}>
                Baris {s(item.rowNumber) || '—'}: {s(item.key) || s(item.nama) || s(item.name) || '—'}
                {' — operator yang memutuskan menghapusnya di berkas hasil.'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {duplicates.length > 0 && (
        <div>
          <h4>Kunci ganda di template</h4>
          <ul>
            {duplicates.map((key) => (
              <li key={key}>{key}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function MarkExportDialog({
  item,
  onClose,
  onDone,
  onError,
}: {
  item: Row;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState(
    item.status === 'sudah_diunggah' ? 'sudah_diunggah' : 'sudah_diunggah',
  );
  const [note, setNote] = useState(s(item.note));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/rdm/exports/${s(item.id)}`, 'PUT', {
        status,
        note: note.trim() || undefined,
      });
      onDone(
        status === 'sudah_diunggah'
          ? 'Ekspor ditandai sudah diunggah ke RDM.'
          : 'Ekspor dikembalikan ke status belum diunggah.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal mengubah status ekspor.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <section
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Tandai status ekspor"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>Tandai Status Ekspor</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">
            ×
          </button>
        </header>
        <form className="dialog-form" onSubmit={submit}>
          <p className="panel-note wide">
            {s(item.subjectCode)} {s(item.subjectName)} · {s(item.className)} · diekspor oleh{' '}
            {s(item.createdByName) || '—'} pada {fmtDateTime(item.createdAt)}. Tandai selesai hanya
            setelah berkas benar-benar diunggah dan diverifikasi di instalasi RDM madrasah.
          </p>
          <label className="wide">
            Status
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="sudah_diunggah">Sudah diunggah ke RDM</option>
              <option value="belum_diunggah">Belum diunggah</option>
            </select>
          </label>
          <label className="wide">
            Catatan (opsional)
            <textarea
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="mis. Diunggah operator 15 Des, diverifikasi di RDM MTs"
            />
          </label>
          {error && <p className="alert alert-error wide" role="alert">{error}</p>}
          <footer className="wide">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Menyimpan…' : 'Simpan Status'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
