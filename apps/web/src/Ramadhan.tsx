import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiClientError,
  apiFetch,
  apiJson,
  downloadFile,
  type Unit,
  type User,
} from './api';
import {
  Dialog,
  PageHead,
  errText,
  fetchAll,
  num,
  s,
  type Row,
} from './Pembelajaran';

/* ================================================================== */
/* Program Ramadhan: agenda, kelompok tadarus, jurnal mutaba'ah,       */
/* rekap, dan sertifikat. Tanpa peringkat/skor kesalehan di mana pun;  */
/* status berhalangan ditampilkan netral.                              */
/* ================================================================== */

const ADMIN_ROLES = ['system_admin', 'madrasah_admin'];
const LEADER_ROLES = ['principal', 'vice_curriculum'];
const STAFF_ROLES = [...ADMIN_ROLES, ...LEADER_ROLES, 'teacher'];

interface Phase {
  id?: string;
  kind: string;
  label: string;
  startDate: string;
  endDate: string;
}

interface Program {
  id: string;
  unitId: string;
  unitLevel?: string;
  unitName?: string;
  academicYearId?: string | null;
  hijriYear: number | string;
  title: string;
  startDate: string;
  endDate: string;
  hijriOffset?: number | null;
  status?: string;
  verificationMode?: string;
  phases?: Phase[];
}

interface RamadhanEvent {
  id: string;
  programId: string;
  classId?: string | null;
  className?: string | null;
  kind: string;
  title: string;
  eventDate: string;
  startTime?: string | null;
  endTime?: string | null;
  location?: string | null;
  teacherId?: string | null;
  teacherName?: string | null;
  speakerName?: string | null;
  theme?: string | null;
  description?: string | null;
  audience?: string | null;
}

interface RamadhanGroup {
  id: string;
  programId: string;
  classId?: string | null;
  className?: string | null;
  name: string;
  mentorTeacherId?: string | null;
  mentorName?: string | null;
  targetLabel?: string | null;
  targetJuzFrom?: number | null;
  targetJuzTo?: number | null;
  targetPages?: number | null;
  memberCount?: number;
  recordCount?: number;
}

interface ZakatEntry {
  id: string;
  programId: string;
  studentId?: string | null;
  studentName?: string | null;
  direction: string;
  kind: string;
  partyName: string;
  amountRupiah: number;
  quantity?: number | null;
  quantityUnit?: string | null;
  paymentMethod: string;
  transactionDate: string;
  note?: string | null;
  recordedByName?: string | null;
}

interface ZakatSummary {
  penerimaanRupiah: number;
  penyaluranRupiah: number;
  saldoRupiah: number;
  penerimaanCount: number;
  penyaluranCount: number;
  quantities: Record<string, { penerimaan: number; penyaluran: number; saldo: number }>;
}

const ZAKAT_KIND_LABELS: Record<string, string> = {
  zakat_fitrah: 'Zakat Fitrah',
  zakat_maal: 'Zakat Maal',
  infak: 'Infak',
  sedekah: 'Sedekah',
};

const ZAKAT_METHOD_LABELS: Record<string, string> = {
  tunai: 'Tunai', transfer: 'Transfer', beras: 'Beras', barang: 'Barang', lainnya: 'Lainnya',
};

const PHASE_LABELS: Record<string, string> = {
  mandiri: 'Belajar Mandiri di Rumah',
  madrasah: 'Kegiatan di Madrasah',
  libur: 'Libur',
  masuk: 'Masuk Kembali',
};

const EVENT_KIND_LABELS: Record<string, string> = {
  sanlat: 'Pesantren Kilat',
  tadarus: 'Tadarus Bersama',
  kultum: 'Kultum',
  dhuha: 'Dhuha Berjamaah',
  zuhur: 'Zuhur Berjamaah',
  hafalan: 'Hafalan Doa & Surat Pendek',
  buka_bersama: 'Buka Puasa Bersama',
  lomba: 'Lomba Ramadhan',
  santunan: 'Santunan / Berbagi',
  itikaf: 'I’tikaf Terbimbing',
  kajian: 'Kajian / Ceramah',
  alternatif: 'Bimbingan Rohani (Jalur Alternatif)',
  lainnya: 'Kegiatan Lainnya',
};

const AUDIENCE_LABELS: Record<string, string> = {
  semua: 'Semua siswa',
  muslim: 'Jalur Islami',
  alternatif: 'Jalur Alternatif',
};

const PROGRAM_STATUS_LABELS: Record<string, string> = {
  draft: 'Draf',
  active: 'Berlangsung',
  closed: 'Selesai',
};

const VERIFICATION_LABELS: Record<string, string> = {
  guardian: 'Verifikasi orang tua',
  teacher: 'Verifikasi wali kelas',
  none: 'Tanpa verifikasi pekanan',
};

const ATTENDANCE_LABELS: Record<string, string> = {
  hadir: 'Hadir',
  izin: 'Izin',
  sakit: 'Sakit',
  alpa: 'Alpa',
  berhalangan: 'Berhalangan',
};
const ATTENDANCE_ORDER = ['hadir', 'izin', 'sakit', 'alpa', 'berhalangan'];

const TRACK_LABELS: Record<string, string> = {
  islami: 'Jalur Islami',
  alternatif: 'Jalur Alternatif',
};

const FASTING_OPTIONS = [
  { value: 'penuh', label: 'Puasa Penuh' },
  { value: 'setengah', label: 'Puasa Setengah Hari' },
  { value: 'berhalangan', label: 'Berhalangan' },
  { value: 'tidak', label: 'Tidak Puasa' },
];

const PRAYER_OPTIONS = [
  { value: 'jamaah', label: 'Berjamaah' },
  { value: 'sendiri', label: 'Sendiri' },
  { value: 'berhalangan', label: 'Berhalangan' },
  { value: 'tidak', label: 'Tidak' },
];

const PRAYERS = [
  { key: 'subuh', label: 'Subuh' },
  { key: 'dzuhur', label: 'Dzuhur' },
  { key: 'ashar', label: 'Ashar' },
  { key: 'maghrib', label: 'Maghrib' },
  { key: 'isya', label: 'Isya' },
] as const;

