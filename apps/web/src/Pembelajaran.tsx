import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  apiFetch,
  apiJson,
  downloadFile,
  uploadWithProgress,
  type Unit,
  type User,
} from './api';

export type Row = Record<string, unknown>;

export const ADMIN_ROLES = ['system_admin', 'madrasah_admin'];
export const STAFF_ROLES = [
  'system_admin',
  'madrasah_admin',
  'principal',
  'vice_curriculum',
  'teacher',
];
export const WRITER_ROLES = ['system_admin', 'madrasah_admin', 'teacher'];

export function s(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchAll(path: string): Promise<Row[]> {
  const all: Row[] = [];
  let page = 1;
  for (;;) {
    const separator = path.includes('?') ? '&' : '?';
    const result = await apiFetch<{ data: Row[]; total: number }>(
      `${path}${separator}page=${page}&pageSize=100`,
    );
    all.push(...result.data);
    if (all.length >= result.total || result.data.length === 0) return all;
    page += 1;
  }
}

/** Pilihan rombel/mapel untuk staf; siswa/orang tua tidak punya akses data master. */
export function useSelectors(user: User, unitId: string) {
  const [classes, setClasses] = useState<Row[]>([]);
  const [subjects, setSubjects] = useState<Row[]>([]);
  const staff = STAFF_ROLES.includes(user.role);
  useEffect(() => {
    if (!staff) return;
    let active = true;
    const classPath = unitId ? `/api/classes?unitId=${unitId}` : '/api/classes';
    Promise.all([
      fetchAll(classPath).catch(() => []),
      fetchAll('/api/subjects').catch(() => []),
    ]).then(([nextClasses, nextSubjects]) => {
      if (!active) return;
      setClasses(nextClasses);
      setSubjects(nextSubjects.filter((subject) => subject.isActive !== false));
    });
    return () => {
      active = false;
    };
  }, [staff, unitId]);
  return { classes, subjects };
}

export function PageHead({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="master-head">
      <div className="page-head-text">
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {actions && <div className="master-actions">{actions}</div>}
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <section
        className={wide ? 'dialog dialog-wide' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function fmtDateTime(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function fmtBytes(value: unknown): string {
  const bytes = num(value);
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** ISO -> nilai input datetime-local (jam perangkat). */
export function toLocalInput(value: unknown): string {
  if (!value) return '';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  return value ? new Date(value).toISOString() : '';
}

export function errText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function FileChip({ file }: { file: Row | null | undefined }) {
  if (!file) return null;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-small file-chip"
      onClick={() =>
        void downloadFile(s(file.downloadUrl)).catch((err) =>
          window.alert(errText(err, 'Gagal mengunduh berkas.')),
        )
      }
      title={`Unduh ${s(file.originalName)}`}
    >
      <span className="ellipsis">{s(file.originalName) || 'Berkas'}</span>
      {fmtBytes(file.sizeBytes) && <small>{fmtBytes(file.sizeBytes)}</small>}
    </button>
  );
}

export function UploadProgress({ percent }: { percent: number | null }) {
  if (percent === null) return null;
  return (
    <div className="upload-progress" role="status" aria-label={`Mengunggah ${percent}%`}>
      <div className="upload-bar">
        <span style={{ width: `${percent}%` }} />
      </div>
      <small>Mengunggah… {percent}%</small>
    </div>
  );
}

export function UnitFilter({
  units,
  unitId,
  onChange,
}: {
  units: Unit[];
  unitId: string;
  onChange: (id: string) => void;
}) {
  if (units.length <= 1) return null;
  return (
    <label className="select-field">
      <span className="sr-only">Unit</span>
      <select value={unitId} onChange={(event) => onChange(event.target.value)} aria-label="Unit">
        <option value="">Semua unit</option>
        {units.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.level} — {unit.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function subjectOptions(rows: Row[], subjects: Row[]): Array<{ id: string; name: string }> {
  if (subjects.length > 0) {
    return subjects.map((subject) => ({ id: s(subject.id), name: s(subject.name) }));
  }
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.subjectId) map.set(s(row.subjectId), s(row.subjectName) || 'Mapel');
  }
  return [...map.entries()].map(([id, name]) => ({ id, name }));
}

function classOptions(rows: Row[], classes: Row[]): Array<{ id: string; name: string }> {
  if (classes.length > 0) {
    return classes.map((item) => ({ id: s(item.id), name: s(item.name) }));
  }
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.classId) map.set(s(row.classId), s(row.className) || 'Rombel');
  }
  return [...map.entries()].map(([id, name]) => ({ id, name }));
}

/* ================= Materi ================= */

const KIND_LABELS: Record<string, string> = {
  file: 'Berkas',
  link: 'Tautan',
  text: 'Teks',
};

export function MaterialsPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const canWrite = WRITER_ROLES.includes(user.role);
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const { classes, subjects } = useSelectors(user, unitId);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [kind, setKind] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [reading, setReading] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (unitId) params.set('unitId', unitId);
      if (search.trim()) params.set('search', search.trim());
      if (subjectId) params.set('subjectId', subjectId);
      if (classId) params.set('classId', classId);
      if (kind) params.set('kind', kind);
      setRows(await fetchAll(`/api/materials?${params}`));
    } catch (err) {
      setError(errText(err, 'Gagal memuat materi.'));
    } finally {
      setLoading(false);
    }
  }, [unitId, search, subjectId, classId, kind]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function remove(row: Row) {
    if (!window.confirm(`Hapus materi "${s(row.title)}"?`)) return;
    try {
      await apiFetch(`/api/materials/${s(row.id)}`, { method: 'DELETE' });
      setNotice('Materi dihapus.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus materi.'));
    }
  }

  const targetLabel = (row: Row) =>
    row.className
      ? `Rombel ${s(row.className)}`
      : row.gradeLevel
        ? `Semua tingkat ${s(row.gradeLevel)}`
        : `Seluruh ${s(row.unitLevel) || 'unit'}`;

  return (
    <div className="master">
      <PageHead
        title="Materi"
        description={
          canWrite
            ? 'Bagikan berkas, tautan, atau teks ke rombel, tingkat, atau seluruh unit. Ukuran berkas tampil agar siswa hemat kuota.'
            : 'Materi dari guru untuk rombel Anda. Ukuran berkas tampil sebelum diunduh agar hemat kuota.'
        }
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Tambah Materi
            </button>
          ) : undefined
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari materi</span>
          <input
            type="search"
            placeholder="Cari judul materi…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <UnitFilter units={units} unitId={unitId} onChange={setUnitId} />
        <label className="select-field">
          <span className="sr-only">Mata pelajaran</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Mata pelajaran">
            <option value="">Semua mapel</option>
            {subjectOptions(rows, subjects).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Rombel</span>
          <select value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Rombel">
            <option value="">Semua rombel</option>
            {classOptions(rows, classes).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Jenis</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Jenis materi">
            <option value="">Semua jenis</option>
            <option value="file">Berkas</option>
            <option value="link">Tautan</option>
            <option value="text">Teks</option>
          </select>
        </label>
        <span className="master-total">{rows.length} materi</span>
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat materi…</p>
      ) : rows.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada materi</h3>
          <p>
            {canWrite
              ? 'Tambahkan materi pertama — berkas PDF/foto, tautan video, atau teks bacaan untuk siswa.'
              : 'Guru belum membagikan materi untuk rombel ini.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Tambah Materi
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="card-grid">
          {rows.map((row) => (
            <article key={s(row.id)} className="learn-card">
              <div className="learn-card-top">
                <span className={`kind-badge kind-${s(row.kind)}`}>
                  {KIND_LABELS[s(row.kind)] ?? s(row.kind)}
                </span>
                {row.status === 'draft' && <span className="status-badge st-draft">Draf</span>}
                <span className="learn-card-subject ellipsis">{s(row.subjectName)}</span>
              </div>
              <h3 className="ellipsis-2" dir="auto">{s(row.title)}</h3>
              {Boolean(row.description) && <p className="ellipsis-2" dir="auto">{s(row.description)}</p>}
              <p className="learn-meta">
                {targetLabel(row)} · {s(row.teacherName) || 'Guru'} · {fmtDateTime(row.createdAt)}
              </p>
              <div className="learn-actions">
                {row.kind === 'file' && <FileChip file={row.file as Row | null} />}
                {row.kind === 'link' && Boolean(row.url) && (
                  <a className="btn btn-ghost btn-small" href={s(row.url)} target="_blank" rel="noreferrer">
                    Buka tautan
                  </a>
                )}
                {row.kind === 'text' && (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setReading(row)}>
                    Baca materi
                  </button>
                )}
                {canWrite && (
                  <>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(row)}>
                      Ubah
                    </button>
                    <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(row)}>
                      Hapus
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <MaterialDialog
          user={user}
          units={units}
          classes={classes}
          subjects={subjects}
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={async (message) => {
            setCreating(false);
            setEditing(null);
            setNotice(message);
            await load();
          }}
        />
      )}
      {reading && (
        <Dialog title={s(reading.title)} onClose={() => setReading(null)} wide>
          <div className="dialog-body">
            <p className="learn-meta">
              {s(reading.subjectName)} · {targetLabel(reading)} · {s(reading.teacherName)}
            </p>
            <div className="reading-text" dir="auto">{s(reading.body)}</div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function MaterialDialog({
  units,
  classes,
  subjects,
  initial,
  onClose,
  onSaved,
}: {
  user: User;
  units: Unit[];
  classes: Row[];
  subjects: Row[];
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [title, setTitle] = useState(s(initial?.title));
  const [description, setDescription] = useState(s(initial?.description));
  const [subjectId, setSubjectId] = useState(s(initial?.subjectId) || s(subjects[0]?.id));
  const [target, setTarget] = useState<'class' | 'grade' | 'unit'>(
    initial?.classId ? 'class' : initial?.gradeLevel ? 'grade' : 'unit',
  );
  const [classId, setClassId] = useState(s(initial?.classId) || s(classes[0]?.id));
  const [gradeLevel, setGradeLevel] = useState(s(initial?.gradeLevel) || '7');
  const [unitId, setUnitId] = useState(s(initial?.unitId) || units[0]?.id || '');
  const [kind, setKind] = useState(s(initial?.kind) || 'file');
  const [url, setUrl] = useState(s(initial?.url));
  const [body, setBody] = useState(s(initial?.body));
  const [status, setStatus] = useState(s(initial?.status) || 'published');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const gradeOptions = useMemo(() => {
    const unit = units.find((item) => item.id === unitId);
    if (unit?.level === 'MI') return [1, 2, 3, 4, 5, 6];
    if (unit?.level === 'MA') return [10, 11, 12];
    return [7, 8, 9];
  }, [units, unitId]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload: Record<string, unknown> = {
      title,
      description: description || null,
      subjectId,
      kind,
      status,
      url: kind === 'link' ? url : null,
      body: kind === 'text' ? body : null,
      classId: target === 'class' ? classId : null,
      gradeLevel: target === 'grade' ? Number(gradeLevel) : null,
      unitId: target === 'class' ? undefined : unitId || undefined,
    };
    try {
      if (kind === 'file' && file) {
        const form = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          if (value !== undefined && value !== null) form.append(key, String(value));
        }
        form.append('file', file);
        setProgress(0);
        await uploadWithProgress(
          initial ? `/api/materials/${s(initial.id)}` : '/api/materials',
          initial ? 'PUT' : 'POST',
          form,
          setProgress,
        );
      } else if (initial) {
        await apiJson(`/api/materials/${s(initial.id)}`, 'PUT', payload);
      } else {
        await apiJson('/api/materials', 'POST', payload);
      }
      onSaved(initial ? 'Materi diperbarui.' : 'Materi ditambahkan.');
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan materi.'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Materi' : 'Tambah Materi'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Judul materi
          <input required value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" />
        </label>
        <label className="wide">
          Keterangan (opsional)
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} dir="auto" />
        </label>
        <label>
          Mata pelajaran
          <select required value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="">— pilih mapel —</option>
            {subjects.map((subject) => (
              <option key={s(subject.id)} value={s(subject.id)}>{s(subject.name)}</option>
            ))}
          </select>
        </label>
        <label>
          Sasaran
          <select value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
            <option value="class">Satu rombel</option>
            <option value="grade">Semua rombel satu tingkat</option>
            <option value="unit">Seluruh unit</option>
          </select>
        </label>
        {target === 'class' && (
          <label>
            Rombel
            <select required value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">— pilih rombel —</option>
              {classes.map((item) => (
                <option key={s(item.id)} value={s(item.id)}>
                  {s(item.name)}{item.unitLevel ? ` (${s(item.unitLevel)})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {target !== 'class' && units.length > 1 && (
          <label>
            Unit
            <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>{unit.level} — {unit.name}</option>
              ))}
            </select>
          </label>
        )}
        {target === 'grade' && (
          <label>
            Tingkat
            <select value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)}>
              {gradeOptions.map((grade) => (
                <option key={grade} value={grade}>Kelas {grade}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Jenis materi
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="file">Berkas (PDF/foto/dokumen)</option>
            <option value="link">Tautan (video/situs)</option>
            <option value="text">Teks bacaan</option>
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="published">Terbit — siswa bisa melihat</option>
            <option value="draft">Draf — hanya guru/admin</option>
          </select>
        </label>
        {kind === 'file' && (
          <label className="wide file-field">
            {initial?.file
              ? `Berkas sekarang: ${s((initial.file as Row).originalName)} (${fmtBytes((initial.file as Row).sizeBytes)}). Pilih berkas baru untuk mengganti.`
              : 'Pilih berkas materi (maks. sesuai batas server, bawaan 20 MB)'}
            <input
              type="file"
              required={!initial?.file}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {file && <small>{file.name} · {fmtBytes(file.size)}</small>}
          </label>
        )}
        {kind === 'link' && (
          <label className="wide">
            Alamat tautan
            <input required type="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
        )}
        {kind === 'text' && (
          <label className="wide">
            Isi materi
            <textarea required rows={8} value={body} onChange={(e) => setBody(e.target.value)} dir="auto" />
          </label>
        )}
        <div className="wide">
          <UploadProgress percent={progress} />
        </div>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Materi'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Tugas ================= */

export const SUBMISSION_LABELS: Record<string, string> = {
  not_submitted: 'Belum kumpul',
  submitted: 'Sudah kumpul',
  late: 'Terlambat',
  graded: 'Sudah dinilai',
};

export function submissionBadge(status: string) {
  return (
    <span className={`status-badge st-${status}`}>
      {SUBMISSION_LABELS[status] ?? status}
    </span>
  );
}

export function AssignmentsPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const canWrite = WRITER_ROLES.includes(user.role);
  const isStudentSide = user.role === 'student' || user.role === 'guardian';
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const { classes, subjects } = useSelectors(user, unitId);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [grading, setGrading] = useState<Row | null>(null);
  const [submitting, setSubmitting] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (unitId) params.set('unitId', unitId);
      if (search.trim()) params.set('search', search.trim());
      if (subjectId) params.set('subjectId', subjectId);
      if (classId) params.set('classId', classId);
      const data = await fetchAll(`/api/assignments?${params}`);
      // Siswa/orang tua: tenggat terdekat yang belum dinilai di atas.
      if (isStudentSide) {
        data.sort((a, b) => {
          const doneA = a.myStatus === 'graded' ? 1 : 0;
          const doneB = b.myStatus === 'graded' ? 1 : 0;
          if (doneA !== doneB) return doneA - doneB;
          return s(a.dueAt).localeCompare(s(b.dueAt));
        });
      }
      setRows(data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat tugas.'));
    } finally {
      setLoading(false);
    }
  }, [unitId, search, subjectId, classId, isStudentSide]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function remove(row: Row) {
    if (!window.confirm(`Hapus tugas "${s(row.title)}" beserta pengumpulannya?`)) return;
    try {
      await apiFetch(`/api/assignments/${s(row.id)}`, { method: 'DELETE' });
      setNotice('Tugas dihapus.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus tugas.'));
    }
  }

  return (
    <div className="master">
      <PageHead
        title="Tugas"
        description={
          canWrite
            ? 'Buat tugas per rombel (bisa beberapa rombel sekaligus), pantau pengumpulan, dan nilai dengan umpan balik.'
            : user.role === 'guardian'
              ? 'Tugas dan nilai anak Anda. Untuk anak MI, Anda bisa membantu mengumpulkan.'
              : 'Tugas dari guru, urut tenggat terdekat. Kumpulkan teks, foto, atau berkas dari HP.'
        }
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Buat Tugas
            </button>
          ) : undefined
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari tugas</span>
          <input
            type="search"
            placeholder="Cari judul tugas…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <UnitFilter units={units} unitId={unitId} onChange={setUnitId} />
        <label className="select-field">
          <span className="sr-only">Mata pelajaran</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Mata pelajaran">
            <option value="">Semua mapel</option>
            {subjectOptions(rows, subjects).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Rombel</span>
          <select value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Rombel">
            <option value="">Semua rombel</option>
            {classOptions(rows, classes).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <span className="master-total">{rows.length} tugas</span>
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat tugas…</p>
      ) : rows.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada tugas</h3>
          <p>
            {canWrite
              ? 'Buat tugas pertama untuk rombel Anda — lampiran dan tenggat bisa diatur.'
              : 'Belum ada tugas untuk rombel ini.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Tugas
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="card-grid">
          {rows.map((row) => {
            const summary = row.submissionSummary as Row | undefined;
            const mine = (row.mySubmissions as Row[] | undefined) ?? [];
            const overdue =
              isStudentSide &&
              row.myStatus === 'not_submitted' &&
              new Date(s(row.dueAt)).getTime() < Date.now();
            return (
              <article key={s(row.id)} className="learn-card">
                <div className="learn-card-top">
                  <span className="kind-badge">{s(row.subjectName)}</span>
                  {row.status === 'draft' && <span className="status-badge st-draft">Draf</span>}
                  <span className="learn-card-subject ellipsis">Rombel {s(row.className)}</span>
                </div>
                <h3 className="ellipsis-2" dir="auto">{s(row.title)}</h3>
                {Boolean(row.instructions) && (
                  <p className="ellipsis-2" dir="auto">{s(row.instructions)}</p>
                )}
                <p className={`learn-meta${overdue ? ' meta-danger' : ''}`}>
                  Tenggat {fmtDateTime(row.dueAt)}
                  {overdue ? ' — sudah lewat' : ''}
                  {row.allowLate === false ? ' · tidak menerima terlambat' : ''}
                  {' · nilai maks '}{s(row.maxScore)}
                </p>
                {summary && (
                  <p className="learn-meta">
                    Terkumpul {s(summary.submitted)}/{s(summary.students)} siswa · dinilai{' '}
                    {s(summary.graded)}
                  </p>
                )}
                {isStudentSide && mine.length === 0 && (
                  <div className="learn-status">{submissionBadge(s(row.myStatus) || 'not_submitted')}</div>
                )}
                {isStudentSide &&
                  mine.map((sub) => (
                    <div key={s(sub.id)} className="my-submission">
                      {submissionBadge(s(sub.status))}
                      <span className="ellipsis">
                        {user.role === 'guardian' ? `${s(sub.studentName)} · ` : ''}
                        {sub.score !== null && sub.score !== undefined
                          ? `Nilai ${s(sub.score)}/${s(row.maxScore)}`
                          : `Kumpul ${fmtDateTime(sub.submittedAt)}`}
                        {sub.submittedByRole === 'guardian' ? ' · dibantu orang tua' : ''}
                      </span>
                      {Boolean(sub.feedback) && (
                        <p className="feedback-text" dir="auto">“{s(sub.feedback)}”</p>
                      )}
                    </div>
                  ))}
                <div className="learn-actions">
                  <FileChip file={row.attachment as Row | null} />
                  {canWrite && (
                    <>
                      <button type="button" className="btn btn-primary btn-small" onClick={() => setGrading(row)}>
                        Pengumpulan & Nilai
                      </button>
                      <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(row)}>
                        Ubah
                      </button>
                      <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(row)}>
                        Hapus
                      </button>
                    </>
                  )}
                  {!canWrite && !isStudentSide && (
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setGrading(row)}>
                      Lihat Pengumpulan
                    </button>
                  )}
                  {user.role === 'student' && (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => setSubmitting(row)}>
                      {mine.length > 0 ? 'Kumpul Ulang / Revisi' : 'Kumpulkan'}
                    </button>
                  )}
                  {user.role === 'guardian' && row.unitLevel === 'MI' && (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => setSubmitting(row)}>
                      Bantu Kumpulkan (MI)
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(creating || editing) && (
        <AssignmentDialog
          classes={classes}
          subjects={subjects}
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={async (message) => {
            setCreating(false);
            setEditing(null);
            setNotice(message);
            await load();
          }}
        />
      )}
      {grading && (
        <GradingDialog
          assignment={grading}
          canGrade={canWrite}
          onClose={() => setGrading(null)}
          onChanged={() => void load()}
        />
      )}
      {submitting && (
        <SubmitDialog
          user={user}
          assignment={submitting}
          onClose={() => setSubmitting(null)}
          onSaved={async (message) => {
            setSubmitting(null);
            setNotice(message);
            await load();
          }}
        />
      )}
    </div>
  );
}

function AssignmentDialog({
  classes,
  subjects,
  initial,
  onClose,
  onSaved,
}: {
  classes: Row[];
  subjects: Row[];
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [title, setTitle] = useState(s(initial?.title));
  const [instructions, setInstructions] = useState(s(initial?.instructions));
  const [subjectId, setSubjectId] = useState(s(initial?.subjectId) || s(subjects[0]?.id));
  const [classIds, setClassIds] = useState<string[]>(
    initial?.classId ? [s(initial.classId)] : classes[0] ? [s(classes[0].id)] : [],
  );
  const [dueAt, setDueAt] = useState(
    initial ? toLocalInput(initial.dueAt) : toLocalInput(new Date(Date.now() + 3 * 864e5).toISOString()),
  );
  const [allowLate, setAllowLate] = useState(initial?.allowLate !== false);
  const [maxScore, setMaxScore] = useState(s(initial?.maxScore) || '100');
  const [status, setStatus] = useState(s(initial?.status) || 'published');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function toggleClass(id: string) {
    setClassIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!initial && classIds.length === 0) {
      setError('Pilih minimal satu rombel.');
      return;
    }
    setBusy(true);
    setError('');
    const payload: Record<string, unknown> = {
      title,
      instructions: instructions || null,
      subjectId,
      dueAt: fromLocalInput(dueAt),
      allowLate,
      maxScore: Number(maxScore),
      status,
    };
    if (!initial) payload.classIds = classIds;
    try {
      if (file) {
        const form = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          form.append(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
        }
        form.append('file', file);
        setProgress(0);
        await uploadWithProgress(
          initial ? `/api/assignments/${s(initial.id)}` : '/api/assignments',
          initial ? 'PUT' : 'POST',
          form,
          setProgress,
        );
      } else if (initial) {
        await apiJson(`/api/assignments/${s(initial.id)}`, 'PUT', payload);
      } else {
        await apiJson('/api/assignments', 'POST', payload);
      }
      onSaved(
        initial
          ? 'Tugas diperbarui.'
          : classIds.length > 1
            ? `Tugas dibuat untuk ${classIds.length} rombel.`
            : 'Tugas dibuat.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan tugas.'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Tugas' : 'Buat Tugas'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Judul tugas
          <input required value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" />
        </label>
        <label className="wide">
          Instruksi
          <textarea rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)} dir="auto" />
        </label>
        <label>
          Mata pelajaran
          <select required value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="">— pilih mapel —</option>
            {subjects.map((subject) => (
              <option key={s(subject.id)} value={s(subject.id)}>{s(subject.name)}</option>
            ))}
          </select>
        </label>
        <label>
          Tenggat
          <input required type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        </label>
        {!initial && (
          <fieldset className="check-group wide">
            <legend>Rombel tujuan (boleh lebih dari satu)</legend>
            {classes.length === 0 && <span>Belum ada rombel yang bisa dipilih.</span>}
            {classes.map((item) => (
              <label key={s(item.id)} className="check-label">
                <input
                  type="checkbox"
                  checked={classIds.includes(s(item.id))}
                  onChange={() => toggleClass(s(item.id))}
                />
                <span className="ellipsis">
                  {s(item.name)}{item.unitLevel ? ` (${s(item.unitLevel)})` : ''}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <label>
          Nilai maksimum
          <input required type="number" min={1} max={1000} step="any" value={maxScore} onChange={(e) => setMaxScore(e.target.value)} />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="published">Terbit — siswa bisa melihat</option>
            <option value="draft">Draf</option>
          </select>
        </label>
        <label className="check-label wide">
          <input type="checkbox" checked={allowLate} onChange={(e) => setAllowLate(e.target.checked)} />
          <span>Terima pengumpulan terlambat (ditandai terlambat)</span>
        </label>
        <label className="wide file-field">
          {initial?.attachment
            ? `Lampiran sekarang: ${s((initial.attachment as Row).originalName)}. Pilih berkas baru untuk mengganti.`
            : 'Lampiran tugas (opsional — PDF/foto/dokumen)'}
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          {file && <small>{file.name} · {fmtBytes(file.size)}</small>}
        </label>
        <div className="wide"><UploadProgress percent={progress} /></div>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Tugas' : 'Buat Tugas'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function GradingDialog({
  assignment,
  canGrade,
  onClose,
  onChanged,
}: {
  assignment: Row;
  canGrade: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<{ rows: Row[]; summary: Row } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scores, setScores] = useState<Record<string, string>>({});
  const [feedbacks, setFeedbacks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const maxScore = num(assignment.maxScore) ?? 100;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ data: Row[]; summary: Row }>(
        `/api/assignments/${s(assignment.id)}/submissions`,
      );
      setData({ rows: result.data, summary: result.summary });
      const nextScores: Record<string, string> = {};
      const nextFeedbacks: Record<string, string> = {};
      for (const row of result.data) {
        const sub = row.submission as Row | null;
        if (sub) {
          nextScores[s(sub.id)] = sub.score === null || sub.score === undefined ? '' : s(sub.score);
          nextFeedbacks[s(sub.id)] = s(sub.feedback);
        }
      }
      setScores(nextScores);
      setFeedbacks(nextFeedbacks);
    } catch (err) {
      setError(errText(err, 'Gagal memuat pengumpulan.'));
    } finally {
      setLoading(false);
    }
  }, [assignment.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function gradeOne(submissionId: string) {
    setBusy(true);
    setError('');
    try {
      await apiJson(
        `/api/assignments/${s(assignment.id)}/submissions/${submissionId}/grade`,
        'PUT',
        { score: Number(scores[submissionId]), feedback: feedbacks[submissionId] || null },
      );
      setNotice('Nilai tersimpan.');
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan nilai.'));
    } finally {
      setBusy(false);
    }
  }

  async function gradeBulk() {
    if (!data) return;
    const items = data.rows
      .map((row) => row.submission as Row | null)
      .filter((sub): sub is Row => Boolean(sub) && scores[s(sub?.id)] !== '' && scores[s(sub?.id)] !== undefined)
      .map((sub) => ({
        submissionId: s(sub.id),
        score: Number(scores[s(sub.id)]),
        feedback: feedbacks[s(sub.id)] || null,
      }));
    if (items.length === 0) {
      setError('Isi nilai minimal satu siswa dulu.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await apiJson<{ graded: number; errors: Array<{ message?: string }> }>(
        `/api/assignments/${s(assignment.id)}/submissions/grade-bulk`,
        'POST',
        { items },
      );
      setNotice(
        `${result.graded} nilai tersimpan.` +
          (result.errors?.length ? ` ${result.errors.length} gagal: ${result.errors[0].message ?? ''}` : ''),
      );
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan nilai massal.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Pengumpulan — ${s(assignment.title)}`}
      onClose={onClose}
      wide
    >
      <div className="dialog-body">
        <p className="learn-meta">
          {s(assignment.subjectName)} · Rombel {s(assignment.className)} · tenggat{' '}
          {fmtDateTime(assignment.dueAt)} · nilai maks {maxScore}
          {data?.summary
            ? ` · terkumpul ${s(data.summary.submitted)}/${s(data.summary.students)} · dinilai ${s(data.summary.graded)}`
            : ''}
        </p>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {notice && <p className="alert alert-ok" role="status">{notice}</p>}
        {loading ? (
          <p className="loading-note" role="status">Memuat daftar siswa…</p>
        ) : !data || data.rows.length === 0 ? (
          <section className="empty-state">
            <h3>Rombel belum punya siswa</h3>
            <p>Tambahkan siswa ke rombel ini lewat Data Master.</p>
          </section>
        ) : (
          <ul className="grade-list">
            {data.rows.map((row) => {
              const sub = row.submission as Row | null;
              return (
                <li key={s(row.studentId)} className="grade-row">
                  <div className="grade-student">
                    <strong className="ellipsis">{s(row.studentName)}</strong>
                    <small>
                      {s(row.nisn) || s(row.nis) || '—'}
                      {sub ? ` · kumpul ${fmtDateTime(sub.submittedAt)}` : ''}
                      {sub?.submittedByRole === 'guardian' ? ' · dibantu orang tua' : ''}
                    </small>
                    {submissionBadge(s(row.status))}
                  </div>
                  {sub && (
                    <div className="grade-work">
                      {Boolean(sub.text) && (
                        <p className="submission-text" dir="auto">{s(sub.text)}</p>
                      )}
                      <FileChip file={sub.file as Row | null} />
                    </div>
                  )}
                  {canGrade && sub && (
                    <div className="grade-inputs">
                      <label>
                        Nilai / {maxScore}
                        <input
                          type="number"
                          min={0}
                          max={maxScore}
                          step="any"
                          inputMode="decimal"
                          value={scores[s(sub.id)] ?? ''}
                          onChange={(e) =>
                            setScores((prev) => ({ ...prev, [s(sub.id)]: e.target.value }))
                          }
                        />
                      </label>
                      <label className="grade-feedback">
                        Umpan balik
                        <input
                          value={feedbacks[s(sub.id)] ?? ''}
                          onChange={(e) =>
                            setFeedbacks((prev) => ({ ...prev, [s(sub.id)]: e.target.value }))
                          }
                          placeholder="Bagus, lanjutkan…"
                          dir="auto"
                        />
                      </label>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        disabled={busy || scores[s(sub.id)] === '' || scores[s(sub.id)] === undefined}
                        onClick={() => void gradeOne(s(sub.id))}
                      >
                        Simpan
                      </button>
                    </div>
                  )}
                  {canGrade && !sub && <p className="learn-meta">Belum mengumpulkan.</p>}
                </li>
              );
            })}
          </ul>
        )}
        {canGrade && data && data.rows.some((row) => row.submission) && (
          <div className="dialog-footer sticky-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Tutup</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void gradeBulk()}>
              {busy ? 'Menyimpan…' : 'Simpan Semua Nilai'}
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function SubmitDialog({
  user,
  assignment,
  onClose,
  onSaved,
}: {
  user: User;
  assignment: Row;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const mine = (assignment.mySubmissions as Row[] | undefined) ?? [];
  const [studentId, setStudentId] = useState(mine[0] ? s(mine[0].studentId) : '');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isGuardian = user.role === 'guardian';
  const [children, setChildren] = useState<Array<[string, string]>>([]);
  useEffect(() => {
    if (!isGuardian) return;
    const month = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit' }).format(new Date());
    apiFetch<{ children: Row[] }>(`/api/attendance/my?month=${month}`)
      .then((result) => {
        const list = result.children
          .filter((child) => child.unitLevel === 'MI')
          .map((child): [string, string] => [
            s(child.studentId),
            `${s(child.fullName)}${child.className ? ` (${s(child.className)})` : ''}`,
          ]);
        setChildren(list);
        if (list.length === 1) setStudentId(list[0][0]);
      })
      .catch(() => setChildren([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGuardian]);
  const childOptions = children;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!text.trim() && !file) {
      setError('Isi jawaban teks atau pilih berkas/foto dulu.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (file) {
        const form = new FormData();
        if (text.trim()) form.append('text', text.trim());
        if (isGuardian && studentId) form.append('studentId', studentId);
        form.append('file', file);
        setProgress(0);
        await uploadWithProgress(
          `/api/assignments/${s(assignment.id)}/submissions`,
          'POST',
          form,
          setProgress,
        );
      } else {
        await apiJson(`/api/assignments/${s(assignment.id)}/submissions`, 'POST', {
          text: text.trim(),
          ...(isGuardian && studentId ? { studentId } : {}),
        });
      }
      onSaved(
        isGuardian
          ? 'Pengumpulan anak tersimpan (ditandai dibantu orang tua).'
          : 'Tugas terkumpul. Terima kasih!',
      );
    } catch (err) {
      setError(errText(err, 'Gagal mengumpulkan tugas.'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog title={`Kumpulkan — ${s(assignment.title)}`} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <p className="learn-meta wide">
          {s(assignment.subjectName)} · Rombel {s(assignment.className)} · tenggat{' '}
          {fmtDateTime(assignment.dueAt)}
        </p>
        {Boolean(assignment.instructions) && (
          <p className="submission-text wide" dir="auto">{s(assignment.instructions)}</p>
        )}
        {isGuardian && (
          <p className="alert alert-warn wide" role="note">
            Mode bantu orang tua — khusus anak MI. Pengumpulan akan ditandai
            “dibantu orang tua” agar guru tahu.
          </p>
        )}
        {isGuardian && childOptions.length > 0 && (
          <label className="wide">
            Untuk anak
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              {childOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
        )}
        {mine.length > 0 && (
          <p className="alert alert-warn wide" role="note">
            Sudah pernah kumpul. Mengumpulkan lagi mengganti isi sebelumnya dan
            mengosongkan nilai lama (perlu dinilai ulang guru).
          </p>
        )}
        <label className="wide">
          Jawaban teks
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} dir="auto" placeholder="Tulis jawaban di sini…" />
        </label>
        <label className="wide file-field">
          Atau unggah foto/berkas jawaban
          <input
            type="file"
            accept="image/*,.pdf,.doc,.docx,.txt"
            capture="environment"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {file && <small>{file.name} · {fmtBytes(file.size)}</small>}
        </label>
        <div className="wide"><UploadProgress percent={progress} /></div>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Mengirim…' : 'Kumpulkan'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
