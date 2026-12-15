import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GuardiansSection } from './Portal';
import { AccountsSection } from './Accounts';
import {
  ApiClientError,
  apiFetch,
  apiJson,
  downloadFile,
  type Unit,
  type User,
} from './api';

type Tab = 'students' | 'teachers' | 'guardians' | 'accounts' | 'classes' | 'subjects' | 'units';
type Row = Record<string, unknown>;

const TAB_LABELS: Record<Tab, string> = {
  students: 'Siswa',
  teachers: 'Guru',
  guardians: 'Orang Tua & Akun Portal',
  accounts: 'Akun Pengguna',
  classes: 'Rombel',
  subjects: 'Mata Pelajaran',
  units: 'Unit & NSM/NPSN',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Aktif',
  graduated: 'Lulus',
  transferred: 'Pindah',
  dropped: 'Keluar',
};

const CATEGORY_LABELS: Record<string, string> = {
  pai: 'PAI',
  general: 'Umum',
  local: 'Muatan Lokal',
  program: 'Program Khusus',
};

interface ListResponse {
  data: Row[];
  total: number;
  page: number;
  pageSize: number;
}

interface ImportPreview {
  summary: { total: number; valid: number; invalid: number };
  rows: Array<{
    rowNumber: number;
    data: Record<string, string>;
    valid: boolean;
    errors: string[];
    warnings: string[];
  }>;
}

