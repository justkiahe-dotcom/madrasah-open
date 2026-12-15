import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiClientError,
  apiFetch,
  apiJson,
  downloadFile,
  type Unit,
  type User,
} from './api';

type Row = Record<string, unknown>;

const DAYS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const STATUS_LABELS: Record<string, string> = {
  present: 'Hadir',
  sick: 'Sakit',
  permission: 'Izin',
  absent: 'Alpa',
  late: 'Terlambat',
};
const STATUS_ORDER = ['present', 'late', 'sick', 'permission', 'absent'];
const EXCEPTION_LABELS: Record<string, string> = {
  libur: 'Libur',
  tukar_jam: 'Tukar Jam',
  guru_berhalangan: 'Guru Berhalangan',
  pengganti: 'Guru Pengganti',
};
const CATEGORY_LABELS: Record<string, string> = {
  pai: 'PAI',
  general: 'Umum',
  local: 'Muatan Lokal',
  program: 'Program Khusus',
};

function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function dayOfWeek(date: string): number {
  const day = new Date(`${date}T00:00:00`).getDay();
  return day === 0 ? 7 : day;
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

async function fetchAll(path: string): Promise<Row[]> {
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

/**
 * Rombel mengikuti semester terpilih global di header: api.ts menambahkan
 * semesterId ke GET /api/classes, jadi jadwal/absensi/jurnal menampilkan
 * rombel tahun ajaran semester itu tanpa pemilih semester kedua di sini.
 */
function useSelectors(unitId: string, level?: string) {
  const [classes, setClasses] = useState<Row[]>([]);
  const [teachers, setTeachers] = useState<Row[]>([]);
  const [subjects, setSubjects] = useState<Row[]>([]);
  useEffect(() => {
    let active = true;
    const classPath = unitId ? `/api/classes?unitId=${unitId}` : '/api/classes';
    const teacherPath = unitId ? `/api/teachers?unitId=${unitId}` : '/api/teachers';
    const subjectPath = level ? `/api/subjects?level=${level}` : '/api/subjects';
    Promise.all([
      fetchAll(classPath).catch(() => []),
      fetchAll(teacherPath).catch(() => []),
      fetchAll(subjectPath).catch(() => []),
    ]).then(([nextClasses, nextTeachers, nextSubjects]) => {
      if (!active) return;
      setClasses(nextClasses);
      setTeachers(nextTeachers);
      setSubjects(nextSubjects.filter((subject) => subject.isActive !== false));
    });
    return () => {
      active = false;
    };
  }, [unitId, level]);
  return { classes, teachers, subjects };
}

function PageHead({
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
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {actions && <div className="master-actions">{actions}</div>}
    </div>
  );
}

function Dialog({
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

/* ================= Jadwal pelajaran ================= */

export function SchedulePage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const canWrite = ['system_admin', 'madrasah_admin', 'vice_curriculum'].includes(user.role);
  const [unitId, setUnitId] = useState(initialUnitId ?? units[0]?.id ?? '');
  const unit = units.find((item) => item.id === unitId) ?? units[0];
  const { classes, teachers, subjects } = useSelectors(unit?.id ?? '', unit?.level);
  const [mode, setMode] = useState<'class' | 'teacher'>('class');
  const [classId, setClassId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [slots, setSlots] = useState<Row[]>([]);
  const [exceptions, setExceptions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mobileDay, setMobileDay] = useState(dayOfWeek(todayLocal()));
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [exceptionOpen, setExceptionOpen] = useState(false);

  useEffect(() => {
    if (!unitId && units[0]) setUnitId(units[0].id);
  }, [units, unitId]);
  useEffect(() => {
    if (classes.length > 0 && !classes.some((item) => item.id === classId)) {
      setClassId(String(classes[0].id));
    }
    if (teachers.length > 0 && !teachers.some((item) => item.id === teacherId)) {
      setTeacherId(String(teachers[0].id));
    }
  }, [classes, teachers, classId, teacherId]);

  const load = useCallback(async () => {
    if ((mode === 'class' && !classId) || (mode === 'teacher' && !teacherId)) {
      setSlots([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (mode === 'class') params.set('classId', classId);
      else params.set('teacherId', teacherId);
      const [schedule, exceptionResult] = await Promise.all([
        apiFetch<{ data: Row[] }>(`/api/schedule?${params}`),
        apiFetch<{ data: Row[] }>('/api/schedule/exceptions').catch(() => ({ data: [] })),
      ]);
      setSlots(schedule.data);
      setExceptions(
        exceptionResult.data.filter((item) => String(item.date) >= todayLocal()),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat jadwal.');
    } finally {
      setLoading(false);
    }
  }, [mode, classId, teacherId]);

  useEffect(() => {
    void load();
  }, [load]);

  const days = useMemo(() => {
    const used = new Set(slots.map((slot) => Number(slot.dayOfWeek)));
    const base = [1, 2, 3, 4, 5, 6];
    return used.has(7) ? [...base, 7] : base;
  }, [slots]);
  const periods = useMemo(() => {
    const map = new Map<number, string>();
    for (const slot of slots) {
      const period = Number(slot.period);
      const label = `${slot.startTime}–${slot.endTime}`;
      if (!map.has(period) || label < (map.get(period) ?? '')) map.set(period, label);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [slots]);

  async function removeSlot(slot: Row) {
    if (!window.confirm(`Hapus jadwal ${slot.subjectName} ${DAYS[Number(slot.dayOfWeek)]} ${slot.startTime}?`)) return;
    try {
      await apiFetch(`/api/schedule/${slot.id}`, { method: 'DELETE' });
      setNotice('Jadwal dihapus.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus jadwal.');
    }
  }

  async function removeException(item: Row) {
    if (!window.confirm('Hapus perubahan jadwal ini?')) return;
    try {
      await apiFetch(`/api/schedule/exceptions/${item.id}`, { method: 'DELETE' });
      setNotice('Perubahan jadwal dihapus.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus perubahan jadwal.');
    }
  }

  const slotCard = (slot: Row) => (
    <article
      key={String(slot.id)}
      className={`slot-card cat-${text(slot, 'subjectCategory')}`}
    >
      <div className="slot-card-top">
        <strong>{text(slot, 'subjectName')}</strong>
        <span className="slot-cat">{CATEGORY_LABELS[text(slot, 'subjectCategory')] ?? ''}</span>
      </div>
      <p>{mode === 'class' ? text(slot, 'teacherName') : `Rombel ${text(slot, 'className')}`}</p>
      <p className="slot-meta">
        {text(slot, 'startTime')}–{text(slot, 'endTime')}
        {slot.room ? ` · ${slot.room}` : ''}
      </p>
      {canWrite && (
        <div className="slot-actions">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(slot)}>
            Ubah
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void removeSlot(slot)}>
            Hapus
          </button>
        </div>
      )}
    </article>
  );

  return (
    <section className="master" aria-labelledby="jadwal">
      <PageHead
        title="Jadwal Pelajaran"
        description="Jadwal mingguan per rombel dan guru. Bentrok guru, rombel, dan ruang ditolak server dengan penjelasan."
        actions={
          canWrite ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setExceptionOpen(true)} disabled={slots.length === 0}>
                Perubahan Insidental
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setCopyOpen(true)} disabled={!classId}>
                Salin Jadwal
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Jadwal
              </button>
            </>
          ) : undefined
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="select-field">
          Unit
          <select value={unit?.id ?? ''} onChange={(event) => setUnitId(event.target.value)}>
            {units.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <div className="segmented" role="tablist" aria-label="Cara melihat jadwal">
          <button type="button" role="tab" aria-selected={mode === 'class'} className={mode === 'class' ? 'aktif' : ''} onClick={() => setMode('class')}>
            Per Rombel
          </button>
          <button type="button" role="tab" aria-selected={mode === 'teacher'} className={mode === 'teacher' ? 'aktif' : ''} onClick={() => setMode('teacher')}>
            Per Guru
          </button>
        </div>
        {mode === 'class' ? (
          <label className="select-field">
            Rombel
            <select value={classId} onChange={(event) => setClassId(event.target.value)}>
              {classes.map((item) => (
                <option key={String(item.id)} value={String(item.id)}>
                  {text(item, 'name')} · {text(item, 'unitName')}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="select-field">
            Guru
            <select value={teacherId} onChange={(event) => setTeacherId(event.target.value)}>
              {teachers.map((item) => (
                <option key={String(item.id)} value={String(item.id)}>{text(item, 'fullName')}</option>
              ))}
            </select>
          </label>
        )}
        <span className="master-total">{slots.length} slot</span>
      </div>

      {loading ? (
        <p className="panel-note">Memuat jadwal…</p>
      ) : slots.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada jadwal</h3>
          <p>
            {classes.length === 0
              ? 'Buat rombel dulu di Data Master, lalu susun jadwalnya di sini.'
              : 'Susun jadwal pertama: pilih rombel, mata pelajaran, guru, hari, dan jam. Bentrok akan ditolak otomatis.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Jadwal
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setCopyOpen(true)} disabled={!classId}>
                Salin dari Rombel Lain
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="schedule-grid-wrap">
            <table className="schedule-grid">
              <thead>
                <tr>
                  <th>Jam</th>
                  {days.map((day) => (
                    <th key={day} className={day === dayOfWeek(todayLocal()) ? 'today' : ''}>
                      {DAYS[day]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.map(([period, label]) => (
                  <tr key={period}>
                    <th>
                      <span>Ke-{period}</span>
                      <small>{label}</small>
                    </th>
                    {days.map((day) => (
                      <td key={day}>
                        {slots
                          .filter((slot) => Number(slot.dayOfWeek) === day && Number(slot.period) === period)
                          .map(slotCard)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="schedule-mobile">
            <div className="day-tabs" role="tablist" aria-label="Pilih hari">
              {days.map((day) => (
                <button
                  key={day}
                  type="button"
                  role="tab"
                  aria-selected={mobileDay === day}
                  className={mobileDay === day ? 'aktif' : ''}
                  onClick={() => setMobileDay(day)}
                >
                  {DAYS[day].slice(0, 3)}
                </button>
              ))}
            </div>
            <div className="slot-list">
              {slots.filter((slot) => Number(slot.dayOfWeek) === mobileDay).length === 0 ? (
                <p className="panel-note">Tidak ada pelajaran hari {DAYS[mobileDay]}.</p>
              ) : (
                slots
                  .filter((slot) => Number(slot.dayOfWeek) === mobileDay)
                  .map(slotCard)
              )}
            </div>
          </div>
        </>
      )}

      <section className="panel">
        <header>
          <h2>Perubahan jadwal mendatang</h2>
          <span className="demo-chip">{exceptions.length} perubahan</span>
        </header>
        {exceptions.length === 0 ? (
          <p className="panel-note">
            Belum ada libur, tukar jam, guru berhalangan, atau guru pengganti yang tercatat.
          </p>
        ) : (
          <ul className="exception-list">
            {exceptions.map((item) => (
              <li key={String(item.id)}>
                <div>
                  <strong>{EXCEPTION_LABELS[text(item, 'kind')] ?? text(item, 'kind')}</strong>
                  <span>
                    {text(item, 'date')} · {text(item, 'subjectName')} rombel {text(item, 'className')} · {text(item, 'startTime')}–{text(item, 'endTime')}
                    {item.substituteTeacherName ? ` · pengganti ${item.substituteTeacherName}` : ''}
                    {item.note ? ` · ${item.note}` : ''}
                  </span>
                </div>
                {canWrite && (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => void removeException(item)}>
                    Hapus
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {(creating || editing) && (
        <SlotDialog
          slot={editing}
          classes={classes}
          teachers={teachers}
          subjects={subjects}
          defaultClassId={classId}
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
      {copyOpen && (
        <CopyScheduleDialog
          classes={classes}
          defaultFromClassId={classId}
          onClose={() => setCopyOpen(false)}
          onDone={async (message) => {
            setCopyOpen(false);
            setNotice(message);
            await load();
          }}
        />
      )}
      {exceptionOpen && (
        <ExceptionDialog
          slots={slots}
          teachers={teachers}
          onClose={() => setExceptionOpen(false)}
          onSaved={async () => {
            setExceptionOpen(false);
            setNotice('Perubahan jadwal tercatat dan terlihat pada jadwal tanggal terkait.');
            await load();
          }}
        />
      )}
    </section>
  );
}

function SlotDialog({
  slot,
  classes,
  teachers,
  subjects,
  defaultClassId,
  onClose,
  onSaved,
}: {
  slot: Row | null;
  classes: Row[];
  teachers: Row[];
  subjects: Row[];
  defaultClassId: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [form, setForm] = useState({
    classId: String(slot?.classId ?? defaultClassId ?? classes[0]?.id ?? ''),
    subjectId: String(slot?.subjectId ?? subjects[0]?.id ?? ''),
    teacherId: String(slot?.teacherId ?? teachers[0]?.id ?? ''),
    dayOfWeek: String(slot?.dayOfWeek ?? dayOfWeek(todayLocal())),
    period: String(slot?.period ?? 1),
    startTime: String(slot?.startTime ?? '07:00'),
    endTime: String(slot?.endTime ?? '07:40'),
    room: String(slot?.room ?? ''),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = {
        ...form,
        dayOfWeek: Number(form.dayOfWeek),
        period: Number(form.period),
        room: form.room.trim() || null,
      };
      if (slot) await apiJson(`/api/schedule/${slot.id}`, 'PUT', body);
      else await apiJson('/api/schedule', 'POST', body);
      await onSaved(slot ? 'Jadwal diperbarui.' : 'Jadwal dibuat. Penugasan mengajar guru ikut tersinkron.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={slot ? 'Ubah Jadwal' : 'Buat Jadwal'} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          Rombel
          <select required value={form.classId} onChange={(e) => set('classId', e.target.value)}>
            {classes.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'name')} · {text(item, 'unitName')}</option>
            ))}
          </select>
        </label>
        <label>
          Mata pelajaran
          <select required value={form.subjectId} onChange={(e) => set('subjectId', e.target.value)}>
            {subjects.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'name')}</option>
            ))}
          </select>
        </label>
        <label>
          Guru
          <select required value={form.teacherId} onChange={(e) => set('teacherId', e.target.value)}>
            {teachers.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'fullName')}</option>
            ))}
          </select>
        </label>
        <label>
          Hari
          <select value={form.dayOfWeek} onChange={(e) => set('dayOfWeek', e.target.value)}>
            {DAYS.slice(1).map((day, index) => (
              <option key={day} value={index + 1}>{day}</option>
            ))}
          </select>
        </label>
        <label>
          Jam ke-
          <input required type="number" min={1} max={20} value={form.period} onChange={(e) => set('period', e.target.value)} />
        </label>
        <label>
          Ruang
          <input value={form.room} onChange={(e) => set('room', e.target.value)} placeholder="Ruang 7A" />
        </label>
        <label>
          Jam mulai
          <input required type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
        </label>
        <label>
          Jam selesai
          <input required type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Jadwal'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function CopyScheduleDialog({
  classes,
  defaultFromClassId,
  onClose,
  onDone,
}: {
  classes: Row[];
  defaultFromClassId: string;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const [fromClassId, setFromClassId] = useState(defaultFromClassId || String(classes[0]?.id ?? ''));
  const [toClassId, setToClassId] = useState(
    String(classes.find((item) => item.id !== defaultFromClassId)?.id ?? ''),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await apiJson<{ copied: number; skipped: string[] }>(
        '/api/schedule/copy',
        'POST',
        { fromClassId, toClassId },
      );
      await onDone(
        `Jadwal tersalin ${result.copied} slot${result.skipped.length ? `, ${result.skipped.length} dilewati karena bentrok: ${result.skipped.join(' | ')}` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyalin jadwal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Salin Jadwal Antar-Rombel" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Dari rombel
          <select required value={fromClassId} onChange={(e) => setFromClassId(e.target.value)}>
            {classes.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'name')} · {text(item, 'unitName')}</option>
            ))}
          </select>
        </label>
        <label className="wide">
          Ke rombel
          <select required value={toClassId} onChange={(e) => setToClassId(e.target.value)}>
            {classes.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'name')} · {text(item, 'unitName')}</option>
            ))}
          </select>
        </label>
        <p className="panel-note wide">
          Slot yang bentrok guru/rombel/ruang dilewati dan dilaporkan, tidak dipaksakan.
        </p>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !toClassId}>
            {busy ? 'Menyalin…' : 'Salin Jadwal'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function ExceptionDialog({
  slots,
  teachers,
  onClose,
  onSaved,
}: {
  slots: Row[];
  teachers: Row[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    scheduleSlotId: String(slots[0]?.id ?? ''),
    date: todayLocal(),
    kind: 'pengganti',
    substituteTeacherId: String(teachers[0]?.id ?? ''),
    newStartTime: '',
    newEndTime: '',
    note: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson('/api/schedule/exceptions', 'POST', {
        scheduleSlotId: form.scheduleSlotId,
        date: form.date,
        kind: form.kind,
        substituteTeacherId: form.kind === 'pengganti' ? form.substituteTeacherId : null,
        newStartTime: form.kind === 'tukar_jam' && form.newStartTime ? form.newStartTime : null,
        newEndTime: form.kind === 'tukar_jam' && form.newEndTime ? form.newEndTime : null,
        note: form.note.trim() || null,
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan jadwal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Perubahan Jadwal Insidental" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Jadwal yang berubah
          <select required value={form.scheduleSlotId} onChange={(e) => set('scheduleSlotId', e.target.value)}>
            {slots.map((slot) => (
              <option key={String(slot.id)} value={String(slot.id)}>
                {DAYS[Number(slot.dayOfWeek)]} {text(slot, 'startTime')} · {text(slot, 'subjectName')} · rombel {text(slot, 'className')} · {text(slot, 'teacherName')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tanggal
          <input required type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
        </label>
        <label>
          Jenis perubahan
          <select value={form.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(EXCEPTION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        {form.kind === 'pengganti' && (
          <label className="wide">
            Guru pengganti
            <select required value={form.substituteTeacherId} onChange={(e) => set('substituteTeacherId', e.target.value)}>
              {teachers.map((item) => (
                <option key={String(item.id)} value={String(item.id)}>{text(item, 'fullName')}</option>
              ))}
            </select>
          </label>
        )}
        {form.kind === 'tukar_jam' && (
          <>
            <label>
              Jam mulai baru
              <input type="time" value={form.newStartTime} onChange={(e) => set('newStartTime', e.target.value)} />
            </label>
            <label>
              Jam selesai baru
              <input type="time" value={form.newEndTime} onChange={(e) => set('newEndTime', e.target.value)} />
            </label>
          </>
        )}
        <label className="wide">
          Catatan
          <input value={form.note} onChange={(e) => set('note', e.target.value)} placeholder="Alasan perubahan" />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Absensi ================= */

const QUEUE_KEY = 'lms-madrasah-antrean-absensi';

interface QueuedAttendance {
  queuedAt: string;
  payload: Record<string, unknown>;
}

function readQueue(): QueuedAttendance[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function AttendancePage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  if (user.role === 'guardian' || user.role === 'student') {
    return <MyAttendance user={user} />;
  }
  return <AttendanceManager user={user} units={units} initialUnitId={initialUnitId} />;
}

function AttendanceManager({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const [unitId, setUnitId] = useState(initialUnitId ?? units[0]?.id ?? '');
  const unit = units.find((item) => item.id === unitId) ?? units[0];
  const { classes } = useSelectors(unit?.id ?? '', unit?.level);
  const [classId, setClassId] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [mode, setMode] = useState<'daily' | 'subject'>('daily');
  const [slots, setSlots] = useState<Row[]>([]);
  const [slotId, setSlotId] = useState('');
  const [roster, setRoster] = useState<Row[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<Row[]>([]);
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [queue, setQueue] = useState<QueuedAttendance[]>(() => readQueue());
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaves, setLeaves] = useState<Row[]>([]);
  const flushing = useRef(false);

  const canWrite = ['system_admin', 'madrasah_admin', 'teacher'].includes(user.role);
  const canExport = ['system_admin', 'madrasah_admin', 'principal', 'vice_curriculum', 'teacher'].includes(user.role);

  useEffect(() => {
    if (!unitId && units[0]) setUnitId(units[0].id);
  }, [units, unitId]);
  useEffect(() => {
    if (classes.length > 0 && !classes.some((item) => item.id === classId)) {
      setClassId(String(classes[0].id));
    }
  }, [classes, classId]);

  const loadSlots = useCallback(async () => {
    if (!classId) return;
    try {
      const result = await apiFetch<{ data: Row[] }>(
        `/api/schedule/today?date=${date}&classId=${classId}`,
      );
      setSlots(result.data);
      if (result.data.length > 0 && !result.data.some((slot) => slot.id === slotId)) {
        setSlotId(String(result.data[0].id));
      }
    } catch {
      setSlots([]);
    }
  }, [classId, date, slotId]);

  const loadRoster = useCallback(async () => {
    if (!classId || (mode === 'subject' && !slotId)) {
      setRoster([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ classId, date });
      if (mode === 'subject') params.set('slotId', slotId);
      const result = await apiFetch<{ data: Row[] }>(`/api/attendance/roster?${params}`);
      setRoster(result.data);
      setStatuses(
        Object.fromEntries(
          result.data
            .filter((row) => row.status)
            .map((row) => [String(row.studentId), String(row.status)]),
        ),
      );
      setNotes(
        Object.fromEntries(
          result.data.filter((row) => row.note).map((row) => [String(row.studentId), String(row.note)]),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar siswa.');
    } finally {
      setLoading(false);
    }
  }, [classId, date, mode, slotId]);

  const loadSummaryAndLeaves = useCallback(async () => {
    if (!classId) return;
    try {
      const [summaryResult, leaveResult] = await Promise.all([
        apiFetch<{ data: Row[] }>(`/api/attendance/summary?classId=${classId}&month=${month}`),
        apiFetch<{ data: Row[] }>('/api/leave-requests').catch(() => ({ data: [] })),
      ]);
      setSummary(summaryResult.data);
      setLeaves(leaveResult.data);
    } catch {
      setSummary([]);
    }
  }, [classId, month]);

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);
  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);
  useEffect(() => {
    void loadSummaryAndLeaves();
  }, [loadSummaryAndLeaves]);

  const flushQueue = useCallback(async () => {
    if (flushing.current) return;
    const pending = readQueue();
    if (pending.length === 0) return;
    flushing.current = true;
    const remaining: QueuedAttendance[] = [];
    let sent = 0;
    for (const item of pending) {
      try {
        await apiJson('/api/attendance/bulk', 'POST', item.payload);
        sent += 1;
      } catch (err) {
        // Gagal jaringan: simpan lagi. Ditolak server: tampilkan dan buang
        // agar antrean tidak macet selamanya.
        if (err instanceof ApiClientError) {
          setError(`Antrean absensi ditolak server: ${err.message}`);
        } else {
          remaining.push(item);
        }
      }
    }
    localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
    setQueue(remaining);
    flushing.current = false;
    if (sent > 0) {
      setNotice(`${sent} antrean absensi terkirim ke server.`);
      await loadRoster();
      await loadSummaryAndLeaves();
    }
  }, [loadRoster, loadSummaryAndLeaves]);

  useEffect(() => {
    void flushQueue();
    const onOnline = () => void flushQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushQueue]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const status of STATUS_ORDER) {
      result[status] = Object.values(statuses).filter((value) => value === status).length;
    }
    return result;
  }, [statuses]);

  async function save() {
    const records = roster
      .filter((row) => statuses[String(row.studentId)])
      .map((row) => ({
        studentId: String(row.studentId),
        status: statuses[String(row.studentId)],
        note: notes[String(row.studentId)]?.trim() || null,
      }));
    if (records.length === 0) {
      setError('Pilih status minimal satu siswa, atau ketuk Semua Hadir.');
      return;
    }
    const payload: Record<string, unknown> = {
      classId,
      date,
      slotId: mode === 'subject' ? slotId : null,
      records,
    };
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiJson('/api/attendance/bulk', 'POST', payload);
      setNotice(`Absensi tersimpan di server (${records.length} siswa).`);
      await loadRoster();
      await loadSummaryAndLeaves();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        const next = [...readQueue(), { queuedAt: new Date().toISOString(), payload }];
        localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
        setQueue(next);
        setNotice(
          'Jaringan terputus. Absensi masuk antrean di perangkat ini dan akan dikirim otomatis saat tersambung — belum tersimpan di server.',
        );
      }
    } finally {
      setSaving(false);
    }
  }

  async function decideLeave(item: Row, status: 'approved' | 'rejected') {
    try {
      await apiJson(`/api/leave-requests/${item.id}/decide`, 'POST', { status });
      setNotice(status === 'approved' ? 'Izin disetujui.' : 'Izin ditolak.');
      await loadSummaryAndLeaves();
      await loadRoster();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memutuskan izin.');
    }
  }

  return (
    <section className="master" aria-labelledby="absensi">
      <PageHead
        title="Absensi"
        description="Satu layar per rombel. Ketuk Semua Hadir, ubah yang tidak hadir, lalu simpan. Bila jaringan putus, absensi mengantre di perangkat dan terkirim otomatis."
        actions={
          <>
            {canWrite && (
              <button type="button" className="btn btn-ghost" onClick={() => setLeaveOpen(true)} disabled={roster.length === 0}>
                Catat Izin/Sakit
              </button>
            )}
            {canExport && classId && (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/attendance/export?classId=${classId}&month=${month}&format=xlsx`).catch((err) => setError(err.message))}>
                  Ekspor Excel
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/attendance/export?classId=${classId}&month=${month}&format=csv`).catch((err) => setError(err.message))}>
                  Ekspor CSV
                </button>
              </>
            )}
          </>
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {queue.length > 0 && (
        <p className="alert alert-warn" role="status">
          {queue.length} absensi menunggu terkirim dari perangkat ini. Jangan hapus data
          peramban sebelum terkirim.
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void flushQueue()}>
            Kirim Sekarang
          </button>
        </p>
      )}

      <div className="master-filters">
        <label className="select-field">
          Unit
          <select value={unit?.id ?? ''} onChange={(e) => setUnitId(e.target.value)}>
            {units.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          Rombel
          <select value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((item) => (
              <option key={String(item.id)} value={String(item.id)}>{text(item, 'name')} · {text(item, 'unitName')}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          Tanggal
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="segmented" role="tablist" aria-label="Jenis absensi">
          <button type="button" role="tab" aria-selected={mode === 'daily'} className={mode === 'daily' ? 'aktif' : ''} onClick={() => setMode('daily')}>
            Harian
          </button>
          <button type="button" role="tab" aria-selected={mode === 'subject'} className={mode === 'subject' ? 'aktif' : ''} onClick={() => setMode('subject')}>
            Per Mapel
          </button>
        </div>
        {mode === 'subject' && (
          <label className="select-field">
            Jadwal {DAYS[dayOfWeek(date)]}
            <select value={slotId} onChange={(e) => setSlotId(e.target.value)}>
              {slots.length === 0 && <option value="">Tidak ada jadwal hari ini</option>}
              {slots.map((slot) => (
                <option key={String(slot.id)} value={String(slot.id)}>
                  {text(slot, 'effectiveStartTime')} · {text(slot, 'subjectName')} · {text(slot, 'effectiveTeacherName')}
                  {slot.isHoliday ? ' · LIBUR' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <section className="panel">
        <header>
          <h2>
            {mode === 'daily' ? 'Absensi harian' : 'Absensi per mapel'} · {DAYS[dayOfWeek(date)]}, {date}
          </h2>
          <span className="demo-chip">
            {Object.keys(statuses).length}/{roster.length} terisi
          </span>
        </header>
        <div className="attendance-counts">
          {STATUS_ORDER.map((status) => (
            <span key={status} className={`count-chip st-${status}`}>
              {STATUS_LABELS[status]} <b>{counts[status]}</b>
            </span>
          ))}
          {canWrite && roster.length > 0 && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() =>
                setStatuses(Object.fromEntries(roster.map((row) => [String(row.studentId), 'present'])))
              }
            >
              Semua Hadir
            </button>
          )}
        </div>

        {loading ? (
          <p className="panel-note">Memuat daftar siswa…</p>
        ) : roster.length === 0 ? (
          <div className="empty-state">
            <h3>Belum ada siswa di rombel ini</h3>
            <p>Isi siswa lewat Data Master atau impor Excel, lalu absensi tinggal memakai data yang sama.</p>
          </div>
        ) : (
          <ul className="roster-list">
            {roster.map((row) => {
              const studentId = String(row.studentId);
              const status = statuses[studentId];
              return (
                <li key={studentId} className="roster-row">
                  <div className="roster-name">
                    <strong>{text(row, 'fullName')}</strong>
                    <small>
                      {text(row, 'nisn') !== '—' ? `NISN ${text(row, 'nisn')}` : text(row, 'nis')}
                      {row.fromLeave ? ' · dari izin disetujui' : ''}
                    </small>
                  </div>
                  <div className="status-buttons" role="group" aria-label={`Status ${text(row, 'fullName')}`}>
                    {STATUS_ORDER.map((item) => (
                      <button
                        key={item}
                        type="button"
                        disabled={!canWrite}
                        aria-pressed={status === item}
                        className={status === item ? `status-btn st-${item} aktif` : `status-btn st-${item}`}
                        onClick={() => setStatuses((prev) => ({ ...prev, [studentId]: item }))}
                      >
                        {STATUS_LABELS[item]}
                      </button>
                    ))}
                  </div>
                  {status && status !== 'present' && canWrite && (
                    <input
                      className="roster-note"
                      placeholder="Catatan (opsional)"
                      value={notes[studentId] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [studentId]: e.target.value }))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {canWrite && roster.length > 0 && (
          <div className="save-bar">
            <span>{Object.keys(statuses).length} dari {roster.length} siswa terisi</span>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
              {saving ? 'Menyimpan…' : 'Simpan Absensi'}
            </button>
          </div>
        )}
        {!canWrite && <p className="panel-note">Peran Anda hanya bisa melihat absensi ini.</p>}
      </section>

      <section className="panel">
        <header>
          <h2>Pengajuan izin/sakit</h2>
          <span className="demo-chip">{leaves.filter((item) => item.status === 'pending').length} menunggu</span>
        </header>
        {leaves.length === 0 ? (
          <p className="panel-note">Belum ada pengajuan izin atau sakit.</p>
        ) : (
          <ul className="exception-list">
            {leaves.slice(0, 20).map((item) => (
              <li key={String(item.id)}>
                <div>
                  <strong>{text(item, 'studentName')}</strong>
                  <span>
                    {item.kind === 'sick' ? 'Sakit' : 'Izin'} · {text(item, 'startsOn')} s.d. {text(item, 'endsOn')} · {text(item, 'reason')} ·{' '}
                    {item.status === 'pending' ? 'menunggu persetujuan' : item.status === 'approved' ? 'disetujui' : 'ditolak'}
                  </span>
                </div>
                {item.status === 'pending' && canWrite && (
                  <span className="slot-actions">
                    <button type="button" className="btn btn-primary btn-small" onClick={() => void decideLeave(item, 'approved')}>
                      Setujui
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => void decideLeave(item, 'rejected')}>
                      Tolak
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <header>
          <h2>Rekap bulan ini per siswa</h2>
          <label className="month-field">
            Bulan
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
        </header>
        {summary.length === 0 ? (
          <p className="panel-note">Belum ada absensi harian tercatat pada bulan ini.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nama Siswa</th><th>Hadir</th><th>Sakit</th><th>Izin</th>
                  <th>Alpa</th><th>Terlambat</th><th>Total Tercatat</th>
                </tr>
              </thead>
              <tbody>
                {summary.map((row) => (
                  <tr key={String(row.studentId)}>
                    <td data-label="Nama Siswa">{text(row, 'fullName')}</td>
                    <td data-label="Hadir">{text(row, 'present')}</td>
                    <td data-label="Sakit">{text(row, 'sick')}</td>
                    <td data-label="Izin">{text(row, 'permission')}</td>
                    <td data-label="Alpa">{text(row, 'absent')}</td>
                    <td data-label="Terlambat">{text(row, 'late')}</td>
                    <td data-label="Total Tercatat">{text(row, 'total')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {leaveOpen && (
        <LeaveDialog
          roster={roster}
          onClose={() => setLeaveOpen(false)}
          onSaved={async () => {
            setLeaveOpen(false);
            setNotice('Izin/sakit tercatat.');
            await loadSummaryAndLeaves();
            await loadRoster();
          }}
        />
      )}
    </section>
  );
}

function LeaveDialog({
  roster,
  onClose,
  onSaved,
  children,
}: {
  roster?: Row[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  children?: Row[];
}) {
  const options = roster ?? children ?? [];
  const [form, setForm] = useState({
    studentId: String(options[0]?.studentId ?? options[0]?.id ?? ''),
    kind: 'permission',
    startsOn: todayLocal(),
    endsOn: todayLocal(),
    reason: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson('/api/leave-requests', 'POST', form);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat izin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Catat Izin / Sakit" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Siswa
          <select required value={form.studentId} onChange={(e) => set('studentId', e.target.value)}>
            {options.map((row) => (
              <option key={String(row.studentId ?? row.id)} value={String(row.studentId ?? row.id)}>
                {text(row, 'fullName')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Jenis
          <select value={form.kind} onChange={(e) => set('kind', e.target.value)}>
            <option value="permission">Izin</option>
            <option value="sick">Sakit</option>
          </select>
        </label>
        <label>
          Tanggal mulai
          <input required type="date" value={form.startsOn} onChange={(e) => set('startsOn', e.target.value)} />
        </label>
        <label>
          Tanggal selesai
          <input required type="date" value={form.endsOn} onChange={(e) => set('endsOn', e.target.value)} />
        </label>
        <label className="wide">
          Keterangan
          <input required value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="Alasan izin/sakit" />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function MyAttendance({ user }: { user: User }) {
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [children, setChildren] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [leaveOpen, setLeaveOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ children: Row[] }>(`/api/attendance/my?month=${month}`);
      setChildren(result.children);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat kehadiran.');
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="master" aria-labelledby="kehadiran-anak">
      <PageHead
        title={user.role === 'guardian' ? 'Kehadiran Anak' : 'Kehadiran Saya'}
        description="Rekap absensi harian bulan ini. Notifikasi WhatsApp belum aktif — data kehadirannya sudah tercatat di sini."
        actions={
          <>
            <label className="month-field">
              Bulan
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" onClick={() => setLeaveOpen(true)} disabled={children.length === 0}>
              Ajukan Izin/Sakit
            </button>
          </>
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {children.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada data siswa terhubung</h3>
          <p>Hubungi admin madrasah agar akun Anda dihubungkan ke data siswa.</p>
        </section>
      ) : (
        children.map((child) => {
          const summary = (child.summary ?? {}) as Row;
          const records = (child.records ?? []) as Row[];
          return (
            <section className="panel" key={String(child.studentId)}>
              <header>
                <h2>{text(child, 'fullName')}</h2>
                <span className="demo-chip">{text(child, 'unitName')} · rombel {text(child, 'className')}</span>
              </header>
              <div className="attendance-counts">
                {STATUS_ORDER.map((status) => (
                  <span key={status} className={`count-chip st-${status}`}>
                    {STATUS_LABELS[status]} <b>{String(summary[status] ?? 0)}</b>
                  </span>
                ))}
              </div>
              {records.length === 0 ? (
                <p className="panel-note">Belum ada absensi tercatat bulan ini.</p>
              ) : (
                <ul className="exception-list">
                  {records.map((record) => (
                    <li key={String(record.date)}>
                      <div>
                        <strong>{DAYS[dayOfWeek(String(record.date))]}, {text(record, 'date')}</strong>
                        <span>{record.note ? String(record.note) : 'Absensi harian'}</span>
                      </div>
                      <span className={`count-chip st-${text(record, 'status')}`}>
                        {STATUS_LABELS[text(record, 'status')] ?? text(record, 'status')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
      {leaveOpen && (
        <LeaveDialog
          children={children}
          onClose={() => setLeaveOpen(false)}
          onSaved={async () => {
            setLeaveOpen(false);
            setNotice('Pengajuan izin terkirim dan menunggu persetujuan wali kelas/admin.');
            await load();
          }}
        />
      )}
    </section>
  );
}

/* ================= Jurnal mengajar ================= */

export function JournalPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const canUse = ['teacher', 'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum'].includes(user.role);
  const [date, setDate] = useState(todayLocal());
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const [today, setToday] = useState<Row[]>([]);
  const [todaySummary, setTodaySummary] = useState({ filled: 0, total: 0 });
  const [history, setHistory] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{ slot: Row; journal: Row | null } | null>(null);

  const load = useCallback(async () => {
    if (!canUse) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const summaryParams = new URLSearchParams({ month });
      if (unitId) summaryParams.set('unitId', unitId);
      const [todayResult, historyResult, summaryResult] = await Promise.all([
        apiFetch<{ data: Row[]; summary: { filled: number; total: number } }>(
          `/api/journals/today?date=${date}`,
        ),
        apiFetch<{ data: Row[] }>(`/api/journals?month=${month}&pageSize=100`),
        apiFetch<{ data: Row[] }>(`/api/journals/summary?${summaryParams}`),
      ]);
      setToday(todayResult.data);
      setTodaySummary(todayResult.summary);
      setHistory(historyResult.data);
      setSummary(summaryResult.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat jurnal.');
    } finally {
      setLoading(false);
    }
  }, [canUse, date, month, unitId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canUse) {
    return (
      <section className="master">
        <PageHead title="Jurnal Mengajar" description="Jurnal diisi guru dari jadwal hari itu dan dibaca kepala/waka kurikulum untuk supervisi." />
        <section className="empty-state">
          <h3>Peran Anda tidak memakai jurnal mengajar</h3>
          <p>Jurnal adalah catatan guru pengampu. Orang tua dan siswa melihat kehadiran di menu Absensi.</p>
        </section>
      </section>
    );
  }

  const isTeacher = user.role === 'teacher';

  return (
    <section className="master" aria-labelledby="jurnal">
      <PageHead
        title="Jurnal Mengajar"
        description={
          isTeacher
            ? 'Kartu di bawah adalah jadwal Anda pada tanggal terpilih. Isi materi dan kegiatan, jumlah hadir terisi dari absensi bila sudah dicatat.'
            : 'Supervisi jurnal guru: keterisian hari ini, riwayat, dan rekap per guru. Anda hanya membaca.'
        }
        actions={
          <>
            <label className="month-field">
              Tanggal
              <input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void downloadFile(`/api/journals/export?month=${month}&format=xlsx`).catch((err) => setError(err.message))}
            >
              Ekspor Excel
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void downloadFile(`/api/journals/export?month=${month}&format=csv`).catch((err) => setError(err.message))}
            >
              Ekspor CSV
            </button>
          </>
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <section className="panel">
        <header>
          <h2>{isTeacher ? 'Jadwal mengajar saya' : 'Jadwal mengajar'} · {DAYS[dayOfWeek(date)]}, {date}</h2>
          <span className="demo-chip">jurnal {todaySummary.filled}/{todaySummary.total} terisi</span>
        </header>
        {loading ? (
          <p className="panel-note">Memuat jadwal…</p>
        ) : today.length === 0 ? (
          <div className="empty-state">
            <h3>Tidak ada jadwal pada tanggal ini</h3>
            <p>
              {isTeacher
                ? 'Bila seharusnya ada, jadwalnya belum disusun admin/waka kurikulum di menu Jadwal.'
                : 'Belum ada slot jadwal pada hari ini untuk cakupan Anda.'}
            </p>
          </div>
        ) : (
          <div className="journal-grid">
            {today.map((item) => {
              const slot = item.slot as Row;
              const journal = item.journal as Row | null;
              return (
                <article key={String(slot.id)} className={`journal-card ${journal ? 'filled' : ''}`}>
                  <div className="slot-card-top">
                    <strong>{text(slot, 'subjectName')}</strong>
                    <span className={journal ? 'count-chip st-present' : 'count-chip st-absent'}>
                      {slot.isHoliday ? 'Libur' : journal ? 'Terisi' : 'Belum terisi'}
                    </span>
                  </div>
                  <p>
                    Rombel {text(slot, 'className')} · {text(slot, 'effectiveStartTime')}–{text(slot, 'effectiveEndTime')}
                    {slot.room ? ` · ${slot.room}` : ''}
                  </p>
                  <p className="slot-meta">
                    Guru: {text(slot, 'effectiveTeacherName')}
                    {slot.teacherAbsent ? ' · guru berhalangan' : ''}
                  </p>
                  {journal && (
                    <div className="journal-preview">
                      <p><b>Materi:</b> {text(journal, 'material')}</p>
                      {journal.activity ? <p><b>Kegiatan:</b> {String(journal.activity)}</p> : null}
                      {journal.presentCount !== null && journal.presentCount !== undefined ? (
                        <p>Hadir {String(journal.presentCount)} dari {String(journal.totalCount)} siswa</p>
                      ) : null}
                    </div>
                  )}
                  {isTeacher && !slot.isHoliday && (
                    <button
                      type="button"
                      className={journal ? 'btn btn-ghost btn-small' : 'btn btn-primary btn-small'}
                      onClick={() => setEditing({ slot, journal })}
                    >
                      {journal ? 'Ubah Jurnal' : 'Isi Jurnal'}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel">
        <header>
          <h2>Rekap keterisian per guru</h2>
          <span className="master-filters inline-filters">
            {!isTeacher && units.length > 1 && (
              <label className="month-field">
                Unit
                <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                  <option value="">Semua unit</option>
                  {units.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="month-field">
              Bulan
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          </span>
        </header>
        {summary.length === 0 ? (
          <p className="panel-note">Belum ada jadwal guru pada bulan ini.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Guru</th><th>Jurnal Terisi</th><th>Kewajiban Jadwal</th><th>Keterisian</th></tr>
              </thead>
              <tbody>
                {summary.map((row) => (
                  <tr key={String(row.teacherId)}>
                    <td data-label="Guru">{text(row, 'teacherName')}</td>
                    <td data-label="Jurnal Terisi">{text(row, 'filled')}</td>
                    <td data-label="Kewajiban Jadwal">{text(row, 'expected')}</td>
                    <td data-label="Keterisian">
                      {row.percent === null || row.percent === undefined ? '—' : `${row.percent}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="panel-note">
          Kewajiban dihitung dari kemunculan hari jadwal dalam bulan ini; libur insidental
          belum dikurangkan.
        </p>
      </section>

      <section className="panel">
        <header>
          <h2>Riwayat jurnal bulan ini</h2>
          <span className="demo-chip">{history.length} jurnal</span>
        </header>
        {history.length === 0 ? (
          <p className="panel-note">Belum ada jurnal terisi pada bulan ini.</p>
        ) : (
          <ul className="exception-list">
            {history.map((journal) => (
              <li key={String(journal.id)}>
                <div>
                  <strong>{text(journal, 'subjectName')} · rombel {text(journal, 'className')}</strong>
                  <span>
                    {text(journal, 'date')} · {text(journal, 'teacherName')} · Materi: {text(journal, 'material')}
                    {journal.obstacle ? ` · Kendala: ${journal.obstacle}` : ''}
                    {journal.followUp ? ` · Tindak lanjut: ${journal.followUp}` : ''}
                  </span>
                </div>
                {isTeacher && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() =>
                      setEditing({
                        slot: {
                          id: journal.scheduleSlotId,
                          subjectName: journal.subjectName,
                          className: journal.className,
                          effectiveStartTime: journal.startTime,
                          effectiveEndTime: journal.endTime,
                        },
                        journal,
                      })
                    }
                  >
                    Ubah
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <JournalDialog
          slot={editing.slot}
          journal={editing.journal}
          date={editing.journal ? String(editing.journal.date) : date}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            setNotice('Jurnal tersimpan.');
            await load();
          }}
        />
      )}
    </section>
  );
}

function JournalDialog({
  slot,
  journal,
  date,
  onClose,
  onSaved,
}: {
  slot: Row;
  journal: Row | null;
  date: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    material: String(journal?.material ?? ''),
    activity: String(journal?.activity ?? ''),
    obstacle: String(journal?.obstacle ?? ''),
    followUp: String(journal?.followUp ?? ''),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (journal) {
        await apiJson(`/api/journals/${journal.id}`, 'PUT', form);
      } else {
        await apiJson('/api/journals', 'POST', {
          scheduleSlotId: slot.id,
          date,
          ...form,
        });
      }
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jurnal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`${journal ? 'Ubah' : 'Isi'} Jurnal · ${text(slot, 'subjectName')}`}
      onClose={onClose}
    >
      <form className="dialog-form" onSubmit={submit}>
        <p className="panel-note wide">
          Rombel {text(slot, 'className')} · {DAYS[dayOfWeek(date)]}, {date} ·{' '}
          {text(slot, 'effectiveStartTime')}–{text(slot, 'effectiveEndTime')}. Jumlah hadir
          terisi otomatis dari absensi bila sudah dicatat.
        </p>
        <label className="wide">
          Materi yang diajarkan
          <textarea
            required
            rows={3}
            value={form.material}
            onChange={(e) => set('material', e.target.value)}
            placeholder="Mis. Hukum bacaan nun sukun dan tanwin"
          />
        </label>
        <label className="wide">
          Kegiatan pembelajaran
          <textarea
            rows={3}
            value={form.activity}
            onChange={(e) => set('activity', e.target.value)}
            placeholder="Metode, latihan, diskusi, penilaian…"
          />
        </label>
        <label>
          Kendala
          <textarea rows={2} value={form.obstacle} onChange={(e) => set('obstacle', e.target.value)} />
        </label>
        <label>
          Tindak lanjut
          <textarea rows={2} value={form.followUp} onChange={(e) => set('followUp', e.target.value)} />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Jurnal'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
