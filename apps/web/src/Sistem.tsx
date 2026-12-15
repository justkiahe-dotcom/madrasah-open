import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiFetch,
  apiJson,
  downloadFile,
  notifySemestersChanged,
  semesterLabel,
  setSelectedSemesterId,
  uploadWithProgress,
  type Semester,
  type SemestersResponse,
  type User,
} from './api';

interface BackupItem {
  id: string;
  kind: string;
  status: string;
  filename: string | null;
  sizeBytes: number | null;
  appVersion: string | null;
  tableCount: number | null;
  rowCount: number | null;
  fileCount: number | null;
  encrypted: boolean;
  errorMessage: string | null;
  downloadable: boolean;
  createdAt: string;
}

interface UpdateInfo {
  status: string;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  errorMessage: string | null;
  checkedAt: string | null;
}

interface SystemStatus {
  version: string;
  canManage: boolean;
  database: { status: string; sizeBytes: number | null; tableCount: number };
  storage: {
    uploadsBytes: number;
    uploadsFiles: number;
    backupsBytes: number;
    backupsFiles: number;
  };
  settings: {
    backupEnabled: boolean;
    backupTime: string;
    backupRetention: number;
    updateCheckEnabled: boolean;
  };
  lastBackup: BackupItem | null;
  lastBackupFailure: BackupItem | null;
  update: UpdateInfo;
  history: BackupItem[];
  updateHistory: Array<{
    status: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    errorMessage: string | null;
    checkedAt: string;
  }>;
  updateGuide: { warning: string; steps: string[] };
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(iso: string | null): string {
  if (!iso) return 'belum pernah';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso)) + ' WIB';
}

const KIND_LABEL: Record<string, string> = {
  manual: 'Manual',
  scheduled: 'Terjadwal',
  pre_restore: 'Pengaman sebelum restore',
};

export function SystemDashboardCard({ onOpen }: { onOpen: () => void }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  useEffect(() => {
    apiFetch<SystemStatus>('/api/system/status')
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);
  if (!status) return null;
  return (
    <section className="panel system-card" aria-label="Status sistem">
      <div className="system-card-main">
        <strong>Sistem &amp; Backup</strong>
        <span>
          Versi {status.version} · Backup terakhir:{' '}
          {status.lastBackup ? formatTime(status.lastBackup.createdAt) : 'belum pernah'}
          {status.lastBackupFailure ? ' · backup terakhir GAGAL, periksa halaman Sistem' : ''}
          {status.update.updateAvailable
            ? ` · Update tersedia: versi ${status.update.latestVersion}`
            : ''}
        </span>
      </div>
      <button type="button" className="btn btn-ghost" onClick={onOpen}>
        Buka Sistem
      </button>
    </section>
  );
}

/* ================= Tahun ajaran & semester (admin) ================= */

interface AcademicYearForm {
  name: string;
  startsOn: string;
  endsOn: string;
  ganjilStartsOn: string;
  ganjilEndsOn: string;
  genapStartsOn: string;
  genapEndsOn: string;
}

/**
 * Isian awal form tahun ajaran: Juli–Juni, ganjil Juli–Desember, genap
 * Januari–Juni. offset 0 = tahun ajaran berjalan, 1 = berikutnya.
 */
function academicYearDefaults(offset: number): AcademicYearForm {
  const now = new Date();
  const currentStartYear = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const startYear = currentStartYear + offset;
  return {
    name: `${startYear}/${startYear + 1}`,
    startsOn: `${startYear}-07-01`,
    endsOn: `${startYear + 1}-06-30`,
    ganjilStartsOn: `${startYear}-07-01`,
    ganjilEndsOn: `${startYear}-12-31`,
    genapStartsOn: `${startYear + 1}-01-01`,
    genapEndsOn: `${startYear + 1}-06-30`,
  };
}

function formatSemesterDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value || '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00`));
}

interface PromoteSummary {
  classesCreated: number;
  studentsPromoted: number;
  skipped: number;
  graduated: number;
}