function labelOf(map: Record<string, string>, value: unknown): string {
  const raw = s(value);
  if (!raw) return '—';
  return map[raw] ?? raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(value: unknown): string {
  if (!value) return '—';
  const raw = String(value).slice(0, 10);
  const date = new Date(`${raw}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}

function fmtDateShort(value: unknown): string {
  if (!value) return '—';
  const raw = String(value).slice(0, 10);
  const date = new Date(`${raw}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}

function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(new Date());
}

function addDays(dateText: string, days: number): string {
  const [year, month, day] = dateText.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** Senin pada pekan tanggal tersebut (awal pekan verifikasi). */
function mondayOf(dateText: string): string {
  const [year, month, day] = dateText.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 Minggu … 6 Sabtu
  const diff = weekday === 0 ? -6 : 1 - weekday;
  return addDays(dateText, diff);
}

function asRow(value: unknown): Row {
  return value && typeof value === 'object' ? (value as Row) : {};
}

function asArray(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : [];
}

function targetText(group: RamadhanGroup): string {
  const parts: string[] = [];
  if (group.targetLabel) parts.push(group.targetLabel);
  if (group.targetJuzFrom || group.targetJuzTo) {
    parts.push(
      `Juz ${group.targetJuzFrom ?? '…'}${group.targetJuzTo ? `–${group.targetJuzTo}` : ''}`,
    );
  }
  if (group.targetPages) parts.push(`${group.targetPages} halaman`);
  return parts.join(' · ') || 'Target belum diatur';
}

type Tab = 'agenda' | 'kelompok' | 'jurnal' | 'zakat' | 'rekap';

export function RamadhanPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const isAdmin = ADMIN_ROLES.includes(user.role);
  const isLeader = LEADER_ROLES.includes(user.role);
  const isTeacher = user.role === 'teacher';
  const isStaff = STAFF_ROLES.includes(user.role);
  const isStudent = user.role === 'student';
  const isGuardian = user.role === 'guardian';

  const [tab, setTab] = useState<Tab>('agenda');
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [programId, setProgramId] = useState('');
  const [detail, setDetail] = useState<{
    program: Program;
    events: RamadhanEvent[];
    groups: RamadhanGroup[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Data pendukung staf: rombel, guru, siswa (endpoint data master existing).
  const [classes, setClasses] = useState<Row[]>([]);
  const [teachers, setTeachers] = useState<Row[]>([]);
  const [students, setStudents] = useState<Row[]>([]);

  // Orang tua: daftar anak (bisa beda unit). Siswa: data dirinya.
  const [children, setChildren] = useState<Row[]>([]);
  const [childId, setChildId] = useState('');
  const [selfStudent, setSelfStudent] = useState<Row | null>(null);

  const [programDialog, setProgramDialog] = useState<'create' | Program | null>(null);
  const [eventDialog, setEventDialog] = useState<'create' | RamadhanEvent | null>(null);
  const [attendanceEvent, setAttendanceEvent] = useState<RamadhanEvent | null>(null);
  const [groupDialog, setGroupDialog] = useState<'create' | RamadhanGroup | null>(null);
  const [groupDetailId, setGroupDetailId] = useState('');
  const [certificateStudentId, setCertificateStudentId] = useState('');

  const program = detail?.program ?? programs.find((item) => item.id === programId) ?? null;
  const events = detail?.events ?? [];
  const groups = detail?.groups ?? [];

  const selectedChild = useMemo(
    () => children.find((child) => s(child.studentId) === childId) ?? null,
    [children, childId],
  );
  const focusStudentId = isGuardian ? childId : isStudent ? s(selfStudent?.studentId) : '';
  const focusStudentName = isGuardian
    ? s(selectedChild?.fullName)
    : isStudent
      ? s(selfStudent?.fullName) || user.displayName
      : '';

  const myTeacherId = useMemo(() => {
    if (!isTeacher) return '';
    const me = teachers.find((teacher) => s(teacher.userId) === user.id);
    return me ? s(me.id) : '';
  }, [isTeacher, teachers, user.id]);

  const homeroomClasses = useMemo(() => {
    if (!isTeacher || !myTeacherId) return [];
    return classes.filter((klass) => s(klass.homeroomTeacherId) === myTeacherId);
  }, [isTeacher, myTeacherId, classes]);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = isStaff && unitId ? `?unitId=${encodeURIComponent(unitId)}` : '';
      const result = await apiFetch<{ programs: Program[] }>(`/api/ramadhan/programs${params}`);
      setPrograms(result.programs ?? []);
    } catch (err) {
      setPrograms([]);
      setError(errText(err, 'Gagal memuat program Ramadhan.'));
    } finally {
      setLoading(false);
    }
  }, [isStaff, unitId]);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  // Anak (orang tua) / diri sendiri (siswa) dari endpoint existing.
  useEffect(() => {
    let active = true;
    if (isGuardian) {
      apiFetch<{ data: Row[] }>('/api/portal/children')
        .then((result) => {
          if (!active) return;
          setChildren(result.data ?? []);
          setChildId((current) =>
            current && (result.data ?? []).some((c) => s(c.studentId) === current)
              ? current
              : s(result.data?.[0]?.studentId),
          );
        })
        .catch((err) => {
          if (active) setError(errText(err, 'Gagal memuat data anak.'));
        });
    }
    if (isStudent) {
      const month = todayLocal().slice(0, 7);
      apiFetch<{ children: Row[] }>(`/api/attendance/my?month=${month}`)
        .then((result) => {
          if (active) setSelfStudent(result.children?.[0] ?? null);
        })
        .catch(() => {
          if (active) setSelfStudent(null);
        });
    }
    return () => {
      active = false;
    };
  }, [isGuardian, isStudent]);

  // Program yang relevan: orang tua mengikuti unit anak terpilih,
  // siswa mengikuti unitnya bila diketahui; staf mengikuti pemilih unit.
  const visiblePrograms = useMemo(() => {
    if (isGuardian && selectedChild) {
      const childUnitId = s(asRow(selectedChild.unit).id);
      if (childUnitId) {
        const filtered = programs.filter((item) => item.unitId === childUnitId);
        if (filtered.length > 0) return filtered;
      }
    }
    if (isStudent && selfStudent && s(selfStudent.unitId)) {
      const filtered = programs.filter((item) => item.unitId === s(selfStudent.unitId));
      if (filtered.length > 0) return filtered;
    }
    return programs;
  }, [programs, isGuardian, selectedChild, isStudent, selfStudent]);

  useEffect(() => {
    if (visiblePrograms.length === 0) {
      setProgramId('');
      setDetail(null);
      return;
    }
    if (!visiblePrograms.some((item) => item.id === programId)) {
      setProgramId(visiblePrograms[0].id);
    }
  }, [visiblePrograms, programId]);

  const loadDetail = useCallback(async () => {
    if (!programId) {
      setDetail(null);
      return;
    }
    try {
      const result = await apiFetch<{
        program: Program;
        events: RamadhanEvent[];
        groups: RamadhanGroup[];
      }>(`/api/ramadhan/programs/${programId}`);
      setDetail({
        program: result.program,
        events: [...(result.events ?? [])].sort((a, b) =>
          `${a.eventDate}${a.startTime ?? ''}`.localeCompare(`${b.eventDate}${b.startTime ?? ''}`),
        ),
        groups: result.groups ?? [],
      });
    } catch (err) {
      setDetail(null);
      setError(errText(err, 'Gagal memuat agenda dan kelompok program ini.'));
    }
  }, [programId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  // Data pendukung staf mengikuti unit program terpilih (atau pemilih unit).
  const supportUnitId = program?.unitId || unitId;
  useEffect(() => {
    if (!isStaff) return;
    let active = true;
    const suffix = supportUnitId ? `?unitId=${encodeURIComponent(supportUnitId)}` : '';
    Promise.all([
      fetchAll(`/api/classes${suffix}`).catch(() => [] as Row[]),
      fetchAll(`/api/teachers${suffix}`).catch(() => [] as Row[]),
      isAdmin || isTeacher
        ? fetchAll(`/api/students${suffix}`).catch(() => [] as Row[])
        : Promise.resolve([] as Row[]),
    ]).then(([nextClasses, nextTeachers, nextStudents]) => {
      if (!active) return;
      setClasses(nextClasses);
      setTeachers(nextTeachers);
      setStudents(nextStudents);
    });
    return () => {
      active = false;
    };
  }, [isStaff, isAdmin, isTeacher, supportUnitId]);

  async function refreshAll(message?: string) {
    if (message) setNotice(message);
    await loadPrograms();
    await loadDetail();
  }

  async function applyTemplate() {
    if (!program) return;
    if (
      !window.confirm(
        `Terapkan templat jenjang ${program.unitLevel ?? ''} ke program "${program.title}"? Agenda dan kelompok dari templat akan ditambahkan.`,
      )
    ) {
      return;
    }
    setError('');
    try {
      const result = await apiJson<{ created: unknown }>(
        `/api/ramadhan/programs/${program.id}/apply-template`,
        'POST',
      );
      const created = result.created;
      const count =
        typeof created === 'number'
          ? created
          : created && typeof created === 'object'
            ? Object.values(created as Row).reduce<number>(
                (sum, value) => sum + (num(value) ?? 0),
                0,
              )
            : null;
      await refreshAll(
        count !== null
          ? `Templat diterapkan: ${count} item dibuat. Periksa agenda dan kelompok di bawah.`
          : 'Templat diterapkan. Periksa agenda dan kelompok di bawah.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal menerapkan templat.'));
    }
  }

  async function deleteProgram() {
    if (!program) return;
    if (
      !window.confirm(
        `Hapus program "${program.title}" beserta agenda, kelompok, dan jurnalnya? Tindakan ini tidak bisa dibatalkan.`,
      )
    ) {
      return;
    }
    setError('');
    try {
      await apiJson(`/api/ramadhan/programs/${program.id}`, 'DELETE');
      setProgramId('');
      setDetail(null);
      await refreshAll('Program Ramadhan dihapus.');
    } catch (err) {
      setError(errText(err, 'Gagal menghapus program.'));
    }
  }

  async function deleteEvent(event: RamadhanEvent) {
    if (!window.confirm(`Hapus agenda "${event.title}" (${fmtDateShort(event.eventDate)})?`)) {
      return;
    }
    setError('');
    try {
      await apiJson(`/api/ramadhan/events/${event.id}`, 'DELETE');
      await refreshAll('Agenda dihapus.');
    } catch (err) {
      setError(errText(err, 'Gagal menghapus agenda.'));
    }
  }

  async function notifyEvent(event: RamadhanEvent) {
    setError('');
    setNotice('');
    try {
      const result = await apiJson<{ queued: number; skipped: number }>(
        `/api/ramadhan/events/${event.id}/notify`,
        'POST',
      );
      setNotice(
        `Pengingat WhatsApp agenda "${event.title}": ${result.queued ?? 0} masuk antrean, ${result.skipped ?? 0} dilewati server. Pesan terkirim hanya bila gateway WhatsApp madrasah sudah diatur admin.`,
      );
    } catch (err) {
      setError(errText(err, 'Gagal mengantrekan pengingat WhatsApp.'));
    }
  }

  async function deleteGroup(group: RamadhanGroup) {
    if (!window.confirm(`Hapus kelompok tadarus "${group.name}" beserta catatan capaiannya?`)) {
      return;
    }
    setError('');
    try {
      await apiJson(`/api/ramadhan/groups/${group.id}`, 'DELETE');
      await refreshAll('Kelompok tadarus dihapus.');
    } catch (err) {
      setError(errText(err, 'Gagal menghapus kelompok.'));
    }
  }

  if (user.role === 'treasurer') {
    return (
      <section className="master ramadhan" aria-labelledby="ramadhan">
        <PageHead
          title="Program Ramadhan"
          description="Modul Ramadhan untuk admin, kepala/waka, guru, siswa, dan orang tua."
        />
        <div className="empty-state">
          <h3>Tidak tersedia untuk bendahara</h3>
          <p>Agenda dan jurnal Ramadhan dikelola waka kurikulum, guru, siswa, dan orang tua.</p>
        </div>
      </section>
    );
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'agenda', label: 'Agenda Kegiatan' },
    { id: 'kelompok', label: 'Kelompok Tadarus' },
    ...(isTeacher || isStudent || isGuardian
      ? [
          {
            id: 'jurnal' as Tab,
            label: isTeacher ? 'Jurnal Rombel' : isGuardian ? 'Jurnal Anak' : 'Jurnal Saya',
          },
        ]
      : []),
    ...(isAdmin || isLeader
      ? [{ id: 'zakat' as Tab, label: 'Zakat & Infak' }]
      : []),
    {
      id: 'rekap',
      label: isGuardian ? 'Rekap Anak' : isStudent ? 'Rekap Saya' : 'Rekap & Ekspor',
    },
  ];

  return (
    <section className="master ramadhan" aria-labelledby="ramadhan">
      <PageHead
        title="Program Ramadhan"
        description={
          isAdmin
            ? 'Buat program per unit, atur fase dan agenda pesantren kilat, kelompok tadarus, absensi kegiatan, rekap, dan sertifikat.'
            : isLeader
              ? 'Pantau agenda, kelompok tadarus, dan rekap Ramadhan. Peran Anda hanya bisa melihat dan mengekspor.'
              : isTeacher
                ? 'Agenda unit Anda, absensi kegiatan yang Anda pimpin, kelompok tadarus bimbingan Anda, dan jurnal rombel perwalian.'
                : isGuardian
                  ? 'Agenda, jurnal mutaba’ah, verifikasi pekanan, rekap, dan sertifikat anak Anda.'
                  : 'Agenda kegiatan, jurnal mutaba’ah harian, rekap, dan sertifikat Ramadhan Anda.'
        }
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => void refreshAll()}>
              Muat Ulang
            </button>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setProgramDialog('create')}
              >
                Buat Program Ramadhan
              </button>
            )}
          </>
        }
      />

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert alert-ok" role="status">
          {notice}
        </p>
      )}

      {isGuardian && children.length > 1 && (
        <div className="child-switch" role="tablist" aria-label="Pilih anak">
          {children.map((child) => {
            const unit = asRow(child.unit);
            const klass = asRow(child.class);
            const active = s(child.studentId) === childId;
            return (
              <button
                key={s(child.studentId)}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'child-chip aktif' : 'child-chip'}
                onClick={() => setChildId(s(child.studentId))}
              >
                <span className="child-avatar" aria-hidden="true">
                  {s(child.fullName).trim().charAt(0).toUpperCase() || 'A'}
                </span>
                <span className="child-chip-text">
                  <strong className="ellipsis">{s(child.fullName)}</strong>
                  <small className="ellipsis">
                    {s(unit.level) || s(unit.name)}
                    {klass.name ? ` · Rombel ${s(klass.name)}` : ''}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {isGuardian && !loading && children.length === 0 && (
        <div className="empty-state">
          <h3>Belum ada anak yang terhubung ke akun Anda</h3>
          <p>
            Hubungi admin madrasah agar akun Anda dihubungkan ke data anak. Setelah
            terhubung, agenda dan jurnal Ramadhan anak tampil di sini.
          </p>
        </div>
      )}

      <div className="master-filters ramadhan-filters">
        {isStaff && units.length > 1 && (
          <label className="select-field">
            Unit
            <select value={unitId} onChange={(event) => setUnitId(event.target.value)}>
              <option value="">Semua unit</option>
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.level} — {unit.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="select-field ramadhan-program-select">
          Program Ramadhan
          <select
            value={programId}
            onChange={(event) => setProgramId(event.target.value)}
            disabled={visiblePrograms.length === 0}
          >
            {visiblePrograms.length === 0 && <option value="">Belum ada program</option>}
            {visiblePrograms.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title} · {item.unitLevel ?? ''} {item.unitName ?? ''} · {item.hijriYear} H
              </option>
            ))}
          </select>
        </label>
        {program && (
          <span className="master-total">
            {fmtDateShort(program.startDate)} – {fmtDateShort(program.endDate)}
          </span>
        )}
      </div>

      {loading && <p className="loading-note" role="status">Memuat program Ramadhan…</p>}

      {!loading && visiblePrograms.length === 0 && (
        <div className="empty-state">
          <h3>Belum ada program Ramadhan</h3>
          <p>
            {isAdmin
              ? 'Buat program pertama untuk unit ini: tentukan tahun Hijriah, periode, fase belajar mandiri/kegiatan madrasah/libur, lalu pakai templat jenjang agar agenda dan kelompok tadarus langsung terisi.'
              : 'Admin madrasah belum membuat program Ramadhan untuk unit ini. Agenda, jurnal, dan rekap akan tampil di sini begitu program dibuat.'}
          </p>
          {isAdmin && (
            <div className="empty-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setProgramDialog('create')}
              >
                Buat Program Ramadhan
              </button>
            </div>
          )}
        </div>
      )}

      {program && (
        <>
          <section className="ramadhan-hero" aria-label="Ringkasan program">
            <div className="ramadhan-hero-main">
              <p className="ramadhan-hero-eyebrow">
                {program.unitLevel ? `${program.unitLevel} · ` : ''}
                {program.unitName ?? ''} · {program.hijriYear} Hijriah
              </p>
              <h3>{program.title}</h3>
              <p className="ramadhan-hero-period">
                {fmtDate(program.startDate)} – {fmtDate(program.endDate)}
                {program.hijriOffset
                  ? ` · kalender digeser ${program.hijriOffset > 0 ? '+' : ''}${program.hijriOffset} hari mengikuti keputusan pemerintah`
                  : ''}
              </p>
              <div className="header-chips">
                <span className="chip chip-small">
                  {labelOf(PROGRAM_STATUS_LABELS, program.status)}
                </span>
                <span className="chip chip-small">
                  {labelOf(VERIFICATION_LABELS, program.verificationMode)}
                </span>
                <span className="chip chip-small">{events.length} agenda</span>
                <span className="chip chip-small">{groups.length} kelompok tadarus</span>
              </div>
              {(program.phases ?? []).length > 0 && (
                <ol className="ramadhan-phases" aria-label="Fase program">
                  {[...(program.phases ?? [])]
                    .sort((a, b) => a.startDate.localeCompare(b.startDate))
                    .map((phase, index) => (
                      <li key={phase.id ?? `${phase.kind}-${index}`} className={`phase-${phase.kind}`}>
                        <strong className="ellipsis">{phase.label || labelOf(PHASE_LABELS, phase.kind)}</strong>
                        <small>
                          {labelOf(PHASE_LABELS, phase.kind)} · {fmtDateShort(phase.startDate)} –{' '}
                          {fmtDateShort(phase.endDate)}
                        </small>
                      </li>
                    ))}
                </ol>
              )}
            </div>
            {isAdmin && (
              <div className="ramadhan-hero-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setProgramDialog(program)}
                >
                  Ubah Program
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void applyTemplate()}>
                  Terapkan Templat Jenjang
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-danger"
                  onClick={() => void deleteProgram()}
                >
                  Hapus Program
                </button>
              </div>
            )}
          </section>

          <div className="master-tabs" role="tablist" aria-label="Bagian Ramadhan">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? 'master-tab aktif' : 'master-tab'}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'agenda' && (
            <AgendaSection
              events={events}
              isAdmin={isAdmin}
              isTeacher={isTeacher}
              canAttendance={isAdmin || isTeacher}
              onCreate={() => setEventDialog('create')}
              onEdit={(event) => setEventDialog(event)}
              onDelete={(event) => void deleteEvent(event)}
              onAttendance={(event) => setAttendanceEvent(event)}
              onNotify={(event) => void notifyEvent(event)}
            />
          )}

          {tab === 'kelompok' && (
            <GroupsSection
              groups={groups}
              isAdmin={isAdmin}
              isTeacher={isTeacher}
              myTeacherId={myTeacherId}
              onCreate={() => setGroupDialog('create')}
              onEdit={(group) => setGroupDialog(group)}
              onDelete={(group) => void deleteGroup(group)}
              onOpen={(group) => setGroupDetailId(group.id)}
            />
          )}

          {tab === 'jurnal' && (isStudent || isGuardian) && (
            focusStudentId ? (
              <JournalSection
                key={`${program.id}-${focusStudentId}`}
                program={program}
                studentId={focusStudentId}
                studentName={focusStudentName}
                isGuardian={isGuardian}
                onCertificate={() => setCertificateStudentId(focusStudentId)}
                onNotice={setNotice}
                onError={setError}
              />
            ) : (
              <div className="empty-state">
                <h3>Data siswa belum terhubung</h3>
                <p>
                  Akun Anda belum terhubung ke data siswa, jadi jurnal belum bisa
                  dibuka. Hubungi admin madrasah bila ini keliru.
                </p>
              </div>
            )
          )}

          {tab === 'jurnal' && isTeacher && (
            <TeacherJournalSection
              key={program.id}
              program={program}
              classes={classes}
              homeroomClasses={homeroomClasses}
              onNotice={setNotice}
              onError={setError}
            />
          )}

          {tab === 'zakat' && (isAdmin || isLeader) && (
            <ZakatSection
              key={program.id}
              program={program}
              students={students}
              canWrite={isAdmin}
              onNotice={setNotice}
              onError={setError}
            />
          )}

          {tab === 'rekap' && (
            <RecapSection
              key={`${program.id}-${focusStudentId}`}
              program={program}
              isAdmin={isAdmin}
              isLeader={isLeader}
              isTeacher={isTeacher}
              classes={classes}
              homeroomClasses={homeroomClasses}
              focusStudentId={focusStudentId}
              focusStudentName={focusStudentName}
              onCertificate={(studentId) => setCertificateStudentId(studentId)}
              onError={setError}
              onNotice={setNotice}
            />
          )}
        </>
      )}

      {programDialog && (
        <ProgramDialog
          units={units}
          initial={programDialog === 'create' ? null : programDialog}
          defaultUnitId={unitId || units[0]?.id || ''}
          onClose={() => setProgramDialog(null)}
          onSaved={async (message, savedId) => {
            setProgramDialog(null);
            if (savedId) setProgramId(savedId);
            await refreshAll(message);
          }}
        />
      )}

      {eventDialog && program && (
        <EventDialog
          program={program}
          classes={classes}
          teachers={teachers}
          initial={eventDialog === 'create' ? null : eventDialog}
          onClose={() => setEventDialog(null)}
          onSaved={async (message) => {
            setEventDialog(null);
            await refreshAll(message);
          }}
        />
      )}

      {attendanceEvent && program && (
        <AttendanceDialog
          program={program}
          event={attendanceEvent}
          isAdmin={isAdmin}
          onClose={() => setAttendanceEvent(null)}
          onNotice={setNotice}
          onError={setError}
        />
      )}

      {groupDialog && program && (
        <GroupDialog
          program={program}
          classes={classes}
          teachers={teachers}
          students={students}
          initial={groupDialog === 'create' ? null : groupDialog}
          onClose={() => setGroupDialog(null)}
          onSaved={async (message) => {
            setGroupDialog(null);
            await refreshAll(message);
          }}
        />
      )}

      {groupDetailId && program && (
        <GroupDetailDialog
          groupId={groupDetailId}
          isAdmin={isAdmin}
          isTeacher={isTeacher}
          students={students}
          onClose={() => setGroupDetailId('')}
          onChanged={() => void loadDetail()}
          onNotice={setNotice}
          onError={setError}
        />
      )}

      {certificateStudentId && program && (
        <CertificateDialog
          programId={program.id}
          studentId={certificateStudentId}
          onClose={() => setCertificateStudentId('')}
        />
      )}
    </section>
  );
}


