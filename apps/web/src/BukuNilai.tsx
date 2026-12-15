import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiFetch,
  apiJson,
  apiRawFile,
  downloadFile,
  getSelectedSemesterId,
  semesterLabel,
  type SemestersResponse,
  type Unit,
  type User,
} from './api';
import {
  Dialog,
  PageHead,
  errText,
  fetchAll,
  fmtDateTime,
  num,
  s,
  type Row,
} from './Pembelajaran';

export const ADMIN_ROLES = ['system_admin', 'madrasah_admin'];
export const STAFF_ROLES = [
  'system_admin',
  'madrasah_admin',
  'principal',
  'vice_curriculum',
  'teacher',
];

export interface GradeComponent {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  weight: number;
  maxScore: number;
  tpLabel: string | null;
  kktp: number | null;
  source: string;
  sourceId: string | null;
  status: 'draft' | 'published';
  teacherId: string | null;
}

export interface GradeEntry {
  entryId: string;
  score: number | null;
  normalized: number | null;
  note: string | null;
  isOverride: boolean;
  sourceScore: number | null;
  belowKktp: boolean;
}

export interface GradeStudent {
  studentId: string;
  studentName: string;
  nisn: string | null;
  nis: string | null;
  entries: Record<string, GradeEntry>;
  finalScore: number | null;
  remedialScore: number | null;
  finalAfterRemedial: number | null;
  effectiveScore: number | null;
  predicate: string | null;
  belowKktp: boolean;
  incomplete: boolean;
  description: string | null;
  snapshot: Row | null;
}

export interface Gradebook {
  class: Row;
  subject: Row;
  semesterId: string;
  canWrite: boolean;
  isHomeroom: boolean;
  settings: {
    exists: boolean;
    kktp: number;
    rounding: string;
    emptyPolicy: string;
    published: boolean;
    publishedAt: string | null;
    locked: boolean;
    lockedAt: string | null;
    lockReason: string | null;
  };
  components: GradeComponent[];
  students: GradeStudent[];
  summary: {
    students: number;
    components: number;
    publishedComponents: number;
    belowKktp: number;
    incomplete: number;
    snapshotStale: boolean;
  };
  belowKktpStudents: Array<{
    studentId: string;
    studentName: string;
    effectiveScore: number | null;
    kktp: number;
  }>;
}

export const KIND_OPTIONS: Array<[string, string]> = [
  ['formatif', 'Formatif'],
  ['sumatif_tp', 'Sumatif per TP'],
  ['sumatif', 'Sumatif'],
  ['sas', 'SAS (Sumatif Akhir Semester)'],
  ['tugas', 'Tugas'],
  ['pts', 'PTS'],
  ['pas', 'PAS'],
  ['praktik', 'Praktik'],
  ['proyek', 'Proyek'],
  ['lainnya', 'Lainnya'],
];

export function fmtScore(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return String(value).replace('.', ',');
}

export interface Selection {
  unitId: string;
  classId: string;
  subjectId: string;
}

/**
 * Pemilih unit → rombel → mapel. Semester mengikuti pemilih global di header
 * (api.ts menambahkan semesterId ke setiap GET), jadi rombel yang dimuat
 * adalah rombel tahun ajaran semester terpilih — tidak ada pemilih semester
 * kedua di halaman ini agar tidak bertabrakan.
 */