/**
 * Pengelolaan tahun ajaran & semester. Hanya dirender untuk system_admin dan
 * madrasah_admin (diperiksa pemanggil); server tetap penentu akhir izin.
 * Berdiri sendiri dari status backup/update agar admin madrasah tetap bisa
 * mengelolanya meski ringkasan sistem tidak bisa dimuat perannya.
 */
function SemesterAdminSection() {
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState<AcademicYearForm>(() => academicYearDefaults(1));
  const formTouched = useRef(false);
  const [promoteFrom, setPromoteFrom] = useState('');
  const [promoteTo, setPromoteTo] = useState('');
  const [promoteSummary, setPromoteSummary] = useState<PromoteSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<SemestersResponse>('/api/semesters');
      const list = Array.isArray(result.data) ? result.data : [];
      setSemesters(list);
      setError('');
      // Instalasi baru tanpa tahun ajaran: isian awal tahun berjalan,
      // bukan tahun berikutnya.
      if (list.length === 0 && !formTouched.current) {
        setForm(academicYearDefaults(0));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar semester.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const years = useMemo(() => {
    const grouped = new Map<
      string,
      { id: string; name: string; isActive: boolean; semesters: Semester[] }
    >();
    for (const semester of semesters) {
      const existing = grouped.get(semester.academicYearId);
      if (existing) {
        existing.semesters.push(semester);
        existing.isActive = existing.isActive || semester.academicYearIsActive;
      } else {
        grouped.set(semester.academicYearId, {
          id: semester.academicYearId,
          name: semester.academicYearName || 'Tahun ajaran',
          isActive: semester.academicYearIsActive,
          semesters: [semester],
        });
      }
    }
    return [...grouped.values()];
  }, [semesters]);

  const sortedYears = useMemo(
    () =>
      [...years].sort((a, b) =>
        a.name.localeCompare(b.name, 'id', { numeric: true }),
      ),
    [years],
  );
  const effectivePromoteFrom = sortedYears.some((year) => year.id === promoteFrom)
    ? promoteFrom
    : (sortedYears.find((year) => year.isActive)?.id ?? sortedYears[0]?.id ?? '');
  const fromIndex = sortedYears.findIndex((year) => year.id === effectivePromoteFrom);
  const effectivePromoteTo =
    promoteTo && promoteTo !== effectivePromoteFrom && sortedYears.some((year) => year.id === promoteTo)
      ? promoteTo
      : (sortedYears[fromIndex + 1]?.id ?? '');

  async function act(label: string, fn: () => Promise<string>) {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      setNotice(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tindakan gagal. Coba lagi.');
    } finally {
      setBusy('');
    }
  }

  function setField(key: keyof AcademicYearForm, value: string) {
    formTouched.current = true;
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validateForm(): string {
    if (!form.name.trim()) return 'Nama tahun ajaran wajib diisi, mis. 2027/2028.';
    const dates = [
      form.startsOn,
      form.endsOn,
      form.ganjilStartsOn,
      form.ganjilEndsOn,
      form.genapStartsOn,
      form.genapEndsOn,
    ];
    if (dates.some((value) => !value)) {
      return 'Semua tanggal tahun ajaran dan semester wajib diisi.';
    }
    if (form.startsOn > form.endsOn) return 'Tanggal selesai tahun ajaran harus setelah tanggal mulai.';
    if (form.ganjilStartsOn > form.ganjilEndsOn) return 'Tanggal selesai semester ganjil harus setelah tanggal mulainya.';
    if (form.genapStartsOn > form.genapEndsOn) return 'Tanggal selesai semester genap harus setelah tanggal mulainya.';
    if (
      form.ganjilStartsOn < form.startsOn ||
      form.ganjilEndsOn > form.endsOn ||
      form.genapStartsOn < form.startsOn ||
      form.genapEndsOn > form.endsOn
    ) {
      return 'Tanggal semester ganjil dan genap harus berada di dalam rentang tahun ajaran.';
    }
    if (form.ganjilEndsOn >= form.genapStartsOn) {
      return 'Semester genap harus mulai setelah semester ganjil selesai.';
    }
    return '';
  }

  return (
    <section className="panel semester-admin" aria-label="Tahun ajaran dan semester">
      <header>
        <h2>Tahun Ajaran &amp; Semester</h2>
        <span className="demo-chip">admin</span>
      </header>
      <p className="panel-note">
        Semua halaman mengikuti semester yang dipilih di header. Semester bukan
        aktif hanya bisa dilihat, kecuali kuncinya dibuka di sini. Mengaktifkan
        semester lain tidak menghapus data semester sebelumnya.
      </p>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}{' '}
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void load()}>
            Coba Lagi
          </button>
        </p>
      )}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {loading ? (
        <p className="loading-note" role="status">Memuat tahun ajaran &amp; semester…</p>
      ) : years.length === 0 ? (
        <div className="empty-state">
          <h3>Belum ada tahun ajaran</h3>
          <p>
            Buat tahun ajaran pertama lewat form di bawah ini — semester ganjil
            dan genapnya dibuat sekaligus, lalu aktifkan semester yang berjalan.
          </p>
        </div>
      ) : (
        <div className="semester-years">
          {years.map((year) => (
            <article key={year.id} className="semester-year">
              <header className="semester-year-head">
                <h3 className="ellipsis" title={year.name}>{year.name}</h3>
                {year.isActive && <span className="chip chip-ok">Tahun ajaran aktif</span>}
              </header>
              <ul className="semester-list">
                {year.semesters.map((semester) => (
                  <li
                    key={semester.id}
                    className={semester.isActive ? 'semester-item aktif' : 'semester-item'}
                  >
                    <div className="semester-item-main">
                      <strong className="ellipsis" title={semesterLabel(semester)}>
                        {semesterLabel(semester)}
                      </strong>
                      <span>
                        {formatSemesterDate(semester.startsOn)} –{' '}
                        {formatSemesterDate(semester.endsOn)}
                      </span>
                    </div>
                    {semester.isActive ? (
                      <span className="chip chip-ok">Semester aktif</span>
                    ) : semester.isUnlocked ? (
                      <span className="chip chip-warn">Kunci dibuka</span>
                    ) : (
                      <span className="chip">Hanya-lihat</span>
                    )}
                    {!semester.isActive && (
                      <div className="semester-item-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          disabled={busy !== ''}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Aktifkan semester ${semesterLabel(semester)}?\n\nSemester aktif sekarang menjadi hanya-lihat (datanya tetap tersimpan), dan halaman akan dimuat ulang dengan semester baru ini.`,
                              )
                            ) {
                              return;
                            }
                            void act(`activate-${semester.id}`, async () => {
                              await apiJson(`/api/semesters/${semester.id}/activate`, 'POST');
                              setSelectedSemesterId(semester.id);
                              window.location.reload();
                              return `Semester ${semesterLabel(semester)} sekarang aktif.`;
                            });
                          }}
                        >
                          {busy === `activate-${semester.id}` ? 'Mengaktifkan…' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={busy !== ''}
                          onClick={() => {
                            const unlocked = !semester.isUnlocked;
                            if (
                              !window.confirm(
                                unlocked
                                  ? `Buka kunci semester ${semesterLabel(semester)}?\n\nSelama kunci terbuka, data semester ini bisa diubah lagi. Tutup kembali setelah selesai.`
                                  : `Tutup kunci semester ${semesterLabel(semester)}?\n\nData semester ini kembali hanya-lihat.`,
                              )
                            ) {
                              return;
                            }
                            void act(`unlock-${semester.id}`, async () => {
                              await apiJson(`/api/semesters/${semester.id}/unlock`, 'POST', {
                                unlocked,
                              });
                              await load();
                              notifySemestersChanged();
                              return unlocked
                                ? `Kunci semester ${semesterLabel(semester)} dibuka; datanya bisa diubah.`
                                : `Kunci semester ${semesterLabel(semester)} ditutup; datanya hanya-lihat.`;
                            });
                          }}
                        >
                          {busy === `unlock-${semester.id}`
                            ? 'Menyimpan…'
                            : semester.isUnlocked
                              ? 'Tutup kunci'
                              : 'Buka kunci'}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}

      <form
        className="semester-form"
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validateForm();
          if (problem) {
            setError(problem);
            setNotice('');
            return;
          }
          void act('create-year', async () => {
            await apiJson('/api/semesters/academic-years', 'POST', {
              name: form.name.trim(),
              startsOn: form.startsOn,
              endsOn: form.endsOn,
              ganjilStartsOn: form.ganjilStartsOn,
              ganjilEndsOn: form.ganjilEndsOn,
              genapStartsOn: form.genapStartsOn,
              genapEndsOn: form.genapEndsOn,
            });
            formTouched.current = false;
            setForm(academicYearDefaults(1));
            await load();
            notifySemestersChanged();
            return `Tahun ajaran ${form.name.trim()} dibuat beserta semester ganjil dan genapnya. Aktifkan semesternya bila sudah berjalan.`;
          });
        }}
      >
        <h3>Buat Tahun Ajaran Baru</h3>
        <div className="semester-form-grid">
          <label className="field semester-form-name">
            <span>Nama tahun ajaran</span>
            <input
              required
              value={form.name}
              onChange={(event) => setField('name', event.target.value)}
              placeholder="2027/2028"
            />
          </label>
          <label className="field">
            <span>Tahun ajaran mulai</span>
            <input
              required
              type="date"
              value={form.startsOn}
              onChange={(event) => setField('startsOn', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Tahun ajaran selesai</span>
            <input
              required
              type="date"
              value={form.endsOn}
              onChange={(event) => setField('endsOn', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Semester ganjil mulai</span>
            <input
              required
              type="date"
              value={form.ganjilStartsOn}
              onChange={(event) => setField('ganjilStartsOn', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Semester ganjil selesai</span>
            <input
              required
              type="date"
              value={form.ganjilEndsOn}
              onChange={(event) => setField('ganjilEndsOn', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Semester genap mulai</span>
            <input
              required
              type="date"
              value={form.genapStartsOn}
              onChange={(event) => setField('genapStartsOn', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Semester genap selesai</span>
            <input
              required
              type="date"
              value={form.genapEndsOn}
              onChange={(event) => setField('genapEndsOn', event.target.value)}
            />
          </label>
        </div>
        <button
          type="submit"
          className="btn btn-primary semester-form-submit"
          disabled={busy !== ''}
        >
          {busy === 'create-year' ? 'Membuat tahun ajaran…' : 'Buat Tahun Ajaran'}
        </button>
      </form>

      <div className="semester-promote">
        <h3>Promosi Rombel ke Tahun Ajaran Berikutnya</h3>
        <p className="panel-note">
          Rombel tahun tujuan dibuat dan siswa naik satu tingkat; siswa tingkat
          akhir lulus. Rombel dan riwayat tahun asal tetap tersimpan apa adanya.
        </p>
        {sortedYears.length < 2 ? (
          <p className="panel-note">
            Promosi butuh dua tahun ajaran. Buat tahun ajaran berikutnya dulu
            lewat form di atas, lalu promosi bisa dijalankan dari sini.
          </p>
        ) : (
          <>
            <div className="semester-form-grid">
              <label className="field">
                <span>Dari tahun ajaran</span>
                <select
                  value={effectivePromoteFrom}
                  onChange={(event) => setPromoteFrom(event.target.value)}
                >
                  {sortedYears.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                      {year.isActive ? ' (aktif)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Ke tahun ajaran</span>
                <select
                  value={effectivePromoteTo}
                  onChange={(event) => setPromoteTo(event.target.value)}
                >
                  <option value="">— Pilih tahun tujuan —</option>
                  {sortedYears
                    .filter((year) => year.id !== effectivePromoteFrom)
                    .map((year) => (
                      <option key={year.id} value={year.id}>
                        {year.name}
                        {year.isActive ? ' (aktif)' : ''}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              className="btn btn-primary semester-form-submit"
              disabled={busy !== '' || !effectivePromoteFrom || !effectivePromoteTo}
              onClick={() => {
                const fromName =
                  sortedYears.find((year) => year.id === effectivePromoteFrom)?.name ?? '';
                const toName =
                  sortedYears.find((year) => year.id === effectivePromoteTo)?.name ?? '';
                if (
                  !window.confirm(
                    `Promosikan rombel dari tahun ajaran ${fromName} ke ${toName}?\n\nSiswa naik satu tingkat ke rombel baru di tahun tujuan, siswa tingkat akhir lulus, dan riwayat tahun asal tetap tersimpan.`,
                  )
                ) {
                  return;
                }
                void act('promote', async () => {
                  const result = await apiJson<{
                    data?: Partial<PromoteSummary>;
                  } & Partial<PromoteSummary>>('/api/semesters/promote', 'POST', {
                    fromAcademicYearId: effectivePromoteFrom,
                    toAcademicYearId: effectivePromoteTo,
                  });
                  const summary = result?.data ?? result ?? {};
                  const nextSummary: PromoteSummary = {
                    classesCreated: Number(summary.classesCreated ?? 0),
                    studentsPromoted: Number(summary.studentsPromoted ?? 0),
                    skipped: Number(summary.skipped ?? 0),
                    graduated: Number(summary.graduated ?? 0),
                  };
                  setPromoteSummary(nextSummary);
                  await load();
                  notifySemestersChanged();
                  return `Promosi selesai: ${nextSummary.classesCreated} rombel dibuat, ${nextSummary.studentsPromoted} siswa naik kelas, ${nextSummary.graduated} siswa lulus, ${nextSummary.skipped} dilewati.`;
                });
              }}
            >
              {busy === 'promote' ? 'Mempromosikan…' : 'Promosi Rombel'}
            </button>
          </>
        )}
        {promoteSummary && (
          <div className="semester-promote-summary" role="status">
            <span><strong>{promoteSummary.classesCreated}</strong> rombel dibuat</span>
            <span><strong>{promoteSummary.studentsPromoted}</strong> siswa naik kelas</span>
            <span><strong>{promoteSummary.graduated}</strong> siswa lulus</span>
            <span><strong>{promoteSummary.skipped}</strong> dilewati</span>
          </div>
        )}
      </div>
    </section>
  );
}

export function SistemPage({ user }: { user: User }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [backupPassword, setBackupPassword] = useState('');
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreProgress, setRestoreProgress] = useState<number | null>(null);
  const [settings, setSettings] = useState<SystemStatus['settings'] | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<SystemStatus>('/api/system/status');
      setStatus(result);
      setSettings(result.settings);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat status sistem.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(label: string, fn: () => Promise<string>) {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      setNotice(await fn());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tindakan gagal. Coba lagi.');
    } finally {
      setBusy('');
      setRestoreProgress(null);
    }
  }

  const isSemesterAdmin = ['system_admin', 'madrasah_admin'].includes(user.role);

  if (!status) {
    return (
      <div className="system-page">
        {isSemesterAdmin && <SemesterAdminSection />}
        <section className="panel">
          {error ? (
            user.role === 'madrasah_admin' ? (
              <p className="panel-note">
                Ringkasan backup &amp; update tidak bisa dimuat untuk peran Anda
                ({error}). Pengelolaan tahun ajaran &amp; semester di atas tetap
                bisa dipakai.
              </p>
            ) : (
              <p className="alert alert-error">{error}</p>
            )
          ) : (
            <p>Memuat status sistem…</p>
          )}
        </section>
      </div>
    );
  }
  const canManage = status.canManage;

  return (
    <div className="system-page">
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {status.lastBackupFailure && (
        <p className="alert alert-warn" role="alert">
          Backup terakhir gagal pada {formatTime(status.lastBackupFailure.createdAt)}:{' '}
          {status.lastBackupFailure.errorMessage ?? 'sebab tidak tercatat'}
        </p>
      )}
      {!status.lastBackup && (
        <p className="alert alert-warn" role="alert">
          Belum pernah ada backup. Buat backup pertama sekarang, lalu unduh dan
          simpan di tempat aman di luar server.
        </p>
      )}

      {isSemesterAdmin && <SemesterAdminSection />}

      <section className="stats" aria-label="Ringkasan sistem">
        <article className="stat">
          <div><strong>{status.version}</strong><span>Versi aplikasi</span></div>
        </article>
        <article className="stat">
          <div>
            <strong>{formatBytes(status.database.sizeBytes)}</strong>
            <span>Database ({status.database.tableCount} tabel)</span>
          </div>
        </article>
        <article className="stat">
          <div>
            <strong>{formatBytes(status.storage.uploadsBytes)}</strong>
            <span>Berkas unggahan ({status.storage.uploadsFiles} berkas)</span>
          </div>
        </article>
        <article className="stat">
          <div>
            <strong>{formatBytes(status.storage.backupsBytes)}</strong>
            <span>Arsip backup di server ({status.storage.backupsFiles} berkas)</span>
          </div>
        </article>
      </section>

      <div className="panels system-panels">
        <section className="panel" aria-label="Backup">
          <h2>Backup</h2>
          <p className="panel-note">
            Arsip backup berisi seluruh database dan berkas unggahan. Isinya data
            anak — simpan di tempat aman, jangan kirim lewat chat biasa. Backup
            terjadwal tersimpan di server saja dan <strong>tidak terenkripsi</strong>;
            unduh berkala ke luar server agar server rusak tidak menghapus semuanya.
          </p>
          <p>
            Backup terakhir:{' '}
            <strong>
              {status.lastBackup
                ? `${formatTime(status.lastBackup.createdAt)} (${KIND_LABEL[status.lastBackup.kind] ?? status.lastBackup.kind}, ${formatBytes(status.lastBackup.sizeBytes)})`
                : 'belum pernah'}
            </strong>
          </p>
          {canManage ? (
            <>
              <label className="field">
                <span>Kata sandi enkripsi backup (opsional, min. 8 karakter)</span>
                <input
                  type="password"
                  value={backupPassword}
                  onChange={(event) => setBackupPassword(event.target.value)}
                  placeholder="Kosongkan bila tanpa enkripsi"
                  autoComplete="new-password"
                />
                <small>
                  Bila diisi, arsip terenkripsi AES-256 dan kata sandi ini wajib
                  untuk restore. Lupa kata sandi = backup tidak bisa dibuka.
                </small>
              </label>
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={busy !== ''}
                onClick={() =>
                  void act('backup', async () => {
                    const result = await apiJson<{ data: BackupItem }>(
                      '/api/system/backups', 'POST',
                      backupPassword ? { password: backupPassword } : {},
                    );
                    setBackupPassword('');
                    return `Backup dibuat: ${result.data.filename ?? ''} (${formatBytes(result.data.sizeBytes)}). Unduh dari daftar di bawah.`;
                  })
                }
              >
                {busy === 'backup' ? 'Membuat backup…' : 'Buat Backup Sekarang'}
              </button>

              {settings && (
                <form
                  className="system-settings"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void act('settings', async () => {
                      await apiJson('/api/system/settings', 'PUT', settings);
                      return 'Pengaturan backup/update disimpan.';
                    });
                  }}
                >
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={settings.backupEnabled}
                      onChange={(event) =>
                        setSettings({ ...settings, backupEnabled: event.target.checked })
                      }
                    />
                    Backup otomatis harian
                  </label>
                  <label className="field">
                    <span>Jam backup (WIB)</span>
                    <input
                      type="time"
                      value={settings.backupTime}
                      onChange={(event) =>
                        setSettings({ ...settings, backupTime: event.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Simpan backup terakhir sebanyak</span>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={settings.backupRetention}
                      onChange={(event) =>
                        setSettings({
                          ...settings,
                          backupRetention: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={settings.updateCheckEnabled}
                      onChange={(event) =>
                        setSettings({
                          ...settings,
                          updateCheckEnabled: event.target.checked,
                        })
                      }
                    />
                    Periksa update otomatis tiap hari
                  </label>
                  <button type="submit" className="btn btn-ghost" disabled={busy !== ''}>
                    Simpan Pengaturan
                  </button>
                </form>
              )}
            </>
          ) : (
            <p className="panel-note">
              Anda melihat ringkasan saja. Backup, restore, dan pengaturan hanya
              untuk Admin Sistem atau Admin Madrasah tingkat lembaga.
            </p>
          )}
        </section>

        <section className="panel" aria-label="Update aplikasi">
          <h2>Update Aplikasi</h2>
          <p>
            Versi terpasang: <strong>{status.update.currentVersion}</strong>
            {status.update.latestVersion && (
              <>
                {' '}· Versi terbaru: <strong>{status.update.latestVersion}</strong>
                {status.update.source === 'main' &&
                  ' (belum ada rilis resmi; dari kode terbaru di GitHub)'}
              </>
            )}
          </p>
          {status.update.updateAvailable ? (
            <p className="alert alert-warn">
              Update tersedia: versi {status.update.latestVersion}. Ikuti panduan
              di bawah; jangan lupa backup dulu.
            </p>
          ) : status.update.status === 'ok' ? (
            <p className="alert alert-ok">Aplikasi sudah versi terbaru.</p>
          ) : status.update.status === 'failed' ? (
            <p className="alert alert-warn">{status.update.errorMessage}</p>
          ) : (
            <p className="panel-note">Update belum pernah diperiksa.</p>
          )}
          {status.update.releaseName && <p>{status.update.releaseName}</p>}
          {status.update.releaseNotes && (
            <pre className="system-notes">{status.update.releaseNotes}</pre>
          )}
          {status.update.releaseUrl && (
            <p>
              <a href={status.update.releaseUrl} target="_blank" rel="noreferrer">
                Lihat di GitHub
              </a>
            </p>
          )}
          <p className="panel-note">
            Terakhir diperiksa: {formatTime(status.update.checkedAt)}
          </p>
          {canManage && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== ''}
              onClick={() =>
                void act('update', async () => {
                  const result = await apiJson<{ data: UpdateInfo }>(
                    '/api/system/update-check', 'POST',
                  );
                  return result.data.status === 'ok'
                    ? result.data.updateAvailable
                      ? `Update tersedia: versi ${result.data.latestVersion}.`
                      : 'Aplikasi sudah versi terbaru.'
                    : (result.data.errorMessage ?? 'Pemeriksaan update gagal.');
                })
              }
            >
              {busy === 'update' ? 'Memeriksa…' : 'Periksa Update'}
            </button>
          )}
          <h3>Panduan update untuk operator</h3>
          <p className="panel-note">{status.updateGuide.warning}</p>
          <ol className="system-steps">
            {status.updateGuide.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
      </div>

      {canManage && (
        <section className="panel" aria-label="Daftar backup">
          <h2>Daftar Backup</h2>
          {status.history.length === 0 ? (
            <div className="empty-state">
              <p>Belum ada riwayat backup.</p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== ''}
                onClick={() =>
                  void act('backup', async () => {
                    await apiJson('/api/system/backups', 'POST', {});
                    return 'Backup pertama dibuat. Unduh dan simpan di luar server.';
                  })
                }
              >
                Buat Backup Pertama
              </button>
            </div>
          ) : (
            <div className="system-backup-list">
              {status.history.map((item) => (
                <article key={item.id} className="system-backup-item">
                  <div className="system-backup-main">
                    <strong className="ellipsis">
                      {item.filename ?? '(berkas sudah dihapus)'}
                    </strong>
                    <span>
                      {formatTime(item.createdAt)} · {KIND_LABEL[item.kind] ?? item.kind} ·{' '}
                      {item.status === 'success'
                        ? `${formatBytes(item.sizeBytes)} · ${item.rowCount ?? 0} baris · ${item.fileCount ?? 0} berkas${item.encrypted ? ' · terenkripsi' : ''}`
                        : `GAGAL: ${item.errorMessage ?? ''}`}
                    </span>
                  </div>
                  {item.downloadable && (
                    <div className="system-backup-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() =>
                          void act('download', async () => {
                            await downloadFile(`/api/system/backups/${item.id}/download`);
                            return 'Backup diunduh. Simpan di tempat aman di luar server.';
                          })
                        }
                      >
                        Unduh
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-small"
                        disabled={busy !== ''}
                        onClick={() => {
                          if (!window.confirm('Hapus berkas backup ini dari server?')) return;
                          void act('delete', async () => {
                            await apiJson(`/api/system/backups/${item.id}`, 'DELETE');
                            return 'Berkas backup dihapus dari server.';
                          });
                        }}
                      >
                        Hapus
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {canManage && (
        <section className="panel system-restore" aria-label="Restore backup">
          <h2>Restore dari Backup</h2>
          <p className="alert alert-error">
            Restore <strong>menimpa seluruh data</strong> (database dan berkas
            unggahan) dengan isi arsip. Aplikasi membuat backup pengaman keadaan
            sekarang terlebih dahulu, dan semua orang harus masuk ulang setelahnya.
            Pastikan arsip berasal dari instalasi Madrasah Open yang benar.
          </p>
          <label className="field">
            <span>Berkas arsip backup (.mopen-backup)</span>
            <input
              type="file"
              accept=".mopen-backup,application/octet-stream"
              onChange={(event) => setRestoreFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <label className="field">
            <span>Kata sandi backup (bila arsip terenkripsi)</span>
            <input
              type="password"
              value={restorePassword}
              onChange={(event) => setRestorePassword(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>Ketik RESTORE untuk konfirmasi</span>
            <input
              type="text"
              value={restoreConfirm}
              onChange={(event) => setRestoreConfirm(event.target.value)}
              placeholder="RESTORE"
              autoComplete="off"
            />
          </label>
          {restoreProgress !== null && <p>Mengunggah arsip… {restoreProgress}%</p>}
          <button
            type="button"
            className="btn btn-danger btn-block"
            disabled={busy !== '' || !restoreFile || restoreConfirm.trim().toUpperCase() !== 'RESTORE'}
            onClick={() =>
              void act('restore', async () => {
                if (!restoreFile) throw new Error('Pilih berkas arsip backup dulu.');
                const form = new FormData();
                form.append('file', restoreFile);
                form.append('confirm', restoreConfirm);
                if (restorePassword) form.append('password', restorePassword);
                const result = await uploadWithProgress<{
                  data: { restoredRows: number; restoredFiles: number; note: string };
                }>('/api/system/restore', 'POST', form, setRestoreProgress);
                setRestoreFile(null);
                setRestoreConfirm('');
                setRestorePassword('');
                return `Restore selesai: ${result.data.restoredRows} baris, ${result.data.restoredFiles} berkas. ${result.data.note}`;
              })
            }
          >
            {busy === 'restore' ? 'Memulihkan data…' : 'Restore Sekarang (Menimpa Data)'}
          </button>
        </section>
      )}

      {canManage && status.updateHistory.length > 0 && (
        <section className="panel" aria-label="Riwayat cek update">
          <h2>Riwayat Cek Update</h2>
          <ul className="system-history">
            {status.updateHistory.map((item, index) => (
              <li key={`${item.checkedAt}-${index}`}>
                {formatTime(item.checkedAt)} ·{' '}
                {item.status === 'ok'
                  ? item.updateAvailable
                    ? `update tersedia (${item.latestVersion})`
                    : 'sudah terbaru'
                  : `gagal: ${item.errorMessage ?? ''}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
