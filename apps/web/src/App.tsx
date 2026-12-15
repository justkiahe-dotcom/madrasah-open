import { useCallback, useEffect, useState } from 'react';
import {
  ApiClientError,
  SEMESTERS_CHANGED_EVENT,
  apiFetch,
  apiJson,
  getSelectedSemesterId,
  semesterLabel,
  setSelectedSemesterId,
  type Semester,
  type SemestersResponse,
  type Unit,
  type User,
} from './api';
import DataMaster from './DataMaster';
import { AttendancePage, JournalPage, SchedulePage } from './Akademik';
import { AssignmentsPage, MaterialsPage } from './Pembelajaran';
import { BankSoalPage } from './BankSoal';
import { ExamsPage } from './Cbt';
import { BukuNilaiPage } from './BukuNilai';
import { EksporRdmPage } from './EksporRdm';
import { RamadhanPage } from './Ramadhan';
import { SistemPage, SystemDashboardCard } from './Sistem';
import {
  AnnouncementsPage,
  DashboardAnnouncements,
  NotificationsPage,
  PortalPage,
} from './Portal';

function Icon({ path }: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const ICONS = {
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  users: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4',
  check: 'M20 6 9 17l-5-5',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  clipboard: 'M9 4h6v3H9zM9 5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 12h6M9 16h4',
  award: 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.5 14 7 22l5-3 5 3-1.5-8',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  message: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  database: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  spark: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
};

const MODUL = [
  { icon: ICONS.moon, judul: 'Program Ramadhan', isi: "Agenda pesantren kilat per fase, kelompok tadarus, jurnal mutaba'ah dengan verifikasi orang tua dan antrean offline, rekap, ekspor, dan sertifikat cetak." },
];

type Page =
  | 'dashboard'
  | 'master'
  | 'schedule'
  | 'attendance'
  | 'journal'
  | 'materials'
  | 'assignments'
  | 'bank'
  | 'exams'
  | 'grades'
  | 'rdm'
  | 'portal'
  | 'announcements'
  | 'notifications'
  | 'ramadhan'
  | 'system';

interface DashboardData {
  institution: { id: string; name: string } | null;
  units: Unit[];
  unit: Unit | null;
  stats: { students: number; teachers: number; classes: number; subjects: number };
  today?: {
    date: string;
    attendance: { recorded: number; present: number; percent: number | null };
    journals: { filled: number; totalSlots: number };
  };
  empty: boolean;
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <path d="M50 14 L82 42 H70 V84 H30 V42 H18 Z" fill="currentColor" opacity="0.95" />
        <rect x="43" y="58" width="14" height="26" rx="7" fill="var(--sidebar-bg)" />
      </svg>
    </span>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState<Page>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dashboardError, setDashboardError] = useState('');
  const [unitId, setUnitId] = useState<string | null>(null);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [activeSemesterId, setActiveSemesterId] = useState<string | null>(null);
  const [selectedSemesterId, setSelectedSemesterIdState] = useState<string | null>(
    () => getSelectedSemesterId(),
  );
  const [semestersLoading, setSemestersLoading] = useState(false);
  const [semestersError, setSemestersError] = useState('');
  const [gelap, setGelap] = useState<boolean>(() => {
    const tersimpan = localStorage.getItem('lms-madrasah-tema');
    if (tersimpan) return tersimpan === 'gelap';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  useEffect(() => {
    document.documentElement.dataset.theme = gelap ? 'dark' : 'light';
    localStorage.setItem('lms-madrasah-tema', gelap ? 'gelap' : 'terang');
  }, [gelap]);

  useEffect(() => {
    apiFetch<{ user: User }>('/api/auth/me')
      .then((result) => {
        setUser(result.user);
        if (result.user.role === 'guardian') setPage('portal');
      })
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  const loadDashboard = useCallback(
    async (selectedUnitId: string | null) => {
      if (!user || user.mustChangePassword) return;
      try {
        const params = selectedUnitId ? `?unitId=${selectedUnitId}` : '';
        const result = await apiFetch<DashboardData>(`/api/dashboard${params}`);
        setDashboard(result);
        setDashboardError('');
        if (!selectedUnitId && result.unit) setUnitId(result.unit.id);
      } catch (error) {
        setDashboardError(
          error instanceof Error ? error.message : 'Gagal memuat dashboard.',
        );
      }
    },
    [user],
  );

  useEffect(() => {
    void loadDashboard(unitId);
    // unitId awal diisi dari respons pertama; perubahan unit memanggil ulang manual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  /**
   * Muat daftar semester setelah login. Bawaan semester aktif; pilihan
   * tersimpan yang sudah tidak ada di daftar direset ke aktif lalu halaman
   * dimuat ulang, karena data yang sudah terlanjur dimuat memakai semester
   * basi itu. Pemuat ulang dari peristiwa admin tidak memuat ulang halaman.
   */
  const loadSemesters = useCallback(async (allowReloadOnReset: boolean) => {
    setSemestersLoading(true);
    try {
      const result = await apiFetch<SemestersResponse>('/api/semesters');
      const list = Array.isArray(result.data) ? result.data : [];
      const activeId = list.some((item) => item.id === result.activeSemesterId)
        ? result.activeSemesterId
        : (list.find((item) => item.isActive)?.id ?? null);
      setSemesters(list);
      setActiveSemesterId(activeId);
      setSemestersError('');
      const stored = getSelectedSemesterId();
      if (stored && list.some((item) => item.id === stored)) {
        setSelectedSemesterIdState(stored);
      } else if (activeId) {
        setSelectedSemesterId(activeId);
        setSelectedSemesterIdState(activeId);
        if (stored && allowReloadOnReset) window.location.reload();
      } else {
        setSelectedSemesterId(null);
        setSelectedSemesterIdState(null);
        if (stored && allowReloadOnReset) window.location.reload();
      }
    } catch (error) {
      setSemestersError(
        error instanceof Error ? error.message : 'Gagal memuat daftar semester.',
      );
    } finally {
      setSemestersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user && !user.mustChangePassword) void loadSemesters(true);
  }, [user, loadSemesters]);

  useEffect(() => {
    const onSemestersChanged = () => void loadSemesters(false);
    window.addEventListener(SEMESTERS_CHANGED_EVENT, onSemestersChanged);
    return () => window.removeEventListener(SEMESTERS_CHANGED_EVENT, onSemestersChanged);
  }, [loadSemesters]);

  /** Ganti semester terpilih: simpan lalu muat ulang agar semua halaman membacanya. */
  function changeSemester(id: string) {
    if (!id || id === selectedSemesterId) return;
    setSelectedSemesterId(id);
    setSelectedSemesterIdState(id);
    window.location.reload();
  }

  async function logout() {
    try {
      await apiJson('/api/auth/logout', 'POST');
    } finally {
      // Perangkat bersama: pengguna berikutnya mulai dari semester aktif.
      setSelectedSemesterId(null);
      setSelectedSemesterIdState(null);
      setSemesters([]);
      setActiveSemesterId(null);
      setUser(null);
      setDashboard(null);
      setPage('dashboard');
    }
  }

  if (checking) {
    return (
      <div className="auth-shell">
        <p className="auth-loading">Memuat Madrasah Open…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        gelap={gelap}
        onToggleTheme={() => setGelap((v) => !v)}
        onLogin={(loggedIn) => {
          setUser(loggedIn);
          if (loggedIn.role === 'guardian') setPage('portal');
        }}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <ChangePasswordPage
        user={user}
        onDone={(updated) => setUser(updated)}
        onLogout={() => void logout()}
      />
    );
  }

  const isStaff = [
    'system_admin',
    'madrasah_admin',
    'principal',
    'vice_curriculum',
    'teacher',
  ].includes(user.role);
  const isTreasurer = user.role === 'treasurer';
  const isGuardian = user.role === 'guardian';
  const canSeeNotifications = [
    'system_admin',
    'madrasah_admin',
    'principal',
  ].includes(user.role);
  const menu: Array<{
    icon: string;
    label: string;
    page?: Page;
    aktif?: boolean;
    segera?: boolean;
  }> = [
    { icon: ICONS.dashboard, label: 'Dashboard', page: 'dashboard', aktif: page === 'dashboard' },
    ...(isGuardian
      ? [{ icon: ICONS.message, label: 'Portal Anak', page: 'portal' as Page, aktif: page === 'portal' }]
      : []),
    {
      icon: ICONS.message,
      label: 'Pengumuman',
      page: 'announcements' as Page,
      aktif: page === 'announcements',
    },
    ...(isStaff
      ? [
          { icon: ICONS.users, label: 'Data Master', page: 'master' as Page, aktif: page === 'master' },
        ]
      : []),
    { icon: ICONS.calendar, label: 'Jadwal', page: 'schedule', aktif: page === 'schedule' },
    { icon: ICONS.check, label: 'Absensi', page: 'attendance', aktif: page === 'attendance' },
    ...(isStaff
      ? [{ icon: ICONS.book, label: 'Jurnal', page: 'journal' as Page, aktif: page === 'journal' }]
      : []),
    ...(!isTreasurer
      ? [
          { icon: ICONS.book, label: 'Materi', page: 'materials' as Page, aktif: page === 'materials' },
          { icon: ICONS.clipboard, label: 'Tugas', page: 'assignments' as Page, aktif: page === 'assignments' },
        ]
      : []),
    ...(isStaff
      ? [{ icon: ICONS.database, label: 'Bank Soal', page: 'bank' as Page, aktif: page === 'bank' }]
      : []),
    ...(!isTreasurer
      ? [{ icon: ICONS.award, label: 'CBT', page: 'exams' as Page, aktif: page === 'exams' }]
      : []),
    ...(!isTreasurer
      ? [
          {
            icon: ICONS.award,
            label:
              user.role === 'guardian'
                ? 'Nilai Anak'
                : user.role === 'student'
                  ? 'Nilai Saya'
                  : 'Buku Nilai',
            page: 'grades' as Page,
            aktif: page === 'grades',
          },
        ]
      : []),
    ...(isStaff
      ? [{ icon: ICONS.file, label: 'Ekspor RDM', page: 'rdm' as Page, aktif: page === 'rdm' }]
      : []),
    ...(canSeeNotifications
      ? [
          {
            icon: ICONS.message,
            label: 'Notifikasi WhatsApp',
            page: 'notifications' as Page,
            aktif: page === 'notifications',
          },
        ]
      : []),
    ...(!isTreasurer
      ? [{ icon: ICONS.moon, label: 'Ramadhan', page: 'ramadhan' as Page, aktif: page === 'ramadhan' }]
      : []),
    // madrasah_admin ikut masuk: pengelolaan tahun ajaran & semester ada di
    // halaman Sistem (backup/update tetap dibatasi server + UI di sana).
    ...(['system_admin', 'madrasah_admin', 'principal'].includes(user.role)
      ? [{ icon: ICONS.database, label: 'Sistem & Backup', page: 'system' as Page, aktif: page === 'system' }]
      : []),
  ];
  const bottomMenu: Array<{ icon: string; label: string; page: Page }> = isGuardian
    ? [
        { icon: ICONS.dashboard, label: 'Dashboard', page: 'dashboard' },
        { icon: ICONS.message, label: 'Portal', page: 'portal' },
        { icon: ICONS.clipboard, label: 'Tugas', page: 'assignments' },
        { icon: ICONS.award, label: 'Nilai', page: 'grades' },
      ]
    : user.role === 'student'
      ? [
          { icon: ICONS.dashboard, label: 'Dashboard', page: 'dashboard' },
          { icon: ICONS.award, label: 'Nilai', page: 'grades' },
          { icon: ICONS.clipboard, label: 'Tugas', page: 'assignments' },
          { icon: ICONS.message, label: 'Info', page: 'announcements' },
        ]
      : isTreasurer
        ? [
            { icon: ICONS.dashboard, label: 'Dashboard', page: 'dashboard' },
            { icon: ICONS.message, label: 'Info', page: 'announcements' },
            { icon: ICONS.calendar, label: 'Jadwal', page: 'schedule' },
            { icon: ICONS.check, label: 'Absensi', page: 'attendance' },
          ]
        : [
            { icon: ICONS.dashboard, label: 'Dashboard', page: 'dashboard' },
            { icon: ICONS.award, label: 'Nilai', page: 'grades' },
            { icon: ICONS.clipboard, label: 'Tugas', page: 'assignments' },
            { icon: ICONS.message, label: 'Info', page: 'announcements' },
          ];

  const stats = dashboard?.stats ?? { students: 0, teachers: 0, classes: 0, subjects: 0 };
  const unit = dashboard?.unit ?? null;
  const selectedSemester =
    semesters.find((item) => item.id === selectedSemesterId) ?? null;
  const viewingNonActiveSemester = Boolean(
    selectedSemester && activeSemesterId && selectedSemester.id !== activeSemesterId,
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <span>
            <strong>Madrasah Open</strong>
            <small>MI · MTs · MA</small>
          </span>
        </div>
        <nav className="side-nav" aria-label="Menu utama">
          {menu.map((item) => (
            <button
              key={item.label}
              type="button"
              className={item.aktif ? 'side-link aktif' : 'side-link'}
              aria-current={item.aktif ? 'page' : undefined}
              disabled={Boolean(item.segera)}
              title={item.segera ? 'Pratinjau — modul belum dibangun' : undefined}
              onClick={() => item.page && setPage(item.page)}
            >
              <Icon path={item.icon} />
              <span>{item.label}</span>
              {item.segera && <span className="soon">segera</span>}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <p>Gratis untuk madrasah · tidak boleh dijual · Lisensi Madrasah Open</p>
          <p>Data tinggal di server madrasah sendiri.</p>
        </div>
      </aside>

      <div className="content">
        <header className="topbar">
          <div className="topbar-title">
            <strong>
              {page === 'dashboard'
                ? 'Dashboard'
                : page === 'master'
                  ? 'Data Master'
                  : page === 'schedule'
                    ? 'Jadwal Pelajaran'
                    : page === 'attendance'
                      ? 'Absensi'
                      : page === 'journal'
                        ? 'Jurnal Mengajar'
                        : page === 'materials'
                          ? 'Materi'
                          : page === 'assignments'
                            ? 'Tugas'
                            : page === 'bank'
                              ? 'Bank Soal'
                              : page === 'grades'
                                ? user.role === 'guardian'
                                  ? 'Nilai Anak'
                                  : user.role === 'student'
                                    ? 'Nilai Saya'
                                    : 'Buku Nilai'
                                : page === 'rdm'
                                  ? 'Ekspor Kompatibel Template RDM'
                                  : page === 'portal'
                                    ? 'Portal Orang Tua'
                                    : page === 'announcements'
                                      ? 'Pengumuman'
                                      : page === 'notifications'
                                        ? 'Notifikasi WhatsApp'
                                        : page === 'ramadhan'
                                          ? 'Program Ramadhan'
                                          : page === 'system'
                                            ? 'Sistem, Backup & Update'
                                          : 'CBT — Ujian'}
            </strong>
            <span>{dashboard?.institution?.name ?? 'Madrasah Open'}</span>
          </div>
          <div className="topbar-actions">
            <label className="semester-picker">
              <span className="semester-picker-label">Semester</span>
              <select
                aria-label="Pilih semester"
                title={
                  semestersError ||
                  'Semester yang sedang dilihat di semua halaman'
                }
                value={selectedSemesterId ?? ''}
                disabled={semestersLoading || semesters.length === 0}
                onChange={(event) => changeSemester(event.target.value)}
              >
                {semesters.length === 0 && (
                  <option value="">
                    {semestersLoading
                      ? 'Memuat semester…'
                      : semestersError
                        ? 'Semester tidak termuat'
                        : 'Belum ada semester'}
                  </option>
                )}
                {selectedSemesterId &&
                  !semesters.some((item) => item.id === selectedSemesterId) && (
                    <option value={selectedSemesterId}>Memuat semester…</option>
                  )}
                {semesters.map((item) => (
                  <option key={item.id} value={item.id}>
                    {semesterLabel(item)}
                    {item.isActive ? ' (aktif)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setGelap((v) => !v)}
              aria-label={gelap ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
              title={gelap ? 'Mode terang' : 'Mode gelap'}
            >
              <Icon path={gelap ? ICONS.sun : ICONS.moon} />
            </button>
            <span className="user-chip">
              <span className="avatar" aria-hidden="true">
                {user.displayName.trim().charAt(0).toUpperCase() || 'U'}
              </span>
              <span className="user-meta">
                <strong>{user.displayName}</strong>
                <small>{user.roleLabel}</small>
              </span>
            </span>
            <button type="button" className="btn btn-ghost btn-logout" onClick={() => void logout()}>
              <Icon path={ICONS.logout} />
              <span>Keluar</span>
            </button>
          </div>
        </header>

        {viewingNonActiveSemester && selectedSemester && (
          <div
            className={
              selectedSemester.isUnlocked
                ? 'semester-banner semester-banner-unlocked'
                : 'semester-banner'
            }
            role="status"
          >
            <span className="semester-banner-text">
              Anda melihat semester <strong>{semesterLabel(selectedSemester)}</strong>{' '}
              (bukan semester aktif).{' '}
              {selectedSemester.isUnlocked
                ? 'Kunci dibuka admin, data bisa diubah.'
                : 'Data hanya-lihat, kecuali admin membuka kunci.'}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-small semester-banner-btn"
              onClick={() => activeSemesterId && changeSemester(activeSemesterId)}
            >
              Kembali ke semester aktif
            </button>
          </div>
        )}

        <main className="main">
          {page === 'master' ? (
            <DataMaster
              user={user}
              units={dashboard?.units ?? []}
              initialUnitId={unitId}
            />
          ) : page === 'schedule' ? (
            <SchedulePage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'attendance' ? (
            <AttendancePage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'journal' ? (
            <JournalPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'materials' ? (
            <MaterialsPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'assignments' ? (
            <AssignmentsPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'bank' ? (
            <BankSoalPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'exams' ? (
            <ExamsPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'grades' ? (
            <BukuNilaiPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'rdm' ? (
            <EksporRdmPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'portal' ? (
            <PortalPage user={user} onNavigate={(target) => setPage(target)} />
          ) : page === 'announcements' ? (
            <AnnouncementsPage
              user={user}
              units={dashboard?.units ?? []}
              initialUnitId={unitId}
            />
          ) : page === 'notifications' ? (
            <NotificationsPage user={user} />
          ) : page === 'ramadhan' ? (
            <RamadhanPage user={user} units={dashboard?.units ?? []} initialUnitId={unitId} />
          ) : page === 'system' ? (
            <SistemPage user={user} />
          ) : (
            <>
              <section className="hero">
                <div className="hero-text">
                  <p className="eyebrow">Assalamu'alaikum, {user.displayName}</p>
                  <h1>Guru mengisi sekali,<br />semuanya mengalir.</h1>
                  <p>
                    Data master mengalir ke absensi, jurnal, tugas/CBT, dan buku
                    nilai — lalu keluar sebagai berkas siap RDM, dan orang tua
                    menerima kabar lewat WhatsApp.
                  </p>
                  <div className="status" role="status">
                    <span className="dot dot-ok" aria-hidden="true" />
                    {dashboardError
                      ? dashboardError
                      : `Terhubung sebagai ${user.roleLabel} · angka di bawah data asli dari database`}
                  </div>
                </div>
                <div className="hero-panel" aria-label="Pilih unit">
                  <p className="hero-panel-label">Unit madrasah</p>
                  <div className="unit-switch" role="tablist" aria-label="Jenjang madrasah">
                    {(dashboard?.units ?? []).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={unit?.id === item.id}
                        className={unit?.id === item.id ? 'unit-btn aktif' : 'unit-btn'}
                        onClick={() => {
                          setUnitId(item.id);
                          void loadDashboard(item.id);
                        }}
                      >
                        {item.level}
                      </button>
                    ))}
                    {(dashboard?.units ?? []).length === 0 && (
                      <span className="hero-unit-note">Belum ada unit</span>
                    )}
                  </div>
                  <p className="hero-unit-name">{unit?.name ?? 'Belum ada unit madrasah'}</p>
                  <p className="hero-unit-note">
                    {unit?.level === 'MI' && 'Guru kelas · login PIN/QR · orang tua aktor utama'}
                    {unit?.level === 'MTs' && 'Guru per mapel · CBT PTS/PAS · buku nilai per mapel'}
                    {unit?.level === 'MA' && 'Peminatan · tryout · persiapan PTKIN & SNBT'}
                    {!unit && 'Jalankan data contoh atau hubungi admin sistem untuk membuat lembaga dan unit.'}
                  </p>
                </div>
              </section>

              {dashboard?.empty && (
                <section className="empty-state empty-dashboard">
                  <h2>Data masih kosong — mulai dari data master</h2>
                  <p>
                    Langkah pertama: buat rombel, lalu impor siswa dan guru dari
                    Excel/CSV memakai template. Setelah itu absensi, jurnal, dan
                    modul berikutnya tinggal memakai data yang sama.
                  </p>
                  {isStaff ? (
                    <button type="button" className="btn btn-primary" onClick={() => setPage('master')}>
                      Buka Data Master
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => setPage(isGuardian ? 'portal' : 'announcements')}
                    >
                      {isGuardian ? 'Buka Portal Anak' : 'Lihat Pengumuman'}
                    </button>
                  )}
                </section>
              )}

              {(user.role === 'system_admin' || user.role === 'principal' ||
                (user.role === 'madrasah_admin' && user.unitId === null)) && (
                <SystemDashboardCard onOpen={() => setPage('system')} />
              )}

              <section className="stats" aria-label={`Statistik ${unit?.name ?? 'madrasah'}`}>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.users} /></span>
                  <div><strong>{stats.students}</strong><span>Siswa aktif</span></div>
                  <small>data asli database</small>
                </article>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.book} /></span>
                  <div><strong>{stats.teachers}</strong><span>Guru</span></div>
                  <small>terhubung ke unit ini</small>
                </article>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.calendar} /></span>
                  <div><strong>{stats.classes}</strong><span>Rombel</span></div>
                  <small>tahun ajaran semester terpilih</small>
                </article>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.award} /></span>
                  <div><strong>{stats.subjects}</strong><span>Mata pelajaran</span></div>
                  <small>termasuk PAI rinci</small>
                </article>
              </section>

              <section className="today-strip" aria-label="Kehadiran dan jurnal hari ini">
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.check} /></span>
                  <div>
                    <strong>
                      {dashboard?.today?.attendance.percent === null ||
                      dashboard?.today?.attendance.percent === undefined
                        ? '—'
                        : `${dashboard.today.attendance.percent}%`}
                    </strong>
                    <span>Kehadiran hari ini</span>
                  </div>
                  <small>
                    {dashboard?.today && dashboard.today.attendance.recorded > 0
                      ? `${dashboard.today.attendance.present} hadir dari ${dashboard.today.attendance.recorded} tercatat`
                      : 'belum ada absensi tercatat hari ini'}
                  </small>
                </article>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.book} /></span>
                  <div>
                    <strong>
                      {dashboard?.today
                        ? `${dashboard.today.journals.filled}/${dashboard.today.journals.totalSlots}`
                        : '—'}
                    </strong>
                    <span>Jurnal terisi hari ini</span>
                  </div>
                  <small>
                    {dashboard?.today && dashboard.today.journals.totalSlots > 0
                      ? 'dari slot jadwal hari ini'
                      : 'tidak ada jadwal hari ini'}
                  </small>
                </article>
                <article className="stat">
                  <span className="stat-icon"><Icon path={ICONS.calendar} /></span>
                  <div><strong>Jadwal</strong><span>mingguan per rombel & guru</span></div>
                  <small>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setPage('schedule')}>
                      Buka Jadwal
                    </button>
                  </small>
                </article>
              </section>

              <DashboardAnnouncements onOpen={() => setPage('announcements')} />

              <section className="panels">
                <article className="panel">
                  <header>
                    <h2>Kesiapan data master</h2>
                    <span className="demo-chip">data asli</span>
                  </header>
                  <ul className="readiness">
                    <li className={stats.classes > 0 ? 'done' : ''}>
                      <span>{stats.classes > 0 ? '✓' : '1'}</span>
                      Rombel dibuat ({stats.classes})
                    </li>
                    <li className={stats.teachers > 0 ? 'done' : ''}>
                      <span>{stats.teachers > 0 ? '✓' : '2'}</span>
                      Guru terhubung ke unit ({stats.teachers})
                    </li>
                    <li className={stats.students > 0 ? 'done' : ''}>
                      <span>{stats.students > 0 ? '✓' : '3'}</span>
                      Siswa aktif terdaftar ({stats.students})
                    </li>
                    <li className={stats.subjects > 0 ? 'done' : ''}>
                      <span>{stats.subjects > 0 ? '✓' : '4'}</span>
                      Mata pelajaran tersedia ({stats.subjects})
                    </li>
                  </ul>
                  <button type="button" className="btn btn-primary" onClick={() => setPage('master')}>
                    Kelola Data Master
                  </button>
                </article>

                <article className="panel">
                  <header>
                    <h2>Alur nilai sampai RDM</h2>
                    <span className="demo-chip">berjalan</span>
                  </header>
                  <ol className="flow">
                    <li><span>1</span><div><strong>Impor data master</strong><small>Excel dari data EMIS operator</small></div></li>
                    <li><span>2</span><div><strong>Absensi, jurnal, materi, tugas, CBT</strong><small>sudah berjalan dari jadwal dan rombel yang sama</small></div></li>
                    <li><span>3</span><div><strong>Buku nilai</strong><small>komponen fleksibel + KKTP, remedial, deskripsi, terbit ke siswa/orang tua</small></div></li>
                    <li><span>4</span><div><strong>Ekspor kompatibel template RDM</strong><small>template dari RDM madrasah dipetakan, dipratinjau, lalu diunggah operator</small></div></li>
                  </ol>
                  <p className="panel-note">
                    PAI dirinci: Al-Qur'an Hadis, Akidah Akhlak, Fikih, SKI, Bahasa Arab.
                  </p>
                  {!isTreasurer && (
                    <div className="grade-actions">
                      <button type="button" className="btn btn-primary" onClick={() => setPage('grades')}>
                        {user.role === 'guardian'
                          ? 'Lihat Nilai Anak'
                          : user.role === 'student'
                            ? 'Lihat Nilai Saya'
                            : 'Buka Buku Nilai'}
                      </button>
                      {isStaff && (
                        <button type="button" className="btn btn-ghost" onClick={() => setPage('rdm')}>
                          Ekspor RDM
                        </button>
                      )}
                    </div>
                  )}
                </article>
              </section>

              <section aria-labelledby="modul">
                <div className="section-head">
                  <h2 id="modul">Program Ramadhan</h2>
                  <span className="demo-chip">berjalan</span>
                </div>
                <div className="modules">
                  {MODUL.map((modul) => (
                    <article className="module" key={modul.judul}>
                      <span className="module-icon"><Icon path={modul.icon} /></span>
                      <h3>{modul.judul}</h3>
                      <p>{modul.isi}</p>
                      {!isTreasurer && (
                        <button type="button" className="btn btn-primary" onClick={() => setPage('ramadhan')}>
                          Buka Program Ramadhan
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              </section>

              <section className="honest">
                <span className="honest-icon"><Icon path={ICONS.spark} /></span>
                <div>
                  <h2>Status proyek, apa adanya</h2>
                  <p>
                    Autentikasi, otorisasi per peran, data master, impor
                    Excel/CSV, jadwal pelajaran, absensi (termasuk antrean
                    offline), jurnal mengajar, materi, tugas dengan penilaian,
                    bank soal (termasuk teks Arab dan impor Excel/CSV), dan CBT
                    dengan token, autosave, dan analisis butir sudah berfungsi
                    dengan data asli. Buku nilai dan ekspor kompatibel
                    template RDM juga sudah berfungsi — bukan integrasi resmi
                    RDM/EMIS, operator tetap mengunggah dan memverifikasi
                    berkasnya sendiri. Portal orang tua, pengumuman, dan
                    notifikasi WhatsApp (antrean + konektor gateway pilihan
                    madrasah) juga sudah berfungsi; tanpa gateway yang diatur
                    admin, pesan WhatsApp tetap antre dan dinyatakan apa
                    adanya. Program Ramadhan juga sudah berfungsi: program per
                    unit dengan fase dan templat jenjang, agenda pesantren
                    kilat dengan absensi dan pengingat WhatsApp, kelompok
                    tadarus, jurnal mutaba'ah (termasuk antrean offline dan
                    verifikasi pekanan orang tua), rekap, ekspor, dan
                    sertifikat cetak — tanpa peringkat atau skor kesalehan.
                  </p>
                </div>
              </section>

              <footer className="footer">
                <p>
                  <Icon path={ICONS.database} /> Self-hosted di server madrasah ·
                  gratis untuk madrasah · tidak boleh dijual · Lisensi Madrasah Open
                </p>
              </footer>
            </>
          )}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {bottomMenu.slice(0, 4).map((item) => (
          <button
            key={item.page}
            type="button"
            className={page === item.page ? 'bottom-link aktif' : 'bottom-link'}
            aria-current={page === item.page ? 'page' : undefined}
            onClick={() => setPage(item.page)}
          >
            <Icon path={item.icon} /><span>{item.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={menuOpen ? 'bottom-link aktif' : 'bottom-link'}
          aria-haspopup="dialog"
          onClick={() => setMenuOpen(true)}
        >
          <Icon path={ICONS.clipboard} /><span>Menu</span>
        </button>
      </nav>

      {menuOpen && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setMenuOpen(false)}>
          <section
            className="dialog menu-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Semua menu"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <h3>Semua Menu</h3>
              <button type="button" className="icon-btn" onClick={() => setMenuOpen(false)} aria-label="Tutup">
                ×
              </button>
            </header>
            <nav className="menu-sheet-list" aria-label="Semua menu">
              {menu.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={item.aktif ? 'menu-sheet-link aktif' : 'menu-sheet-link'}
                  disabled={Boolean(item.segera)}
                  onClick={() => {
                    if (item.page) setPage(item.page);
                    setMenuOpen(false);
                  }}
                >
                  <Icon path={item.icon} />
                  <span>{item.label}</span>
                  {item.segera && <span className="soon">segera</span>}
                </button>
              ))}
            </nav>
          </section>
        </div>
      )}
    </div>
  );
}

function LoginPage({
  gelap,
  onToggleTheme,
  onLogin,
}: {
  gelap: boolean;
  onToggleTheme: () => void;
  onLogin: (user: User) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await apiJson<{ user: User }>('/api/auth/login', 'POST', {
        username,
        password,
      });
      onLogin(result.user);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <button
        type="button"
        className="icon-btn auth-theme"
        onClick={onToggleTheme}
        aria-label={gelap ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
      >
        <Icon path={gelap ? ICONS.sun : ICONS.moon} />
      </button>
      <section className="auth-card">
        <div className="auth-brand">
          <BrandMark />
          <div>
            <strong>Madrasah Open</strong>
            <small>MI · MTs · MA dalam satu sistem</small>
          </div>
        </div>
        <h1>Assalamu'alaikum</h1>
        <p className="auth-subtitle">
          Masuk untuk mengelola madrasah Anda. Data anak tinggal di server
          madrasah sendiri — gratis untuk madrasah, tidak boleh dijual (Lisensi Madrasah Open).
        </p>
        <form onSubmit={submit} className="auth-form">
          <label>
            Nama pengguna
            <input
              required
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="admin"
            />
          </label>
          <label>
            Kata sandi
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
            />
          </label>
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Memeriksa…' : 'Masuk'}
          </button>
        </form>
        <p className="auth-note">
          <Icon path={ICONS.lock} /> Sesi aman dengan cookie httpOnly. Lupa kata
          sandi? Hubungi admin madrasah Anda.
        </p>
      </section>
      <p className="auth-foot">Gratis untuk madrasah · tidak boleh dijual · Lisensi Madrasah Open · Self-hosted</p>
    </div>
  );
}

function ChangePasswordPage({
  user,
  onDone,
  onLogout,
}: {
  user: User;
  onDone: (user: User) => void;
  onLogout: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi baru tidak sama.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await apiJson<{ user: User }>('/api/auth/change-password', 'POST', {
        currentPassword,
        newPassword,
      });
      onDone(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti kata sandi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <section className="auth-card">
        <div className="auth-brand">
          <BrandMark />
          <div>
            <strong>Madrasah Open</strong>
            <small>{user.displayName} · {user.roleLabel}</small>
          </div>
        </div>
        <h1>Ganti kata sandi awal</h1>
        <p className="auth-subtitle">
          Demi keamanan, kata sandi awal wajib diganti sebelum melanjutkan.
          Pilih minimal 8 karakter yang hanya Anda ketahui.
        </p>
        <form onSubmit={submit} className="auth-form">
          <label>
            Kata sandi saat ini
            <input
              required
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          <label>
            Kata sandi baru
            <input
              required
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </label>
          <label>
            Ulangi kata sandi baru
            <input
              required
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Kata Sandi Baru'}
          </button>
          <button type="button" className="btn btn-ghost btn-block" onClick={onLogout}>
            Keluar
          </button>
        </form>
      </section>
    </div>
  );
}