export function useGradeSelection(user: User, units: Unit[], initialUnitId: string | null) {
  const [unitId, setUnitId] = useState(initialUnitId ?? units[0]?.id ?? '');
  const [classId, setClassId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classes, setClasses] = useState<Row[]>([]);
  const [subjects, setSubjects] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!unitId && units[0]) setUnitId(units[0].id);
  }, [units, unitId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      fetchAll(unitId ? `/api/classes?unitId=${unitId}` : '/api/classes'),
      fetchAll('/api/subjects'),
    ])
      .then(([nextClasses, nextSubjects]) => {
        if (!active) return;
        const unit = units.find((item) => item.id === unitId);
        const filteredSubjects = nextSubjects.filter((subject) => {
          if (subject.isActive === false) return false;
          const levels = Array.isArray(subject.levels) ? subject.levels.map(String) : [];
          return !unit || levels.length === 0 || levels.includes(unit.level);
        });
        setClasses(nextClasses);
        setSubjects(filteredSubjects);
        setClassId((current) =>
          nextClasses.some((item) => s(item.id) === current)
            ? current
            : s(nextClasses[0]?.id),
        );
        setSubjectId((current) =>
          filteredSubjects.some((item) => s(item.id) === current)
            ? current
            : s(filteredSubjects[0]?.id),
        );
        setError('');
      })
      .catch((err) => {
        if (active) setError(errText(err, 'Gagal memuat rombel dan mata pelajaran.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // units stabil dari dashboard; cukup unitId yang memicu muat ulang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId, user.id]);

  return {
    unitId,
    setUnitId,
    classId,
    setClassId,
    subjectId,
    setSubjectId,
    classes,
    subjects,
    loading,
    error,
  };
}

export function SelectionBar({
  units,
  selection,
  needSubject = true,
}: {
  units: Unit[];
  selection: {
    unitId: string;
    setUnitId: (id: string) => void;
    classId: string;
    setClassId: (id: string) => void;
    subjectId: string;
    setSubjectId: (id: string) => void;
    classes: Row[];
    subjects: Row[];
  };
  needSubject?: boolean;
}) {
  const { unitId, setUnitId, classId, setClassId, subjectId, setSubjectId, classes, subjects } =
    selection;
  // Semester hanya ditampilkan (bukan dipilih) di sini: pemilihnya global di
  // header, dan rombel di atas sudah mengikuti tahun ajaran semester itu.
  const [semesterText, setSemesterText] = useState('Semester terpilih di header');
  useEffect(() => {
    let active = true;
    apiFetch<SemestersResponse>('/api/semesters')
      .then((result) => {
        if (!active) return;
        const stored = getSelectedSemesterId();
        const found =
          result.data.find((item) => item.id === stored) ??
          result.data.find((item) => item.id === result.activeSemesterId) ??
          result.data.find((item) => item.isActive);
        if (found) {
          setSemesterText(
            `${semesterLabel(found)}${found.isActive ? ' (aktif)' : ''}`,
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="grade-selectors" role="group" aria-label="Pilih unit, rombel, mata pelajaran, dan semester">
      <label>
        Unit
        <select value={unitId} onChange={(event) => setUnitId(event.target.value)}>
          {units.length === 0 && <option value="">Belum ada unit</option>}
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.level} — {unit.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Rombel
        <select value={classId} onChange={(event) => setClassId(event.target.value)}>
          {classes.length === 0 && <option value="">Belum ada rombel</option>}
          {classes.map((item) => (
            <option key={s(item.id)} value={s(item.id)}>
              {s(item.name)}
              {item.homeroomTeacherName ? ` · Wali: ${s(item.homeroomTeacherName)}` : ''}
            </option>
          ))}
        </select>
      </label>
      {needSubject && (
        <label>
          Mata pelajaran
          <select value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
            {subjects.length === 0 && <option value="">Belum ada mapel</option>}
            {subjects.map((item) => (
              <option key={s(item.id)} value={s(item.id)}>
                {s(item.code)} — {s(item.name)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Semester (di header)
        <input
          readOnly
          value={semesterText}
          aria-label="Semester terpilih"
          title="Ganti lewat pemilih semester di header; rombel mengikuti tahun ajaran semester itu"
        />
      </label>
    </div>
  );
}

function predicateOf(score: number | null): string | null {
  if (score === null) return null;
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'E';
}

/** Hitung ulang nilai akhir di layar saat ada ketikan belum tersimpan. */
function previewFinal(
  student: GradeStudent,
  components: GradeComponent[],
  dirty: Record<string, string>,
  settings: Gradebook['settings'],
): { score: number | null; incomplete: boolean } {
  let weighted = 0;
  let weights = 0;
  let incomplete = false;
  for (const component of components) {
    if (component.status !== 'published') continue;
    const key = `${student.studentId}|${component.id}`;
    const raw = key in dirty ? dirty[key].trim().replace(',', '.') : null;
    const score =
      raw !== null
        ? raw === ''
          ? null
          : Number(raw)
        : (student.entries[component.id]?.score ?? null);
    if (score === null || !Number.isFinite(score)) {
      incomplete = true;
      if (settings.emptyPolicy === 'zero') weights += component.weight;
      continue;
    }
    weighted += (score / component.maxScore) * 100 * component.weight;
    weights += component.weight;
  }
  if (weights === 0) return { score: null, incomplete };
  let value = weighted / weights;
  if (student.remedialScore !== null && student.remedialScore !== undefined) {
    value = Math.max(value, Math.min(student.remedialScore, settings.kktp));
  }
  if (settings.rounding === 'integer') value = Math.round(value);
  else if (settings.rounding === 'one_decimal') value = Math.round(value * 10) / 10;
  else value = Math.round(value * 100) / 100;
  return { score: value, incomplete };
}

export function BukuNilaiPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  if (user.role === 'student' || user.role === 'guardian') {
    return <MyGradesPage user={user} />;
  }
  return <StaffGradebookPage user={user} units={units} initialUnitId={initialUnitId} />;
}

function StaffGradebookPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const selection = useGradeSelection(user, units, initialUnitId);
  const { classId, subjectId } = selection;
  const [view, setView] = useState<'buku' | 'leger'>('buku');
  const [book, setBook] = useState<Gradebook | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [componentDialog, setComponentDialog] = useState<GradeComponent | 'new' | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [importComponent, setImportComponent] = useState<GradeComponent | null>(null);
  const [lockDialog, setLockDialog] = useState<'lock' | 'unlock' | null>(null);
  const [audit, setAudit] = useState<Row[] | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [recapStudent, setRecapStudent] = useState<GradeStudent | null>(null);
  const [busyAction, setBusyAction] = useState('');

  const isAdmin = ADMIN_ROLES.includes(user.role);
  const canWrite = Boolean(book?.canWrite) && !book?.settings.locked;
  const dirtyCount = Object.keys(dirty).length;

  const load = useCallback(async () => {
    if (!classId || !subjectId) {
      setBook(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<Gradebook>(
        `/api/grades/gradebook?classId=${classId}&subjectId=${subjectId}`,
      );
      setBook(result);
      setDirty({});
      setAudit(null);
    } catch (err) {
      setBook(null);
      setError(errText(err, 'Gagal memuat buku nilai.'));
    } finally {
      setLoading(false);
    }
  }, [classId, subjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  function cellValue(student: GradeStudent, component: GradeComponent): string {
    const key = `${student.studentId}|${component.id}`;
    if (key in dirty) return dirty[key];
    const score = student.entries[component.id]?.score;
    return score === null || score === undefined ? '' : String(score).replace('.', ',');
  }

  function setCell(studentId: string, componentId: string, value: string) {
    setDirty((current) => ({ ...current, [`${studentId}|${componentId}`]: value }));
  }

  async function saveDirty() {
    if (!book || dirtyCount === 0) return;
    setSaving(true);
    setError('');
    const byComponent = new Map<string, Array<{ studentId: string; score: string | null }>>();
    for (const [key, value] of Object.entries(dirty)) {
      const [studentId, componentId] = key.split('|');
      const items = byComponent.get(componentId) ?? [];
      items.push({ studentId, score: value.trim() === '' ? null : value.trim() });
      byComponent.set(componentId, items);
    }
    let saved = 0;
    const failures: string[] = [];
    try {
      for (const [componentId, items] of byComponent) {
        const result = await apiJson<{
          saved: number;
          errors: Array<{ studentId: string; message: string }>;
        }>('/api/grades/entries/bulk', 'POST', { componentId, items });
        saved += result.saved;
        for (const item of result.errors) {
          const name =
            book.students.find((student) => student.studentId === item.studentId)
              ?.studentName ?? item.studentId;
          failures.push(`${name}: ${item.message}`);
        }
      }
      await load();
      if (failures.length > 0) {
        setError(`Sebagian nilai gagal disimpan — ${failures.join(' · ')}`);
      } else {
        setNotice(`${saved} nilai tersimpan. Nilai akhir dihitung ulang dari komponen terbit.`);
      }
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan nilai. Ketikan Anda masih ada di layar.'));
    } finally {
      setSaving(false);
    }
  }

  async function releaseOverride(student: GradeStudent, component: GradeComponent) {
    const entry = student.entries[component.id];
    if (!entry) return;
    try {
      await apiJson('/api/grades/entries/bulk', 'POST', {
        componentId: component.id,
        items: [{ studentId: student.studentId, score: entry.score, override: false }],
      });
      setNotice(
        `Override ${student.studentName} dilepas — sinkronisasi berikutnya akan menimpa nilai ini dari sumbernya.`,
      );
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal melepas override.'));
    }
  }

  async function publishAction(action: 'publish' | 'unpublish') {
    if (!book) return;
    const label = action === 'publish' ? 'Terbitkan' : 'Cabut terbit';
    if (
      !window.confirm(
        action === 'publish'
          ? 'Terbitkan nilai ini? Siswa dan orang tua mulai melihat snapshot nilai terbit.'
          : 'Cabut terbit? Siswa dan orang tua tidak lagi melihat nilai ini sampai diterbitkan ulang.',
      )
    ) {
      return;
    }
    setBusyAction(action);
    setError('');
    try {
      const result = await apiJson<{ data: Gradebook }>(`/api/grades/${action}`, 'POST', {
        classId,
        subjectId,
      });
      setBook(result.data);
      setDirty({});
      setNotice(
        action === 'publish'
          ? 'Nilai diterbitkan — siswa/orang tua kini melihat snapshot ini.'
          : 'Terbit dicabut — nilai tersembunyi lagi dari siswa/orang tua.',
      );
    } catch (err) {
      setError(errText(err, `${label} gagal.`));
    } finally {
      setBusyAction('');
    }
  }

  async function loadAudit() {
    setAuditLoading(true);
    setError('');
    try {
      const result = await apiFetch<{ data: Row[] }>(
        `/api/grades/audit?classId=${classId}&subjectId=${subjectId}&limit=100`,
      );
      setAudit(result.data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat log audit.'));
    } finally {
      setAuditLoading(false);
    }
  }

  async function downloadDefault(format: 'xlsx' | 'csv') {
    try {
      await downloadFile(
        `/api/grades/export?classId=${classId}&subjectId=${subjectId}&format=${format}`,
      );
      setNotice('Rekap buku nilai diunduh. Ini bukan format resmi RDM.');
    } catch (err) {
      setError(errText(err, 'Ekspor rekap gagal.'));
    }
  }

  const settings = book?.settings;

  return (
    <section className="master grade-page" aria-labelledby="buku-nilai">
      <PageHead
        title="Buku Nilai"
        description="Komponen fleksibel per rombel dan mapel — termasuk sumatif per TP dan SAS. Hanya komponen terbit yang dihitung ke nilai akhir dan tampil ke siswa/orang tua."
        actions={
          book ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => void downloadDefault('xlsx')}>
                Rekap Excel
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void downloadDefault('csv')}>
                Rekap CSV
              </button>
            </>
          ) : undefined
        }
      />
      <p className="grade-note">
        Rekap Excel/CSV di atas adalah rekap buku nilai biasa — <strong>bukan format resmi RDM</strong>.
        Untuk berkas mengikuti template RDM madrasah, buka menu Ekspor RDM.
      </p>

      <SelectionBar
        units={units}
        needSubject={view === 'buku'}
        selection={{
          ...selection,
          setUnitId: (id: string) => {
            if (
              dirtyCount === 0 ||
              window.confirm(`${dirtyCount} nilai belum tersimpan akan hilang. Lanjut ganti unit?`)
            ) {
              selection.setUnitId(id);
            }
          },
          setClassId: (id: string) => {
            if (
              dirtyCount === 0 ||
              window.confirm(`${dirtyCount} nilai belum tersimpan akan hilang. Lanjut ganti rombel?`)
            ) {
              selection.setClassId(id);
            }
          },
          setSubjectId: (id: string) => {
            if (
              dirtyCount === 0 ||
              window.confirm(`${dirtyCount} nilai belum tersimpan akan hilang. Lanjut ganti mapel?`)
            ) {
              selection.setSubjectId(id);
            }
          },
        }}
      />
      {selection.error && <p className="alert alert-error" role="alert">{selection.error}</p>}

      <div className="master-tabs" role="tablist" aria-label="Tampilan buku nilai">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'buku'}
          className={view === 'buku' ? 'master-tab aktif' : 'master-tab'}
          onClick={() => setView('buku')}
        >
          Buku Nilai Mapel
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'leger'}
          className={view === 'leger' ? 'master-tab aktif' : 'master-tab'}
          onClick={() => setView('leger')}
        >
          Leger Rombel
        </button>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {view === 'leger' ? (
        <LegerView classId={classId} />
      ) : selection.loading || loading ? (
        <p className="loading-note" role="status">Memuat buku nilai…</p>
      ) : !classId || !subjectId ? (
        <div className="empty-state">
          <h3>Belum ada rombel atau mata pelajaran</h3>
          <p>Buat rombel dan mata pelajaran dulu di Data Master, lalu kembali ke sini untuk mengisi nilai.</p>
        </div>
      ) : !book ? (
        <div className="empty-state">
          <h3>Buku nilai belum bisa dibuka</h3>
          <p>
            {error ||
              'Anda mungkin bukan pengampu mapel/rombel ini, atau semester terpilih belum diatur. Pilih rombel/mapel lain atau hubungi admin.'}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Coba Lagi
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grade-status" role="status">
            <span className={settings?.published ? 'chip chip-ok' : 'chip'}>
              {settings?.published
                ? `Terbit${settings.publishedAt ? ` · ${fmtDateTime(settings.publishedAt)}` : ''}`
                : 'Belum diterbitkan'}
            </span>
            {settings?.locked && (
              <span className="chip chip-lock">
                Terkunci{settings.lockReason ? ` — ${settings.lockReason}` : ''}
              </span>
            )}
            <span className="chip">KKTP mapel {fmtScore(settings?.kktp)}</span>
            <span className="chip">
              {book.summary.publishedComponents} dari {book.summary.components} komponen terbit
            </span>
            <span className="chip">{book.summary.belowKktp} di bawah KKTP</span>
            <span className="chip">{book.summary.incomplete} belum lengkap</span>
            {!book.canWrite && <span className="chip chip-warn">Hanya lihat (read-only)</span>}
          </div>

          {book.summary.snapshotStale && settings?.published && (
            <p className="alert alert-warn" role="alert">
              Ada perubahan komponen/nilai sesudah terbit terakhir. Siswa/orang tua masih melihat
              snapshot lama — <strong>terbitkan ulang</strong> agar perubahan tampil.
            </p>
          )}
          {settings?.locked && (
            <p className="alert alert-warn" role="alert">
              Buku nilai terkunci{settings.lockedAt ? ` sejak ${fmtDateTime(settings.lockedAt)}` : ''}
              {settings.lockReason ? ` — alasan: ${settings.lockReason}` : ''}. Komponen, nilai,
              pengaturan, remedial, dan deskripsi tidak bisa diubah sampai admin membuka kunci.
            </p>
          )}

          <div className="grade-actions">
            {canWrite && (
              <>
                <button type="button" className="btn btn-primary" onClick={() => setComponentDialog('new')}>
                  + Tambah Komponen
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setSyncOpen(true)}>
                  Tarik dari Tugas/CBT
                </button>
              </>
            )}
            {book.canWrite && !settings?.published && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyAction !== ''}
                onClick={() => void publishAction('publish')}
              >
                {busyAction === 'publish' ? 'Menerbitkan…' : 'Terbitkan Nilai'}
              </button>
            )}
            {book.canWrite && settings?.published && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busyAction !== ''}
                  onClick={() => void publishAction('publish')}
                >
                  Terbitkan Ulang
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busyAction !== ''}
                  onClick={() => void publishAction('unpublish')}
                >
                  Cabut Terbit
                </button>
              </>
            )}
            {isAdmin && !settings?.locked && (
              <button type="button" className="btn btn-ghost" onClick={() => setLockDialog('lock')}>
                Kunci Buku Nilai
              </button>
            )}
            {isAdmin && settings?.locked && (
              <button type="button" className="btn btn-ghost" onClick={() => setLockDialog('unlock')}>
                Buka Kunci
              </button>
            )}
          </div>

          {book.components.length === 0 ? (
            <div className="empty-state">
              <h3>Belum ada komponen nilai</h3>
              <p>
                Tambah komponen manual (formatif, sumatif per TP, SAS, dan lainnya) atau tarik nilai
                yang sudah ada dari tugas/CBT. Komponen berstatus draf belum dihitung dan tidak
                tampil ke siswa/orang tua.
              </p>
              {canWrite && (
                <div className="empty-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setComponentDialog('new')}>
                    + Tambah Komponen
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setSyncOpen(true)}>
                    Tarik dari Tugas/CBT
                  </button>
                </div>
              )}
            </div>
          ) : book.students.length === 0 ? (
            <div className="empty-state">
              <h3>Belum ada siswa di rombel ini</h3>
              <p>Tambahkan siswa ke rombel lewat Data Master, lalu nilai bisa diisi di sini.</p>
            </div>
          ) : (
            <>
              <GradeGrid
                book={book}
                canWrite={canWrite}
                dirty={dirty}
                cellValue={cellValue}
                onCell={setCell}
                onEditComponent={(component) => setComponentDialog(component)}
                onImportComponent={setImportComponent}
                onReleaseOverride={(student, component) =>
                  void releaseOverride(student, component)
                }
                onRecap={
                  isAdmin ||
                  book.isHomeroom ||
                  user.role === 'principal' ||
                  user.role === 'vice_curriculum'
                    ? setRecapStudent
                    : undefined
                }
              />
              <p className="grade-hint">
                Ketik nilai lalu tekan Enter untuk turun ke siswa berikutnya di kolom yang sama, atau
                Tab untuk pindah kolom. Sel berbingkai emas belum tersimpan; nilai akhir bertanda *
                adalah hitungan sementara dari ketikan Anda.
              </p>
            </>
          )}

          {dirtyCount > 0 && (
            <div className="save-bar" role="status">
              <span>{dirtyCount} nilai belum tersimpan</span>
              <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setDirty({})}>
                Buang Ketikan
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveDirty()}>
                {saving ? 'Menyimpan…' : `Simpan ${dirtyCount} Nilai`}
              </button>
            </div>
          )}

          <SettingsPanel
            book={book}
            canWrite={canWrite}
            classId={classId}
            subjectId={subjectId}
            onSaved={(message) => {
              setNotice(message);
              void load();
            }}
            onError={setError}
          />

          <RemedialPanel
            book={book}
            canWrite={canWrite}
            classId={classId}
            subjectId={subjectId}
            onSaved={(message) => {
              setNotice(message);
              void load();
            }}
            onError={setError}
          />

          <DescriptionsPanel
            book={book}
            canWrite={canWrite}
            classId={classId}
            subjectId={subjectId}
            onSaved={(message) => {
              setNotice(message);
              void load();
            }}
            onError={setError}
          />

          <section className="panel grade-panel" aria-labelledby="audit-nilai">
            <header>
              <h2 id="audit-nilai">Log Audit Perubahan</h2>
              <button type="button" className="btn btn-ghost btn-small" disabled={auditLoading} onClick={() => void loadAudit()}>
                {auditLoading ? 'Memuat…' : audit ? 'Muat Ulang' : 'Tampilkan Log'}
              </button>
            </header>
            {audit === null ? (
              <p className="panel-note">Setiap perubahan komponen, nilai, terbit, kunci, remedial, dan ekspor tercatat di sini.</p>
            ) : audit.length === 0 ? (
              <p className="panel-note">Belum ada perubahan tercatat untuk buku nilai ini.</p>
            ) : (
              <ul className="audit-list">
                {audit.map((item) => (
                  <li key={s(item.id)}>
                    <span className="ellipsis">{auditLabel(item)}</span>
                    <small>
                      {s(item.actorName) || 'Sistem'}
                      {item.studentName ? ` · ${s(item.studentName)}` : ''} · {fmtDateTime(item.createdAt)}
                      {item.reason ? ` · alasan: ${s(item.reason)}` : ''}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {componentDialog && book && (
        <ComponentDialog
          component={componentDialog === 'new' ? null : componentDialog}
          classId={classId}
          subjectId={subjectId}
          onClose={() => setComponentDialog(null)}
          onSaved={(message) => {
            setComponentDialog(null);
            setNotice(message);
            void load();
          }}
          onError={setError}
        />
      )}
      {syncOpen && book && (
        <SyncDialog
          classId={classId}
          subjectId={subjectId}
          onClose={() => setSyncOpen(false)}
          onDone={(message) => {
            setNotice(message);
            void load();
          }}
          onError={setError}
        />
      )}
      {importComponent && (
        <ImportGradesDialog
          component={importComponent}
          classId={classId}
          subjectId={subjectId}
          onClose={() => setImportComponent(null)}
          onDone={(message) => {
            setImportComponent(null);
            setNotice(message);
            void load();
          }}
          onError={setError}
        />
      )}
      {lockDialog && (
        <LockDialog
          mode={lockDialog}
          classId={classId}
          subjectId={subjectId}
          onClose={() => setLockDialog(null)}
          onDone={(message) => {
            setLockDialog(null);
            setNotice(message);
            void load();
          }}
          onError={setError}
        />
      )}
      {recapStudent && (
        <RecapDialog student={recapStudent} onClose={() => setRecapStudent(null)} />
      )}
    </section>
  );
}

const AUDIT_LABELS: Record<string, string> = {
  create_component: 'Komponen dibuat',
  update_component: 'Komponen diubah',
  delete_component: 'Komponen dihapus',
  update_entry: 'Nilai diubah',
  import_entry: 'Nilai diimpor',
  sync_component: 'Sinkronisasi tugas/CBT',
  update_settings: 'Pengaturan diubah',
  publish: 'Nilai diterbitkan',
  unpublish: 'Terbit dicabut',
  lock: 'Buku nilai dikunci',
  unlock: 'Kunci dibuka',
  remedial: 'Remedial diisi',
  description: 'Deskripsi diisi',
  export_default: 'Rekap diekspor',
  export_rdm: 'Ekspor RDM',
};

function auditLabel(item: Row): string {
  return AUDIT_LABELS[s(item.action)] ?? s(item.action);
}

function GradeGrid({
  book,
  canWrite,
  dirty,
  cellValue,
  onCell,
  onEditComponent,
  onImportComponent,
  onReleaseOverride,
  onRecap,
}: {
  book: Gradebook;
  canWrite: boolean;
  dirty: Record<string, string>;
  cellValue: (student: GradeStudent, component: GradeComponent) => string;
  onCell: (studentId: string, componentId: string, value: string) => void;
  onEditComponent: (component: GradeComponent) => void;
  onImportComponent: (component: GradeComponent) => void;
  onReleaseOverride: (student: GradeStudent, component: GradeComponent) => void;
  onRecap?: (student: GradeStudent) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const target = event.currentTarget;
    const column = target.dataset.column;
    const row = Number(target.dataset.row ?? 0);
    const candidates = gridRef.current?.querySelectorAll<HTMLInputElement>(
      `input[data-column="${column}"][data-row="${row + 1}"]`,
    );
    const next = candidates
      ? [...candidates].find((item) => item.offsetParent !== null)
      : undefined;
    if (next) {
      next.focus();
      next.select();
    } else {
      target.blur();
    }
  }

  function finalCell(student: GradeStudent) {
    const hasDirty = book.components.some(
      (component) => `${student.studentId}|${component.id}` in dirty,
    );
    const preview = hasDirty
      ? previewFinal(student, book.components, dirty, book.settings)
      : null;
    const score = preview ? preview.score : student.effectiveScore;
    const incomplete = preview ? preview.incomplete : student.incomplete;
    const below = score !== null && score < book.settings.kktp;
    return (
      <div className={below ? 'final-cell below' : 'final-cell'}>
        <strong>
          {fmtScore(score)}
          {preview ? '*' : ''}
        </strong>
        <span className="chip chip-small">{predicateOf(score) ?? '—'}</span>
        {below && <span className="chip chip-small chip-danger">di bawah KKTP</span>}
        {incomplete && <span className="chip chip-small chip-warn">belum lengkap</span>}
        {student.remedialScore !== null && (
          <small>
            remedial {fmtScore(student.remedialScore)}
            {student.finalScore !== null ? ` · sebelum remedial ${fmtScore(student.finalScore)}` : ''}
          </small>
        )}
      </div>
    );
  }

  function scoreInput(
    student: GradeStudent,
    component: GradeComponent,
    rowIndex: number,
    columnIndex: number,
  ) {
    const entry = student.entries[component.id];
    const key = `${student.studentId}|${component.id}`;
    const isDirty = key in dirty;
    const label = `Nilai ${component.name} untuk ${student.studentName} (maks ${component.maxScore})`;
    return (
      <span className="score-cell">
        <input
          className={[
            'score-input',
            isDirty ? 'dirty' : '',
            entry?.belowKktp && !isDirty ? 'below' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          inputMode="decimal"
          autoComplete="off"
          aria-label={label}
          title={
            entry?.isOverride
              ? `Diubah manual (override). Nilai sumber: ${fmtScore(entry.sourceScore)}`
              : label
          }
          data-column={columnIndex}
          data-row={rowIndex}
          value={cellValue(student, component)}
          disabled={!canWrite}
          placeholder="—"
          onChange={(event) => onCell(student.studentId, component.id, event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={(event) => event.currentTarget.select()}
        />
        {entry?.isOverride && (
          <span className="override-note">
            override · sumber {fmtScore(entry.sourceScore)}
            {canWrite && (
              <button
                type="button"
                className="link-btn"
                onClick={() => onReleaseOverride(student, component)}
              >
                lepas
              </button>
            )}
          </span>
        )}
        {entry?.belowKktp && !isDirty && <span className="below-note">di bawah KKTP komponen</span>}
      </span>
    );
  }

  return (
    <div ref={gridRef}>
      <div className="grade-table-wrap">
        <table className="grade-table">
          <thead>
            <tr>
              <th scope="col" className="sticky-col">Siswa</th>
              {book.components.map((component) => (
                <th scope="col" key={component.id}>
                  <span className="component-head">
                    <strong className="ellipsis-2">{component.name}</strong>
                    <small>
                      {component.kindLabel} · bobot {fmtScore(component.weight)} · maks{' '}
                      {fmtScore(component.maxScore)}
                      {component.kktp !== null ? ` · KKTP ${fmtScore(component.kktp)}` : ''}
                      {component.source !== 'manual'
                        ? ` · dari ${component.source === 'exam' ? 'CBT' : 'tugas'}`
                        : ''}
                    </small>
                    {component.tpLabel && <small className="ellipsis-2">{component.tpLabel}</small>}
                    <span className={component.status === 'published' ? 'chip chip-small chip-ok' : 'chip chip-small chip-warn'}>
                      {component.status === 'published' ? 'terbit — dihitung' : 'draf — belum dihitung'}
                    </span>
                    {canWrite && (
                      <span className="component-tools">
                        <button type="button" className="link-btn" onClick={() => onEditComponent(component)}>
                          Ubah
                        </button>
                        <button type="button" className="link-btn" onClick={() => onImportComponent(component)}>
                          Impor nilai
                        </button>
                      </span>
                    )}
                  </span>
                </th>
              ))}
              <th scope="col">Nilai Akhir</th>
            </tr>
          </thead>
          <tbody>
            {book.students.map((student, rowIndex) => (
              <tr key={student.studentId} className={student.belowKktp ? 'row-below' : ''}>
                <th scope="row" className="sticky-col">
                  {onRecap ? (
                    <button type="button" className="link-btn student-name" onClick={() => onRecap(student)}>
                      {student.studentName}
                    </button>
                  ) : (
                    <span className="student-name">{student.studentName}</span>
                  )}
                  <small>
                    {student.nisn ? `NISN ${student.nisn}` : ''}
                    {student.nis ? ` · NIS ${student.nis}` : ''}
                  </small>
                </th>
                {book.components.map((component, columnIndex) => (
                  <td key={component.id}>{scoreInput(student, component, rowIndex, columnIndex)}</td>
                ))}
                <td>{finalCell(student)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grade-cards" aria-label="Nilai per siswa">
        {book.students.map((student, rowIndex) => (
          <article className="grade-card" key={student.studentId}>
            <header>
              <div className="grade-card-name">
                {onRecap ? (
                  <button type="button" className="link-btn student-name" onClick={() => onRecap(student)}>
                    {student.studentName}
                  </button>
                ) : (
                  <strong className="student-name">{student.studentName}</strong>
                )}
                <small>
                  {student.nisn ? `NISN ${student.nisn}` : ''}
                  {student.nis ? ` · NIS ${student.nis}` : ''}
                </small>
              </div>
              {finalCell(student)}
            </header>
            <div className="grade-card-fields">
              {book.components.map((component, columnIndex) => (
                <label key={component.id} className="grade-card-field">
                  <span className="ellipsis">
                    {component.name}
                    {component.status === 'draft' ? ' (draf)' : ''} · maks {fmtScore(component.maxScore)}
                  </span>
                  {scoreInput(student, component, rowIndex, columnIndex)}
                  {canWrite && (
                    <span className="component-tools">
                      <button type="button" className="link-btn" onClick={() => onEditComponent(component)}>
                        Ubah komponen
                      </button>
                      <button type="button" className="link-btn" onClick={() => onImportComponent(component)}>
                        Impor nilai
                      </button>
                    </span>
                  )}
                </label>
              ))}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function ComponentDialog({
  component,
  classId,
  subjectId,
  onClose,
  onSaved,
  onError,
}: {
  component: GradeComponent | null;
  classId: string;
  subjectId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState({
    name: component?.name ?? '',
    kind: component?.kind ?? 'sumatif_tp',
    weight: String(component?.weight ?? 1),
    maxScore: String(component?.maxScore ?? 100),
    tpLabel: component?.tpLabel ?? '',
    kktp: component?.kktp === null || component?.kktp === undefined ? '' : String(component.kktp),
    status: component?.status ?? 'draft',
  });
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const isSource = Boolean(component && component.source !== 'manual');

  function set(key: string, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setLocalError('');
    const payload: Row = {
      name: form.name.trim(),
      kind: form.kind,
      weight: form.weight.replace(',', '.'),
      maxScore: form.maxScore.replace(',', '.'),
      tpLabel: form.tpLabel.trim() || null,
      kktp: form.kktp.trim() === '' ? null : form.kktp.trim().replace(',', '.'),
      status: form.status,
    };
    if (isSource) delete payload.maxScore;
    try {
      if (component) {
        await apiJson(`/api/grades/components/${component.id}`, 'PUT', payload);
        onSaved(`Komponen "${form.name.trim()}" diperbarui.`);
      } else {
        await apiJson('/api/grades/components', 'POST', { classId, subjectId, ...payload });
        onSaved(
          form.status === 'published'
            ? `Komponen "${form.name.trim()}" dibuat dan langsung dihitung.`
            : `Komponen "${form.name.trim()}" dibuat sebagai draf — belum dihitung sampai diterbitkan.`,
        );
      }
    } catch (err) {
      setLocalError(errText(err, 'Gagal menyimpan komponen.'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!component) return;
    if (
      !window.confirm(
        `Hapus komponen "${component.name}" beserta semua nilainya? Tindakan ini tercatat di log audit.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const result = await apiFetch<{ deletedEntries: number }>(
        `/api/grades/components/${component.id}`,
        { method: 'DELETE' },
      );
      onSaved(`Komponen "${component.name}" dihapus (${result.deletedEntries} nilai ikut terhapus).`);
    } catch (err) {
      onError(errText(err, 'Gagal menghapus komponen.'));
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={component ? 'Ubah Komponen Nilai' : 'Tambah Komponen Nilai'} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Nama komponen
          <input
            required
            value={form.name}
            onChange={(event) => set('name', event.target.value)}
            placeholder="mis. Sumatif TP Bilangan Bulat"
          />
        </label>
        <label>
          Jenis
          <select value={form.kind} onChange={(event) => set('kind', event.target.value)}>
            {KIND_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={form.status} onChange={(event) => set('status', event.target.value)}>
            <option value="draft">Draf — belum dihitung</option>
            <option value="published">Terbit — dihitung & tampil ke siswa</option>
          </select>
        </label>
        <label>
          Bobot
          <input
            required
            inputMode="decimal"
            value={form.weight}
            onChange={(event) => set('weight', event.target.value)}
          />
        </label>
        <label>
          Skor maksimum
          <input
            required
            inputMode="decimal"
            value={form.maxScore}
            disabled={isSource}
            onChange={(event) => set('maxScore', event.target.value)}
          />
          {isSource && <small>Komponen dari tugas/CBT — skor maksimum mengikuti sumbernya.</small>}
        </label>
        <label className="wide">
          Label Tujuan Pembelajaran (TP)
          <input
            value={form.tpLabel}
            onChange={(event) => set('tpLabel', event.target.value)}
            placeholder="mis. TP 3.1 Memahami bilangan bulat dan operasinya"
          />
        </label>
        <label>
          KKTP komponen
          <input
            inputMode="decimal"
            value={form.kktp}
            onChange={(event) => set('kktp', event.target.value)}
            placeholder="Kosong = ikut KKTP mapel"
          />
        </label>
        {localError && <p className="alert alert-error wide" role="alert">{localError}</p>}
        <footer className="wide">
          {component && (
            <button type="button" className="btn btn-ghost btn-danger" disabled={busy} onClick={() => void remove()}>
              Hapus Komponen
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Komponen'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function SyncDialog({
  classId,
  subjectId,
  onClose,
  onDone,
  onError,
}: {
  classId: string;
  subjectId: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [sources, setSources] = useState<{ assignments: Row[]; exams: Row[] } | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [report, setReport] = useState<Row | null>(null);
  const [status, setStatus] = useState('published');
  const [didSync, setDidSync] = useState(false);
  const [kind, setKind] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ assignments: Row[]; exams: Row[] }>(
        `/api/grades/sync-sources?classId=${classId}&subjectId=${subjectId}`,
      );
      setSources(result);
    } catch (err) {
      setError(errText(err, 'Gagal memuat daftar tugas/CBT.'));
    }
  }, [classId, subjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function sync(source: 'assignment' | 'exam', item: Row) {
    setBusyId(s(item.id));
    setError('');
    setReport(null);
    try {
      const payload: Row = {
        classId,
        subjectId,
        source,
        sourceId: s(item.id),
        status,
      };
      if (kind) payload.kind = kind;
      const result = await apiJson<Row>('/api/grades/sync', 'POST', payload);
      setReport({ ...result, title: s(item.title) });
      setDidSync(true);
      await load();
    } catch (err) {
      setError(errText(err, 'Sinkronisasi gagal.'));
    } finally {
      setBusyId('');
    }
  }

  function sourceList(title: string, source: 'assignment' | 'exam', items: Row[]) {
    return (
      <div className="sync-group">
        <h4>{title}</h4>
        {items.length === 0 ? (
          <p className="panel-note">
            Belum ada {source === 'assignment' ? 'tugas' : 'ujian CBT'} untuk rombel dan mapel ini.
          </p>
        ) : (
          <ul className="sync-list">
            {items.map((item) => (
              <li key={s(item.id)}>
                <div className="sync-item-text">
                  <strong className="ellipsis">{s(item.title)}</strong>
                  <small>
                    {num(item.gradedCount) ?? 0} nilai masuk
                    {source === 'assignment' && item.maxScore
                      ? ` · skor maks ${fmtScore(num(item.maxScore))}`
                      : ''}
                    {num(item.needsManualGradingCount)
                      ? ` · ${num(item.needsManualGradingCount)} sesi masih butuh koreksi essay (persen sementara tetap ditarik)`
                      : ''}
                    {item.alreadySynced ? ' · sudah pernah disinkronkan' : ''}
                  </small>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={busyId !== ''}
                  onClick={() => void sync(source, item)}
                >
                  {busyId === s(item.id)
                    ? 'Menarik…'
                    : item.alreadySynced
                      ? 'Sinkron Ulang'
                      : 'Tarik Nilai'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const skipped = Array.isArray(report?.skippedOverride) ? (report.skippedOverride as Row[]) : [];

  return (
    <Dialog title="Tarik Nilai dari Tugas / CBT" onClose={onClose} wide>
      <div className="dialog-body">
        <p className="panel-note">
          Nilai tugas/CBT menjadi komponen buku nilai. Sinkron ulang tidak menggandakan komponen dan
          tidak menimpa nilai yang Anda ubah manual (override) — yang dilewati dilaporkan di bawah.
        </p>
        <div className="grade-selectors">
          <label>
            Status komponen hasil tarikan
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="published">Terbit — langsung dihitung</option>
              <option value="draft">Draf — belum dihitung</option>
            </select>
          </label>
          <label>
            Jenis komponen
            <select value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">Otomatis (tugas / sumatif)</option>
              {KIND_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {!sources && !error ? (
          <p className="loading-note" role="status">Memuat daftar tugas dan CBT…</p>
        ) : sources ? (
          <>
            {sourceList('Tugas', 'assignment', sources.assignments)}
            {sourceList('Ujian CBT', 'exam', sources.exams)}
          </>
        ) : null}
        {report && (
          <div className="alert alert-ok" role="status">
            <strong>
              {s(report.title)}: {report.created ? 'komponen baru dibuat' : 'komponen diperbarui'} —{' '}
              {num(report.inserted) ?? 0} nilai baru, {num(report.updated) ?? 0} diperbarui,{' '}
              {num(report.unchanged) ?? 0} tidak berubah
              {num(report.skippedNotInClass)
                ? `, ${num(report.skippedNotInClass)} dilewati (bukan siswa rombel ini)`
                : ''}
              {num(report.needsManualGrading)
                ? `, ${num(report.needsManualGrading)} sesi masih butuh koreksi essay`
                : ''}
              .
            </strong>
            {skipped.length > 0 && (
              <span>
                {' '}
                {skipped.length} nilai override tidak ditimpa:{' '}
                {skipped
                  .map(
                    (item) =>
                      `nilai manual ${fmtScore(num(item.score))} (sumber ${fmtScore(num(item.sourceScore))})`,
                  )
                  .join('; ')}
                .
              </span>
            )}
          </div>
        )}
        <div className="dialog-footer">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (didSync) onDone('Sinkronisasi selesai — buku nilai dimuat ulang.');
              onClose();
            }}
          >
            {didSync ? 'Selesai' : 'Tutup'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function ImportGradesDialog({
  component,
  classId,
  subjectId,
  onClose,
  onDone,
  onError,
}: {
  component: GradeComponent;
  classId: string;
  subjectId: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Row | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  function formatOf(selected: File): string {
    return selected.name.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
  }

  async function runPreview(selected: File) {
    setBusy('preview');
    setError('');
    setPreview(null);
    try {
      const result = await apiRawFile<Row>(
        `/api/grades/components/${component.id}/import/preview?format=${formatOf(selected)}&filename=${encodeURIComponent(selected.name)}`,
        selected,
      );
      setPreview(result);
    } catch (err) {
      setError(errText(err, 'Gagal membaca berkas impor.'));
    } finally {
      setBusy('');
    }
  }

  async function confirm() {
    if (!file) return;
    setBusy('confirm');
    setError('');
    try {
      const result = await apiRawFile<{ summary: { total: number; saved: number; invalid: number } }>(
        `/api/grades/components/${component.id}/import/confirm?format=${formatOf(file)}&filename=${encodeURIComponent(file.name)}`,
        file,
      );
      onDone(
        `Impor "${component.name}" selesai: ${result.summary.saved} nilai tersimpan dari ${result.summary.total} baris` +
          (result.summary.invalid ? `, ${result.summary.invalid} baris gagal dilewati.` : '.'),
      );
    } catch (err) {
      setError(errText(err, 'Impor nilai gagal.'));
    } finally {
      setBusy('');
    }
  }

  const rows = Array.isArray(preview?.rows) ? (preview.rows as Row[]) : [];
  const summary = (preview?.summary ?? {}) as Row;

  return (
    <Dialog title={`Impor Nilai — ${component.name}`} onClose={onClose} wide>
      <div className="dialog-body">
        <p className="panel-note">
          Berkas Excel/CSV dengan kolom <code>nilai</code> dan salah satu dari <code>nisn</code>,{' '}
          <code>nis</code>, atau <code>nama</code>. Unduh template yang sudah terisi daftar siswa
          rombel ini, isi kolom nilai, lalu unggah kembali. Baris gagal ditampilkan sebelum disimpan.
        </p>
        <div className="grade-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              void downloadFile(
                `/api/grades/import-template?format=xlsx&classId=${classId}&subjectId=${subjectId}`,
              ).catch((err) => setError(errText(err, 'Gagal mengunduh template.')))
            }
          >
            Template Excel
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              void downloadFile(
                `/api/grades/import-template?format=csv&classId=${classId}&subjectId=${subjectId}`,
              ).catch((err) => setError(errText(err, 'Gagal mengunduh template.')))
            }
          >
            Template CSV
          </button>
        </div>
        <label className="file-field">
          Berkas nilai (.xlsx / .csv)
          <input
            type="file"
            accept=".xlsx,.csv"
            onChange={(event) => {
              const selected = event.target.files?.[0] ?? null;
              setFile(selected);
              if (selected) void runPreview(selected);
            }}
          />
        </label>
        {busy === 'preview' && <p className="loading-note" role="status">Membaca berkas…</p>}
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {preview && (
          <>
            <p role="status">
              {num(summary.total) ?? 0} baris: <strong>{num(summary.valid) ?? 0} siap</strong>,{' '}
              {num(summary.invalid) ?? 0} gagal. Hanya baris siap yang disimpan.
            </p>
            <div className="grade-table-wrap import-preview-wrap">
              <table className="grade-table">
                <thead>
                  <tr>
                    <th scope="col">Baris</th>
                    <th scope="col">Siswa</th>
                    <th scope="col">Nilai</th>
                    <th scope="col">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={s(row.rowNumber)} className={row.valid ? '' : 'row-invalid'}>
                      <td>{s(row.rowNumber)}</td>
                      <td>{s(row.studentName) || '—'}</td>
                      <td>{fmtScore(num(row.score))}</td>
                      <td>
                        {row.valid
                          ? 'Siap disimpan'
                          : Array.isArray(row.errors)
                            ? row.errors.map(String).join('; ')
                            : 'Gagal'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="dialog-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!preview || busy !== '' || (num(summary.valid) ?? 0) === 0}
            onClick={() => void confirm()}
          >
            {busy === 'confirm' ? 'Menyimpan…' : `Simpan ${num(summary.valid) ?? 0} Nilai`}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function LockDialog({
  mode,
  classId,
  subjectId,
  onClose,
  onDone,
  onError,
}: {
  mode: 'lock' | 'unlock';
  classId: string;
  subjectId: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/grades/${mode}`, 'POST', { classId, subjectId, reason: reason.trim() });
      onDone(
        mode === 'lock'
          ? 'Buku nilai dikunci — snapshot dibekukan dan perubahan ditolak sampai kunci dibuka admin.'
          : 'Kunci dibuka — buku nilai bisa diubah lagi.',
      );
    } catch (err) {
      setError(errText(err, mode === 'lock' ? 'Gagal mengunci.' : 'Gagal membuka kunci.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={mode === 'lock' ? 'Kunci Buku Nilai' : 'Buka Kunci Buku Nilai'} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <p className="panel-note wide">
          {mode === 'lock'
            ? 'Hanya admin yang bisa mengunci. Saat terkunci, komponen/nilai/pengaturan/remedial/deskripsi tidak bisa diubah; terbit/cabut terbit tetap boleh. Alasan wajib diisi dan tercatat di log audit.'
            : 'Membuka kunci mengizinkan perubahan lagi. Alasan wajib diisi dan tercatat di log audit.'}
        </p>
        <label className="wide">
          Alasan
          <textarea
            required
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={mode === 'lock' ? 'mis. Nilai semester ganjil sudah final dan dicetak' : 'mis. Koreksi nilai SAS atas persetujuan kepala'}
          />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || reason.trim() === ''}>
            {busy ? 'Memproses…' : mode === 'lock' ? 'Kunci Sekarang' : 'Buka Kunci'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function SettingsPanel({
  book,
  canWrite,
  classId,
  subjectId,
  onSaved,
  onError,
}: {
  book: Gradebook;
  canWrite: boolean;
  classId: string;
  subjectId: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState({
    kktp: String(book.settings.kktp),
    rounding: book.settings.rounding,
    emptyPolicy: book.settings.emptyPolicy,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm({
      kktp: String(book.settings.kktp),
      rounding: book.settings.rounding,
      emptyPolicy: book.settings.emptyPolicy,
    });
  }, [book.settings.kktp, book.settings.rounding, book.settings.emptyPolicy]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiJson('/api/grades/settings', 'PUT', {
        classId,
        subjectId,
        kktp: form.kktp.replace(',', '.'),
        rounding: form.rounding,
        emptyPolicy: form.emptyPolicy,
      });
      onSaved('Pengaturan KKTP, pembulatan, dan kebijakan nilai kosong disimpan.');
    } catch (err) {
      onError(errText(err, 'Gagal menyimpan pengaturan.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel grade-panel" aria-labelledby="pengaturan-nilai">
      <header>
        <h2 id="pengaturan-nilai">Pengaturan Nilai Akhir</h2>
        {!book.settings.exists && <span className="chip chip-small">masih bawaan</span>}
      </header>
      <form className="grade-selectors" onSubmit={submit}>
        <label>
          KKTP mata pelajaran
          <input
            inputMode="decimal"
            value={form.kktp}
            disabled={!canWrite}
            onChange={(event) => setForm({ ...form, kktp: event.target.value })}
          />
        </label>
        <label>
          Pembulatan nilai akhir
          <select
            value={form.rounding}
            disabled={!canWrite}
            onChange={(event) => setForm({ ...form, rounding: event.target.value })}
          >
            <option value="integer">Bilangan bulat</option>
            <option value="one_decimal">Satu desimal</option>
            <option value="none">Dua desimal</option>
          </select>
        </label>
        <label>
          Nilai kosong
          <select
            value={form.emptyPolicy}
            disabled={!canWrite}
            onChange={(event) => setForm({ ...form, emptyPolicy: event.target.value })}
          >
            <option value="ignore">Diabaikan dari pembagi (ditandai belum lengkap)</option>
            <option value="zero">Dihitung 0 (tetap ditandai belum lengkap)</option>
          </select>
        </label>
        {canWrite && (
          <button type="submit" className="btn btn-primary grade-selector-btn" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Pengaturan'}
          </button>
        )}
      </form>
      <p className="panel-note">
        Predikat: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, E &lt; 60. Nilai tiap komponen dinormalisasi ke
        skala 100 lalu dirata-rata berbobot.
      </p>
    </section>
  );
}

function RemedialPanel({
  book,
  canWrite,
  classId,
  subjectId,
  onSaved,
  onError,
}: {
  book: Gradebook;
  canWrite: boolean;
  classId: string;
  subjectId: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const targets = useMemo(
    () =>
      book.students.filter(
        (student) => student.belowKktp || student.remedialScore !== null,
      ),
    [book.students],
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const student of targets) {
      next[student.studentId] =
        student.remedialScore === null ? '' : String(student.remedialScore).replace('.', ',');
    }
    setValues(next);
    // targets berubah tiap buku dimuat ulang — memang itu saat nilai disegarkan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);

  async function save() {
    const items = targets
      .filter((student) => {
        const current =
          student.remedialScore === null ? '' : String(student.remedialScore).replace('.', ',');
        return (values[student.studentId] ?? '') !== current;
      })
      .map((student) => ({
        studentId: student.studentId,
        remedialScore:
          (values[student.studentId] ?? '').trim() === ''
            ? null
            : (values[student.studentId] ?? '').trim(),
      }));
    if (items.length === 0) {
      onError('Belum ada nilai remedial yang diubah.');
      return;
    }
    setBusy(true);
    try {
      const result = await apiJson<{ saved: number; errors: Array<{ message: string }> }>(
        '/api/grades/remedial/bulk',
        'POST',
        { classId, subjectId, items },
      );
      if (result.errors.length > 0) {
        onError(`Sebagian remedial gagal: ${result.errors.map((item) => item.message).join(' · ')}`);
      }
      onSaved(
        `${result.saved} nilai remedial disimpan. Hasil akhir remedial paling tinggi KKTP dan tidak menurunkan nilai.`,
      );
    } catch (err) {
      onError(errText(err, 'Gagal menyimpan remedial.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel grade-panel" aria-labelledby="remedial-nilai">
      <header>
        <h2 id="remedial-nilai">Siswa di Bawah KKTP & Remedial</h2>
        <span className="chip chip-small">{book.belowKktpStudents.length} siswa</span>
      </header>
      {targets.length === 0 ? (
        <p className="panel-note">
          Tidak ada siswa di bawah KKTP {fmtScore(book.settings.kktp)} pada komponen terbit saat ini.
          Siswa yang belum lengkap tetap perlu dilengkapi nilainya.
        </p>
      ) : (
        <>
          <ul className="remedial-list">
            {targets.map((student) => {
              const remedialRaw = (values[student.studentId] ?? '').trim().replace(',', '.');
              const remedial = remedialRaw === '' ? null : Number(remedialRaw);
              const preview =
                remedial !== null && Number.isFinite(remedial) && student.finalScore !== null
                  ? Math.max(student.finalScore, Math.min(remedial, book.settings.kktp))
                  : student.effectiveScore;
              return (
                <li key={student.studentId}>
                  <div className="remedial-text">
                    <strong className="ellipsis">{student.studentName}</strong>
                    <small>
                      nilai akhir {fmtScore(student.finalScore)} · KKTP {fmtScore(book.settings.kktp)}
                      {student.incomplete ? ' · belum lengkap' : ''} · hasil setelah remedial{' '}
                      {fmtScore(preview)}
                    </small>
                  </div>
                  <label className="remedial-input">
                    <span className="sr-only">Nilai remedial {student.studentName}</span>
                    <input
                      inputMode="decimal"
                      placeholder="Remedial"
                      value={values[student.studentId] ?? ''}
                      disabled={!canWrite}
                      onChange={(event) =>
                        setValues({ ...values, [student.studentId]: event.target.value })
                      }
                    />
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="panel-note">
            Hasil akhir = nilai tertinggi antara nilai akhir dan remedial yang dibatasi KKTP —
            remedial tidak menurunkan nilai dan hasil akhirnya paling tinggi KKTP. Kosongkan untuk
            menghapus remedial.
          </p>
          {canWrite && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Menyimpan…' : 'Simpan Remedial'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function DescriptionsPanel({
  book,
  canWrite,
  classId,
  subjectId,
  onSaved,
  onError,
}: {
  book: Gradebook;
  canWrite: boolean;
  classId: string;
  subjectId: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const student of book.students) next[student.studentId] = student.description ?? '';
    setValues(next);
  }, [book]);

  async function generate() {
    setBusy('generate');
    try {
      const result = await apiJson<{
        data: Array<{ studentId: string; suggestedDescription: string }>;
      }>('/api/grades/descriptions/generate', 'POST', { classId, subjectId });
      setValues((current) => {
        const next = { ...current };
        for (const item of result.data) next[item.studentId] = item.suggestedDescription;
        return next;
      });
      onSaved('Usulan deskripsi dibuat dari capaian tertinggi/terendah — sunting dulu, lalu simpan.');
    } catch (err) {
      onError(errText(err, 'Gagal membuat usulan deskripsi.'));
    } finally {
      setBusy('');
    }
  }

  async function save() {
    const items = book.students
      .filter((student) => (values[student.studentId] ?? '') !== (student.description ?? ''))
      .map((student) => ({
        studentId: student.studentId,
        description: values[student.studentId] ?? '',
      }));
    if (items.length === 0) {
      onError('Belum ada deskripsi yang diubah.');
      return;
    }
    setBusy('save');
    try {
      const result = await apiJson<{ saved: number; errors: Array<{ message: string }> }>(
        '/api/grades/descriptions/bulk',
        'POST',
        { classId, subjectId, items },
      );
      if (result.errors.length > 0) {
        onError(`Sebagian deskripsi gagal: ${result.errors.map((item) => item.message).join(' · ')}`);
      }
      onSaved(`${result.saved} deskripsi capaian disimpan.`);
    } catch (err) {
      onError(errText(err, 'Gagal menyimpan deskripsi.'));
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="panel grade-panel" aria-labelledby="deskripsi-nilai">
      <header>
        <h2 id="deskripsi-nilai">Deskripsi Capaian</h2>
        {canWrite && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={busy !== '' || book.students.length === 0}
            onClick={() => void generate()}
          >
            {busy === 'generate' ? 'Membuat…' : 'Buat Usulan Otomatis'}
          </button>
        )}
      </header>
      {book.students.length === 0 ? (
        <p className="panel-note">Belum ada siswa di rombel ini.</p>
      ) : (
        <>
          <div className="description-list">
            {book.students.map((student) => (
              <label key={student.studentId} className="description-row">
                <span className="ellipsis">
                  {student.studentName} · nilai akhir {fmtScore(student.effectiveScore)}
                </span>
                <textarea
                  rows={2}
                  value={values[student.studentId] ?? ''}
                  disabled={!canWrite}
                  placeholder="Deskripsi capaian untuk rapor…"
                  onChange={(event) =>
                    setValues({ ...values, [student.studentId]: event.target.value })
                  }
                />
              </label>
            ))}
          </div>
          {canWrite && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== ''}
              onClick={() => void save()}
            >
              {busy === 'save' ? 'Menyimpan…' : 'Simpan Deskripsi'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function LegerView({ classId }: { classId: string }) {
  const [leger, setLeger] = useState<Row | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!classId) {
      setLeger(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setLeger(await apiFetch<Row>(`/api/grades/leger?classId=${classId}`));
    } catch (err) {
      setLeger(null);
      setError(errText(err, 'Gagal memuat leger rombel.'));
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const subjects = Array.isArray(leger?.subjects) ? (leger.subjects as Row[]) : [];
  const students = Array.isArray(leger?.students) ? (leger.students as Row[]) : [];
  const classInfo = (leger?.class ?? {}) as Row;

  function downloadCsv() {
    const header = ['nisn', 'nis', 'nama', ...subjects.map((subject) => s(subject.name)), 'rata_rata', 'di_bawah_kktp', 'belum_lengkap'];
    const lines = students.map((student) => {
      const perSubject = (student.subjects ?? {}) as Record<string, Row>;
      return [
        s(student.nisn),
        s(student.nis),
        s(student.studentName),
        ...subjects.map((subject) => {
          const cell = perSubject[s(subject.id)];
          return cell ? fmtScore(num(cell.finalScore)) : '';
        }),
        fmtScore(num(student.average)),
        s(student.belowKktpCount),
        s(student.incompleteCount),
      ];
    });
    const csv = [header, ...lines]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `leger-${s(classInfo.name) || 'rombel'}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (!classId) {
    return (
      <div className="empty-state">
        <h3>Belum ada rombel</h3>
        <p>Buat rombel dulu di Data Master untuk melihat leger semua mata pelajaran.</p>
      </div>
    );
  }
  if (loading) return <p className="loading-note" role="status">Memuat leger…</p>;
  if (!leger) {
    return (
      <div className="empty-state">
        <h3>Leger belum bisa dibuka</h3>
        <p>
          {error ||
            'Leger hanya untuk admin, kepala/waka, dan wali kelas rombel ini. Guru mapel melihat buku nilai mapelnya.'}
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary" onClick={() => void load()}>
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="leger-print" aria-labelledby="leger-rombel">
      <div className="grade-actions no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Cetak Leger
        </button>
        <button type="button" className="btn btn-ghost" onClick={downloadCsv} disabled={students.length === 0}>
          Unduh CSV Leger
        </button>
      </div>
      <h3 id="leger-rombel" className="leger-title">
        Leger {s(classInfo.name)} — semua mata pelajaran, semester terpilih
      </h3>
      {subjects.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada mata pelajaran di leger</h3>
          <p>Mapel muncul dari penugasan mengajar, jadwal, atau buku nilai yang sudah dibuat semester ini.</p>
        </div>
      ) : students.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada siswa di rombel ini</h3>
          <p>Tambahkan siswa ke rombel lewat Data Master.</p>
        </div>
      ) : (
        <div className="grade-table-wrap">
          <table className="grade-table leger-table">
            <thead>
              <tr>
                <th scope="col" className="sticky-col">Siswa</th>
                {subjects.map((subject) => (
                  <th scope="col" key={s(subject.id)}>
                    <span className="component-head">
                      <strong className="ellipsis-2">{s(subject.name)}</strong>
                      <small>
                        {s(subject.code)} · KKTP {fmtScore(num(subject.kktp))}
                        {subject.published ? ' · terbit' : ' · belum terbit'}
                        {subject.locked ? ' · terkunci' : ''}
                        {subject.snapshotStale ? ' · snapshot basi' : ''}
                      </small>
                    </span>
                  </th>
                ))}
                <th scope="col">Rata-rata</th>
                <th scope="col">Di bawah KKTP</th>
                <th scope="col">Belum lengkap</th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => {
                const perSubject = (student.subjects ?? {}) as Record<string, Row>;
                return (
                  <tr key={s(student.studentId)}>
                    <th scope="row" className="sticky-col">
                      <span className="student-name">{s(student.studentName)}</span>
                      <small>
                        {student.nisn ? `NISN ${s(student.nisn)}` : ''}
                        {student.nis ? ` · NIS ${s(student.nis)}` : ''}
                      </small>
                    </th>
                    {subjects.map((subject) => {
                      const cell = perSubject[s(subject.id)];
                      return (
                        <td key={s(subject.id)} className={cell?.belowKktp ? 'cell-below' : ''}>
                          {cell ? (
                            <span className="leger-cell">
                              <strong>{fmtScore(num(cell.finalScore))}</strong>
                              <small>
                                {s(cell.predicate)}
                                {cell.incomplete ? ' · belum lengkap' : ''}
                                {cell.remedialScore !== null && cell.remedialScore !== undefined
                                  ? ` · remedial ${fmtScore(num(cell.remedialScore))}`
                                  : ''}
                              </small>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                    <td><strong>{fmtScore(num(student.average))}</strong></td>
                    <td>{s(student.belowKktpCount)}</td>
                    <td>{s(student.incompleteCount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function RecapDialog({
  student,
  onClose,
}: {
  student: GradeStudent;
  onClose: () => void;
}) {
  const [recap, setRecap] = useState<Row | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<Row>(`/api/grades/students/${student.studentId}/recap`)
      .then(setRecap)
      .catch((err) => setError(errText(err, 'Gagal memuat rekap siswa.')));
  }, [student.studentId]);

  const subjects = Array.isArray(recap?.subjects) ? (recap.subjects as Row[]) : [];

  return (
    <Dialog title={`Rekap Nilai — ${student.studentName}`} onClose={onClose} wide>
      <div className="dialog-body">
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {!recap && !error ? (
          <p className="loading-note" role="status">Memuat rekap…</p>
        ) : recap ? (
          <>
            <p role="status">
              Rata-rata semua mapel: <strong>{fmtScore(num(recap.average))}</strong>
            </p>
            {subjects.length === 0 ? (
              <p className="panel-note">Belum ada mata pelajaran pada rekap semester terpilih.</p>
            ) : (
              <div className="recap-list">
                {subjects.map((subject) => (
                  <article className="recap-card" key={s(subject.subjectId)}>
                    <header>
                      <strong className="ellipsis">
                        {s(subject.subjectCode)} — {s(subject.subjectName)}
                      </strong>
                      <span className="chip chip-small">
                        {fmtScore(num(subject.finalScore))} · {s(subject.predicate) || '—'}
                      </span>
                    </header>
                    <small>
                      KKTP {fmtScore(num(subject.kktp))}
                      {subject.belowKktp ? ' · di bawah KKTP' : ''}
                      {subject.incomplete ? ' · belum lengkap' : ''}
                      {subject.published ? ' · terbit' : ' · belum terbit'}
                      {subject.locked ? ' · terkunci' : ''}
                    </small>
                    {subject.description ? <p>{s(subject.description)}</p> : null}
                  </article>
                ))}
              </div>
            )}
          </>
        ) : null}
        <div className="dialog-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/* ================= Siswa & orang tua: nilai terbit saja ================= */

function MyGradesPage({ user }: { user: User }) {
  const [data, setData] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await apiFetch<{ data: Row[] }>('/api/grades/my');
      setData(result.data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat nilai terbit.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="master grade-page" aria-labelledby="nilai-saya">
      <PageHead
        title={user.role === 'guardian' ? 'Nilai Anak' : 'Nilai Saya'}
        description="Hanya nilai yang sudah diterbitkan guru yang tampil di sini. Nilai draf tidak ditampilkan."
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {data === null && !error ? (
        <p className="loading-note" role="status">Memuat nilai terbit…</p>
      ) : !data || data.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada nilai terbit</h3>
          <p>
            {error ||
              'Guru belum menerbitkan nilai semester terpilih. Nilai akan tampil di sini setelah diterbitkan.'}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Muat Ulang
            </button>
          </div>
        </div>
      ) : (
        data.map((recap) => {
          const student = (recap.student ?? {}) as Row;
          const subjects = Array.isArray(recap.subjects) ? (recap.subjects as Row[]) : [];
          return (
            <section className="panel grade-panel" key={s(student.id) || s(student.studentId)}>
              <header>
                <h2 className="ellipsis">
                  {s(student.fullName) || s(student.studentName) || 'Siswa'}
                  {student.className ? ` · ${s(student.className)}` : ''}
                </h2>
                <span className="chip">rata-rata {fmtScore(num(recap.average))}</span>
              </header>
              {subjects.length === 0 ? (
                <p className="panel-note">Belum ada mata pelajaran yang diterbitkan semester ini.</p>
              ) : (
                <div className="recap-list">
                  {subjects.map((subject) => {
                    const components = Array.isArray(subject.components)
                      ? (subject.components as Row[])
                      : [];
                    return (
                      <article className="recap-card" key={s(subject.subjectId)}>
                        <header>
                          <strong className="ellipsis">
                            {s(subject.subjectCode)} — {s(subject.subjectName)}
                          </strong>
                          <span className={subject.belowKktp ? 'chip chip-small chip-danger' : 'chip chip-small chip-ok'}>
                            {fmtScore(num(subject.finalScore))} · {s(subject.predicate) || '—'}
                          </span>
                        </header>
                        <small>
                          KKTP {fmtScore(num(subject.kktp))}
                          {subject.belowKktp ? ' · di bawah KKTP' : ' · mencapai KKTP'}
                          {subject.incomplete ? ' · belum lengkap' : ''}
                          {subject.remedialScore !== null && subject.remedialScore !== undefined
                            ? ` · remedial ${fmtScore(num(subject.remedialScore))}`
                            : ''}
                        </small>
                        {components.length > 0 && (
                          <ul className="my-components">
                            {components.map((component) => (
                              <li key={s(component.componentId)}>
                                <span className="ellipsis">
                                  {s(component.name)}
                                  {component.tpLabel ? ` — ${s(component.tpLabel)}` : ''}
                                </span>
                                <strong>{fmtScore(num(component.normalized))}</strong>
                              </li>
                            ))}
                          </ul>
                        )}
                        {subject.description ? <p>{s(subject.description)}</p> : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })
      )}
    </section>
  );
}