interface ImportResult {
  imported: number;
  skipped: number;
  credentials: Array<{ nama: string; username: string; initialPassword: string }>;
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

export default function DataMaster({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const [tab, setTab] = useState<Tab>('students');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [classes, setClasses] = useState<Row[]>([]);
  const [teachers, setTeachers] = useState<Row[]>([]);

  const isAdmin = ['system_admin', 'madrasah_admin'].includes(user.role);
  const canWrite =
    tab !== 'units' &&
    tab !== 'guardians' && tab !== 'accounts' &&
    (isAdmin ||
      (user.role === 'vice_curriculum' && (tab === 'classes' || tab === 'subjects')));
  const canExport =
    tab !== 'units' &&
    tab !== 'guardians' && tab !== 'accounts' &&
    [...['system_admin', 'madrasah_admin'], 'principal', 'vice_curriculum'].includes(user.role);

  const load = useCallback(async () => {
    if (tab === 'units' || tab === 'guardians' || tab === 'accounts') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (query.trim()) params.set('q', query.trim());
      if (unitId && tab !== 'subjects') params.set('unitId', unitId);
      const result = await apiFetch<ListResponse>(`/api/${tab}?${params}`);
      setRows(result.data);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data.');
    } finally {
      setLoading(false);
    }
  }, [tab, page, query, unitId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Pilihan rombel dan wali kelas untuk dialog siswa/rombel. Rombel
    // mengikuti semester terpilih global di header (api.ts menambahkan
    // semesterId ke GET ini), sama seperti daftar rombel di tab Rombel.
    apiFetch<ListResponse>('/api/classes?pageSize=100')
      .then((result) => setClasses(result.data))
      .catch(() => setClasses([]));
    apiFetch<ListResponse>('/api/teachers?pageSize=100')
      .then((result) => setTeachers(result.data))
      .catch(() => setTeachers([]));
  }, [tab, rows.length]);

  const pageCount = Math.max(1, Math.ceil(total / 25));

  const columns = useMemo(() => {
    switch (tab) {
      case 'students':
        return [
          { key: 'fullName', label: 'Nama Siswa' },
          { key: 'nisn', label: 'NISN' },
          { key: 'nis', label: 'NIS' },
          { key: 'unitName', label: 'Unit' },
          { key: 'className', label: 'Rombel' },
          { key: 'guardianName', label: 'Orang Tua' },
          { key: 'guardianWhatsapp', label: 'WhatsApp' },
          { key: 'status', label: 'Status' },
        ];
      case 'teachers':
        return [
          { key: 'fullName', label: 'Nama Guru' },
          { key: 'nip', label: 'NIP' },
          { key: 'nuptk', label: 'NUPTK' },
          { key: 'unitNames', label: 'Unit' },
          { key: 'phoneWhatsapp', label: 'WhatsApp' },
          { key: 'employmentStatus', label: 'Kepegawaian' },
          { key: 'isActive', label: 'Status' },
        ];
      case 'classes':
        return [
          { key: 'name', label: 'Rombel' },
          { key: 'unitName', label: 'Unit' },
          { key: 'gradeLevel', label: 'Tingkat' },
          { key: 'homeroomTeacherName', label: 'Wali Kelas' },
          { key: 'studentCount', label: 'Siswa' },
          { key: 'capacity', label: 'Kapasitas' },
          { key: 'academicYearName', label: 'Tahun Ajaran' },
        ];
      case 'units':
      case 'guardians':
      case 'accounts':
        return [];
      case 'subjects':
        return [
          { key: 'code', label: 'Kode' },
          { key: 'name', label: 'Mata Pelajaran' },
          { key: 'category', label: 'Kategori' },
          { key: 'levels', label: 'Jenjang' },
          { key: 'isActive', label: 'Status' },
        ];
    }
  }, [tab]);

  function cellValue(row: Row, key: string): string {
    if (key === 'status') return STATUS_LABELS[text(row, key)] ?? text(row, key);
    if (key === 'category') return CATEGORY_LABELS[text(row, key)] ?? text(row, key);
    if (key === 'isActive') return row.isActive ? 'Aktif' : 'Nonaktif';
    return text(row, key);
  }

  async function handleExport(format: 'csv' | 'xlsx') {
    try {
      const params = new URLSearchParams({ format });
      if (unitId && tab !== 'subjects') params.set('unitId', unitId);
      await downloadFile(`/api/export/${tab}?${params}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ekspor gagal.');
    }
  }

  return (
    <section className="master" aria-labelledby="data-master">
      <div className="master-head">
        <div>
          <h2 id="data-master">Data Master</h2>
          <p>
            Data sekali isi untuk absensi, jurnal, CBT, buku nilai, dan ekspor RDM.
            {!canWrite && ' Peran Anda hanya bisa melihat data ini.'}
          </p>
        </div>
        <div className="master-actions">
          {isAdmin && (tab === 'students' || tab === 'teachers') && (
            <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(true)}>
              Impor {TAB_LABELS[tab]}
            </button>
          )}
          {canExport && (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => void handleExport('xlsx')}>
                Ekspor Excel
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void handleExport('csv')}>
                Ekspor CSV
              </button>
            </>
          )}
          {canWrite && (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Tambah {TAB_LABELS[tab]}
            </button>
          )}
        </div>
      </div>

      <div className="master-tabs" role="tablist" aria-label="Jenis data master">
        {(Object.keys(TAB_LABELS) as Tab[])
          .filter(
            (item) =>
              (item !== 'guardians' ||
                ['system_admin', 'madrasah_admin', 'principal', 'vice_curriculum'].includes(user.role)) &&
              (item !== 'accounts' || isAdmin),
          )
          .map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={tab === item ? 'master-tab aktif' : 'master-tab'}
            onClick={() => {
              setTab(item);
              setPage(1);
              setQuery('');
            }}
          >
            {TAB_LABELS[item]}
            </button>
          ))}
      </div>

      {tab === 'units' ? (
        <UnitsSection isAdmin={isAdmin} fallbackUnits={units} />
      ) : tab === 'guardians' ? (
        <GuardiansSection user={user} units={units} />
      ) : tab === 'accounts' ? (
        <AccountsSection user={user} units={units} />
      ) : (
        <>
      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari {TAB_LABELS[tab]}</span>
          <input
            type="search"
            placeholder={`Cari ${TAB_LABELS[tab].toLowerCase()}…`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </label>
        {tab !== 'subjects' && (
          <label className="select-field">
            <span className="sr-only">Filter unit</span>
            <select
              value={unitId}
              onChange={(event) => {
                setUnitId(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Semua unit</option>
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="master-total">{total} data</span>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="empty-state">Memuat data…</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada data {TAB_LABELS[tab].toLowerCase()}</h3>
          <p>
            {tab === 'students' || tab === 'teachers'
              ? 'Impor dari Excel/CSV memakai template, atau tambah satu per satu.'
              : 'Tambahkan data pertama untuk mulai memakai modul berikutnya.'}
          </p>
          <div className="empty-actions">
            {isAdmin && (tab === 'students' || tab === 'teachers') && (
              <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
                Impor {TAB_LABELS[tab]}
              </button>
            )}
            {canWrite && (
              <button type="button" className="btn btn-ghost" onClick={() => setCreating(true)}>
                + Tambah {TAB_LABELS[tab]}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column.key}>{column.label}</th>
                  ))}
                  {canWrite && <th>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={String(row.id)}>
                    {columns.map((column) => (
                      <td key={column.key} data-label={column.label}>
                        {cellValue(row, column.key)}
                      </td>
                    ))}
                    {canWrite && (
                      <td data-label="Aksi">
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => setEditing(row)}
                        >
                          Ubah
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Sebelumnya
            </button>
            <span>Halaman {page} dari {pageCount}</span>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={page >= pageCount}
              onClick={() => setPage((value) => value + 1)}
            >
              Berikutnya
            </button>
          </div>
        </>
      )}

        </>
      )}

      {(creating || editing) && tab !== 'units' && tab !== 'guardians' && (
        <MasterDialog
          tab={tab}
          row={editing}
          units={units}
          classes={classes}
          teachers={teachers}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={(message) => {
            setCreating(false);
            setEditing(null);
            setNotice(message);
            void load();
          }}
        />
      )}

      {importOpen && (tab === 'students' || tab === 'teachers') && (
        <ImportDialog
          kind={tab}
          onClose={() => setImportOpen(false)}
          onDone={(message) => {
            setNotice(message);
            void load();
          }}
        />
      )}
    </section>
  );
}

function MasterDialog({
  tab,
  row,
  units,
  classes,
  teachers,
  onClose,
  onSaved,
}: {
  tab: Tab;
  row: Row | null;
  units: Unit[];
  classes: Row[];
  teachers: Row[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [form, setForm] = useState<Row>(() => ({
    status: 'active',
    category: 'general',
    levels: ['MI', 'MTs', 'MA'],
    unitIds: [],
    isActive: true,
    unitId: units[0]?.id ?? '',
    ...row,
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key: string, value: unknown) =>
    setForm((current) => ({ ...current, [key]: value }));
  const value = (key: string) => (form[key] === null || form[key] === undefined ? '' : String(form[key]));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = { ...form };
      if (tab === 'classes') {
        payload.gradeLevel = Number(form.gradeLevel);
        payload.capacity = form.capacity === '' ? null : Number(form.capacity);
      }
      if (row) {
        await apiJson(`/api/${tab}/${String(row.id)}`, 'PUT', payload);
        onSaved(`Data ${TAB_LABELS[tab].toLowerCase()} diperbarui.`);
      } else {
        await apiJson(`/api/${tab}`, 'POST', payload);
        onSaved(`Data ${TAB_LABELS[tab].toLowerCase()} ditambahkan.`);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal menyimpan data.');
    } finally {
      setSaving(false);
    }
  }

  const unitOptions = units.map((unit) => (
    <option key={unit.id} value={unit.id}>
      {unit.name}
    </option>
  ));

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`${row ? 'Ubah' : 'Tambah'} ${TAB_LABELS[tab]}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>{row ? 'Ubah' : 'Tambah'} {TAB_LABELS[tab]}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">
            ×
          </button>
        </header>
        <form onSubmit={submit} className="dialog-form">
          {tab === 'students' && (
            <>
              <label>Nama siswa<input required value={value('fullName')} onChange={(e) => set('fullName', e.target.value)} /></label>
              <label>Unit<select required value={value('unitId')} onChange={(e) => set('unitId', e.target.value)}>{unitOptions}</select></label>
              <label>NISN<input inputMode="numeric" value={value('nisn')} onChange={(e) => set('nisn', e.target.value)} /></label>
              <label>NIS<input value={value('nis')} onChange={(e) => set('nis', e.target.value)} /></label>
              <label>Rombel
                <select value={value('classId')} onChange={(e) => set('classId', e.target.value)}>
                  <option value="">— Belum ada rombel —</option>
                  {classes
                    .filter((klass) => klass.unitId === form.unitId)
                    .map((klass) => (
                      <option key={String(klass.id)} value={String(klass.id)}>{text(klass, 'name')}</option>
                    ))}
                </select>
              </label>
              <label>Tanggal lahir<input type="date" value={value('birthDate')} onChange={(e) => set('birthDate', e.target.value)} /></label>
              <label>Jenis kelamin
                <select value={value('gender')} onChange={(e) => set('gender', e.target.value)}>
                  <option value="">—</option><option value="L">Laki-laki</option><option value="P">Perempuan</option>
                </select>
              </label>
              <label>Status
                <select value={value('status')} onChange={(e) => set('status', e.target.value)}>
                  {Object.entries(STATUS_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>
              <label>Nama orang tua<input value={value('guardianName')} onChange={(e) => set('guardianName', e.target.value)} /></label>
              <label>WhatsApp orang tua<input inputMode="tel" value={value('guardianWhatsapp')} onChange={(e) => set('guardianWhatsapp', e.target.value)} /></label>
              <label className="wide">Alamat<textarea rows={2} value={value('address')} onChange={(e) => set('address', e.target.value)} /></label>
            </>
          )}
          {tab === 'teachers' && (
            <>
              <label className="wide">Nama guru<input required value={value('fullName')} onChange={(e) => set('fullName', e.target.value)} /></label>
              <label>NIP<input value={value('nip')} onChange={(e) => set('nip', e.target.value)} /></label>
              <label>NUPTK<input value={value('nuptk')} onChange={(e) => set('nuptk', e.target.value)} /></label>
              <label>WhatsApp<input inputMode="tel" value={value('phoneWhatsapp')} onChange={(e) => set('phoneWhatsapp', e.target.value)} /></label>
              <label>Email<input type="email" value={value('email')} onChange={(e) => set('email', e.target.value)} /></label>
              <label>Status kepegawaian<input value={value('employmentStatus')} onChange={(e) => set('employmentStatus', e.target.value)} placeholder="PNS / PPPK / GTY" /></label>
              <fieldset className="wide check-group">
                <legend>Unit mengajar</legend>
                {units.map((unit) => {
                  const selected = Array.isArray(form.unitIds) && form.unitIds.includes(unit.id);
                  return (
                    <label key={unit.id} className="check-label">
                      <input
                        type="checkbox"
                        checked={Boolean(selected)}
                        onChange={(e) => {
                          const current = Array.isArray(form.unitIds) ? [...form.unitIds] : [];
                          set('unitIds', e.target.checked ? [...current, unit.id] : current.filter((id) => id !== unit.id));
                        }}
                      />
                      {unit.level}
                    </label>
                  );
                })}
              </fieldset>
              <label className="check-label">
                <input type="checkbox" checked={Boolean(form.isActive)} onChange={(e) => set('isActive', e.target.checked)} />
                Guru aktif
              </label>
            </>
          )}
          {tab === 'classes' && (
            <>
              <label>Nama rombel<input required value={value('name')} onChange={(e) => set('name', e.target.value)} placeholder="7A" /></label>
              <label>Unit<select required value={value('unitId')} onChange={(e) => set('unitId', e.target.value)}>{unitOptions}</select></label>
              <label>Tingkat<input required type="number" min={1} max={12} value={value('gradeLevel')} onChange={(e) => set('gradeLevel', e.target.value)} /></label>
              <label>Kapasitas<input type="number" min={1} value={value('capacity')} onChange={(e) => set('capacity', e.target.value)} /></label>
              <label className="wide">Wali kelas
                <select value={value('homeroomTeacherId')} onChange={(e) => set('homeroomTeacherId', e.target.value)}>
                  <option value="">— Belum ditentukan —</option>
                  {teachers.map((teacher) => (
                    <option key={String(teacher.id)} value={String(teacher.id)}>{text(teacher, 'fullName')}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {tab === 'subjects' && (
            <>
              <label>Kode<input required value={value('code')} onChange={(e) => set('code', e.target.value)} placeholder="FK" /></label>
              <label>Nama mata pelajaran<input required value={value('name')} onChange={(e) => set('name', e.target.value)} placeholder="Fikih" /></label>
              <label>Kategori
                <select value={value('category')} onChange={(e) => set('category', e.target.value)}>
                  {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>
              <fieldset className="check-group">
                <legend>Jenjang</legend>
                {['MI', 'MTs', 'MA'].map((level) => {
                  const selected = Array.isArray(form.levels) && form.levels.includes(level);
                  return (
                    <label key={level} className="check-label">
                      <input
                        type="checkbox"
                        checked={Boolean(selected)}
                        onChange={(e) => {
                          const current = Array.isArray(form.levels) ? [...form.levels] : [];
                          set('levels', e.target.checked ? [...current, level] : current.filter((item) => item !== level));
                        }}
                      />
                      {level}
                    </label>
                  );
                })}
              </fieldset>
              <label className="check-label">
                <input type="checkbox" checked={Boolean(form.isActive)} onChange={(e) => set('isActive', e.target.checked)} />
                Mata pelajaran aktif
              </label>
            </>
          )}
          {error && <p className="alert alert-error wide" role="alert">{error}</p>}
          <footer className="wide">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

function ImportDialog({
  kind,
  onClose,
  onDone,
}: {
  kind: 'students' | 'teachers';
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [createAccounts, setCreateAccounts] = useState(kind === 'students');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const label = kind === 'students' ? 'Siswa' : 'Guru';

  async function send(action: 'preview' | 'confirm') {
    if (!file) {
      setError('Pilih berkas CSV atau Excel terlebih dahulu.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const format = file.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv';
      const params = new URLSearchParams({ format, filename: file.name });
      if (action === 'confirm' && createAccounts) params.set('createAccounts', '1');
      const body = await file.arrayBuffer();
      const response = await apiFetch<ImportPreview & ImportResult>(
        `/api/import/${kind}/${action}?${params}`,
        { method: 'POST', body },
      );
      if (action === 'preview') setPreview(response);
      else {
        setResult(response);
        onDone(`Impor selesai: ${response.imported} ${label.toLowerCase()} masuk, ${response.skipped} baris dilewati.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impor gagal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dialog dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-label={`Impor ${label}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>Impor {label}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">×</button>
        </header>
        <div className="import-body">
          <ol className="import-steps">
            <li>Unduh template, isi dari data yang sudah ada (mis. salinan EMIS).</li>
            <li>Unggah berkas, periksa pratinjau baris valid dan gagal.</li>
            <li>Konfirmasi — hanya baris valid yang masuk, sisanya dilaporkan.</li>
          </ol>
          <div className="import-actions">
            <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/import/templates/${kind}?format=xlsx`)}>
              Template Excel
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/import/templates/${kind}?format=csv`)}>
              Template CSV
            </button>
          </div>
          <label className="file-field">
            <span>{file ? file.name : 'Pilih berkas .xlsx atau .csv'}</span>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
                setResult(null);
              }}
            />
          </label>
          {kind === 'students' && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={createAccounts}
                onChange={(event) => setCreateAccounts(event.target.checked)}
              />
              Buatkan akun siswa (nama pengguna NISN, kata sandi awal ditampilkan sekali)
            </label>
          )}
          {error && <p className="alert alert-error" role="alert">{error}</p>}

          {preview && !result && (
            <div className="import-preview">
              <p>
                <strong>{preview.summary.valid}</strong> baris valid,{' '}
                <strong>{preview.summary.invalid}</strong> baris gagal dari{' '}
                {preview.summary.total} baris.
              </p>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Baris</th><th>Nama</th><th>Status</th><th>Keterangan</th></tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, 50).map((row) => (
                      <tr key={row.rowNumber} className={row.valid ? '' : 'row-invalid'}>
                        <td>{row.rowNumber}</td>
                        <td>{row.data.nama || '—'}</td>
                        <td>{row.valid ? 'Valid' : 'Gagal'}</td>
                        <td>{[...row.errors, ...row.warnings].join(' ') || 'Siap diimpor.'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.rows.length > 50 && (
                <p className="panel-note">Menampilkan 50 baris pertama dari {preview.rows.length} baris.</p>
              )}
            </div>
          )}

          {result && (
            <div className="import-preview">
              <p className="alert alert-ok">
                {result.imported} {label.toLowerCase()} berhasil diimpor, {result.skipped} baris dilewati.
              </p>
              {result.credentials.length > 0 && (
                <>
                  <p>
                    <strong>Kata sandi awal akun siswa — catat sekarang, hanya ditampilkan sekali.</strong>{' '}
                    Siswa wajib menggantinya saat pertama masuk.
                  </p>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead><tr><th>Nama</th><th>Nama Pengguna</th><th>Kata Sandi Awal</th></tr></thead>
                      <tbody>
                        {result.credentials.map((item) => (
                          <tr key={item.username}>
                            <td>{item.nama}</td><td>{item.username}</td><td>{item.initialPassword}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          <footer className="dialog-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {result ? 'Selesai' : 'Batal'}
            </button>
            {!result && !preview && (
              <button type="button" className="btn btn-primary" disabled={busy || !file} onClick={() => void send('preview')}>
                {busy ? 'Memeriksa…' : 'Periksa Berkas'}
              </button>
            )}
            {!result && preview && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || preview.summary.valid === 0}
                onClick={() => void send('confirm')}
              >
                {busy ? 'Mengimpor…' : `Impor ${preview.summary.valid} Baris Valid`}
              </button>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
}

/* ================= Unit madrasah + NSM/NPSN ================= */

function UnitsSection({
  isAdmin,
  fallbackUnits,
}: {
  isAdmin: boolean;
  fallbackUnits: Unit[];
}) {
  const [units, setUnits] = useState<Unit[]>(fallbackUnits);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Unit | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ units: Unit[] }>('/api/units');
      setUnits(result.units);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat unit madrasah.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="units-section">
      <p className="panel-note">
        NSM (Nomor Statistik Madrasah, 12 digit) dan NPSN (8 digit) adalah identitas resmi unit
        MI/MTs/MA untuk keperluan EMIS/RDM. Keduanya boleh kosong, tetapi bila diisi formatnya
        harus persis.
        {!isAdmin && ' Peran Anda hanya bisa melihat identitas unit ini.'}
      </p>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {loading ? (
        <p className="loading-note" role="status">Memuat unit…</p>
      ) : units.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada unit madrasah</h3>
          <p>Unit MI/MTs/MA dibuat saat pemasangan awal. Hubungi admin sistem bila unit belum ada.</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Muat Ulang
            </button>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Jenjang</th>
                <th>NSM (12 digit)</th>
                <th>NPSN (8 digit)</th>
                <th>Alamat</th>
                <th>Status</th>
                {isAdmin && <th>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {units.map((unit) => (
                <tr key={unit.id}>
                  <td data-label="Unit">{unit.name}</td>
                  <td data-label="Jenjang">{unit.level}</td>
                  <td data-label="NSM">{unit.nsm || '— belum diisi'}</td>
                  <td data-label="NPSN">{unit.npsn || '— belum diisi'}</td>
                  <td data-label="Alamat">{unit.address || '—'}</td>
                  <td data-label="Status">{unit.isActive ? 'Aktif' : 'Nonaktif'}</td>
                  {isAdmin && (
                    <td data-label="Aksi">
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => setEditing(unit)}
                      >
                        Ubah Unit
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <UnitDialog
          unit={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setNotice(message);
            void load();
          }}
        />
      )}
    </div>
  );
}

function UnitDialog({
  unit,
  onClose,
  onSaved,
}: {
  unit: Unit;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [form, setForm] = useState({
    name: unit.name,
    code: unit.code,
    nsm: unit.nsm ?? '',
    npsn: unit.npsn ?? '',
    address: unit.address ?? '',
    isActive: unit.isActive,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (form.nsm.trim() !== '' && !/^\d{12}$/.test(form.nsm.trim())) {
      setError('NSM harus tepat 12 digit angka, atau dikosongkan.');
      return;
    }
    if (form.npsn.trim() !== '' && !/^\d{8}$/.test(form.npsn.trim())) {
      setError('NPSN harus tepat 8 digit angka, atau dikosongkan.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/units/${unit.id}`, 'PUT', {
        name: form.name.trim(),
        code: form.code.trim(),
        nsm: form.nsm.trim(),
        npsn: form.npsn.trim(),
        address: form.address.trim(),
        isActive: form.isActive,
      });
      onSaved(`Unit ${unit.level} diperbarui — NSM/NPSN tersimpan. Muat ulang halaman agar pilihan unit ikut segar.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan unit.');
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
        aria-label={`Ubah unit ${unit.level}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>Ubah Unit {unit.level}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">
            ×
          </button>
        </header>
        <form className="dialog-form" onSubmit={submit}>
          <label className="wide">
            Nama unit
            <input
              required
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label>
            Kode unit
            <input
              required
              value={form.code}
              onChange={(event) => setForm({ ...form, code: event.target.value })}
            />
          </label>
          <label>
            NSM (12 digit)
            <input
              inputMode="numeric"
              pattern="[0-9]{12}"
              maxLength={12}
              value={form.nsm}
              placeholder="12 digit angka"
              onChange={(event) =>
                setForm({ ...form, nsm: event.target.value.replace(/\D/g, '') })
              }
            />
          </label>
          <label>
            NPSN (8 digit)
            <input
              inputMode="numeric"
              pattern="[0-9]{8}"
              maxLength={8}
              value={form.npsn}
              placeholder="8 digit angka"
              onChange={(event) =>
                setForm({ ...form, npsn: event.target.value.replace(/\D/g, '') })
              }
            />
          </label>
          <label className="wide">
            Alamat
            <input
              value={form.address}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
            />
          </label>
          <label className="check-label wide">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(event) => setForm({ ...form, isActive: event.target.checked })}
            />
            Unit aktif
          </label>
          {error && <p className="alert alert-error wide" role="alert">{error}</p>}
          <footer className="wide">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Menyimpan…' : 'Simpan Unit'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