/* ================= Zakat & infak ================= */

function rupiah(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
  }).format(value);
}

function ZakatSection({
  program, students, canWrite, onNotice, onError,
}: {
  program: Program;
  students: Row[];
  canWrite: boolean;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<ZakatEntry[]>([]);
  const [summary, setSummary] = useState<ZakatSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<'create' | ZakatEntry | null>(null);
  const [kind, setKind] = useState('');
  const [direction, setDirection] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (kind) params.set('kind', kind);
      if (direction) params.set('direction', direction);
      if (search.trim()) params.set('search', search.trim());
      const suffix = params.toString() ? `?${params}` : '';
      const result = await apiFetch<{ data: ZakatEntry[]; summary: ZakatSummary }>(
        `/api/ramadhan/programs/${program.id}/zakat${suffix}`,
      );
      setRows(result.data ?? []);
      setSummary(result.summary ?? null);
    } catch (err) {
      onError(errText(err, 'Gagal memuat pencatatan zakat/infak.'));
    } finally {
      setLoading(false);
    }
  }, [direction, kind, onError, program.id, search]);

  useEffect(() => { void load(); }, [load]);

  async function remove(row: ZakatEntry) {
    if (!window.confirm(`Hapus catatan ${labelOf(ZAKAT_KIND_LABELS, row.kind)} dari ${row.partyName}?`)) return;
    try {
      await apiJson(`/api/ramadhan/zakat/${row.id}`, 'DELETE');
      onNotice('Catatan zakat/infak dihapus.');
      await load();
    } catch (err) {
      onError(errText(err, 'Gagal menghapus catatan.'));
    }
  }

  return (
    <section className="panel portal-panel" aria-labelledby="ramadhan-zakat">
      <header>
        <h2 id="ramadhan-zakat">Zakat & Infak</h2>
        <div>
          <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/ramadhan/programs/${program.id}/zakat/export?format=csv`).catch((err) => onError(errText(err, 'Gagal ekspor CSV.')))}>Ekspor CSV</button>{' '}
          <button type="button" className="btn btn-ghost" onClick={() => void downloadFile(`/api/ramadhan/programs/${program.id}/zakat/export?format=xlsx`).catch((err) => onError(errText(err, 'Gagal ekspor Excel.')))}>Ekspor Excel</button>{' '}
          {canWrite && <button type="button" className="btn btn-primary" onClick={() => setDialog('create')}>Catat Transaksi</button>}
        </div>
      </header>
      <p className="field-note">Penerimaan dan penyaluran zakat fitrah, zakat maal, infak, serta sedekah. Daftar ini hanya terlihat admin dan kepala/waka unit.</p>
      {summary && (
        <div className="header-chips" aria-label="Ringkasan zakat dan infak">
          <span className="chip">Penerimaan {rupiah(summary.penerimaanRupiah)} ({summary.penerimaanCount})</span>
          <span className="chip">Penyaluran {rupiah(summary.penyaluranRupiah)} ({summary.penyaluranCount})</span>
          <span className="chip">Saldo uang {rupiah(summary.saldoRupiah)}</span>
          {Object.entries(summary.quantities).map(([unit, value]) => (
            <span key={unit} className="chip">Saldo {value.saldo.toLocaleString('id-ID')} {unit}</span>
          ))}
        </div>
      )}
      <div className="master-filters">
        <label className="select-field">Jenis
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Semua jenis</option>
            {Object.entries(ZAKAT_KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="select-field">Arah
          <select value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="">Penerimaan & penyaluran</option>
            <option value="penerimaan">Penerimaan</option>
            <option value="penyaluran">Penyaluran</option>
          </select>
        </label>
        <label className="select-field">Cari nama
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nama pemberi/penerima/siswa" />
        </label>
      </div>
      {loading ? <p className="loading-note">Memuat catatan…</p> : rows.length === 0 ? (
        <div className="empty-state"><h3>Belum ada catatan</h3><p>Catat penerimaan atau penyaluran pertama untuk program ini.</p></div>
      ) : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Tanggal</th><th>Arah</th><th>Jenis</th><th>Nama</th><th>Nominal / Barang</th><th>Cara</th><th>Catatan</th>{canWrite && <th>Aksi</th>}</tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.id}>
              <td>{fmtDateShort(row.transactionDate)}</td>
              <td>{row.direction === 'penerimaan' ? 'Penerimaan' : 'Penyaluran'}</td>
              <td>{labelOf(ZAKAT_KIND_LABELS, row.kind)}</td>
              <td>{row.partyName}{row.studentName ? <small><br />Siswa: {row.studentName}</small> : null}</td>
              <td>{row.amountRupiah > 0 ? rupiah(row.amountRupiah) : ''}{row.quantity ? `${row.amountRupiah > 0 ? ' + ' : ''}${row.quantity.toLocaleString('id-ID')} ${row.quantityUnit ?? ''}` : ''}</td>
              <td>{labelOf(ZAKAT_METHOD_LABELS, row.paymentMethod)}</td>
              <td>{row.note ?? '—'}</td>
              {canWrite && <td><button type="button" className="btn btn-ghost btn-small" onClick={() => setDialog(row)}>Ubah</button>{' '}<button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(row)}>Hapus</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {dialog && (
        <ZakatDialog
          program={program}
          students={students}
          initial={dialog === 'create' ? null : dialog}
          onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); onNotice('Catatan zakat/infak tersimpan.'); await load(); }}
        />
      )}
    </section>
  );
}

function ZakatDialog({
  program, students, initial, onClose, onSaved,
}: {
  program: Program;
  students: Row[];
  initial: ZakatEntry | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [direction, setDirection] = useState(initial?.direction ?? 'penerimaan');
  const [kind, setKind] = useState(initial?.kind ?? 'zakat_fitrah');
  const [partyName, setPartyName] = useState(initial?.partyName ?? '');
  const [studentId, setStudentId] = useState(initial?.studentId ?? '');
  const [amountRupiah, setAmountRupiah] = useState(String(initial?.amountRupiah ?? 0));
  const [quantity, setQuantity] = useState(initial?.quantity ? String(initial.quantity) : '');
  const [quantityUnit, setQuantityUnit] = useState(initial?.quantityUnit ?? 'kg');
  const [paymentMethod, setPaymentMethod] = useState(initial?.paymentMethod ?? 'tunai');
  const [transactionDate, setTransactionDate] = useState(initial?.transactionDate ?? todayLocal());
  const [note, setNote] = useState(initial?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    const payload = {
      direction, kind, partyName, studentId: studentId || null,
      amountRupiah: Number(amountRupiah || 0),
      quantity: quantity ? Number(quantity) : null,
      quantityUnit: quantity ? quantityUnit : null,
      paymentMethod, transactionDate, note: note || null,
    };
    try {
      if (initial) await apiJson(`/api/ramadhan/zakat/${initial.id}`, 'PUT', payload);
      else await apiJson(`/api/ramadhan/programs/${program.id}/zakat`, 'POST', payload);
      await onSaved();
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan catatan zakat/infak.'));
    } finally { setBusy(false); }
  }

  return (
    <Dialog title={initial ? 'Ubah Catatan Zakat/Infak' : 'Catat Zakat/Infak'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label>Arah transaksi<select value={direction} onChange={(e) => setDirection(e.target.value)}><option value="penerimaan">Penerimaan</option><option value="penyaluran">Penyaluran</option></select></label>
        <label>Jenis<select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(ZAKAT_KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="wide">Nama pemberi/penerima<input required maxLength={200} value={partyName} onChange={(e) => setPartyName(e.target.value)} placeholder="Nama atau Hamba Allah" /></label>
        <label className="wide">Siswa terkait (opsional)<select value={studentId} onChange={(e) => setStudentId(e.target.value)}><option value="">Tidak terhubung ke siswa</option>{students.map((student) => <option key={s(student.id)} value={s(student.id)}>{s(student.fullName)}</option>)}</select></label>
        <label>Nominal rupiah<input type="number" min={0} step={1} value={amountRupiah} onChange={(e) => setAmountRupiah(e.target.value)} /></label>
        <label>Tanggal<input required type="date" value={transactionDate} onChange={(e) => setTransactionDate(e.target.value)} /></label>
        <label>Jumlah barang (opsional)<input type="number" min={0} step="0.001" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="mis. 2,5" /></label>
        <label>Satuan<select value={quantityUnit} onChange={(e) => setQuantityUnit(e.target.value)} disabled={!quantity}><option value="kg">kg</option><option value="liter">liter</option><option value="paket">paket</option><option value="buah">buah</option></select></label>
        <label>Cara pembayaran<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>{Object.entries(ZAKAT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="wide">Catatan<textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide"><button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan Catatan'}</button></footer>
      </form>
    </Dialog>
  );
}

/* ================= Agenda ================= */

function AgendaSection({
  events,
  isAdmin,
  isTeacher,
  canAttendance,
  onCreate,
  onEdit,
  onDelete,
  onAttendance,
  onNotify,
}: {
  events: RamadhanEvent[];
  isAdmin: boolean;
  isTeacher: boolean;
  canAttendance: boolean;
  onCreate: () => void;
  onEdit: (event: RamadhanEvent) => void;
  onDelete: (event: RamadhanEvent) => void;
  onAttendance: (event: RamadhanEvent) => void;
  onNotify: (event: RamadhanEvent) => void;
}) {
  const byDate = useMemo(() => {
    const map = new Map<string, RamadhanEvent[]>();
    for (const event of events) {
      const list = map.get(event.eventDate) ?? [];
      list.push(event);
      map.set(event.eventDate, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [events]);

  return (
    <section className="panel portal-panel" aria-labelledby="ramadhan-agenda">
      <header>
        <h2 id="ramadhan-agenda">Agenda Kegiatan</h2>
        {(isAdmin || isTeacher) && (
          <button type="button" className="btn btn-primary" onClick={onCreate}>
            Tambah Agenda
          </button>
        )}
      </header>
      {events.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada agenda</h3>
          <p>
            {isAdmin || isTeacher
              ? 'Tambahkan agenda pertama — pesantren kilat, kajian, tadarus bersama, buka bersama — atau terapkan templat jenjang dari kartu program di atas.'
              : 'Agenda kegiatan Ramadhan belum diumumkan. Jadwal akan tampil di sini begitu admin/guru menambahkannya.'}
          </p>
          {(isAdmin || isTeacher) && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onCreate}>
                Tambah Agenda
              </button>
            </div>
          )}
        </div>
      ) : (
        byDate.map(([date, dayEvents]) => (
          <div key={date} className="ramadhan-day">
            <h3 className="ramadhan-day-title">{fmtDate(date)}</h3>
            <div className="ramadhan-event-grid">
              {dayEvents.map((event) => (
                <article key={event.id} className="ramadhan-event">
                  <div className="ramadhan-event-top">
                    <span className="kind-badge ellipsis">
                      {labelOf(EVENT_KIND_LABELS, event.kind)}
                    </span>
                    <span className="ramadhan-event-time">
                      {event.startTime ? event.startTime.slice(0, 5) : '—'}
                      {event.endTime ? `–${event.endTime.slice(0, 5)}` : ''}
                    </span>
                  </div>
                  <h4>{event.title}</h4>
                  {event.theme && <p className="ramadhan-event-theme">Tema: {event.theme}</p>}
                  <ul className="ramadhan-meta">
                    {event.location && <li>Tempat: {event.location}</li>}
                    <li>
                      Peserta: {event.className ? `Rombel ${event.className}` : 'Semua rombel unit'}
                      {event.audience ? ` · ${labelOf(AUDIENCE_LABELS, event.audience)}` : ''}
                    </li>
                    {event.teacherName && <li>Penanggung jawab: {event.teacherName}</li>}
                    {event.speakerName && <li>Penceramah: {event.speakerName}</li>}
                  </ul>
                  {event.description && <p className="ramadhan-event-desc">{event.description}</p>}
                  {(canAttendance || isAdmin) && (
                    <div className="ramadhan-event-actions">
                      {canAttendance && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => onAttendance(event)}
                        >
                          Absensi
                        </button>
                      )}
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => onNotify(event)}
                          >
                            Kirim Pengingat WhatsApp
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => onEdit(event)}
                          >
                            Ubah
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-small btn-danger"
                            onClick={() => onDelete(event)}
                          >
                            Hapus
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/* ================= Kelompok tadarus ================= */

function GroupsSection({
  groups,
  isAdmin,
  isTeacher,
  myTeacherId,
  onCreate,
  onEdit,
  onDelete,
  onOpen,
}: {
  groups: RamadhanGroup[];
  isAdmin: boolean;
  isTeacher: boolean;
  myTeacherId: string;
  onCreate: () => void;
  onEdit: (group: RamadhanGroup) => void;
  onDelete: (group: RamadhanGroup) => void;
  onOpen: (group: RamadhanGroup) => void;
}) {
  return (
    <section className="panel portal-panel" aria-labelledby="ramadhan-kelompok">
      <header>
        <h2 id="ramadhan-kelompok">Kelompok Tadarus</h2>
        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={onCreate}>
            Buat Kelompok
          </button>
        )}
      </header>
      {groups.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada kelompok tadarus</h3>
          <p>
            {isAdmin
              ? 'Buat kelompok per rombel dengan mentor dan target juz/halaman, lalu masukkan anggotanya. Capaian dicatat mentor setiap pertemuan.'
              : 'Kelompok tadarus belum dibentuk. Kelompok dan target bacaannya akan tampil di sini.'}
          </p>
          {isAdmin && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onCreate}>
                Buat Kelompok
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="ramadhan-group-grid">
          {groups.map((group) => {
            const mine = isTeacher && (!myTeacherId || group.mentorTeacherId === myTeacherId);
            return (
              <article key={group.id} className="ramadhan-group">
                <div className="ramadhan-event-top">
                  <span className="kind-badge ellipsis">
                    {group.className ? `Rombel ${group.className}` : 'Lintas rombel'}
                  </span>
                  {mine && group.mentorTeacherId === myTeacherId && (
                    <span className="chip chip-small chip-ok">Bimbingan Anda</span>
                  )}
                </div>
                <h4>{group.name}</h4>
                <ul className="ramadhan-meta">
                  <li>Mentor: {group.mentorName ?? 'belum ditentukan'}</li>
                  <li>Target: {targetText(group)}</li>
                  <li>
                    {group.memberCount ?? 0} anggota · {group.recordCount ?? 0} catatan capaian
                  </li>
                </ul>
                <div className="ramadhan-event-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => onOpen(group)}
                  >
                    {isAdmin || mine ? 'Anggota & Capaian' : 'Lihat Anggota & Capaian'}
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => onEdit(group)}
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small btn-danger"
                        onClick={() => onDelete(group)}
                      >
                        Hapus
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ================= Dialog program ================= */

function ProgramDialog({
  units,
  initial,
  defaultUnitId,
  onClose,
  onSaved,
}: {
  units: Unit[];
  initial: Program | null;
  defaultUnitId: string;
  onClose: () => void;
  onSaved: (message: string, savedId?: string) => Promise<void>;
}) {
  const [unitId, setUnitId] = useState(initial?.unitId ?? defaultUnitId);
  const [hijriYear, setHijriYear] = useState(String(initial?.hijriYear ?? ''));
  const [title, setTitle] = useState(initial?.title ?? '');
  const [startDate, setStartDate] = useState(initial?.startDate ?? '');
  const [endDate, setEndDate] = useState(initial?.endDate ?? '');
  const [hijriOffset, setHijriOffset] = useState(String(initial?.hijriOffset ?? 0));
  const [status, setStatus] = useState(initial?.status ?? 'active');
  const [verificationMode, setVerificationMode] = useState(
    initial?.verificationMode ?? 'guardian',
  );
  const [phases, setPhases] = useState<Phase[]>(initial?.phases ?? []);
  const [applyTemplate, setApplyTemplate] = useState(!initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function updatePhase(index: number, patch: Partial<Phase>) {
    setPhases((current) =>
      current.map((phase, i) => (i === index ? { ...phase, ...patch } : phase)),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload: Row = {
      unitId,
      hijriYear: Number(hijriYear),
      title: title.trim(),
      startDate,
      endDate,
      hijriOffset: Number(hijriOffset) || 0,
      status,
      verificationMode,
      phases: phases
        .filter((phase) => phase.startDate && phase.endDate)
        .map((phase) => ({
          kind: phase.kind,
          label: phase.label.trim() || labelOf(PHASE_LABELS, phase.kind),
          startDate: phase.startDate,
          endDate: phase.endDate,
        })),
    };
    if (!initial) payload.applyTemplate = applyTemplate;
    try {
      const result = initial
        ? await apiJson<{ program?: Program }>(`/api/ramadhan/programs/${initial.id}`, 'PUT', payload)
        : await apiJson<{ program?: Program }>('/api/ramadhan/programs', 'POST', payload);
      await onSaved(
        initial ? 'Program Ramadhan diperbarui.' : 'Program Ramadhan dibuat.',
        result.program?.id ?? initial?.id,
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan program.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Program Ramadhan' : 'Buat Program Ramadhan'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          Unit madrasah
          <select required value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="">— Pilih unit —</option>
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.level} — {unit.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tahun Hijriah
          <input
            required
            type="number"
            min={1400}
            max={1600}
            value={hijriYear}
            onChange={(e) => setHijriYear(e.target.value)}
            placeholder="1448"
          />
        </label>
        <label className="wide">
          Judul program
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ramadhan di Madrasah — Pesantren Kilat & Mutaba’ah"
          />
        </label>
        <label>
          Tanggal mulai
          <input required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label>
          Tanggal selesai
          <input required type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <label>
          Geser kalender (hari)
          <input
            type="number"
            min={-2}
            max={2}
            value={hijriOffset}
            onChange={(e) => setHijriOffset(e.target.value)}
          />
          <span className="field-note">
            Isi bila awal Ramadhan menurut keputusan pemerintah bergeser dari perkiraan, mis. +1 atau −1.
          </span>
        </label>
        <label>
          Status program
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="draft">Draf (belum diumumkan)</option>
            <option value="active">Berlangsung</option>
            <option value="closed">Selesai</option>
          </select>
        </label>
        <label className="wide">
          Mode verifikasi jurnal pekanan
          <select value={verificationMode} onChange={(e) => setVerificationMode(e.target.value)}>
            <option value="guardian">Verifikasi orang tua</option>
            <option value="teacher">Verifikasi wali kelas</option>
            <option value="none">Tanpa verifikasi pekanan</option>
          </select>
        </label>

        <fieldset className="wide ramadhan-phase-editor">
          <legend>Fase program</legend>
          <p className="field-note">
            Contoh: belajar mandiri di rumah di awal Ramadhan, kegiatan di madrasah,
            libur Idulfitri, lalu masuk kembali. Boleh dikosongkan dan diatur nanti.
          </p>
          {phases.map((phase, index) => (
            <div key={phase.id ?? index} className="ramadhan-phase-row">
              <label>
                Jenis fase
                <select
                  value={phase.kind}
                  onChange={(e) => updatePhase(index, { kind: e.target.value })}
                >
                  {Object.entries(PHASE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Nama fase
                <input
                  value={phase.label}
                  onChange={(e) => updatePhase(index, { label: e.target.value })}
                  placeholder={labelOf(PHASE_LABELS, phase.kind)}
                />
              </label>
              <label>
                Mulai
                <input
                  type="date"
                  value={phase.startDate}
                  onChange={(e) => updatePhase(index, { startDate: e.target.value })}
                />
              </label>
              <label>
                Selesai
                <input
                  type="date"
                  value={phase.endDate}
                  onChange={(e) => updatePhase(index, { endDate: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-small btn-danger"
                onClick={() => setPhases((current) => current.filter((_, i) => i !== index))}
              >
                Hapus Fase
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() =>
              setPhases((current) => [
                ...current,
                { kind: 'mandiri', label: '', startDate, endDate: startDate },
              ])
            }
          >
            Tambah Fase
          </button>
        </fieldset>

        {!initial && (
          <label className="wide check-label">
            <input
              type="checkbox"
              checked={applyTemplate}
              onChange={(e) => setApplyTemplate(e.target.checked)}
            />
            <span>
              Pakai templat jenjang — agenda dan kelompok tadarus awal dibuat otomatis
              sesuai jenjang unit (MI/MTs/MA), tetap bisa diubah setelahnya.
            </span>
          </label>
        )}

        {error && (
          <p className="alert alert-error wide" role="alert">
            {error}
          </p>
        )}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Perubahan' : 'Buat Program'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Dialog agenda ================= */

function EventDialog({
  program,
  classes,
  teachers,
  initial,
  onClose,
  onSaved,
}: {
  program: Program;
  classes: Row[];
  teachers: Row[];
  initial: RamadhanEvent | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [kind, setKind] = useState(initial?.kind ?? 'sanlat');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [eventDate, setEventDate] = useState(initial?.eventDate ?? program.startDate);
  const [startTime, setStartTime] = useState(initial?.startTime?.slice(0, 5) ?? '');
  const [endTime, setEndTime] = useState(initial?.endTime?.slice(0, 5) ?? '');
  const [location, setLocation] = useState(initial?.location ?? '');
  const [classId, setClassId] = useState(initial?.classId ?? '');
  const [teacherId, setTeacherId] = useState(initial?.teacherId ?? '');
  const [speakerName, setSpeakerName] = useState(initial?.speakerName ?? '');
  const [theme, setTheme] = useState(initial?.theme ?? '');
  const [audience, setAudience] = useState(initial?.audience ?? 'semua');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload: Row = {
      programId: program.id,
      kind,
      title: title.trim(),
      eventDate,
      startTime: startTime || null,
      endTime: endTime || null,
      location: location.trim() || null,
      classId: classId || null,
      teacherId: teacherId || null,
      speakerName: speakerName.trim() || null,
      theme: theme.trim() || null,
      audience,
      description: description.trim() || null,
    };
    try {
      if (initial) await apiJson(`/api/ramadhan/events/${initial.id}`, 'PUT', payload);
      else await apiJson('/api/ramadhan/events', 'POST', payload);
      await onSaved(initial ? 'Agenda diperbarui.' : 'Agenda ditambahkan.');
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan agenda.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Agenda' : 'Tambah Agenda'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          Jenis kegiatan
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(EVENT_KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tanggal
          <input
            required
            type="date"
            min={program.startDate}
            max={program.endDate}
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
          />
        </label>
        <label className="wide">
          Judul agenda
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Pesantren Kilat Hari Pertama"
          />
        </label>
        <label>
          Jam mulai
          <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
        </label>
        <label>
          Jam selesai
          <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
        </label>
        <label>
          Tempat
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Aula / Masjid madrasah / daring"
          />
        </label>
        <label>
          Rombel peserta
          <select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Semua rombel unit</option>
            {classes.map((klass) => (
              <option key={s(klass.id)} value={s(klass.id)}>
                {s(klass.name)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Guru penanggung jawab
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">— Belum ditentukan —</option>
            {teachers.map((teacher) => (
              <option key={s(teacher.id)} value={s(teacher.id)}>
                {s(teacher.fullName)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Penceramah (bila ada)
          <input
            value={speakerName}
            onChange={(e) => setSpeakerName(e.target.value)}
            placeholder="Nama ustaz/ustazah"
          />
        </label>
        <label>
          Tema
          <input
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
            placeholder="Keutamaan puasa dan akhlak mulia"
          />
        </label>
        <label>
          Sasaran peserta
          <select value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="semua">Semua siswa</option>
            <option value="muslim">Jalur Islami</option>
            <option value="alternatif">Jalur Alternatif</option>
          </select>
        </label>
        <label className="wide">
          Keterangan
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Perlengkapan yang dibawa, rundown singkat, dan sebagainya."
          />
        </label>
        {error && (
          <p className="alert alert-error wide" role="alert">
            {error}
          </p>
        )}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Perubahan' : 'Tambah Agenda'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Absensi agenda ================= */

function AttendanceDialog({
  program,
  event,
  isAdmin,
  onClose,
  onNotice,
  onError,
}: {
  program: Program;
  event: RamadhanEvent;
  isAdmin: boolean;
  onClose: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [roster, setRoster] = useState<Row[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<{ event: RamadhanEvent; roster: Row[] }>(
        `/api/ramadhan/events/${event.id}/attendance`,
      );
      setRoster(result.roster ?? []);
      setStatuses(
        Object.fromEntries(
          (result.roster ?? [])
            .filter((row) => row.status)
            .map((row) => [s(row.studentId), s(row.status)]),
        ),
      );
      setNotes(
        Object.fromEntries(
          (result.roster ?? [])
            .filter((row) => row.note)
            .map((row) => [s(row.studentId), s(row.note)]),
        ),
      );
    } catch (err) {
      setError(errText(err, 'Gagal memuat daftar peserta agenda ini.'));
    } finally {
      setLoading(false);
    }
  }, [event.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    const records = roster
      .filter((row) => statuses[s(row.studentId)])
      .map((row) => ({
        studentId: s(row.studentId),
        status: statuses[s(row.studentId)],
        note: notes[s(row.studentId)]?.trim() || null,
      }));
    if (records.length === 0) {
      setError('Pilih status minimal satu siswa, atau ketuk Semua Hadir.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiJson(`/api/ramadhan/events/${event.id}/attendance`, 'PUT', { records });
      onNotice(`Absensi "${event.title}" tersimpan di server (${records.length} siswa).`);
      onClose();
    } catch (err) {
      // Penolakan server (mis. bukan PJ/wali rombel ini) ditampilkan apa adanya.
      setError(errText(err, 'Gagal menyimpan absensi.'));
      onError(errText(err, 'Gagal menyimpan absensi.'));
    } finally {
      setSaving(false);
    }
  }

  async function changeTrack(studentId: string, track: string) {
    setError('');
    try {
      await apiJson('/api/ramadhan/participants', 'PUT', {
        programId: program.id,
        studentId,
        track,
      });
      setRoster((current) =>
        current.map((row) => (s(row.studentId) === studentId ? { ...row, track } : row)),
      );
      onNotice(`Jalur peserta diubah menjadi ${labelOf(TRACK_LABELS, track)}.`);
    } catch (err) {
      setError(errText(err, 'Gagal mengubah jalur peserta.'));
    }
  }

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const status of ATTENDANCE_ORDER) {
      result[status] = Object.values(statuses).filter((value) => value === status).length;
    }
    return result;
  }, [statuses]);

  return (
    <Dialog title={`Absensi — ${event.title}`} onClose={onClose} wide>
      <div className="dialog-body">
        <p className="panel-note">
          {fmtDate(event.eventDate)}
          {event.className ? ` · Rombel ${event.className}` : ' · Semua rombel unit'}.
          Status <strong>Berhalangan</strong> bersifat netral dan tidak memerlukan alasan.
        </p>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="loading-note" role="status">Memuat daftar peserta…</p>
        ) : roster.length === 0 ? (
          <div className="empty-state">
            <h3>Daftar peserta kosong</h3>
            <p>
              Belum ada siswa pada sasaran agenda ini. Periksa rombel peserta agenda
              dan data siswa aktif unit ini.
            </p>
          </div>
        ) : (
          <>
            <div className="ramadhan-roster-head">
              <div className="attendance-counts">
                {ATTENDANCE_ORDER.map((status) => (
                  <span key={status} className={`count-chip ramadhan-count-${status}`}>
                    {ATTENDANCE_LABELS[status]} <b>{counts[status]}</b>
                  </span>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() =>
                  setStatuses(
                    Object.fromEntries(roster.map((row) => [s(row.studentId), 'hadir'])),
                  )
                }
              >
                Semua Hadir
              </button>
            </div>
            <ul className="ramadhan-roster">
              {roster.map((row) => {
                const studentId = s(row.studentId);
                return (
                  <li key={studentId}>
                    <div className="ramadhan-roster-name">
                      <strong className="ellipsis">{s(row.fullName)}</strong>
                      <small className="ellipsis">
                        {row.className ? `Rombel ${s(row.className)} · ` : ''}
                        {labelOf(TRACK_LABELS, row.track || 'islami')}
                      </small>
                      {isAdmin && (
                        <label className="ramadhan-track-select">
                          <span className="sr-only">Jalur peserta {s(row.fullName)}</span>
                          <select
                            value={s(row.track) || 'islami'}
                            onChange={(e) => void changeTrack(studentId, e.target.value)}
                            aria-label={`Jalur peserta ${s(row.fullName)}`}
                          >
                            <option value="islami">Jalur Islami</option>
                            <option value="alternatif">Jalur Alternatif</option>
                          </select>
                        </label>
                      )}
                    </div>
                    <div className="status-buttons" role="group" aria-label={`Status ${s(row.fullName)}`}>
                      {ATTENDANCE_ORDER.map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={
                            statuses[studentId] === status
                              ? `status-btn aktif ramadhan-st-${status}`
                              : 'status-btn'
                          }
                          aria-pressed={statuses[studentId] === status}
                          onClick={() =>
                            setStatuses((current) => ({ ...current, [studentId]: status }))
                          }
                        >
                          {ATTENDANCE_LABELS[status]}
                        </button>
                      ))}
                    </div>
                    <label className="roster-note">
                      <span className="sr-only">Catatan {s(row.fullName)} (boleh kosong)</span>
                      <input
                        value={notes[studentId] ?? ''}
                        onChange={(e) =>
                          setNotes((current) => ({ ...current, [studentId]: e.target.value }))
                        }
                        placeholder="Catatan (boleh kosong, termasuk untuk berhalangan)"
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="dialog-footer sticky-footer">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Batal
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>
                {saving ? 'Menyimpan…' : 'Simpan Absensi Sekali'}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ================= Dialog kelompok ================= */

function StudentChecklist({
  students,
  selected,
  onToggle,
  emptyText,
}: {
  students: Row[];
  selected: string[];
  onToggle: (studentId: string, checked: boolean) => void;
  emptyText: string;
}) {
  const [query, setQuery] = useState('');
  const visible = students.filter(
    (student) =>
      !query.trim() ||
      s(student.fullName).toLowerCase().includes(query.trim().toLowerCase()) ||
      s(student.className).toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (students.length === 0) return <p className="panel-note">{emptyText}</p>;
  return (
    <div className="ramadhan-checklist">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Cari nama siswa atau rombel…"
        aria-label="Cari siswa"
      />
      <ul>
        {visible.map((student) => {
          const id = s(student.id);
          return (
            <li key={id}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={selected.includes(id)}
                  onChange={(e) => onToggle(id, e.target.checked)}
                />
                <span className="ramadhan-check-text">
                  <strong className="ellipsis">{s(student.fullName)}</strong>
                  <small className="ellipsis">
                    {student.className ? `Rombel ${s(student.className)}` : 'Belum ada rombel'}
                  </small>
                </span>
              </label>
            </li>
          );
        })}
        {visible.length === 0 && <li className="panel-note">Tidak ada siswa yang cocok.</li>}
      </ul>
    </div>
  );
}

function GroupDialog({
  program,
  classes,
  teachers,
  students,
  initial,
  onClose,
  onSaved,
}: {
  program: Program;
  classes: Row[];
  teachers: Row[];
  students: Row[];
  initial: RamadhanGroup | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [classId, setClassId] = useState(initial?.classId ?? '');
  const [mentorTeacherId, setMentorTeacherId] = useState(initial?.mentorTeacherId ?? '');
  const [targetLabel, setTargetLabel] = useState(initial?.targetLabel ?? '');
  const [targetJuzFrom, setTargetJuzFrom] = useState(
    initial?.targetJuzFrom ? String(initial.targetJuzFrom) : '',
  );
  const [targetJuzTo, setTargetJuzTo] = useState(
    initial?.targetJuzTo ? String(initial.targetJuzTo) : '',
  );
  const [targetPages, setTargetPages] = useState(
    initial?.targetPages ? String(initial.targetPages) : '',
  );
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const candidateStudents = classId
    ? students.filter((student) => s(student.classId) === classId)
    : students;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload: Row = {
      programId: program.id,
      classId: classId || null,
      name: name.trim(),
      mentorTeacherId: mentorTeacherId || null,
      targetLabel: targetLabel.trim() || null,
      targetJuzFrom: targetJuzFrom ? Number(targetJuzFrom) : null,
      targetJuzTo: targetJuzTo ? Number(targetJuzTo) : null,
      targetPages: targetPages ? Number(targetPages) : null,
    };
    if (!initial) payload.studentIds = studentIds;
    try {
      if (initial) await apiJson(`/api/ramadhan/groups/${initial.id}`, 'PUT', payload);
      else await apiJson('/api/ramadhan/groups', 'POST', payload);
      await onSaved(initial ? 'Kelompok tadarus diperbarui.' : 'Kelompok tadarus dibuat.');
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan kelompok.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Kelompok Tadarus' : 'Buat Kelompok Tadarus'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Nama kelompok
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Kelompok Al-Fatihah"
          />
        </label>
        <label>
          Rombel
          <select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Lintas rombel</option>
            {classes.map((klass) => (
              <option key={s(klass.id)} value={s(klass.id)}>
                {s(klass.name)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mentor
          <select value={mentorTeacherId} onChange={(e) => setMentorTeacherId(e.target.value)}>
            <option value="">— Belum ditentukan —</option>
            {teachers.map((teacher) => (
              <option key={s(teacher.id)} value={s(teacher.id)}>
                {s(teacher.fullName)}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Label target
          <input
            value={targetLabel}
            onChange={(e) => setTargetLabel(e.target.value)}
            placeholder="Khatam 1 juz selama Ramadhan"
          />
        </label>
        <label>
          Target juz dari
          <input type="number" min={1} max={30} value={targetJuzFrom} onChange={(e) => setTargetJuzFrom(e.target.value)} />
        </label>
        <label>
          Target juz sampai
          <input type="number" min={1} max={30} value={targetJuzTo} onChange={(e) => setTargetJuzTo(e.target.value)} />
        </label>
        <label>
          Target halaman
          <input type="number" min={1} value={targetPages} onChange={(e) => setTargetPages(e.target.value)} />
        </label>
        {!initial && (
          <fieldset className="wide ramadhan-phase-editor">
            <legend>Anggota awal ({studentIds.length} dipilih)</legend>
            <StudentChecklist
              students={candidateStudents}
              selected={studentIds}
              onToggle={(id, checked) =>
                setStudentIds((current) =>
                  checked ? [...current, id] : current.filter((item) => item !== id),
                )
              }
              emptyText="Belum ada data siswa pada unit ini. Kelompok tetap bisa dibuat, anggota ditambahkan kemudian."
            />
          </fieldset>
        )}
        {error && (
          <p className="alert alert-error wide" role="alert">
            {error}
          </p>
        )}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Perubahan' : 'Buat Kelompok'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function GroupDetailDialog({
  groupId,
  isAdmin,
  isTeacher,
  students,
  onClose,
  onChanged,
  onNotice,
  onError,
}: {
  groupId: string;
  isAdmin: boolean;
  isTeacher: boolean;
  students: Row[];
  onClose: () => void;
  onChanged: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [group, setGroup] = useState<RamadhanGroup | null>(null);
  const [members, setMembers] = useState<Row[]>([]);
  const [records, setRecords] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addIds, setAddIds] = useState<string[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);

  // Form capaian
  const [recordStudentId, setRecordStudentId] = useState('');
  const [recordDate, setRecordDate] = useState(todayLocal());
  const [juz, setJuz] = useState('');
  const [pageFrom, setPageFrom] = useState('');
  const [pageTo, setPageTo] = useState('');
  const [surah, setSurah] = useState('');
  const [ayatFrom, setAyatFrom] = useState('');
  const [ayatTo, setAyatTo] = useState('');
  const [recordNote, setRecordNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<{
        group: RamadhanGroup;
        members: Row[];
        records: Row[];
      }>(`/api/ramadhan/groups/${groupId}`);
      setGroup(result.group);
      setMembers(result.members ?? []);
      setRecords(
        [...(result.records ?? [])].sort((a, b) =>
          s(b.recordDate).localeCompare(s(a.recordDate)),
        ),
      );
      setRecordStudentId((current) =>
        current && (result.members ?? []).some((m) => s(m.studentId) === current)
          ? current
          : s(result.members?.[0]?.studentId),
      );
    } catch (err) {
      setError(errText(err, 'Gagal memuat kelompok tadarus.'));
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  const memberIds = new Set(members.map((member) => s(member.studentId)));
  const candidates = students.filter((student) => !memberIds.has(s(student.id)));

  async function addMembers() {
    if (addIds.length === 0) return;
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ramadhan/groups/${groupId}/members`, 'POST', { studentIds: addIds });
      setAddIds([]);
      setShowAdd(false);
      onNotice(`${addIds.length} anggota ditambahkan ke kelompok.`);
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal menambahkan anggota.'));
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: Row) {
    if (!window.confirm(`Keluarkan ${s(member.fullName)} dari kelompok ini?`)) return;
    setError('');
    try {
      await apiJson(`/api/ramadhan/groups/${groupId}/members/${s(member.studentId)}`, 'DELETE');
      onNotice(`${s(member.fullName)} dikeluarkan dari kelompok.`);
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal mengeluarkan anggota.'));
    }
  }

  async function saveRecord(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ramadhan/groups/${groupId}/records`, 'POST', {
        studentId: recordStudentId,
        recordDate,
        juz: juz ? Number(juz) : null,
        pageFrom: pageFrom ? Number(pageFrom) : null,
        pageTo: pageTo ? Number(pageTo) : null,
        surah: surah.trim() || null,
        ayatFrom: ayatFrom ? Number(ayatFrom) : null,
        ayatTo: ayatTo ? Number(ayatTo) : null,
        note: recordNote.trim() || null,
      });
      setRecordNote('');
      onNotice('Capaian tadarus dicatat.');
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal mencatat capaian. Bila bukan mentor kelompok ini, server menolak.'));
      onError(errText(err, 'Gagal mencatat capaian tadarus.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={group ? `Kelompok ${group.name}` : 'Kelompok Tadarus'} onClose={onClose} wide>
      <div className="dialog-body">
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="loading-note" role="status">Memuat kelompok…</p>
        ) : !group ? (
          <p className="panel-note">Kelompok tidak ditemukan atau tidak bisa dibuka.</p>
        ) : (
          <>
            <p className="panel-note">
              {group.className ? `Rombel ${group.className} · ` : 'Lintas rombel · '}
              Mentor: {group.mentorName ?? 'belum ditentukan'} · Target: {targetText(group)}
            </p>

            <section aria-labelledby="kelompok-anggota">
              <div className="ramadhan-subhead-row">
                <h4 id="kelompok-anggota" className="ellipsis">Anggota ({members.length})</h4>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setShowAdd((value) => !value)}
                  >
                    {showAdd ? 'Tutup' : 'Tambah Anggota'}
                  </button>
                )}
              </div>
              {showAdd && isAdmin && (
                <div className="ramadhan-add-members">
                  <StudentChecklist
                    students={candidates}
                    selected={addIds}
                    onToggle={(id, checked) =>
                      setAddIds((current) =>
                        checked ? [...current, id] : current.filter((item) => item !== id),
                      )
                    }
                    emptyText="Semua siswa unit ini sudah menjadi anggota, atau data siswa belum tersedia."
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || addIds.length === 0}
                    onClick={() => void addMembers()}
                  >
                    Tambahkan {addIds.length > 0 ? `${addIds.length} ` : ''}Anggota
                  </button>
                </div>
              )}
              {members.length === 0 ? (
                <p className="panel-note">
                  Belum ada anggota.{isAdmin ? ' Ketuk Tambah Anggota untuk memasukkan siswa.' : ''}
                </p>
              ) : (
                <ul className="portal-list">
                  {members.map((member) => (
                    <li key={s(member.studentId)}>
                      <span className="portal-list-main">
                        <strong>{s(member.fullName)}</strong>
                        <small>{member.className ? `Rombel ${s(member.className)}` : ''}</small>
                      </span>
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small btn-danger"
                          onClick={() => void removeMember(member)}
                        >
                          Keluarkan
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {(isAdmin || isTeacher) && (
              <form className="ramadhan-record-form" onSubmit={saveRecord}>
                <h4>Catat Capaian Tadarus</h4>
                <div className="dialog-form ramadhan-record-grid">
                  <label>
                    Siswa
                    <select
                      required
                      value={recordStudentId}
                      onChange={(e) => setRecordStudentId(e.target.value)}
                    >
                      <option value="">— Pilih anggota —</option>
                      {members.map((member) => (
                        <option key={s(member.studentId)} value={s(member.studentId)}>
                          {s(member.fullName)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Tanggal
                    <input type="date" required value={recordDate} onChange={(e) => setRecordDate(e.target.value)} />
                  </label>
                  <label>
                    Juz
                    <input type="number" min={1} max={30} value={juz} onChange={(e) => setJuz(e.target.value)} />
                  </label>
                  <label>
                    Halaman dari
                    <input type="number" min={1} value={pageFrom} onChange={(e) => setPageFrom(e.target.value)} />
                  </label>
                  <label>
                    Halaman sampai
                    <input type="number" min={1} value={pageTo} onChange={(e) => setPageTo(e.target.value)} />
                  </label>
                  <label>
                    Surat
                    <input value={surah} onChange={(e) => setSurah(e.target.value)} placeholder="Al-Baqarah" />
                  </label>
                  <label>
                    Ayat dari
                    <input type="number" min={1} value={ayatFrom} onChange={(e) => setAyatFrom(e.target.value)} />
                  </label>
                  <label>
                    Ayat sampai
                    <input type="number" min={1} value={ayatTo} onChange={(e) => setAyatTo(e.target.value)} />
                  </label>
                  <label className="wide">
                    Catatan mentor
                    <input
                      value={recordNote}
                      onChange={(e) => setRecordNote(e.target.value)}
                      placeholder="Bacaan lancar, lanjutkan halaman berikutnya"
                    />
                  </label>
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy || members.length === 0}>
                  {busy ? 'Menyimpan…' : 'Simpan Capaian'}
                </button>
                {members.length === 0 && (
                  <p className="panel-note">Tambahkan anggota dulu sebelum mencatat capaian.</p>
                )}
              </form>
            )}

            <section aria-labelledby="kelompok-capaian">
              <h4 id="kelompok-capaian">Riwayat Capaian ({records.length})</h4>
              {records.length === 0 ? (
                <p className="panel-note">Belum ada capaian tercatat untuk kelompok ini.</p>
              ) : (
                <ul className="portal-list">
                  {records.map((record) => (
                    <li key={s(record.id)}>
                      <span className="portal-list-main">
                        <strong>{s(record.studentName)}</strong>
                        <small>
                          {fmtDateShort(record.recordDate)}
                          {record.juz ? ` · Juz ${s(record.juz)}` : ''}
                          {record.pageFrom
                            ? ` · hal. ${s(record.pageFrom)}${record.pageTo ? `–${s(record.pageTo)}` : ''}`
                            : ''}
                          {record.surah
                            ? ` · ${s(record.surah)}${record.ayatFrom ? ` ayat ${s(record.ayatFrom)}${record.ayatTo ? `–${s(record.ayatTo)}` : ''}` : ''}`
                            : ''}
                          {record.note ? ` · ${s(record.note)}` : ''}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ================= Jurnal mutaba'ah + antrean offline ================= */

const JOURNAL_QUEUE_KEY = 'lms-madrasah-antrean-jurnal-ramadhan';

interface QueuedJournal {
  queuedAt: string;
  payload: Row;
}

function readJournalQueue(): QueuedJournal[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(JOURNAL_QUEUE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJournalQueue(queue: QueuedJournal[]) {
  localStorage.setItem(JOURNAL_QUEUE_KEY, JSON.stringify(queue));
}

function newClientId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `jurnal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function ChoiceRow({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ramadhan-choice">
      <span className="ramadhan-choice-label">{label}</span>
      <div className="status-buttons ramadhan-choice-buttons" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={
              value === option.value
                ? `status-btn aktif ramadhan-choice-${option.value}`
                : 'status-btn'
            }
            aria-pressed={value === option.value}
            onClick={() => onChange(value === option.value ? '' : option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface JournalData {
  student: Row;
  entries: Row[];
  verifications: Row[];
}

function JournalSection({
  program,
  studentId,
  studentName,
  isGuardian,
  isTeacherHelp,
  onCertificate,
  onNotice,
  onError,
}: {
  program: Program;
  studentId: string;
  studentName: string;
  isGuardian?: boolean;
  isTeacherHelp?: boolean;
  onCertificate?: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const today = todayLocal();
  const defaultDate =
    today < program.startDate ? program.startDate : today > program.endDate ? program.endDate : today;
  const [date, setDate] = useState(defaultDate);
  const [data, setData] = useState<JournalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [queue, setQueue] = useState<QueuedJournal[]>(() => readJournalQueue());
  const flushing = useRef(false);

  // Isi form
  const [fasting, setFasting] = useState('');
  const [prayers, setPrayers] = useState<Record<string, string>>({});
  const [tarawih, setTarawih] = useState('');
  const [tarawihRakaat, setTarawihRakaat] = useState('');
  const [kultumTheme, setKultumTheme] = useState('');
  const [kultumSummary, setKultumSummary] = useState('');
  const [mosqueName, setMosqueName] = useState('');
  const [speakerName, setSpeakerName] = useState('');
  const [tadarusSurah, setTadarusSurah] = useState('');
  const [tadarusAyat, setTadarusAyat] = useState('');
  const [sedekah, setSedekah] = useState(false);
  const [helpParents, setHelpParents] = useState(false);
  const [kebaikan, setKebaikan] = useState('');
  const [refleksi, setRefleksi] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [verifying, setVerifying] = useState(false);

  const track = s(data?.student.track) || 'islami';
  const alternatif = track === 'alternatif';

  const fillForm = useCallback((entry: Row | null) => {
    setFasting(s(entry?.fasting));
    const entryPrayers = asRow(entry?.prayers);
    setPrayers(
      Object.fromEntries(PRAYERS.map((prayer) => [prayer.key, s(entryPrayers[prayer.key])])),
    );
    setTarawih(s(entry?.tarawih));
    setTarawihRakaat(entry?.tarawihRakaat ? String(entry.tarawihRakaat) : '');
    setKultumTheme(s(entry?.kultumTheme));
    setKultumSummary(s(entry?.kultumSummary));
    setMosqueName(s(entry?.mosqueName));
    setSpeakerName(s(entry?.speakerName));
    setTadarusSurah(s(entry?.tadarusSurah));
    setTadarusAyat(s(entry?.tadarusAyat));
    setSedekah(entry?.sedekah === true);
    setHelpParents(entry?.helpParents === true);
    setKebaikan(s(entry?.kebaikan));
    setRefleksi(s(entry?.refleksi));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ programId: program.id, studentId });
      const result = await apiFetch<JournalData>(`/api/ramadhan/journal?${params}`);
      setData({
        student: result.student ?? {},
        entries: [...(result.entries ?? [])].sort((a, b) =>
          s(b.journalDate).localeCompare(s(a.journalDate)),
        ),
        verifications: [...(result.verifications ?? [])].sort((a, b) =>
          s(b.weekStart).localeCompare(s(a.weekStart)),
        ),
      });
    } catch (err) {
      setData(null);
      setError(errText(err, 'Gagal memuat jurnal.'));
    } finally {
      setLoading(false);
    }
  }, [program.id, studentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const entry = data.entries.find((item) => s(item.journalDate).slice(0, 10) === date) ?? null;
    fillForm(entry);
  }, [data, date, fillForm]);

  const flushQueue = useCallback(async () => {
    if (flushing.current) return;
    const pending = readJournalQueue();
    if (pending.length === 0) return;
    flushing.current = true;
    const remaining: QueuedJournal[] = [];
    let sent = 0;
    for (const item of pending) {
      try {
        await apiJson('/api/ramadhan/journal', 'PUT', item.payload);
        sent += 1;
      } catch (err) {
        if (err instanceof ApiClientError) {
          setError(`Antrean jurnal ditolak server: ${err.message}`);
          onError(`Antrean jurnal ditolak server: ${err.message}`);
        } else {
          remaining.push(item);
        }
      }
    }
    writeJournalQueue(remaining);
    setQueue(remaining);
    flushing.current = false;
    if (sent > 0) {
      onNotice(`${sent} antrean jurnal terkirim ke server.`);
      await load();
    }
  }, [load, onError, onNotice]);

  useEffect(() => {
    void flushQueue();
    const onOnline = () => void flushQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushQueue]);

  const queuedForThisDate = queue.some(
    (item) =>
      s(item.payload.programId) === program.id &&
      s(item.payload.studentId) === studentId &&
      s(item.payload.journalDate) === date,
  );
  const savedEntry = data?.entries.find((item) => s(item.journalDate).slice(0, 10) === date);
  const weekStart = mondayOf(date);
  const verifiedThisWeek = (data?.verifications ?? []).some(
    (item) => s(item.weekStart).slice(0, 10) === weekStart,
  );

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const payload: Row = {
      programId: program.id,
      studentId,
      journalDate: date,
      clientId: newClientId(),
      fasting: fasting || null,
      prayers: Object.fromEntries(
        PRAYERS.map((prayer) => [prayer.key, prayers[prayer.key] || null]),
      ),
      tarawih: tarawih || null,
      tarawihRakaat:
        (tarawih === 'jamaah' || tarawih === 'sendiri') && tarawihRakaat
          ? Number(tarawihRakaat)
          : null,
      kultumTheme: kultumTheme.trim() || null,
      kultumSummary: kultumSummary.trim() || null,
      mosqueName: mosqueName.trim() || null,
      speakerName: speakerName.trim() || null,
      tadarusSurah: tadarusSurah.trim() || null,
      tadarusAyat: tadarusAyat.trim() || null,
      sedekah,
      helpParents,
      kebaikan: kebaikan.trim() || null,
      refleksi: refleksi.trim() || null,
    };
    setSaving(true);
    setError('');
    try {
      await apiJson('/api/ramadhan/journal', 'PUT', payload);
      onNotice(`Jurnal ${fmtDateShort(date)} tersimpan di server.`);
      await load();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        const next = [
          ...readJournalQueue().filter(
            (item) =>
              !(
                s(item.payload.programId) === program.id &&
                s(item.payload.studentId) === studentId &&
                s(item.payload.journalDate) === date
              ),
          ),
          { queuedAt: new Date().toISOString(), payload },
        ];
        writeJournalQueue(next);
        setQueue(next);
        onNotice(
          'Jaringan terputus. Jurnal masuk antrean di perangkat ini dan akan dikirim otomatis saat tersambung — belum tersimpan di server.',
        );
      }
    } finally {
      setSaving(false);
    }
  }

  async function verifyWeek() {
    setVerifying(true);
    setError('');
    try {
      await apiJson('/api/ramadhan/journal/verify', 'POST', {
        programId: program.id,
        studentId,
        weekStart,
        note: verifyNote.trim() || null,
      });
      setVerifyNote('');
      onNotice(
        `Verifikasi pekan ${fmtDateShort(weekStart)} tercatat atas nama akun Anda. Terima kasih sudah mendampingi.`,
      );
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal mencatat verifikasi pekanan.'));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <section className="panel portal-panel" aria-labelledby="ramadhan-jurnal">
      <header>
        <h2 id="ramadhan-jurnal" className="ellipsis">
          {isTeacherHelp
            ? `Bantu Input Jurnal — ${studentName}`
            : isGuardian
              ? `Jurnal Mutaba’ah ${studentName}`
              : 'Jurnal Mutaba’ah Saya'}
        </h2>
        <div className="header-chips">
          <span className="chip chip-small">{labelOf(TRACK_LABELS, track)}</span>
          {onCertificate && (
            <button type="button" className="btn btn-ghost btn-small" onClick={onCertificate}>
              Sertifikat
            </button>
          )}
        </div>
      </header>

      <p className="panel-note ramadhan-privacy">
        Jurnal ini catatan pendampingan, bukan penilaian kesalehan — tidak ada
        peringkat dan tidak dibandingkan dengan siswa lain. Isi hanya terlihat
        oleh siswa, orang tua, wali kelas, dan admin madrasah. Status
        berhalangan dicatat netral tanpa perlu alasan.
      </p>

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {queue.length > 0 && (
        <p className="alert alert-warn" role="status">
          {queue.length} jurnal menunggu terkirim dari perangkat ini — belum
          tersimpan di server. Jangan hapus data peramban sebelum terkirim.
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void flushQueue()}>
            Kirim Sekarang
          </button>
        </p>
      )}

      <div className="master-filters">
        <label className="select-field">
          Tanggal jurnal
          <input
            type="date"
            min={program.startDate}
            max={program.endDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <span className="master-total">
          {fmtDate(date)}
          {queuedForThisDate
            ? ' · ada antrean belum terkirim untuk tanggal ini'
            : savedEntry
              ? ` · sudah terisi${savedEntry.filledByRole ? ` (diisi ${labelOf({ student: 'siswa', guardian: 'orang tua', teacher: 'guru', admin: 'admin' }, savedEntry.filledByRole)})` : ''}`
              : ' · belum terisi'}
        </span>
        {date !== defaultDate && (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setDate(defaultDate)}>
            Ke Hari Ini
          </button>
        )}
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat jurnal…</p>
      ) : (
        <form className="ramadhan-journal-form" onSubmit={save}>
          {alternatif ? (
            <>
              <p className="panel-note">
                Jalur alternatif: catat kebaikan, refleksi, dan bimbingan rohani
                hari ini. Tidak ada kolom ibadah yang wajib diisi.
              </p>
              <div className="dialog-form ramadhan-journal-grid">
                <label>
                  Tema bimbingan rohani
                  <input value={kultumTheme} onChange={(e) => setKultumTheme(e.target.value)} placeholder="Tema bimbingan hari ini" />
                </label>
                <label>
                  Pembimbing
                  <input value={speakerName} onChange={(e) => setSpeakerName(e.target.value)} placeholder="Nama pembimbing" />
                </label>
                <label className="wide">
                  Ringkasan bimbingan
                  <textarea rows={3} value={kultumSummary} onChange={(e) => setKultumSummary(e.target.value)} />
                </label>
              </div>
            </>
          ) : (
            <>
              <ChoiceRow label="Puasa hari ini" options={FASTING_OPTIONS} value={fasting} onChange={setFasting} />
              <fieldset className="ramadhan-prayers">
                <legend>Shalat lima waktu</legend>
                {PRAYERS.map((prayer) => (
                  <ChoiceRow
                    key={prayer.key}
                    label={prayer.label}
                    options={PRAYER_OPTIONS}
                    value={prayers[prayer.key] ?? ''}
                    onChange={(value) =>
                      setPrayers((current) => ({ ...current, [prayer.key]: value }))
                    }
                  />
                ))}
              </fieldset>
              <ChoiceRow
                label="Shalat tarawih"
                options={PRAYER_OPTIONS}
                value={tarawih}
                onChange={setTarawih}
              />
              {(tarawih === 'jamaah' || tarawih === 'sendiri') && (
                <div className="ramadhan-tarawih">
                  <label className="ramadhan-rakaat">
                    Jumlah rakaat (bebas)
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={tarawihRakaat}
                      onChange={(e) => setTarawihRakaat(e.target.value)}
                      placeholder="11 / 23 / lainnya"
                    />
                  </label>
                </div>
              )}
              <div className="dialog-form ramadhan-journal-grid">
                <label>
                  Tema kultum
                  <input value={kultumTheme} onChange={(e) => setKultumTheme(e.target.value)} placeholder="Tema kultum malam ini" />
                </label>
                <label>
                  Masjid / musala
                  <input value={mosqueName} onChange={(e) => setMosqueName(e.target.value)} placeholder="Nama masjid" />
                </label>
                <label>
                  Penceramah
                  <input value={speakerName} onChange={(e) => setSpeakerName(e.target.value)} placeholder="Nama penceramah" />
                </label>
                <label>
                  Tadarus — surat
                  <input value={tadarusSurah} onChange={(e) => setTadarusSurah(e.target.value)} placeholder="Al-Baqarah" />
                </label>
                <label>
                  Tadarus — ayat
                  <input value={tadarusAyat} onChange={(e) => setTadarusAyat(e.target.value)} placeholder="1–20" />
                </label>
                <label className="wide">
                  Ringkasan kultum
                  <textarea rows={3} value={kultumSummary} onChange={(e) => setKultumSummary(e.target.value)} placeholder="Satu-dua kalimat isi kultum yang berkesan" />
                </label>
              </div>
            </>
          )}

          <div className="ramadhan-good-deeds">
            <label className="check-label">
              <input type="checkbox" checked={sedekah} onChange={(e) => setSedekah(e.target.checked)} />
              <span>Bersedekah / berbagi hari ini</span>
            </label>
            <label className="check-label">
              <input type="checkbox" checked={helpParents} onChange={(e) => setHelpParents(e.target.checked)} />
              <span>Membantu orang tua di rumah</span>
            </label>
          </div>
          <div className="dialog-form ramadhan-journal-grid">
            <label className="wide">
              Kebaikan hari ini
              <textarea rows={2} value={kebaikan} onChange={(e) => setKebaikan(e.target.value)} placeholder="Kebaikan kecil yang dilakukan hari ini" />
            </label>
            <label className="wide">
              Refleksi
              <textarea rows={2} value={refleksi} onChange={(e) => setRefleksi(e.target.value)} placeholder="Apa yang dirasakan dan ingin diperbaiki besok" />
            </label>
          </div>
          <button type="submit" className="btn btn-primary ramadhan-journal-save" disabled={saving}>
            {saving ? 'Menyimpan…' : `Simpan Jurnal ${fmtDateShort(date)}`}
          </button>
        </form>
      )}

      {isGuardian && (
        <section className="ramadhan-verify" aria-labelledby="verifikasi-pekanan">
          <h3 id="verifikasi-pekanan">Verifikasi Pekanan Orang Tua</h3>
          <p className="panel-note">
            Pekan {fmtDateShort(weekStart)} – {fmtDateShort(addDays(weekStart, 6))}:{' '}
            {verifiedThisWeek
              ? 'sudah terverifikasi. Terima kasih sudah mendampingi anak.'
              : 'belum terverifikasi. Satu ketukan di bawah mencatat konfirmasi dari akun Anda — tanpa gambar tanda tangan.'}
          </p>
          {!verifiedThisWeek && (
            <div className="ramadhan-verify-row">
              <label className="ramadhan-verify-note">
                <span className="sr-only">Catatan verifikasi (boleh kosong)</span>
                <input
                  value={verifyNote}
                  onChange={(e) => setVerifyNote(e.target.value)}
                  placeholder="Catatan untuk wali kelas (boleh kosong)"
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                disabled={verifying}
                onClick={() => void verifyWeek()}
              >
                {verifying ? 'Mencatat…' : 'Saya Konfirmasi Jurnal Pekan Ini'}
              </button>
            </div>
          )}
        </section>
      )}

      <div className="ramadhan-journal-history">
        <section aria-labelledby="riwayat-jurnal">
          <h3 id="riwayat-jurnal">Riwayat Jurnal ({data?.entries.length ?? 0} hari terisi)</h3>
          {!data || data.entries.length === 0 ? (
            <p className="panel-note">Belum ada jurnal terisi pada program ini.</p>
          ) : (
            <ul className="portal-list">
              {data.entries.map((entry) => (
                <li key={s(entry.id) || s(entry.journalDate)}>
                  <span className="portal-list-main">
                    <strong>{fmtDate(entry.journalDate)}</strong>
                    <small>
                      {entry.track === 'alternatif'
                        ? 'Jalur alternatif'
                        : entry.fasting
                          ? `Puasa: ${labelOf({ penuh: 'penuh', setengah: 'setengah hari', berhalangan: 'berhalangan', tidak: 'tidak' }, entry.fasting)}`
                          : 'Puasa belum dicatat'}
                      {entry.tarawih === 'jamaah' || entry.tarawih === 'sendiri' ? ' · tarawih' : ''}
                      {entry.tadarusSurah ? ` · tadarus ${s(entry.tadarusSurah)}` : ''}
                      {entry.kebaikan ? ` · ${s(entry.kebaikan)}` : ''}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setDate(s(entry.journalDate).slice(0, 10))}
                  >
                    Buka
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="riwayat-verifikasi">
          <h3 id="riwayat-verifikasi">Verifikasi Orang Tua</h3>
          {!data || data.verifications.length === 0 ? (
            <p className="panel-note">Belum ada verifikasi pekanan tercatat.</p>
          ) : (
            <ul className="portal-list">
              {data.verifications.map((item, index) => (
                <li key={`${s(item.weekStart)}-${index}`}>
                  <span className="portal-list-main">
                    <strong>Pekan {fmtDateShort(item.weekStart)}</strong>
                    <small>
                      Terverifikasi{item.verifiedAt ? ` · ${fmtDateShort(item.verifiedAt)}` : ''}
                      {item.note ? ` · ${s(item.note)}` : ''}
                    </small>
                  </span>
                  <span className="chip chip-small chip-ok">Terverifikasi</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}

/* ================= Jurnal rombel (guru) ================= */

function TeacherJournalSection({
  program,
  classes,
  homeroomClasses,
  onNotice,
  onError,
}: {
  program: Program;
  classes: Row[];
  homeroomClasses: Row[];
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const today = todayLocal();
  const defaultDate =
    today < program.startDate ? program.startDate : today > program.endDate ? program.endDate : today;
  const options = homeroomClasses.length > 0 ? homeroomClasses : classes;
  const [classId, setClassId] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [students, setStudents] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [helpStudent, setHelpStudent] = useState<Row | null>(null);

  useEffect(() => {
    if (options.length > 0 && !options.some((klass) => s(klass.id) === classId)) {
      setClassId(s(options[0].id));
    }
  }, [options, classId]);

  const load = useCallback(async () => {
    if (!classId) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ programId: program.id, classId, date });
      const result = await apiFetch<{ students: Row[] }>(
        `/api/ramadhan/journal/class?${params}`,
      );
      setStudents(result.students ?? []);
    } catch (err) {
      setStudents([]);
      setError(errText(err, 'Gagal memuat matriks jurnal rombel.'));
    } finally {
      setLoading(false);
    }
  }, [program.id, classId, date]);

  useEffect(() => {
    void load();
  }, [load]);

  const filled = students.filter((student) => student.entry).length;

  return (
    <div className="ramadhan-teacher-journal">
      <section className="panel portal-panel" aria-labelledby="jurnal-rombel">
        <header>
          <h2 id="jurnal-rombel">Jurnal Rombel Perwalian</h2>
          <span className="chip chip-small">
            {filled}/{students.length} terisi pada {fmtDateShort(date)}
          </span>
        </header>
        <p className="panel-note">
          Matriks keterisian untuk pendampingan — bukan peringkat. Ketuk
          &ldquo;Bantu Input&rdquo; untuk menyalin jurnal kertas siswa ke aplikasi.
          {homeroomClasses.length === 0 &&
            ' Anda belum tercatat sebagai wali kelas; daftar rombel unit ditampilkan dan server yang menentukan hak aksesnya.'}
        </p>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        <div className="master-filters">
          <label className="select-field">
            Rombel
            <select value={classId} onChange={(e) => setClassId(e.target.value)}>
              {options.length === 0 && <option value="">Belum ada rombel</option>}
              {options.map((klass) => (
                <option key={s(klass.id)} value={s(klass.id)}>
                  {s(klass.name)}
                  {homeroomClasses.some((item) => s(item.id) === s(klass.id))
                    ? ' (perwalian Anda)'
                    : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            Tanggal
            <input
              type="date"
              min={program.startDate}
              max={program.endDate}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void load()}>
            Muat Ulang
          </button>
        </div>
        {loading ? (
          <p className="loading-note" role="status">Memuat jurnal rombel…</p>
        ) : students.length === 0 ? (
          <p className="panel-note">Belum ada siswa pada rombel ini untuk program tersebut.</p>
        ) : (
          <ul className="portal-list">
            {students.map((student) => {
              const entry = student.entry ? asRow(student.entry) : null;
              return (
                <li key={s(student.studentId)}>
                  <span className="portal-list-main">
                    <strong>{s(student.fullName)}</strong>
                    <small>
                      {labelOf(TRACK_LABELS, student.track || 'islami')}
                      {entry
                        ? entry.fasting
                          ? ` · puasa ${labelOf({ penuh: 'penuh', setengah: 'setengah hari', berhalangan: 'berhalangan', tidak: 'tidak' }, entry.fasting)}`
                          : ' · terisi'
                        : ' · belum terisi'}
                      {student.verifiedThisWeek ? ' · pekan ini terverifikasi orang tua' : ''}
                    </small>
                  </span>
                  <span className={entry ? 'chip chip-small chip-ok' : 'chip chip-small'}>
                    {entry ? 'Terisi' : 'Belum'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setHelpStudent(student)}
                  >
                    Bantu Input
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {helpStudent && (
        <JournalSection
          key={`${program.id}-${s(helpStudent.studentId)}`}
          program={program}
          studentId={s(helpStudent.studentId)}
          studentName={s(helpStudent.fullName)}
          isTeacherHelp
          onNotice={(message) => {
            onNotice(message);
            void load();
          }}
          onError={onError}
        />
      )}
    </div>
  );
}

/* ================= Rekap & ekspor ================= */

const RECAP_COLUMNS: Array<{ key: string; label: string }> = [
  { key: 'hadir', label: 'Hadir' },
  { key: 'izin', label: 'Izin' },
  { key: 'sakit', label: 'Sakit' },
  { key: 'alpa', label: 'Alpa' },
  { key: 'berhalangan', label: 'Berhalangan' },
  { key: 'journalFilled', label: 'Jurnal Terisi' },
  { key: 'puasaPenuh', label: 'Puasa Penuh' },
  { key: 'puasaSetengah', label: 'Puasa Setengah' },
  { key: 'berhalanganPuasa', label: 'Berhalangan Puasa' },
  { key: 'tarawihCount', label: 'Tarawih' },
  { key: 'tadarusEntries', label: 'Catatan Tadarus' },
  { key: 'verifiedWeeks', label: 'Pekan Terverifikasi' },
];

function RecapSection({
  program,
  isAdmin,
  isLeader,
  isTeacher,
  classes,
  homeroomClasses,
  focusStudentId,
  focusStudentName,
  onCertificate,
  onError,
  onNotice,
}: {
  program: Program;
  isAdmin: boolean;
  isLeader: boolean;
  isTeacher: boolean;
  classes: Row[];
  homeroomClasses: Row[];
  focusStudentId: string;
  focusStudentName: string;
  onCertificate: (studentId: string) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const isStaff = isAdmin || isLeader || isTeacher;
  const classOptions = isTeacher && homeroomClasses.length > 0 ? homeroomClasses : classes;
  const [classId, setClassId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isTeacher && homeroomClasses.length > 0 && !classId) {
      setClassId(s(homeroomClasses[0].id));
    }
  }, [isTeacher, homeroomClasses, classId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ programId: program.id });
      if (isStaff && classId) params.set('classId', classId);
      const result = await apiFetch<{ rows: Row[]; totals?: Row }>(
        `/api/ramadhan/recap?${params}`,
      );
      setRows(result.rows ?? []);
      setTotals(result.totals ?? null);
    } catch (err) {
      setRows([]);
      setTotals(null);
      setError(errText(err, 'Gagal memuat rekap Ramadhan.'));
    } finally {
      setLoading(false);
    }
  }, [program.id, isStaff, classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleRows = focusStudentId
    ? rows.filter((row) => s(row.studentId) === focusStudentId)
    : rows;

  async function changeTrack(studentId: string, track: string) {
    setError('');
    try {
      await apiJson('/api/ramadhan/participants', 'PUT', {
        programId: program.id,
        studentId,
        track,
      });
      setRows((current) =>
        current.map((row) => (s(row.studentId) === studentId ? { ...row, track } : row)),
      );
      onNotice(`Jalur peserta diubah menjadi ${labelOf(TRACK_LABELS, track)}.`);
    } catch (err) {
      setError(errText(err, 'Gagal mengubah jalur peserta.'));
    }
  }

  function exportRecap(format: 'csv' | 'xlsx') {
    const params = new URLSearchParams({ programId: program.id, format });
    if (classId) params.set('classId', classId);
    void downloadFile(`/api/ramadhan/recap/export?${params}`).catch((err) =>
      onError(errText(err, 'Ekspor rekap gagal.')),
    );
  }

  function exportAttendance(format: 'csv' | 'xlsx') {
    const params = new URLSearchParams({ programId: program.id, format });
    void downloadFile(`/api/ramadhan/attendance/export?${params}`).catch((err) =>
      onError(errText(err, 'Ekspor absensi gagal.')),
    );
  }

  return (
    <section className="panel portal-panel" aria-labelledby="ramadhan-rekap">
      <header>
        <h2 id="ramadhan-rekap" className="ellipsis">
          {focusStudentId ? `Rekap ${focusStudentName}` : 'Rekap Ramadhan'}
        </h2>
        {isStaff && (
          <div className="export-tools">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => exportRecap('xlsx')}>
              Ekspor Rekap Excel
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => exportRecap('csv')}>
              Ekspor Rekap CSV
            </button>
            {(isAdmin || isLeader) && (
              <>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => exportAttendance('xlsx')}>
                  Ekspor Absensi Excel
                </button>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => exportAttendance('csv')}>
                  Ekspor Absensi CSV
                </button>
              </>
            )}
          </div>
        )}
      </header>

      <p className="panel-note">
        Rekap kehadiran kegiatan dan keterisian jurnal untuk pendampingan —
        bukan peringkat dan bukan skor kesalehan. Berhalangan dicatat netral.
      </p>

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}

      {isStaff && (
        <div className="master-filters">
          <label className="select-field">
            Rombel
            <select value={classId} onChange={(e) => setClassId(e.target.value)}>
              {!isTeacher || homeroomClasses.length === 0 ? (
                <option value="">Semua rombel</option>
              ) : null}
              {classOptions.map((klass) => (
                <option key={s(klass.id)} value={s(klass.id)}>
                  {s(klass.name)}
                  {homeroomClasses.some((item) => s(item.id) === s(klass.id))
                    ? ' (perwalian Anda)'
                    : ''}
                </option>
              ))}
            </select>
          </label>
          <span className="master-total">{visibleRows.length} siswa</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void load()}>
            Muat Ulang
          </button>
        </div>
      )}

      {totals && isStaff && (
        <div className="attendance-counts ramadhan-totals" aria-label="Total rekap">
          {RECAP_COLUMNS.filter((column) => totals[column.key] !== undefined).map((column) => (
            <span key={column.key} className="count-chip">
              {column.label} <b>{s(totals[column.key])}</b>
            </span>
          ))}
        </div>
      )}

      {loading ? (
        <p className="loading-note" role="status">Memuat rekap…</p>
      ) : visibleRows.length === 0 ? (
        <div className="empty-state">
          <h3>Rekap masih kosong</h3>
          <p>
            {focusStudentId
              ? 'Belum ada catatan kehadiran atau jurnal pada program ini. Rekap terisi setelah agenda pertama dan jurnal pertama dicatat.'
              : 'Belum ada siswa pada cakupan ini, atau absensi dan jurnal belum dicatat. Rekap terisi otomatis dari absensi agenda dan jurnal mutaba’ah.'}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Muat Ulang Rekap
            </button>
            {focusStudentId && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onCertificate(focusStudentId)}
              >
                Lihat Sertifikat
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="ramadhan-table-wrap">
            <table className="grade-table ramadhan-table">
              <thead>
                <tr>
                  <th className="sticky-col">Siswa</th>
                  <th>Jalur</th>
                  <th>Kegiatan</th>
                  {RECAP_COLUMNS.map((column) => (
                    <th key={column.key}>{column.label}</th>
                  ))}
                  <th>Sertifikat</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={s(row.studentId)}>
                    <th className="sticky-col">
                      <span className="ellipsis">{s(row.fullName)}</span>
                      <small>{row.className ? `Rombel ${s(row.className)}` : ''}</small>
                    </th>
                    <td>
                      {isAdmin ? (
                        <label>
                          <span className="sr-only">Jalur {s(row.fullName)}</span>
                          <select
                            className="ramadhan-track-inline"
                            value={s(row.track) || 'islami'}
                            onChange={(e) => void changeTrack(s(row.studentId), e.target.value)}
                            aria-label={`Jalur ${s(row.fullName)}`}
                          >
                            <option value="islami">Islami</option>
                            <option value="alternatif">Alternatif</option>
                          </select>
                        </label>
                      ) : (
                        labelOf(TRACK_LABELS, row.track || 'islami')
                      )}
                    </td>
                    <td>{s(row.eventsTotal ?? 0)}</td>
                    {RECAP_COLUMNS.map((column) => (
                      <td key={column.key}>
                        {column.key === 'journalFilled' && row.journalDays !== undefined
                          ? `${s(row.journalFilled ?? 0)}/${s(row.journalDays)}`
                          : s(row[column.key] ?? 0)}
                      </td>
                    ))}
                    <td>
                      {!isTeacher && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => onCertificate(s(row.studentId))}
                        >
                          Sertifikat
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ramadhan-recap-cards">
            {visibleRows.map((row) => (
              <article key={s(row.studentId)} className="ramadhan-recap-card">
                <header>
                  <strong className="ellipsis">{s(row.fullName)}</strong>
                  <span className="chip chip-small">
                    {labelOf(TRACK_LABELS, row.track || 'islami')}
                  </span>
                </header>
                <small>{row.className ? `Rombel ${s(row.className)} · ` : ''}{s(row.eventsTotal ?? 0)} kegiatan</small>
                <ul className="ramadhan-recap-stats">
                  {RECAP_COLUMNS.map((column) => (
                    <li key={column.key}>
                      <span>{column.label}</span>
                      <b>
                        {column.key === 'journalFilled' && row.journalDays !== undefined
                          ? `${s(row.journalFilled ?? 0)}/${s(row.journalDays)}`
                          : s(row[column.key] ?? 0)}
                      </b>
                    </li>
                  ))}
                </ul>
                {isAdmin && (
                  <label>
                    Jalur peserta
                    <select
                      value={s(row.track) || 'islami'}
                      onChange={(e) => void changeTrack(s(row.studentId), e.target.value)}
                    >
                      <option value="islami">Jalur Islami</option>
                      <option value="alternatif">Jalur Alternatif</option>
                    </select>
                  </label>
                )}
                {!isTeacher && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => onCertificate(s(row.studentId))}
                  >
                    Sertifikat
                  </button>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/* ================= Sertifikat ================= */

function CertificateDialog({
  programId,
  studentId,
  onClose,
}: {
  programId: string;
  studentId: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ programId, studentId });
    apiFetch<Row>(`/api/ramadhan/certificate?${params}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) setError(errText(err, 'Gagal memuat data sertifikat.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [programId, studentId]);

  useEffect(() => {
    const clear = () => document.body.classList.remove('printing-cert');
    window.addEventListener('afterprint', clear);
    return () => {
      window.removeEventListener('afterprint', clear);
      clear();
    };
  }, []);

  function printCertificate() {
    document.body.classList.add('printing-cert');
    window.print();
  }

  const student = asRow(data?.student);
  const certProgram = asRow(data?.program);
  const unit = asRow(data?.unit);
  const recap = asRow(data?.recap);

  const summaryItems: Array<{ label: string; value: string }> = [
    { label: 'Kegiatan diikuti (hadir)', value: `${s(recap.hadir ?? 0)} dari ${s(recap.eventsTotal ?? 0)}` },
    {
      label: 'Jurnal mutaba’ah terisi',
      value:
        recap.journalDays !== undefined
          ? `${s(recap.journalFilled ?? 0)} dari ${s(recap.journalDays)} hari`
          : `${s(recap.journalFilled ?? 0)} hari`,
    },
    { label: 'Puasa penuh', value: `${s(recap.puasaPenuh ?? 0)} hari` },
    { label: 'Tarawih tercatat', value: `${s(recap.tarawihCount ?? 0)} malam` },
    { label: 'Catatan tadarus', value: `${s(recap.tadarusEntries ?? 0)} catatan` },
    { label: 'Pekan terverifikasi orang tua', value: `${s(recap.verifiedWeeks ?? 0)} pekan` },
  ];

  return (
    <Dialog title="Sertifikat Program Ramadhan" onClose={onClose} wide>
      <div className="dialog-body">
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="loading-note" role="status">Memuat sertifikat…</p>
        ) : data ? (
          <>
            <article className="ramadhan-certificate" aria-label="Sertifikat">
              <div className="ramadhan-cert-inner">
                <p className="ramadhan-cert-institution">
                  {s(data.institutionName) || s(unit.name) || 'Madrasah'}
                </p>
                <p className="ramadhan-cert-unit">
                  {s(unit.name)}
                  {unit.level ? ` · ${s(unit.level)}` : ''}
                </p>
                <h3>Sertifikat Program Ramadhan</h3>
                <p className="ramadhan-cert-program">
                  {s(certProgram.title)}
                  {certProgram.hijriYear ? ` · ${s(certProgram.hijriYear)} Hijriah` : ''}
                </p>
                <p className="ramadhan-cert-given">Diberikan kepada</p>
                <p className="ramadhan-cert-name">{s(student.fullName)}</p>
                <p className="ramadhan-cert-class">
                  {student.className ? `Rombel ${s(student.className)}` : ''}
                </p>
                <p className="ramadhan-cert-text">
                  Atas keikutsertaan dan ketekunannya mengikuti rangkaian kegiatan
                  Ramadhan, mengisi jurnal mutaba’ah, dan bertadarus bersama
                  kelompoknya. Semoga menjadi bekal akhlak dan kebiasaan baik
                  selepas Ramadhan.
                </p>
                <ul className="ramadhan-cert-summary">
                  {summaryItems.map((item) => (
                    <li key={item.label}>
                      <span>{item.label}</span>
                      <b>{item.value}</b>
                    </li>
                  ))}
                </ul>
                <div className="ramadhan-cert-signatures">
                  <div>
                    <span>Kepala Madrasah</span>
                    <i aria-hidden="true" />
                    <small>(nama &amp; tanda tangan)</small>
                  </div>
                  <div>
                    <span>Wali Kelas</span>
                    <i aria-hidden="true" />
                    <small>(nama &amp; tanda tangan)</small>
                  </div>
                </div>
              </div>
            </article>
            <div className="dialog-footer no-print">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Tutup
              </button>
              <button type="button" className="btn btn-primary" onClick={printCertificate}>
                Cetak Sertifikat
              </button>
            </div>
            <p className="panel-note no-print">
              Saat mencetak, hanya sertifikat di atas yang tercetak. Gunakan
              kertas A4 posisi tegak (portrait).
            </p>
          </>
        ) : (
          <p className="panel-note">Data sertifikat belum tersedia untuk siswa ini.</p>
        )}
      </div>
    </Dialog>
  );
}
