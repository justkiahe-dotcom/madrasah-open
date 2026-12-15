import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  apiFetch,
  apiJson,
  downloadFile,
  uploadWithProgress,
  type Unit,
  type User,
} from './api';
import {
  Dialog,
  PageHead,
  errText,
  fetchAll,
  fmtBytes,
  fmtDateTime,
  fromLocalInput,
  num,
  s,
  toLocalInput,
  type Row,
} from './Pembelajaran';

export type PortalNavTarget =
  | 'attendance'
  | 'assignments'
  | 'materials'
  | 'grades'
  | 'announcements'
  | 'schedule';

const ADMIN_ROLES = ['system_admin', 'madrasah_admin'];

export const ROLE_LABELS: Record<string, string> = {
  system_admin: 'Admin Sistem',
  madrasah_admin: 'Admin Madrasah',
  principal: 'Kepala Madrasah',
  vice_curriculum: 'Wakil Kurikulum',
  teacher: 'Guru',
  student: 'Siswa',
  guardian: 'Orang Tua/Wali',
  treasurer: 'Bendahara',
};

function fmtDate(value: unknown): string {
  if (!value) return '—';
  const raw = String(value);
  const date = new Date(raw.length === 10 ? `${raw}T00:00:00+07:00` : raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}

function asArray(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : [];
}

function asRow(value: unknown): Row {
  return value && typeof value === 'object' ? (value as Row) : {};
}

/* ================================================================== */
/* Portal Orang Tua                                                    */
/* ================================================================== */

interface PortalListResponse {
  guardian: Row;
  today: string;
  data: Row[];
  announcements: Row[];
}

export function PortalPage({
  user,
  onNavigate,
}: {
  user: User;
  onNavigate: (page: PortalNavTarget) => void;
}) {
  const [guardian, setGuardian] = useState<Row | null>(null);
  const [children, setChildren] = useState<Row[]>([]);
  const [announcements, setAnnouncements] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<PortalListResponse>('/api/portal/children');
      setGuardian(result.guardian ?? null);
      setChildren(result.data ?? []);
      setAnnouncements(result.announcements ?? []);
      setSelectedId((current) =>
        current && (result.data ?? []).some((child) => s(child.studentId) === current)
          ? current
          : s(result.data?.[0]?.studentId),
      );
    } catch (err) {
      setError(errText(err, 'Gagal memuat portal orang tua.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError('');
    apiFetch<{ data: Row }>(`/api/portal/children/${selectedId}`)
      .then((result) => {
        if (active) setDetail(result.data);
      })
      .catch((err) => {
        if (active) {
          setDetail(null);
          setDetailError(errText(err, 'Gagal memuat detail anak.'));
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const selectedSummary = useMemo(
    () => children.find((child) => s(child.studentId) === selectedId) ?? null,
    [children, selectedId],
  );
  const child = detail ?? selectedSummary;

  return (
    <section className="master portal" aria-labelledby="portal-ortu">
      <PageHead
        title="Portal Orang Tua"
        description={
          guardian
            ? `Assalamu'alaikum, ${s(guardian.fullName) || user.displayName}. Kehadiran, tugas, nilai terbit, jadwal, dan pengumuman anak Anda — kakak-adik beda unit tetap satu akun.`
            : 'Kehadiran, tugas, nilai terbit, jadwal, dan pengumuman anak Anda dalam satu akun.'
        }
        actions={
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            Muat Ulang
          </button>
        }
      />

      {error && (
        <div className="empty-state" role="alert">
          <h3>Portal belum bisa dibuka</h3>
          <p>{error}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Coba Lagi
            </button>
          </div>
        </div>
      )}

      {!error && loading && <p className="loading-note" role="status">Memuat data anak…</p>}

      {!error && !loading && children.length === 0 && (
        <div className="empty-state">
          <h3>Belum ada anak yang terhubung ke akun Anda</h3>
          <p>
            Akun ini belum terhubung ke data siswa mana pun. Silakan hubungi admin
            madrasah agar akun Anda dihubungkan ke data anak (termasuk bila anak
            berada di unit MI/MTs/MA yang berbeda). Setelah terhubung, kehadiran,
            tugas, nilai, dan jadwal anak tampil di sini.
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Periksa Lagi
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onNavigate('announcements')}
            >
              Lihat Pengumuman
            </button>
          </div>
        </div>
      )}

      {!error && !loading && children.length > 0 && (
        <>
          <div className="child-switch" role="tablist" aria-label="Pilih anak">
            {children.map((item) => {
              const unit = asRow(item.unit);
              const klass = asRow(item.class);
              const active = s(item.studentId) === selectedId;
              return (
                <button
                  key={s(item.studentId)}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? 'child-chip aktif' : 'child-chip'}
                  onClick={() => setSelectedId(s(item.studentId))}
                >
                  <span className="child-avatar" aria-hidden="true">
                    {s(item.fullName).trim().charAt(0).toUpperCase() || 'A'}
                  </span>
                  <span className="child-chip-text">
                    <strong className="ellipsis">{s(item.fullName)}</strong>
                    <small className="ellipsis">
                      {s(unit.level)}
                      {klass.name ? ` · Rombel ${s(klass.name)}` : ' · belum ada rombel'}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>

          {detailError && (
            <p className="alert alert-error" role="alert">
              {detailError} Ringkasan di bawah dari daftar anak tetap ditampilkan.
            </p>
          )}
          {detailLoading && <p className="loading-note" role="status">Memuat detail anak…</p>}

          {child && (
            <ChildDetail child={child} detailed={Boolean(detail)} onNavigate={onNavigate} />
          )}

          <section className="panel portal-panel" aria-labelledby="portal-pengumuman">
            <header>
              <h2 id="portal-pengumuman">Pengumuman untuk Orang Tua</h2>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => onNavigate('announcements')}
              >
                Semua Pengumuman
              </button>
            </header>
            {announcements.length === 0 ? (
              <p className="panel-note">
                Belum ada pengumuman yang ditujukan untuk orang tua. Pengumuman baru
                dari madrasah, unit, atau wali kelas akan tampil di sini.
              </p>
            ) : (
              <AnnouncementCards items={announcements} compact />
            )}
          </section>

          <NotificationPreferences />
        </>
      )}
    </section>
  );
}

function ChildDetail({
  child,
  detailed,
  onNavigate,
}: {
  child: Row;
  detailed: boolean;
  onNavigate: (page: PortalNavTarget) => void;
}) {
  const unit = asRow(child.unit);
  const klass = asRow(child.class);
  const attendance = asRow(child.attendance);
  const today = asRow(attendance.today);
  const month = asRow(attendance.month);
  const assignments = asRow(child.assignments);
  const nearestDue = assignments.nearestDue ? asRow(assignments.nearestDue) : null;
  const unsubmitted = asArray(assignments.unsubmitted);
  const grades = asArray(child.latestGrades);
  const schedule = asRow(child.scheduleToday);
  const slots = asArray(schedule.slots);
  const childAnnouncements = asArray(child.announcements);
  const recentAttendance = asArray(child.recentAttendance);
  const recentSubmissions = asArray(child.recentSubmissions);
  const leaveRequests = asArray(child.recentLeaveRequests);
  const isMi = s(unit.level) === 'MI';

  return (
    <div className="child-detail">
      <section className="child-hero" aria-label={`Ringkasan ${s(child.fullName)}`}>
        <div className="child-hero-main">
          <span className="child-avatar child-avatar-lg" aria-hidden="true">
            {s(child.fullName).trim().charAt(0).toUpperCase() || 'A'}
          </span>
          <div className="child-hero-text">
            <h2>{s(child.fullName)}</h2>
            <p>
              {s(unit.name)}
              {klass.name
                ? ` · Rombel ${s(klass.name)}${klass.homeroomTeacherName ? ` · Wali kelas ${s(klass.homeroomTeacherName)}` : ''}`
                : ' · Belum punya rombel aktif'}
            </p>
            <div className="header-chips">
              <span className="chip chip-small">{s(unit.level) || 'Unit'}</span>
              {child.nisn ? <span className="chip chip-small">NISN {s(child.nisn)}</span> : null}
              {child.isPrimaryGuardian ? (
                <span className="chip chip-small chip-ok">Wali utama</span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="child-quick-actions">
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('attendance')}>
            Ajukan Izin/Sakit
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate('assignments')}>
            {isMi ? 'Tugas & Bantu Kumpul (MI)' : 'Tugas Anak'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate('materials')}>
            Materi
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate('grades')}>
            Nilai Anak
          </button>
        </div>
      </section>

      <section className="portal-stats" aria-label="Ringkasan hari ini dan bulan ini">
        <article className="stat">
          <div>
            <strong>{s(today.statusLabel) || 'Belum dicatat'}</strong>
            <span>Kehadiran hari ini</span>
          </div>
          <small>
            {today.status
              ? `${fmtDate(today.date)}${today.note ? ` · ${s(today.note)}` : ''}`
              : 'absensi harian belum dicatat guru — bukan berarti hadir'}
          </small>
        </article>
        <article className="stat">
          <div>
            <strong>
              {month.presentPercent === null || month.presentPercent === undefined
                ? '—'
                : `${s(month.presentPercent)}%`}
            </strong>
            <span>Kehadiran bulan ini</span>
          </div>
          <small>
            {num(month.recordedDays)
              ? `${s(month.present)} hadir · ${s(month.sick)} sakit · ${s(month.permission)} izin · ${s(month.absent)} alpa · ${s(month.late)} terlambat`
              : 'belum ada hari tercatat bulan ini'}
          </small>
        </article>
        <article className="stat">
          <div>
            <strong>{s(assignments.unsubmittedCount) || '0'}</strong>
            <span>Tugas belum kumpul</span>
          </div>
          <small>
            {nearestDue
              ? `terdekat: ${s(nearestDue.title)} · tenggat ${fmtDateTime(nearestDue.dueAt)}${nearestDue.overdue ? ' (lewat tenggat)' : ''}`
              : 'tidak ada tugas yang menunggu'}
          </small>
        </article>
        <article className="stat">
          <div>
            <strong>{grades.length > 0 ? s(grades[0].finalScore) : '—'}</strong>
            <span>Nilai terbit terbaru</span>
          </div>
          <small>
            {grades.length > 0
              ? `${s(grades[0].subjectName)}${grades[0].predicate ? ` · predikat ${s(grades[0].predicate)}` : ''}`
              : 'belum ada nilai akhir yang diterbitkan'}
          </small>
        </article>
      </section>

      <div className="portal-grid">
        <section className="panel portal-panel" aria-labelledby="anak-jadwal">
          <header>
            <h2 id="anak-jadwal">
              Jadwal Hari Ini{schedule.dayLabel ? ` (${s(schedule.dayLabel)})` : ''}
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => onNavigate('schedule')}
            >
              Jadwal Lengkap
            </button>
          </header>
          {slots.length === 0 ? (
            <p className="panel-note">
              {klass.name
                ? 'Tidak ada jadwal pelajaran hari ini untuk rombel anak Anda.'
                : 'Anak belum punya rombel aktif, jadi jadwal belum tersedia. Hubungi admin/wali kelas bila ini keliru.'}
            </p>
          ) : (
            <ol className="slot-list">
              {slots.map((slot) => (
                <li key={s(slot.id)}>
                  <span className="slot-time">
                    {s(slot.startTime)}–{s(slot.endTime)}
                  </span>
                  <span className="slot-main">
                    <strong className="ellipsis">{s(slot.subjectName)}</strong>
                    <small className="ellipsis">
                      {s(slot.substituteTeacherName) || s(slot.teacherName)}
                      {slot.room ? ` · ${s(slot.room)}` : ''}
                      {slot.exceptionKind ? ` · ${exceptionLabel(s(slot.exceptionKind))}` : ''}
                      {slot.exceptionNote ? ` — ${s(slot.exceptionNote)}` : ''}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="panel portal-panel" aria-labelledby="anak-tugas">
          <header>
            <h2 id="anak-tugas">Tugas Belum Kumpul</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => onNavigate('assignments')}
            >
              {isMi ? 'Bantu Kumpul' : 'Lihat Tugas'}
            </button>
          </header>
          {unsubmitted.length === 0 ? (
            <p className="panel-note">
              Semua tugas terbit rombel anak sudah terkumpul. Tugas baru dari guru
              akan tampil di sini beserta tenggatnya.
            </p>
          ) : (
            <ul className="portal-list">
              {unsubmitted.map((item) => (
                <li key={s(item.id)}>
                  <div className="portal-list-main">
                    <strong>{s(item.title)}</strong>
                    <small>
                      {s(item.subjectName)}
                      {item.teacherName ? ` · ${s(item.teacherName)}` : ''} · tenggat{' '}
                      {fmtDateTime(item.dueAt)}
                    </small>
                  </div>
                  {item.overdue ? (
                    <span className="chip chip-small chip-danger">Lewat tenggat</span>
                  ) : (
                    <span className="chip chip-small chip-warn">Belum kumpul</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {detailed && recentSubmissions.length > 0 && (
            <>
              <h3 className="portal-subhead">Pengumpulan terakhir</h3>
              <ul className="portal-list">
                {recentSubmissions.map((item, index) => (
                  <li key={`${s(item.assignmentId)}-${index}`}>
                    <div className="portal-list-main">
                      <strong>{s(item.title)}</strong>
                      <small>
                        {s(item.subjectName)} · kumpul {fmtDateTime(item.submittedAt)}
                        {item.isLate ? ' · terlambat' : ''}
                        {item.score !== null && item.score !== undefined
                          ? ` · nilai ${s(item.score)}${item.maxScore ? `/${s(item.maxScore)}` : ''}`
                          : ' · belum dinilai'}
                      </small>
                      {item.feedback ? <small>Umpan balik guru: {s(item.feedback)}</small> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="panel portal-panel" aria-labelledby="anak-nilai">
          <header>
            <h2 id="anak-nilai">Nilai Terbit Terbaru</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => onNavigate('grades')}
            >
              Semua Nilai
            </button>
          </header>
          {grades.length === 0 ? (
            <p className="panel-note">
              Belum ada nilai akhir yang diterbitkan guru untuk anak Anda. Nilai
              yang masih draf tidak ditampilkan.
            </p>
          ) : (
            <ul className="portal-list">
              {grades.map((grade) => (
                <li key={s(grade.id)}>
                  <div className="portal-list-main">
                    <strong>{s(grade.subjectName)}</strong>
                    <small>
                      {s(grade.semesterName)}
                      {grade.description ? ` · ${s(grade.description)}` : ''}
                    </small>
                  </div>
                  <span className="grade-score">
                    {s(grade.finalScore)}
                    {grade.predicate ? <small>{s(grade.predicate)}</small> : null}
                  </span>
                  {grade.belowKktp ? (
                    <span className="chip chip-small chip-warn">Di bawah KKTP</span>
                  ) : null}
                  {grade.incomplete ? (
                    <span className="chip chip-small">Belum lengkap</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel portal-panel" aria-labelledby="anak-kehadiran">
          <header>
            <h2 id="anak-kehadiran">Kehadiran & Izin</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => onNavigate('attendance')}
            >
              Ajukan Izin/Sakit
            </button>
          </header>
          {detailed && recentAttendance.length > 0 ? (
            <ul className="portal-list">
              {recentAttendance.map((item) => (
                <li key={s(item.date)}>
                  <div className="portal-list-main">
                    <strong>{fmtDate(item.date)}</strong>
                    {item.note ? <small>{s(item.note)}</small> : null}
                  </div>
                  <span className={`chip chip-small ${attendanceChipClass(s(item.status))}`}>
                    {s(item.statusLabel)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-note">
              {detailed
                ? 'Belum ada catatan kehadiran harian untuk anak Anda.'
                : 'Memuat riwayat kehadiran…'}
            </p>
          )}
          {detailed && leaveRequests.length > 0 && (
            <>
              <h3 className="portal-subhead">Pengajuan izin/sakit terakhir</h3>
              <ul className="portal-list">
                {leaveRequests.map((item) => (
                  <li key={s(item.id)}>
                    <div className="portal-list-main">
                      <strong>
                        {s(item.kind) === 'sick' ? 'Sakit' : 'Izin'} · {fmtDate(item.startsOn)}
                        {s(item.endsOn) !== s(item.startsOn) ? ` – ${fmtDate(item.endsOn)}` : ''}
                      </strong>
                      <small>
                        {s(item.reason)}
                        {item.decisionNote ? ` · catatan: ${s(item.decisionNote)}` : ''}
                      </small>
                    </div>
                    <span className="chip chip-small">{leaveStatusLabel(s(item.status))}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {childAnnouncements.length > 0 && (
        <section className="panel portal-panel" aria-labelledby="anak-pengumuman">
          <header>
            <h2 id="anak-pengumuman">Pengumuman untuk {s(child.fullName)}</h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => onNavigate('announcements')}
            >
              Semua Pengumuman
            </button>
          </header>
          <AnnouncementCards items={childAnnouncements} compact />
        </section>
      )}
    </div>
  );
}

function exceptionLabel(kind: string): string {
  return (
    {
      libur: 'Libur',
      tukar_jam: 'Tukar jam',
      guru_berhalangan: 'Guru berhalangan',
      pengganti: 'Guru pengganti',
    } as Record<string, string>
  )[kind] ?? kind;
}

function attendanceChipClass(status: string): string {
  if (status === 'present') return 'chip-ok';
  if (status === 'absent') return 'chip-danger';
  if (status === 'sick' || status === 'permission' || status === 'late') return 'chip-warn';
  return '';
}

function leaveStatusLabel(status: string): string {
  return (
    { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' } as Record<string, string>
  )[status] ?? status;
}

/* ---------- Preferensi notifikasi orang tua ---------- */

function NotificationPreferences() {
  const [prefs, setPrefs] = useState<Row[]>([]);
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savingKind, setSavingKind] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ data: Row[]; phoneWhatsapp: string | null }>(
        '/api/notifications/preferences',
      );
      setPrefs(result.data ?? []);
      setPhone(result.phoneWhatsapp ?? '');
      setError('');
    } catch (err) {
      setError(errText(err, 'Gagal memuat preferensi notifikasi.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(kind: string, enabled: boolean) {
    setSavingKind(kind);
    setError('');
    setNotice('');
    try {
      const result = await apiJson<{ data: Row[]; phoneWhatsapp: string | null }>(
        '/api/notifications/preferences',
        'PUT',
        { kind, enabled },
      );
      setPrefs(result.data ?? []);
      setPhone(result.phoneWhatsapp ?? '');
      setNotice(
        enabled
          ? 'Notifikasi jenis ini diaktifkan kembali untuk nomor WhatsApp Anda.'
          : 'Berhenti berlangganan: notifikasi jenis ini tidak akan dikirim ke Anda. Jenis lain tetap berjalan.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan preferensi.'));
    } finally {
      setSavingKind('');
    }
  }

  return (
    <section className="panel portal-panel" aria-labelledby="pref-wa">
      <header>
        <h2 id="pref-wa">Notifikasi WhatsApp Saya</h2>
        <span className="demo-chip">{phone ? `ke ${phone}` : 'nomor belum tercatat'}</span>
      </header>
      <p className="panel-note">
        Matikan jenis kabar yang tidak ingin Anda terima (berhenti berlangganan per
        jenis). Pengaturan ini hanya untuk akun Anda; kabar penting madrasah tetap
        bisa Anda lihat di portal ini.
        {!phone &&
          ' Nomor WhatsApp Anda belum tercatat di data madrasah — hubungi admin agar kabar bisa dikirim.'}
      </p>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {loading ? (
        <p className="loading-note" role="status">Memuat preferensi…</p>
      ) : (
        <ul className="switch-list">
          {prefs.map((pref) => {
            const kind = s(pref.kind);
            const enabled = pref.enabled !== false;
            return (
              <li key={kind}>
                <span className="switch-text">
                  <strong>{s(pref.label) || kind}</strong>
                  <small>{enabled ? 'Dikirim ke WhatsApp Anda' : 'Dimatikan oleh Anda'}</small>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`${s(pref.label) || kind}: ${enabled ? 'aktif' : 'mati'}`}
                  className={enabled ? 'switch aktif' : 'switch'}
                  disabled={savingKind === kind}
                  onClick={() => void toggle(kind, !enabled)}
                >
                  <span aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ================================================================== */
/* Pengumuman                                                          */
/* ================================================================== */

function announcementScope(item: Row): string {
  if (item.className) return `Rombel ${s(item.className)}${item.unitLevel ? ` · ${s(item.unitLevel)}` : ''}`;
  if (item.unitName) return s(item.unitName);
  // Bentuk ringkas portal tidak membawa nama unit/rombel, hanya ID-nya.
  if (item.classId) return 'Rombel anak Anda';
  if (item.unitId) return 'Unit anak Anda';
  return 'Seluruh lembaga';
}

export function AnnouncementCards({
  items,
  compact,
  onEdit,
  onDelete,
}: {
  items: Row[];
  compact?: boolean;
  onEdit?: (item: Row) => void;
  onDelete?: (item: Row) => void;
}) {
  const [downloadError, setDownloadError] = useState('');
  return (
    <>
      {downloadError && <p className="alert alert-error" role="alert">{downloadError}</p>}
      <div className={compact ? 'announce-grid announce-grid-compact' : 'announce-grid'}>
        {items.map((item) => {
          const attachment = item.attachment ? asRow(item.attachment) : null;
          const roles = Array.isArray(item.targetRoles) ? (item.targetRoles as string[]) : [];
          return (
            <article
              key={s(item.id)}
              className={item.important ? 'announce-card penting' : 'announce-card'}
            >
              <div className="announce-top">
                {item.important ? (
                  <span className="chip chip-small chip-danger">Penting</span>
                ) : null}
                {item.isScheduled ? (
                  <span className="chip chip-small chip-warn">Terjadwal</span>
                ) : null}
                {item.isExpired ? <span className="chip chip-small">Kedaluwarsa</span> : null}
                <span className="announce-scope ellipsis">{announcementScope(item)}</span>
              </div>
              <h3>{s(item.title)}</h3>
              <p className="announce-body">{s(item.body)}</p>
              <p className="announce-meta">
                Terbit {fmtDateTime(item.publishAt)}
                {item.expiresAt ? ` · berakhir ${fmtDateTime(item.expiresAt)}` : ''}
                {item.createdByName ? ` · oleh ${s(item.createdByName)}` : ''}
              </p>
              {roles.length > 0 && (
                <p className="announce-meta">
                  Sasaran: {roles.map((role) => ROLE_LABELS[role] ?? role).join(', ')}
                </p>
              )}
              <div className="announce-actions">
                {attachment && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small file-chip"
                    onClick={() =>
                      void downloadFile(s(attachment.downloadUrl)).catch((err) =>
                        setDownloadError(errText(err, 'Gagal mengunduh lampiran.')),
                      )
                    }
                  >
                    <span className="ellipsis">{s(attachment.originalName) || 'Lampiran'}</span>
                    {fmtBytes(attachment.sizeBytes) && (
                      <small>{fmtBytes(attachment.sizeBytes)}</small>
                    )}
                  </button>
                )}
                {onEdit && item.canEdit ? (
                  <button type="button" className="btn btn-small" onClick={() => onEdit(item)}>
                    Ubah
                  </button>
                ) : null}
                {onDelete && item.canEdit ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small btn-danger"
                    onClick={() => onDelete(item)}
                  >
                    Hapus
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/** Pengumuman terbaru untuk dashboard semua role. */
export function DashboardAnnouncements({
  onOpen,
}: {
  onOpen: () => void;
}) {
  const [items, setItems] = useState<Row[] | null>(null);
  useEffect(() => {
    let active = true;
    apiFetch<{ data: Row[] }>('/api/announcements?page=1&pageSize=3')
      .then((result) => {
        if (active) setItems(result.data ?? []);
      })
      .catch(() => {
        if (active) setItems([]);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="panel portal-panel" aria-labelledby="dash-pengumuman">
      <header>
        <h2 id="dash-pengumuman">Pengumuman Terbaru</h2>
        <button type="button" className="btn btn-ghost btn-small" onClick={onOpen}>
          Semua Pengumuman
        </button>
      </header>
      {items === null ? (
        <p className="loading-note" role="status">Memuat pengumuman…</p>
      ) : items.length === 0 ? (
        <p className="panel-note">
          Belum ada pengumuman untuk Anda. Pengumuman madrasah, unit, atau rombel
          yang ditujukan kepada peran Anda akan tampil di sini.
        </p>
      ) : (
        <AnnouncementCards items={items} compact />
      )}
    </section>
  );
}

export function AnnouncementsPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const isAdmin = ADMIN_ROLES.includes(user.role);
  const isPrincipal = user.role === 'principal';
  const isTeacher = user.role === 'teacher';
  const canCreate = isAdmin || isPrincipal || isTeacher;

  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const [onlyImportant, setOnlyImportant] = useState(false);
  const [mine, setMine] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '12' });
      if (query.trim()) params.set('q', query.trim());
      if (unitId) params.set('unitId', unitId);
      if (onlyImportant) params.set('important', '1');
      if (mine) params.set('mine', '1');
      const result = await apiFetch<{ data: Row[]; total: number }>(
        `/api/announcements?${params}`,
      );
      setItems(result.data ?? []);
      setTotal(result.total ?? 0);
    } catch (err) {
      setError(errText(err, 'Gagal memuat pengumuman.'));
    } finally {
      setLoading(false);
    }
  }, [page, query, unitId, onlyImportant, mine]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDelete(item: Row) {
    if (!window.confirm(`Hapus pengumuman "${s(item.title)}"? Penghapusan ini permanen.`)) return;
    try {
      await apiJson(`/api/announcements/${s(item.id)}`, 'DELETE');
      setNotice('Pengumuman dihapus.');
      void load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus pengumuman.'));
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / 12));

  return (
    <section className="master" aria-labelledby="pengumuman">
      <PageHead
        title="Pengumuman"
        description={
          isTeacher
            ? 'Pengumuman untuk Anda, ditambah pengumuman buatan Anda sebagai wali kelas. Wali kelas membuat pengumuman untuk rombel perwaliannya (sasaran orang tua/siswa/guru).'
            : isPrincipal
              ? 'Semua pengumuman unit Anda, termasuk yang terjadwal dan kedaluwarsa. Kepala madrasah dapat membuat pengumuman untuk unitnya.'
              : 'Pengumuman madrasah sesuai sasaran peran, unit, dan rombel Anda. Pengumuman penting untuk orang tua diteruskan lewat WhatsApp bila gateway diatur.'
        }
        actions={
          canCreate ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Buat Pengumuman
            </button>
          ) : undefined
        }
      />

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari pengumuman</span>
          <input
            type="search"
            placeholder="Cari judul atau isi pengumuman…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </label>
        {units.length > 1 && (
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
        <label className="check-label filter-check">
          <input
            type="checkbox"
            checked={onlyImportant}
            onChange={(event) => {
              setOnlyImportant(event.target.checked);
              setPage(1);
            }}
          />
          Hanya penting
        </label>
        {canCreate && (
          <label className="check-label filter-check">
            <input
              type="checkbox"
              checked={mine}
              onChange={(event) => {
                setMine(event.target.checked);
                setPage(1);
              }}
            />
            Buatan saya
          </label>
        )}
        <span className="master-total">{total} pengumuman</span>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="loading-note" role="status">Memuat pengumuman…</p>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada pengumuman</h3>
          <p>
            {query || onlyImportant || mine
              ? 'Tidak ada pengumuman yang cocok dengan filter ini. Coba longgarkan filter pencarian.'
              : canCreate
                ? 'Belum ada pengumuman untuk sasaran ini. Buat pengumuman pertama — tandai penting bila orang tua perlu dikabari lewat WhatsApp.'
                : 'Belum ada pengumuman yang ditujukan kepada Anda. Pengumuman baru akan tampil di sini dan di dashboard.'}
          </p>
          <div className="empty-actions">
            {canCreate && (
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Pengumuman
              </button>
            )}
            {(query || onlyImportant || mine) && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setQuery('');
                  setOnlyImportant(false);
                  setMine(false);
                  setPage(1);
                }}
              >
                Hapus Filter
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <AnnouncementCards
            items={items}
            onEdit={canCreate ? setEditing : undefined}
            onDelete={canCreate ? (item) => void handleDelete(item) : undefined}
          />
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

      {(creating || editing) && (
        <AnnouncementDialog
          user={user}
          units={units}
          initial={editing}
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
    </section>
  );
}

function AnnouncementDialog({
  user,
  units,
  initial,
  onClose,
  onSaved,
}: {
  user: User;
  units: Unit[];
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isAdmin = ADMIN_ROLES.includes(user.role);
  const isPrincipal = user.role === 'principal';
  const isTeacher = user.role === 'teacher';

  const [title, setTitle] = useState(s(initial?.title));
  const [body, setBody] = useState(s(initial?.body));
  const [scope, setScope] = useState<'institution' | 'unit' | 'class'>(
    initial?.classId ? 'class' : initial?.unitId ? 'unit' : isTeacher ? 'class' : 'institution',
  );
  const [unitId, setUnitId] = useState(s(initial?.unitId) || user.unitId || units[0]?.id || '');
  const [classId, setClassId] = useState(s(initial?.classId));
  const [classes, setClasses] = useState<Row[]>([]);
  const [homeroomClassIds, setHomeroomClassIds] = useState<string[] | null>(null);
  const [targetRoles, setTargetRoles] = useState<string[]>(
    Array.isArray(initial?.targetRoles)
      ? (initial.targetRoles as string[])
      : ['guardian', 'student', 'teacher'],
  );
  const [important, setImportant] = useState(Boolean(initial?.important));
  const [publishAt, setPublishAt] = useState(toLocalInput(initial?.publishAt));
  const [expiresAt, setExpiresAt] = useState(toLocalInput(initial?.expiresAt));
  const [file, setFile] = useState<File | null>(null);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const existingAttachment = initial?.attachment ? asRow(initial.attachment) : null;
  // Kepala madrasah tidak punya hak unggah berkas di server; lampiran disembunyikan jujur.
  const canAttach = !isPrincipal;

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchAll('/api/classes').catch(() => [] as Row[]),
      isTeacher ? fetchAll('/api/teachers').catch(() => [] as Row[]) : Promise.resolve([] as Row[]),
    ]).then(([nextClasses, teachers]) => {
      if (!active) return;
      setClasses(nextClasses);
      if (isTeacher) {
        const me = teachers.find((teacher) => s(teacher.userId) === user.id);
        if (me) {
          const mine = nextClasses
            .filter((klass) => s(klass.homeroomTeacherId) === s(me.id))
            .map((klass) => s(klass.id));
          setHomeroomClassIds(mine);
          if (mine.length > 0) setClassId((current) => current || mine[0]);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [isTeacher, user.id]);

  const classOptions = useMemo(() => {
    let list = classes;
    if (isTeacher && homeroomClassIds !== null) {
      list = list.filter((klass) => homeroomClassIds.includes(s(klass.id)));
    } else if (scope === 'class' && unitId && !isTeacher) {
      list = list.filter((klass) => s(klass.unitId) === unitId);
    }
    return list;
  }, [classes, homeroomClassIds, isTeacher, scope, unitId]);

  const roleOptions = isTeacher
    ? ['guardian', 'student', 'teacher']
    : ['guardian', 'student', 'teacher', 'principal', 'vice_curriculum', 'treasurer', 'madrasah_admin'];

  function toggleRole(role: string, checked: boolean) {
    setTargetRoles((current) =>
      checked ? [...current, role] : current.filter((item) => item !== role),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (targetRoles.length === 0) {
      setError('Pilih minimal satu sasaran peran.');
      return;
    }
    if ((scope === 'class' || isTeacher) && !classId) {
      setError(
        isTeacher
          ? 'Wali kelas wajib memilih rombel perwaliannya.'
          : 'Pilih rombel sasaran pengumuman.',
      );
      return;
    }
    if (expiresAt && publishAt && new Date(expiresAt) <= new Date(publishAt)) {
      setError('Tanggal berakhir harus sesudah tanggal terbit.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let attachmentFileId: string | null | undefined;
      if (file && canAttach) {
        const form = new FormData();
        form.append('file', file);
        setProgress(0);
        const uploaded = await uploadWithProgress<{ data: Row }>(
          '/api/files',
          'POST',
          form,
          setProgress,
        );
        attachmentFileId = s(uploaded.data.id);
      } else if (removeAttachment) {
        attachmentFileId = null;
      }

      const payload: Record<string, unknown> = {
        title: title.trim(),
        body: body.trim(),
        unitId: isTeacher ? undefined : scope === 'institution' ? null : unitId || null,
        classId: scope === 'class' || isTeacher ? classId : null,
        targetRoles,
        important,
        publishAt: publishAt ? fromLocalInput(publishAt) : undefined,
        expiresAt: expiresAt ? fromLocalInput(expiresAt) : null,
      };
      if (attachmentFileId !== undefined) payload.attachmentFileId = attachmentFileId;

      if (initial) {
        await apiJson(`/api/announcements/${s(initial.id)}`, 'PUT', payload);
        onSaved(
          important && targetRoles.includes('guardian')
            ? 'Pengumuman diperbarui. Bila sudah terbit dan penting, orang tua sasaran dikabari lewat WhatsApp (yang sudah dikabari tidak diulang).'
            : 'Pengumuman diperbarui.',
        );
      } else {
        await apiJson('/api/announcements', 'POST', payload);
        onSaved(
          publishAt && new Date(publishAt) > new Date()
            ? 'Pengumuman terjadwal tersimpan — sasaran melihatnya saat waktu terbit tiba.'
            : important && targetRoles.includes('guardian')
              ? 'Pengumuman terbit dan kabar WhatsApp untuk orang tua sasaran masuk antrean.'
              : 'Pengumuman terbit.',
        );
      }
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan pengumuman.'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Pengumuman' : 'Buat Pengumuman'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Judul pengumuman
          <input
            required
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="mis. Libur Maulid Nabi"
          />
        </label>
        <label className="wide">
          Isi pengumuman
          <textarea
            required
            rows={5}
            maxLength={10000}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Tulis isi pengumuman dengan jelas untuk sasaran yang dipilih…"
          />
        </label>

        {isTeacher ? (
          <label className="wide">
            Rombel perwalian Anda
            <select
              required
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
            >
              <option value="">— Pilih rombel perwalian —</option>
              {classOptions.map((klass) => (
                <option key={s(klass.id)} value={s(klass.id)}>
                  {s(klass.name)}
                  {klass.unitName ? ` · ${s(klass.unitName)}` : ''}
                </option>
              ))}
            </select>
            <small className="field-note">
              {homeroomClassIds !== null && homeroomClassIds.length === 0
                ? 'Anda belum tercatat sebagai wali kelas rombel mana pun — server akan menolak pengumuman guru non-wali. Hubungi admin bila ini keliru.'
                : 'Wali kelas hanya bisa mengumumkan untuk rombel perwaliannya; server memeriksanya.'}
            </small>
          </label>
        ) : (
          <>
            <label>
              Cakupan
              <select
                value={scope}
                onChange={(event) => setScope(event.target.value as typeof scope)}
              >
                {((isAdmin && !user.unitId) || scope === 'institution') && (
                  <option value="institution">Seluruh lembaga</option>
                )}
                <option value="unit">{isPrincipal ? 'Unit saya' : 'Satu unit'}</option>
                <option value="class">Satu rombel</option>
              </select>
              {isAdmin && user.unitId && (
                <small className="field-note">
                  Akun admin Anda terikat satu unit, jadi pengumuman dibatasi unit itu.
                </small>
              )}
              {isPrincipal && (
                <small className="field-note">Kepala madrasah mengumumkan untuk unitnya.</small>
              )}
            </label>
            {scope !== 'institution' && (
              <label>
                Unit
                <select
                  value={unitId}
                  disabled={isPrincipal || Boolean(isAdmin && user.unitId)}
                  onChange={(event) => {
                    setUnitId(event.target.value);
                    setClassId('');
                  }}
                >
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {scope === 'class' && (
              <label className="wide">
                Rombel sasaran
                <select
                  required
                  value={classId}
                  onChange={(event) => setClassId(event.target.value)}
                >
                  <option value="">— Pilih rombel —</option>
                  {classOptions.map((klass) => (
                    <option key={s(klass.id)} value={s(klass.id)}>
                      {s(klass.name)}
                      {klass.unitName ? ` · ${s(klass.unitName)}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        <fieldset className="wide check-group">
          <legend>Sasaran peran (minimal satu)</legend>
          {roleOptions.map((role) => (
            <label key={role} className="check-label">
              <input
                type="checkbox"
                checked={targetRoles.includes(role)}
                onChange={(event) => toggleRole(role, event.target.checked)}
              />
              {ROLE_LABELS[role] ?? role}
            </label>
          ))}
        </fieldset>

        <label>
          Terbit pada (kosong = sekarang)
          <input
            type="datetime-local"
            value={publishAt}
            onChange={(event) => setPublishAt(event.target.value)}
          />
          <small className="field-note">Isi waktu mendatang untuk pengumuman terjadwal.</small>
        </label>
        <label>
          Berakhir pada (opsional)
          <input
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </label>

        <label className="check-label wide">
          <input
            type="checkbox"
            checked={important}
            onChange={(event) => setImportant(event.target.checked)}
          />
          <span>
            Pengumuman penting
            <small className="field-note">
              Bila sasaran mencakup orang tua, kabar diteruskan lewat WhatsApp
              (menembus jam tenang) setelah terbit.
            </small>
          </span>
        </label>

        {canAttach ? (
          <label className="wide">
            Lampiran berkas (opsional)
            <input
              type="file"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                if (event.target.files?.[0]) setRemoveAttachment(false);
              }}
            />
            {existingAttachment && !file && !removeAttachment && (
              <small className="field-note">
                Lampiran saat ini: {s(existingAttachment.originalName)} (
                {fmtBytes(existingAttachment.sizeBytes)}). Pilih berkas baru untuk mengganti.
              </small>
            )}
            {progress !== null && (
              <small className="field-note">Mengunggah lampiran… {progress}%</small>
            )}
          </label>
        ) : (
          <p className="panel-note wide">
            Lampiran berkas tidak tersedia untuk akun kepala madrasah (hak unggah
            berkas ada pada admin/guru). Minta admin melampirkan berkas bila perlu.
          </p>
        )}
        {existingAttachment && canAttach && (
          <label className="check-label wide">
            <input
              type="checkbox"
              checked={removeAttachment}
              onChange={(event) => setRemoveAttachment(event.target.checked)}
            />
            Lepas lampiran saat ini
          </label>
        )}

        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Perubahan' : 'Terbitkan Pengumuman'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================================================================== */
/* Admin Notifikasi WhatsApp                                           */
/* ================================================================== */

const PROVIDER_LABELS: Record<string, string> = {
  none: 'Belum aktif (tanpa gateway)',
  webhook: 'Webhook generik',
  fonnte: 'Fonnte',
  waha: 'WAHA (self-hosted)',
};

const PROVIDER_GUIDE: Record<string, string> = {
  none: 'Pesan tetap masuk antrean apa adanya dan akan terkirim setelah gateway diatur. Tidak ada pesan yang hilang diam-diam.',
  webhook:
    'Server mengirim POST JSON {to, phone, message, text, title, kind, dedupeKey, guardianId, studentId} ke Base URL, dengan header Authorization: Bearer <token> bila token diisi.',
  fonnte:
    'Kirim lewat Fonnte (POST form target & message, header Authorization: <token>). Base URL kosong memakai https://api.fonnte.com/send. Token dari dashboard Fonnte madrasah.',
  waha: 'Kirim lewat server WAHA milik madrasah (POST {baseUrl}/api/sendText, header X-Api-Key bila token diisi). Isi Base URL server WAHA dan nama sesinya.',
};

export function NotificationsPage({ user }: { user: User }) {
  const isAdmin = ADMIN_ROLES.includes(user.role);
  const [settings, setSettings] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Form pengaturan
  const [provider, setProvider] = useState('none');
  const [baseUrl, setBaseUrl] = useState('');
  const [sessionName, setSessionName] = useState('default');
  const [token, setToken] = useState('');
  const [clearToken, setClearToken] = useState(false);
  const [enabledKinds, setEnabledKinds] = useState<Record<string, boolean>>({});
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const [quietEnabled, setQuietEnabled] = useState(true);
  const [quietStart, setQuietStart] = useState('21:00');
  const [quietEnd, setQuietEnd] = useState('05:00');
  const [saving, setSaving] = useState(false);

  // Uji kirim
  const [testPhone, setTestPhone] = useState('');
  const [testMessage, setTestMessage] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState('');

  const applySettings = useCallback((data: Row) => {
    setSettings(data);
    setProvider(s(data.provider) || 'none');
    setBaseUrl(s(data.baseUrl));
    setSessionName(s(data.sessionName) || 'default');
    setToken('');
    setClearToken(false);
    setEnabledKinds({ ...asRow(data.enabledKinds) } as Record<string, boolean>);
    setTemplates({ ...asRow(data.templates) } as Record<string, string>);
    const quiet = asRow(data.quietHours);
    setQuietEnabled(quiet.enabled !== false);
    setQuietStart(s(quiet.start) || '21:00');
    setQuietEnd(s(quiet.end) || '05:00');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<{ data: Row }>('/api/notifications/settings');
      applySettings(result.data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat pengaturan notifikasi.'));
    } finally {
      setLoading(false);
    }
  }, [applySettings]);

  useEffect(() => {
    void load();
  }, [load]);

  const kinds = asArray(settings?.kinds);
  const defaultTemplates = asRow(settings?.defaultTemplates);
  const templateVariables = Array.isArray(settings?.templateVariables)
    ? (settings.templateVariables as string[])
    : [];
  const secretConfigured = settings?.secretConfigured !== false;
  const gatewayActive = provider !== 'none' && s(settings?.provider) !== 'none';
  const savedProvider = s(settings?.provider) || 'none';

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if ((provider === 'webhook' || provider === 'waha') && !baseUrl.trim()) {
      setError(
        provider === 'webhook'
          ? 'Base URL wajib diisi untuk provider webhook (alamat POST tujuan).'
          : 'Base URL wajib diisi untuk WAHA (alamat dasar server WAHA, mis. http://localhost:3000).',
      );
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, unknown> = {
        provider,
        baseUrl: baseUrl.trim() || null,
        sessionName: sessionName.trim() || 'default',
        enabledKinds,
        templates,
        quietHours: { enabled: quietEnabled, start: quietStart, end: quietEnd },
      };
      if (clearToken) payload.clearToken = true;
      else if (token.trim()) payload.token = token.trim();
      const result = await apiJson<{ data: Row }>('/api/notifications/settings', 'PUT', payload);
      applySettings(result.data);
      setNotice(
        s(result.data.provider) === 'none'
          ? 'Pengaturan tersimpan. Gateway masih belum aktif — pesan tetap antre sampai provider dipilih.'
          : 'Pengaturan gateway tersimpan. Gunakan Uji Kirim untuk membuktikan jalur pengiriman.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan pengaturan notifikasi.'));
    } finally {
      setSaving(false);
    }
  }

  async function sendTest(event: React.FormEvent) {
    event.preventDefault();
    setTestBusy(true);
    setError('');
    setTestResult('');
    try {
      const result = await apiJson<{
        data: Row;
        provider: string;
        gatewayActive: boolean;
        message?: string;
      }>('/api/notifications/test-send', 'POST', {
        phone: testPhone.trim(),
        message: testMessage.trim() || undefined,
      });
      const status = s(result.data.status);
      if (!result.gatewayActive) {
        setTestResult(
          result.message ??
            'Gateway belum aktif: pesan uji masuk antrean dan belum terkirim. Atur provider gateway lalu kirim ulang dari antrean.',
        );
      } else if (status === 'sent') {
        setTestResult(`Pesan uji terkirim ke ${s(result.data.phone)} lewat ${PROVIDER_LABELS[result.provider] ?? result.provider}.`);
      } else if (status === 'failed') {
        setTestResult(
          `Pesan uji gagal: ${s(result.data.lastError) || 'periksa nomor tujuan dan pengaturan gateway.'}`,
        );
      } else {
        setTestResult(
          `Pesan uji masuk antrean (status ${status}). Worker akan mencoba mengirim; pantau di antrean di bawah.`,
        );
      }
    } catch (err) {
      setError(errText(err, 'Uji kirim gagal.'));
    } finally {
      setTestBusy(false);
    }
  }

  return (
    <section className="master" aria-labelledby="notifikasi-wa">
      <PageHead
        title="Notifikasi WhatsApp"
        description={
          isAdmin
            ? 'Gateway dipilih dan dibayar madrasah sendiri; aplikasi menyediakan konektornya (webhook, Fonnte, WAHA) plus antrean anti-ganda dan coba ulang.'
            : 'Pengaturan dan antrean notifikasi WhatsApp unit Anda (hanya lihat). Perubahan gateway dilakukan admin madrasah.'
        }
        actions={
          <span className={gatewayActive ? 'chip chip-ok' : 'chip chip-warn'}>
            {gatewayActive
              ? `Gateway aktif: ${PROVIDER_LABELS[savedProvider] ?? savedProvider}`
              : 'Gateway belum aktif — pesan antre'}
          </span>
        }
      />

      <div className="alert alert-warn portal-warning" role="note">
        <strong>Biaya & risiko jalur WhatsApp tidak resmi.</strong> Biaya gateway/
        langganan layanan pengirim ditanggung madrasah sendiri — aplikasi ini tidak
        menanggung biaya pesan. Jalur tidak resmi (nomor WhatsApp biasa lewat
        Fonnte/WAHA/webhook pihak ketiga) berisiko dibatasi atau diblokir Meta bila
        terdeteksi spam/broadcast massal: gunakan nomor khusus madrasah, kirim
        hanya kabar yang relevan, hormati berhenti berlangganan orang tua, dan
        pertimbangkan WhatsApp Business Platform resmi untuk volume besar.
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="loading-note" role="status">Memuat pengaturan notifikasi…</p>
      ) : !settings ? (
        <div className="empty-state">
          <h3>Pengaturan belum bisa dimuat</h3>
          <p>{error || 'Periksa koneksi ke server lalu coba lagi.'}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Coba Lagi
            </button>
          </div>
        </div>
      ) : (
        <>
          {savedProvider === 'none' && (
            <p className="alert alert-warn" role="status">
              Status jujur: gateway WhatsApp <strong>belum aktif</strong>. Kabar
              ketidakhadiran, pengumuman penting, tugas, nilai, dan keputusan izin
              tetap masuk antrean di bawah dan akan terkirim setelah gateway diatur
              admin — belum ada yang terkirim ke orang tua lewat WhatsApp.
            </p>
          )}
          {!secretConfigured && (
            <p className="alert alert-error" role="alert">
              Kunci enkripsi token (<code>NOTIFICATION_SECRET</code>) belum diatur di
              server, jadi token gateway tidak bisa disimpan. Operator server perlu
              mengisinya di berkas <code>.env</code> lalu memulai ulang aplikasi.
              Form token di bawah dinonaktifkan sampai itu beres.
            </p>
          )}

          <form className="panel portal-panel notif-form" onSubmit={saveSettings}>
            <header>
              <h2>Pengaturan Gateway</h2>
              {settings.updatedAt ? (
                <span className="demo-chip">diubah {fmtDateTime(settings.updatedAt)}</span>
              ) : (
                <span className="demo-chip">belum pernah diatur</span>
              )}
            </header>

            <div className="notif-grid">
              <label>
                Provider gateway
                <select
                  value={provider}
                  disabled={!isAdmin}
                  onChange={(event) => setProvider(event.target.value)}
                >
                  {['none', 'webhook', 'fonnte', 'waha'].map((item) => (
                    <option key={item} value={item}>
                      {PROVIDER_LABELS[item]}
                    </option>
                  ))}
                </select>
                <small className="field-note">{PROVIDER_GUIDE[provider]}</small>
              </label>
              <label>
                Base URL {provider === 'fonnte' ? '(kosong = api.fonnte.com)' : ''}
                <input
                  value={baseUrl}
                  disabled={!isAdmin || provider === 'none'}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder={
                    provider === 'waha'
                      ? 'http://localhost:3000'
                      : provider === 'webhook'
                        ? 'https://gateway.contoh/hook'
                        : 'https://api.fonnte.com/send'
                  }
                  inputMode="url"
                />
              </label>
              {provider === 'waha' && (
                <label>
                  Nama sesi WAHA
                  <input
                    value={sessionName}
                    disabled={!isAdmin}
                    onChange={(event) => setSessionName(event.target.value)}
                    placeholder="default"
                  />
                </label>
              )}
              <label>
                Token gateway {settings.hasToken ? `(tersimpan: ${s(settings.tokenMasked)})` : '(belum ada)'}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={token}
                  disabled={!isAdmin || !secretConfigured || clearToken}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder={
                    settings.hasToken
                      ? 'Kosongkan untuk mempertahankan token lama'
                      : 'Tempel token dari provider gateway'
                  }
                />
                <small className="field-note">
                  Token tidak pernah ditampilkan utuh (hanya 4 karakter terakhir) dan
                  disimpan terenkripsi di server. Isi hanya bila ingin mengganti.
                </small>
              </label>
              {isAdmin && Boolean(settings.hasToken) && (
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={clearToken}
                    onChange={(event) => setClearToken(event.target.checked)}
                  />
                  Hapus token tersimpan
                </label>
              )}
            </div>

            <h3 className="portal-subhead">Sakelar per jenis notifikasi</h3>
            <p className="panel-note">
              Jenis yang dimatikan tidak diantrekan sama sekali. Orang tua juga bisa
              mematikan per jenis untuk dirinya sendiri di portal.
            </p>
            <ul className="switch-list">
              {kinds.map((kind) => {
                const key = s(kind.kind);
                const enabled = enabledKinds[key] !== false;
                return (
                  <li key={key}>
                    <span className="switch-text">
                      <strong>{s(kind.label) || key}</strong>
                      <small>{enabled ? 'Diantrekan & dikirim' : 'Dimatikan admin'}</small>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={`${s(kind.label) || key}: ${enabled ? 'aktif' : 'mati'}`}
                      className={enabled ? 'switch aktif' : 'switch'}
                      disabled={!isAdmin}
                      onClick={() =>
                        setEnabledKinds((current) => ({ ...current, [key]: !enabled }))
                      }
                    >
                      <span aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>

            <h3 className="portal-subhead">Jam tenang (Asia/Jakarta)</h3>
            <div className="notif-grid">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={quietEnabled}
                  disabled={!isAdmin}
                  onChange={(event) => setQuietEnabled(event.target.checked)}
                />
                Tunda pesan biasa pada jam tenang
              </label>
              <label>
                Mulai
                <input
                  type="time"
                  value={quietStart}
                  disabled={!isAdmin || !quietEnabled}
                  onChange={(event) => setQuietStart(event.target.value)}
                />
              </label>
              <label>
                Berakhir
                <input
                  type="time"
                  value={quietEnd}
                  disabled={!isAdmin || !quietEnabled}
                  onChange={(event) => setQuietEnd(event.target.value)}
                />
              </label>
            </div>
            <p className="panel-note">
              Bawaan 21.00–05.00 WIB. Pengumuman penting dan uji kirim tetap jalan
              menembus jam tenang.
            </p>

            <h3 className="portal-subhead">Templat pesan</h3>
            <p className="panel-note">
              Variabel yang bisa dipakai:{' '}
              {templateVariables.map((variable) => `{${variable}}`).join(' ')}. Kosongkan
              templat untuk kembali ke bawaan.
            </p>
            <div className="template-list">
              {[...kinds, { kind: 'test', label: 'Uji kirim admin' }].map((kind) => {
                const key = s(kind.kind);
                return (
                  <label key={key} className="template-field">
                    <span className="template-label">
                      <strong>{s(kind.label) || key}</strong>
                      {isAdmin && templates[key] !== s(defaultTemplates[key]) && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() =>
                            setTemplates((current) => ({
                              ...current,
                              [key]: s(defaultTemplates[key]),
                            }))
                          }
                        >
                          Kembalikan Bawaan
                        </button>
                      )}
                    </span>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={templates[key] ?? ''}
                      disabled={!isAdmin}
                      onChange={(event) =>
                        setTemplates((current) => ({ ...current, [key]: event.target.value }))
                      }
                    />
                  </label>
                );
              })}
            </div>

            {isAdmin ? (
              <div className="master-actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Menyimpan…' : 'Simpan Pengaturan Gateway'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void load()}>
                  Muat Ulang
                </button>
              </div>
            ) : (
              <p className="panel-note">
                Peran Anda hanya bisa melihat pengaturan ini. Minta admin madrasah
                untuk mengubah gateway, sakelar, atau templat.
              </p>
            )}
          </form>

          {isAdmin && (
            <form className="panel portal-panel notif-form" onSubmit={sendTest}>
              <header>
                <h2>Uji Kirim</h2>
                <span className="demo-chip">menembus jam tenang</span>
              </header>
              <div className="notif-grid">
                <label>
                  Nomor WhatsApp tujuan
                  <input
                    required
                    inputMode="tel"
                    value={testPhone}
                    onChange={(event) => setTestPhone(event.target.value)}
                    placeholder="08xx-xxxx-xxxx"
                  />
                </label>
                <label>
                  Pesan uji (opsional)
                  <input
                    value={testMessage}
                    onChange={(event) => setTestMessage(event.target.value)}
                    placeholder="Kosong = templat uji kirim"
                  />
                </label>
              </div>
              {testResult && <p className="alert alert-ok" role="status">{testResult}</p>}
              <div className="master-actions">
                <button type="submit" className="btn btn-primary" disabled={testBusy}>
                  {testBusy ? 'Mengirim…' : 'Kirim Pesan Uji'}
                </button>
              </div>
              <p className="panel-note">
                Bila gateway belum aktif, pesan uji hanya masuk antrean — halaman ini
                akan mengatakannya apa adanya, bukan mengklaim terkirim.
              </p>
            </form>
          )}

          <OutboxSection isAdmin={isAdmin} kinds={kinds} refreshKey={testResult} />
        </>
      )}
    </section>
  );
}

function OutboxSection({
  isAdmin,
  kinds,
  refreshKey,
}: {
  isAdmin: boolean;
  kinds: Row[];
  refreshKey: string;
}) {
  const [items, setItems] = useState<Row[]>([]);
  const [stats, setStats] = useState<Row>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retryingId, setRetryingId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '15' });
      if (status) params.set('status', status);
      if (kind) params.set('kind', kind);
      if (query.trim()) params.set('q', query.trim());
      const result = await apiFetch<{ data: Row[]; total: number; stats: Row }>(
        `/api/notifications/outbox?${params}`,
      );
      setItems(result.data ?? []);
      setTotal(result.total ?? 0);
      setStats(result.stats ?? {});
    } catch (err) {
      setError(errText(err, 'Gagal memuat antrean notifikasi.'));
    } finally {
      setLoading(false);
    }
  }, [page, status, kind, query]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function retry(item: Row) {
    setRetryingId(s(item.id));
    setError('');
    setNotice('');
    try {
      await apiJson(`/api/notifications/outbox/${s(item.id)}/retry`, 'POST');
      setNotice(
        'Pesan dikembalikan ke antrean (percobaan di-reset). Worker server yang akan mengirimnya.',
      );
      void load();
    } catch (err) {
      setError(errText(err, 'Gagal mengantrekan ulang pesan.'));
    } finally {
      setRetryingId('');
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / 15));
  const statusLabel = (value: string) =>
    ({ queued: 'Antre', sent: 'Terkirim', failed: 'Gagal' })[value] ?? value;
  const statusChip = (value: string) =>
    value === 'sent' ? 'chip-ok' : value === 'failed' ? 'chip-danger' : 'chip-warn';

  return (
    <section className="panel portal-panel" aria-labelledby="antrean-wa">
      <header>
        <h2 id="antrean-wa">Antrean & Riwayat Pengiriman</h2>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void load()}>
          Muat Ulang
        </button>
      </header>

      <div className="portal-stats outbox-stats" aria-label="Statistik antrean">
        <article className="stat">
          <div><strong>{s(stats.queued) || '0'}</strong><span>Antre</span></div>
          <small>menunggu worker/gateway</small>
        </article>
        <article className="stat">
          <div><strong>{s(stats.sent) || '0'}</strong><span>Terkirim</span></div>
          <small>berhasil lewat gateway</small>
        </article>
        <article className="stat">
          <div><strong>{s(stats.failed) || '0'}</strong><span>Gagal</span></div>
          <small>perlu diperiksa/dikirim ulang</small>
        </article>
      </div>

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari antrean</span>
          <input
            type="search"
            placeholder="Cari nomor, nama orang tua/anak, judul…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="select-field">
          <span className="sr-only">Filter status</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Semua status</option>
            <option value="queued">Antre</option>
            <option value="sent">Terkirim</option>
            <option value="failed">Gagal</option>
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Filter jenis</span>
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Semua jenis</option>
            {kinds.map((item) => (
              <option key={s(item.kind)} value={s(item.kind)}>
                {s(item.label)}
              </option>
            ))}
            <option value="test">Uji kirim admin</option>
          </select>
        </label>
        <span className="master-total">{total} pesan</span>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="loading-note" role="status">Memuat antrean…</p>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>Antrean kosong</h3>
          <p>
            {status || kind || query
              ? 'Tidak ada pesan yang cocok dengan filter ini.'
              : 'Belum ada kabar WhatsApp yang diantrekan. Kabar muncul saat ada ketidakhadiran, pengumuman penting, tugas baru, nilai terbit, atau keputusan izin.'}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Muat Ulang Antrean
            </button>
          </div>
        </div>
      ) : (
        <>
          <ul className="outbox-list">
            {items.map((item) => (
              <li key={s(item.id)} className="outbox-item">
                <div className="outbox-main">
                  <div className="announce-top">
                    <span className={`chip chip-small ${statusChip(s(item.status))}`}>
                      {statusLabel(s(item.status))}
                    </span>
                    <span className="chip chip-small">{s(item.kindLabel) || s(item.kind)}</span>
                    {item.important ? (
                      <span className="chip chip-small chip-danger">Penting</span>
                    ) : null}
                    <span className="announce-scope ellipsis">
                      {s(item.phone)}
                      {item.guardianName ? ` · ${s(item.guardianName)}` : ''}
                      {item.studentName ? ` · anak: ${s(item.studentName)}` : ''}
                    </span>
                  </div>
                  <strong>{s(item.title)}</strong>
                  <p className="outbox-body">{s(item.body)}</p>
                  <p className="announce-meta">
                    Dibuat {fmtDateTime(item.createdAt)} · percobaan {s(item.attempts)}
                    {item.sentAt ? ` · terkirim ${fmtDateTime(item.sentAt)}` : ''}
                    {s(item.status) === 'queued' && item.nextAttemptAt
                      ? ` · coba lagi ${fmtDateTime(item.nextAttemptAt)}`
                      : ''}
                  </p>
                  {item.lastError ? (
                    <p className="outbox-error">Galat terakhir: {s(item.lastError)}</p>
                  ) : null}
                </div>
                {isAdmin && s(item.status) !== 'sent' && (
                  <button
                    type="button"
                    className="btn btn-small outbox-retry"
                    disabled={retryingId === s(item.id)}
                    onClick={() => void retry(item)}
                  >
                    {retryingId === s(item.id) ? 'Mengantrekan…' : 'Kirim Ulang'}
                  </button>
                )}
              </li>
            ))}
          </ul>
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
      <p className="panel-note">
        Kegagalan kirim dicoba ulang otomatis setelah 1 menit, 5 menit, 30 menit,
        lalu 2 jam (maksimal 5 percobaan). Nomor tidak valid tercatat gagal permanen
        dengan penjelasan — perbaiki nomor orang tua di Data Master.
      </p>
    </section>
  );
}

/* ================================================================== */
/* Akun orang tua (tab Data Master)                                    */
/* ================================================================== */

export function GuardiansSection({ user, units }: { user: User; units: Unit[] }) {
  const isAdmin = ADMIN_ROLES.includes(user.role);
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [unitId, setUnitId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accountFor, setAccountFor] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (query.trim()) params.set('q', query.trim());
      if (unitId) params.set('unitId', unitId);
      const result = await apiFetch<{ data: Row[]; total: number }>(
        `/api/master/guardians?${params}`,
      );
      setItems(result.data ?? []);
      setTotal(result.total ?? 0);
    } catch (err) {
      setError(errText(err, 'Gagal memuat data orang tua.'));
    } finally {
      setLoading(false);
    }
  }, [page, query, unitId]);

  useEffect(() => {
    void load();
  }, [load]);

  const pageCount = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="units-section">
      <p className="panel-note">
        Akun portal orang tua dibuatkan admin dari data ini — tidak ada aktivasi
        mandiri. Satu akun bisa melihat semua anaknya lintas unit MI/MTs/MA. Nama
        pengguna bawaan adalah nomor WhatsApp ternormalisasi; kata sandi awal acak
        hanya tampil sekali dan wajib diganti orang tua saat pertama masuk.
        {!isAdmin && ' Peran Anda hanya bisa melihat daftar ini.'}
      </p>

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari orang tua</span>
          <input
            type="search"
            placeholder="Cari nama orang tua, nomor, atau nama anak…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="select-field">
          <span className="sr-only">Filter unit anak</span>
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
        <span className="master-total">{total} orang tua</span>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="loading-note" role="status">Memuat data orang tua…</p>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada data orang tua</h3>
          <p>
            {query || unitId
              ? 'Tidak ada orang tua yang cocok dengan pencarian/filter ini.'
              : 'Data orang tua muncul dari isian orang tua pada data siswa. Tambah atau impor siswa beserta nama dan nomor WhatsApp orang tuanya di tab Siswa, lalu buatkan akun portalnya di sini.'}
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => void load()}>
              Muat Ulang
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="guardian-grid">
            {items.map((guardian) => {
              const children = asArray(guardian.children);
              const hasAccount = Boolean(guardian.hasAccount);
              const phoneValid = Boolean(guardian.phoneNormalized);
              return (
                <article key={s(guardian.id)} className="announce-card guardian-card">
                  <div className="announce-top">
                    {hasAccount ? (
                      <span className="chip chip-small chip-ok">Akun terhubung</span>
                    ) : (
                      <span className="chip chip-small chip-warn">Belum ada akun</span>
                    )}
                    {!phoneValid && (
                      <span className="chip chip-small chip-danger">Nomor WA tidak valid</span>
                    )}
                  </div>
                  <h3>{s(guardian.fullName)}</h3>
                  <p className="announce-meta">
                    WhatsApp: {s(guardian.phoneWhatsapp) || '— belum tercatat'}
                    {guardian.phoneNormalized ? ` · ternormalisasi ${s(guardian.phoneNormalized)}` : ''}
                  </p>
                  {hasAccount && (
                    <p className="announce-meta">Nama pengguna: {s(guardian.username) || '—'}</p>
                  )}
                  {!phoneValid && (
                    <p className="announce-meta">
                      Perbaiki nomor di data siswa/orang tua, atau isi nama pengguna
                      manual saat membuat akun.
                    </p>
                  )}
                  <ul className="guardian-children">
                    {children.map((child) => (
                      <li key={`${s(child.guardianId)}-${s(child.studentId)}`}>
                        <span className="ellipsis">
                          {s(child.fullName)}
                          {child.isPrimary ? ' (wali utama)' : ''}
                        </span>
                        <small className="ellipsis">
                          {s(child.unitLevel)}
                          {child.className ? ` · ${s(child.className)}` : ' · belum ada rombel'}
                        </small>
                      </li>
                    ))}
                    {children.length === 0 && <li>Belum terhubung ke anak mana pun.</li>}
                  </ul>
                  {isAdmin && (
                    <div className="announce-actions">
                      <button
                        type="button"
                        className={hasAccount ? 'btn btn-ghost btn-small' : 'btn btn-primary btn-small'}
                        onClick={() => setAccountFor(guardian)}
                      >
                        {hasAccount ? 'Atur Ulang Kata Sandi' : 'Buat Akun Portal'}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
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

      {accountFor && (
        <GuardianAccountDialog
          guardian={accountFor}
          onClose={() => setAccountFor(null)}
          onDone={(message) => {
            setNotice(message);
            void load();
          }}
        />
      )}
    </div>
  );
}

function GuardianAccountDialog({
  guardian,
  onClose,
  onDone,
}: {
  guardian: Row;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const hasAccount = Boolean(guardian.hasAccount);
  const [mode, setMode] = useState<'create' | 'link'>(hasAccount ? 'create' : 'create');
  const [username, setUsername] = useState('');
  const [existingUserId, setExistingUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Row | null>(null);
  const [copied, setCopied] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = {};
      if (hasAccount) payload.resetPassword = true;
      else if (mode === 'link') payload.existingUserId = existingUserId.trim();
      else if (username.trim()) payload.username = username.trim().toLowerCase();
      const response = await apiJson<{ data: Row }>(
        `/api/master/guardians/${s(guardian.id)}/account`,
        'POST',
        payload,
      );
      setResult(response.data);
      onDone(
        hasAccount
          ? `Kata sandi akun ${s(guardian.fullName)} diatur ulang; sesi lama dicabut.`
          : response.data.linkedExisting
            ? `Akun yang sudah ada terhubung ke ${s(guardian.fullName)}.`
            : `Akun portal ${s(guardian.fullName)} dibuat.`,
      );
    } catch (err) {
      setError(errText(err, 'Gagal membuat akun orang tua.'));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setCopied('');
      setError('Peramban menolak menyalin otomatis — salin manual teks yang tampil.');
    }
  }

  return (
    <Dialog
      title={hasAccount ? 'Atur Ulang Kata Sandi Orang Tua' : 'Buat Akun Portal Orang Tua'}
      onClose={onClose}
    >
      {result ? (
        <div className="dialog-body">
          <p className="alert alert-ok" role="status">
            {result.linkedExisting
              ? 'Akun yang sudah ada berhasil dihubungkan ke data orang tua ini.'
              : 'Akun portal berhasil dibuat.'}
          </p>
          <div className="credential-box">
            <span>Nama pengguna</span>
            <strong>{s(result.username)}</strong>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => void copyText('username', s(result.username))}
            >
              {copied === 'username' ? 'Tersalin' : 'Salin'}
            </button>
          </div>
          {result.initialPassword ? (
            <>
              <div className="credential-box">
                <span>Kata sandi awal (tampil sekali)</span>
                <strong>{s(result.initialPassword)}</strong>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => void copyText('password', s(result.initialPassword))}
                >
                  {copied === 'password' ? 'Tersalin' : 'Salin'}
                </button>
              </div>
              <p className="alert alert-warn" role="note">
                Catat dan serahkan sekarang ke {s(guardian.fullName)} — kata sandi
                awal ini hanya tampil pada layar ini, tidak disimpan untuk
                ditampilkan lagi. Orang tua wajib menggantinya saat pertama masuk.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() =>
                  void copyText(
                    'both',
                    `Portal Orang Tua Madrasah Open\nNama pengguna: ${s(result.username)}\nKata sandi awal: ${s(result.initialPassword)}\nWajib diganti saat pertama masuk.`,
                  )
                }
              >
                {copied === 'both' ? 'Kredensial Tersalin' : 'Salin Nama Pengguna + Kata Sandi'}
              </button>
            </>
          ) : (
            <p className="panel-note">
              Tidak ada kata sandi awal baru karena akun yang sudah ada yang
              dihubungkan; orang tua masuk dengan kata sandinya sendiri.
            </p>
          )}
          <footer className="dialog-footer">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Selesai
            </button>
          </footer>
        </div>
      ) : (
        <form className="dialog-form" onSubmit={submit}>
          <p className="panel-note wide">
            {s(guardian.fullName)} · WhatsApp {s(guardian.phoneWhatsapp) || '—'}
            {guardian.phoneNormalized
              ? ` · nama pengguna bawaan ${s(guardian.phoneNormalized)}`
              : ' · nomor WhatsApp belum valid, isi nama pengguna manual di bawah'}
          </p>
          {hasAccount ? (
            <p className="alert alert-warn wide" role="note">
              Akun sudah terhubung (nama pengguna {s(guardian.username) || '—'}).
              Mengatur ulang membuat kata sandi awal acak baru, mencabut sesi lama,
              dan mewajibkan ganti kata sandi saat masuk berikutnya.
            </p>
          ) : (
            <>
              <label className="wide">
                Cara membuat akun
                <select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
                  <option value="create">Buat akun baru (kata sandi awal acak)</option>
                  <option value="link">Hubungkan akun orang tua yang sudah ada</option>
                </select>
              </label>
              {mode === 'create' ? (
                <label className="wide">
                  Nama pengguna (opsional)
                  <input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder={
                      guardian.phoneNormalized
                        ? `Kosong = ${s(guardian.phoneNormalized)}`
                        : 'Wajib diisi: 3–64 karakter huruf kecil/angka/._-'
                    }
                    autoComplete="off"
                  />
                  <small className="field-note">
                    3–64 karakter [a-z0-9._-], unik per lembaga.
                  </small>
                </label>
              ) : (
                <label className="wide">
                  ID pengguna akun orang tua yang sudah ada
                  <input
                    required
                    value={existingUserId}
                    onChange={(event) => setExistingUserId(event.target.value)}
                    placeholder="UUID pengguna role orang tua/wali"
                    autoComplete="off"
                  />
                  <small className="field-note">
                    Akun harus berrole orang tua/wali di lembaga ini dan belum
                    terhubung ke orang tua lain. Server menolak bila tidak cocok.
                  </small>
                </label>
              )}
            </>
          )}
          {error && <p className="alert alert-error wide" role="alert">{error}</p>}
          <footer className="wide">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy
                ? 'Memproses…'
                : hasAccount
                  ? 'Atur Ulang Kata Sandi'
                  : mode === 'link'
                    ? 'Hubungkan Akun'
                    : 'Buat Akun Portal'}
            </button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}
