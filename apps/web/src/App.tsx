import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

/* ============================== Ikon & merek ============================== */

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
      focusable="false"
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
  checkCircle: 'M22 11.1V12a10 10 0 1 1-5.9-9.1M22 4 12 14l-3-3',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  clipboard: 'M9 4h6v3H9zM9 5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 12h6M9 16h4',
  award: 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.5 14 7 22l5-3 5 3-1.5-8',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  message: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10.3 21a2 2 0 0 0 3.4 0',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M18 6 6 18M6 6l12 12',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  database: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
};

/** Tanda lengkung mihrab Arsip Madrasah: busur arsip + huruf 'ain. */
function BrandMark({ className = '' }: { className?: string }) {
  return (
    <span className={className ? `ar-arch ${className}` : 'ar-arch'} aria-hidden="true">
      <span className="ar-arch-glyph">ع</span>
    </span>
  );
}

/* ============================== Tipe & kontrak ============================== */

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

interface MenuItem {
  icon: string;
  label: string;
  page: Page;
  group: string;
  badge: number;
}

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

/** Kontrak GET /api/actions?unitId= (badge menu + panel "Perlu dikerjakan"). */
interface ActionItem {
  id: string;
  kind: string;
  title: string;
  detail?: string | null;
  count?: number | null;
  page: string;
  priority?: 'high' | 'normal' | 'low' | number | null;
}

interface ActionsData {
  counts: {
    assignments?: number;
    attendance?: number;
    journal?: number;
    notifications?: number;
    announcements?: number;
  };
  items: ActionItem[];
}

/** Slot GET /api/schedule/today (bentuk existing dari Akademik/server). */
interface ScheduleSlot {
  id: string;
  unitId?: string;
  className?: string;
  subjectName?: string;
  teacherName?: string;
  effectiveTeacherName?: string;
  startTime?: string;
  endTime?: string;
  effectiveStartTime?: string;
  effectiveEndTime?: string;
  room?: string | null;
  isHoliday?: boolean;
  teacherAbsent?: boolean;
}

interface ScheduleTodayData {
  date: string;
  dayLabel?: string;
  data: ScheduleSlot[];
  total?: number;
}

interface SearchResultItem {
  key: string;
  source: 'menu' | 'server';
  title: string;
  detail: string;
  tag: string;
  icon: string;
  page: Page;
  unitId: string | null;
}

const PAGE_ICONS: Record<Page, string> = {
  dashboard: ICONS.dashboard,
  master: ICONS.users,
  schedule: ICONS.calendar,
  attendance: ICONS.check,
  journal: ICONS.book,
  materials: ICONS.book,
  assignments: ICONS.clipboard,
  bank: ICONS.database,
  exams: ICONS.award,
  grades: ICONS.award,
  rdm: ICONS.file,
  portal: ICONS.message,
  announcements: ICONS.message,
  notifications: ICONS.bell,
  ramadhan: ICONS.moon,
  system: ICONS.database,
};

/** Alias halaman/kind dari hasil pencarian server → halaman shell. */
const PAGE_ALIASES: Record<string, Page> = {
  dashboard: 'dashboard',
  master: 'master',
  'data-master': 'master',
  student: 'master',
  students: 'master',
  siswa: 'master',
  teacher: 'master',
  teachers: 'master',
  guru: 'master',
  class: 'master',
  classes: 'master',
  rombel: 'master',
  subject: 'master',
  subjects: 'master',
  mapel: 'master',
  schedule: 'schedule',
  jadwal: 'schedule',
  attendance: 'attendance',
  absensi: 'attendance',
  journal: 'journal',
  jurnal: 'journal',
  materials: 'materials',
  material: 'materials',
  materi: 'materials',
  assignments: 'assignments',
  assignment: 'assignments',
  tugas: 'assignments',
  bank: 'bank',
  'bank-soal': 'bank',
  question: 'bank',
  exams: 'exams',
  exam: 'exams',
  cbt: 'exams',
  grades: 'grades',
  grade: 'grades',
  nilai: 'grades',
  'buku-nilai': 'grades',
  rdm: 'rdm',
  portal: 'portal',
  announcements: 'announcements',
  announcement: 'announcements',
  pengumuman: 'announcements',
  notifications: 'notifications',
  notification: 'notifications',
  notifikasi: 'notifications',
  ramadhan: 'ramadhan',
  system: 'system',
  sistem: 'system',
};

const KIND_LABELS: Record<string, string> = {
  student: 'Siswa',
  siswa: 'Siswa',
  teacher: 'Guru',
  guru: 'Guru',
  class: 'Rombel',
  rombel: 'Rombel',
  subject: 'Mata pelajaran',
  mapel: 'Mata pelajaran',
  assignment: 'Tugas',
  tugas: 'Tugas',
  material: 'Materi',
  materi: 'Materi',
  announcement: 'Pengumuman',
  pengumuman: 'Pengumuman',
  exam: 'CBT',
  cbt: 'CBT',
  schedule: 'Jadwal',
  jadwal: 'Jadwal',
  attendance: 'Absensi',
  absensi: 'Absensi',
  journal: 'Jurnal',
  jurnal: 'Jurnal',
  notification: 'Notifikasi',
  notifikasi: 'Notifikasi',
  menu: 'Menu',
};

function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatDateLong(date: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/** Sapaan masthead mengikuti jam perangkat pengguna. */
function greetingByTime(date: Date): string {
  const hour = date.getHours();
  if (hour < 11) return 'Selamat pagi';
  if (hour < 15) return 'Selamat siang';
  if (hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

/** Indeks menu sidebar/sheet: I, II, III, … berurutan sesuai menu peran. */
function toRoman(value: number): string {
  const table: Array<[number, string]> = [
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let rest = value;
  let result = '';
  for (const [amount, glyph] of table) {
    while (rest >= amount) {
      result += glyph;
      rest -= amount;
    }
  }
  return result;
}

/** Bilangan kecil sebagai kata untuk judul editorial dashboard. */
function numberWord(value: number): string {
  const words = [
    'nol',
    'satu',
    'dua',
    'tiga',
    'empat',
    'lima',
    'enam',
    'tujuh',
    'delapan',
    'sembilan',
    'sepuluh',
  ];
  return words[value] ?? String(value);
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textOf(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

/* ============================== Aplikasi ============================== */

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState<Page>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchReturnFocus = useRef<HTMLElement | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [unitId, setUnitId] = useState<string | null>(null);
  const [actions, setActions] = useState<ActionsData | null>(null);
  const [actionsLoading, setActionsLoading] = useState(false);
  const [actionsError, setActionsError] = useState('');
  const [scheduleToday, setScheduleToday] = useState<ScheduleTodayData | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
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
      setDashboardLoading(true);
      try {
        const params = selectedUnitId
          ? `?unitId=${encodeURIComponent(selectedUnitId)}`
          : '';
        const result = await apiFetch<DashboardData>(`/api/dashboard${params}`);
        setDashboard(result);
        setDashboardError('');
        if (!selectedUnitId && result.unit) setUnitId(result.unit.id);
      } catch (error) {
        setDashboardError(
          error instanceof Error ? error.message : 'Gagal memuat dashboard.',
        );
      } finally {
        setDashboardLoading(false);
      }
    },
    [user],
  );

  useEffect(() => {
    void loadDashboard(unitId);
  }, [loadDashboard, unitId]);

  const hasDashboard = dashboard !== null;

  /** Badge menu + panel tindakan; dimuat ulang tiap ganti unit/halaman. */
  const loadActions = useCallback(async () => {
    if (!user || user.mustChangePassword) return;
    // Tunggu unit terpilih diketahui agar badge unit lain tidak sempat tampil;
    // lembaga tanpa unit tetap dimuat setelah dashboard pertama kembali.
    if (!unitId && !hasDashboard) return;
    setActionsLoading(true);
    try {
      const params = unitId ? `?unitId=${encodeURIComponent(unitId)}` : '';
      const result = await apiFetch<ActionsData>(`/api/actions${params}`);
      setActions({
        counts: result?.counts ?? {},
        items: Array.isArray(result?.items) ? result.items : [],
      });
      setActionsError('');
    } catch (error) {
      setActionsError(
        error instanceof Error ? error.message : 'Gagal memuat daftar tindakan.',
      );
    } finally {
      setActionsLoading(false);
    }
  }, [user, unitId, hasDashboard]);

  useEffect(() => {
    void loadActions();
  }, [loadActions, page]);

  /** Jadwal hari ini untuk dashboard (endpoint existing, ter-scope peran). */
  const loadScheduleToday = useCallback(async () => {
    if (!user || user.mustChangePassword) return;
    if (!unitId && !hasDashboard) return;
    setScheduleLoading(true);
    try {
      const params = new URLSearchParams({ date: todayLocal() });
      if (unitId) params.set('unitId', unitId);
      const result = await apiFetch<ScheduleTodayData>(
        `/api/schedule/today?${params.toString()}`,
      );
      setScheduleToday({
        date: result?.date ?? todayLocal(),
        dayLabel: result?.dayLabel,
        data: Array.isArray(result?.data) ? result.data : [],
        total: result?.total,
      });
      setScheduleError('');
    } catch (error) {
      setScheduleToday(null);
      setScheduleError(
        error instanceof Error ? error.message : 'Gagal memuat jadwal hari ini.',
      );
    } finally {
      setScheduleLoading(false);
    }
  }, [user, unitId, hasDashboard]);

  useEffect(() => {
    if (page === 'dashboard') void loadScheduleToday();
  }, [loadScheduleToday, page]);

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

  /** Ctrl/Cmd+K membuka pencarian global dari mana pun di dalam shell. */
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => {
          if (!open) {
            searchReturnFocus.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }
          return !open;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  /** Ganti semester terpilih: simpan lalu muat ulang agar semua halaman membacanya. */
  function changeSemester(id: string) {
    if (!id || id === selectedSemesterId) return;
    setSelectedSemesterId(id);
    setSelectedSemesterIdState(id);
    window.location.reload();
  }

  function openSearch() {
    searchReturnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    searchReturnFocus.current?.focus();
    searchReturnFocus.current = null;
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
      setActions(null);
      setScheduleToday(null);
      setUnitId(null);
      setMenuOpen(false);
      setSearchOpen(false);
      setPage('dashboard');
    }
  }

  if (checking) {
    return (
      <div className="ar-auth-shell ar-auth-shell--loading">
        <BrandMark className="ar-arch--large" />
        <p className="ar-auth-loading" role="status">
          Memuat Madrasah Open…
        </p>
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
        gelap={gelap}
        onToggleTheme={() => setGelap((v) => !v)}
        onDone={(updated) => setUser(updated)}
        onLogout={() => void logout()}
      />
    );
  }

  /* Hak menu per peran: persis seperti shell sebelumnya, jangan diubah. */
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
  // Sama dengan canCreate di AnnouncementsPage (Portal.tsx).
  const canCreateAnnouncement = [
    'system_admin',
    'madrasah_admin',
    'principal',
    'teacher',
  ].includes(user.role);

  const counts = actions?.counts ?? {};
  const badgeFor = (target: Page): number => {
    const value =
      target === 'assignments'
        ? counts.assignments
        : target === 'attendance'
          ? counts.attendance
          : target === 'journal'
            ? counts.journal
            : target === 'notifications'
              ? counts.notifications
              : target === 'announcements'
                ? counts.announcements
                : 0;
    return typeof value === 'number' && value > 0 ? value : 0;
  };
  const item = (icon: string, label: string, target: Page, group: string): MenuItem => ({
    icon,
    label,
    page: target,
    group,
    badge: badgeFor(target),
  });

  const menu: MenuItem[] = [
    item(ICONS.dashboard, 'Dashboard', 'dashboard', 'Utama'),
    ...(isGuardian ? [item(ICONS.message, 'Portal Anak', 'portal', 'Utama')] : []),
    item(ICONS.message, 'Pengumuman', 'announcements', 'Utama'),
    ...(isStaff ? [item(ICONS.users, 'Data Master', 'master', 'Akademik')] : []),
    item(ICONS.calendar, 'Jadwal', 'schedule', 'Akademik'),
    item(ICONS.check, 'Absensi', 'attendance', 'Akademik'),
    ...(isStaff ? [item(ICONS.book, 'Jurnal', 'journal', 'Akademik')] : []),
    ...(!isTreasurer
      ? [
          item(ICONS.book, 'Materi', 'materials', 'Pembelajaran'),
          item(ICONS.clipboard, 'Tugas', 'assignments', 'Pembelajaran'),
        ]
      : []),
    ...(isStaff ? [item(ICONS.database, 'Bank Soal', 'bank', 'Pembelajaran')] : []),
    ...(!isTreasurer ? [item(ICONS.award, 'CBT', 'exams', 'Pembelajaran')] : []),
    ...(!isTreasurer
      ? [
          item(
            ICONS.award,
            user.role === 'guardian'
              ? 'Nilai Anak'
              : user.role === 'student'
                ? 'Nilai Saya'
                : 'Buku Nilai',
            'grades',
            'Laporan',
          ),
        ]
      : []),
    ...(isStaff ? [item(ICONS.file, 'Ekspor RDM', 'rdm', 'Laporan')] : []),
    ...(canSeeNotifications
      ? [item(ICONS.message, 'Notifikasi WhatsApp', 'notifications', 'Laporan')]
      : []),
    ...(!isTreasurer ? [item(ICONS.moon, 'Ramadhan', 'ramadhan', 'Laporan')] : []),
    // madrasah_admin ikut masuk: pengelolaan tahun ajaran & semester ada di
    // halaman Sistem (backup/update tetap dibatasi server + UI di sana).
    ...(['system_admin', 'madrasah_admin', 'principal'].includes(user.role)
      ? [item(ICONS.database, 'Sistem & Backup', 'system', 'Sistem')]
      : []),
  ];
  const allowedPages = new Set<Page>(menu.map((entry) => entry.page));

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
  const units = dashboard?.units ?? [];
  const unit = dashboard?.unit ?? units.find((entry) => entry.id === unitId) ?? null;
  const institutionName = dashboard?.institution?.name ?? 'Madrasah Open';
  const selectedSemester =
    semesters.find((entry) => entry.id === selectedSemesterId) ?? null;
  const viewingNonActiveSemester = Boolean(
    selectedSemester && activeSemesterId && selectedSemester.id !== activeSemesterId,
  );
  const initials =
    user.displayName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || 'U';

  function changeUnit(nextUnitId: string) {
    if (!nextUnitId || nextUnitId === unitId) return;
    setUnitId(nextUnitId);
  }

  function navigate(target: Page, targetUnitId?: string | null) {
    if (!allowedPages.has(target)) return;
    if (targetUnitId && targetUnitId !== unitId) changeUnit(targetUnitId);
    setPage(target);
    setMenuOpen(false);
  }

  const semesterPicker = (idSuffix: string) => (
    <label className="ar-semester-picker" htmlFor={`ar-semester-${idSuffix}`}>
      <span className="ar-semester-picker-label">Tahun ajaran</span>
      <select
        id={`ar-semester-${idSuffix}`}
        className="ar-semester-select"
        aria-label="Pilih semester"
        title={semestersError || 'Semester yang sedang dilihat di semua halaman'}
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
          !semesters.some((entry) => entry.id === selectedSemesterId) && (
            <option value={selectedSemesterId}>Memuat semester…</option>
          )}
        {semesters.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {semesterLabel(entry)}
            {entry.isActive ? ' (aktif)' : ''}
          </option>
        ))}
      </select>
    </label>
  );

  const unitSwitch = (
    <div className="ar-unit-switch" role="tablist" aria-label="Jenjang madrasah">
      {units.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role="tab"
          aria-selected={unit?.id === entry.id}
          title={entry.name}
          className={unit?.id === entry.id ? 'ar-unit-btn is-active' : 'ar-unit-btn'}
          onClick={() => changeUnit(entry.id)}
        >
          {entry.level}
        </button>
      ))}
      {units.length === 0 && (
        <span className="ar-unit-empty">
          {dashboardLoading ? 'Memuat unit…' : 'Belum ada unit'}
        </span>
      )}
    </div>
  );

  const currentEntry = menu.find((entry) => entry.page === page) ?? menu[0];
  const now = new Date();
  const mastheadDate = formatDateLong(now);
  const semesterText = selectedSemester
    ? `${semesterLabel(selectedSemester)}${selectedSemester.isActive ? ' (aktif)' : ''}`
    : null;
  const unitTitle = unit ? `${unit.level} ${institutionName}` : institutionName;

  const actionPanel = (variant: 'rail' | 'inline') => (
    <ActionPanel
      variant={variant}
      data={actions}
      loading={actionsLoading}
      error={actionsError}
      allowedPages={allowedPages}
      onNavigate={(target) => navigate(target)}
      onRetry={() => void loadActions()}
    />
  );

  return (
    <div className={page === 'dashboard' ? 'ar-shell ar-shell--dashboard' : 'ar-shell'}>
      {/* Masthead ledger: merek | sapaan/judul halaman | unit, semester, cari, pengguna */}
      <header
        className={
          page === 'dashboard' ? 'ar-masthead' : 'ar-masthead ar-masthead--compact'
        }
      >
        <button
          type="button"
          className="ar-brand"
          aria-label="Madrasah Open — ke Dashboard"
          onClick={() => navigate('dashboard')}
        >
          <BrandMark />
          <span className="ar-brand-text">
            <strong>
              Madrasah
              <br />
              Open
            </strong>
            <small>Arsip digital madrasah</small>
          </span>
        </button>

        <div className="ar-masthead-title">
          {page === 'dashboard' ? (
            <>
              <p className="ar-eyebrow">
                {mastheadDate}
                {semesterText ? ` · ${semesterText}` : ''}
              </p>
              <h1 className="ar-greeting">
                {greetingByTime(now)}, {user.displayName}.
              </h1>
              <p className="ar-masthead-sub">
                {unitTitle} — pekerjaan hari ini, dicatat rapi seperti buku induk.
              </p>
            </>
          ) : (
            <>
              <p className="ar-breadcrumb">
                {unitTitle}
                {currentEntry ? ` / ${currentEntry.group}` : ''} /{' '}
                {currentEntry?.label ?? ''}
              </p>
              <h1 className="ar-page-title">{currentEntry?.label ?? 'Madrasah Open'}</h1>
              <p className="ar-masthead-sub">
                {mastheadDate}
                {semesterText ? ` · ${semesterText}` : ''}
              </p>
            </>
          )}
        </div>

        <div className="ar-masthead-tools">
          <div className="ar-unit-block">
            <span className="ar-tools-label">Unit madrasah</span>
            {unitSwitch}
          </div>
          {semesterPicker('masthead')}
          <div className="ar-tools-row">
            <button
              type="button"
              className="ar-search-trigger"
              onClick={openSearch}
              aria-haspopup="dialog"
            >
              <Icon path={ICONS.search} />
              <span className="ar-search-trigger-text">Cari siswa, guru, menu…</span>
              <kbd className="ar-kbd">Ctrl K</kbd>
            </button>
            <button
              type="button"
              className="ar-icon-btn ar-search-icon-btn"
              onClick={openSearch}
              aria-haspopup="dialog"
              aria-label="Cari"
              title="Cari"
            >
              <Icon path={ICONS.search} />
            </button>
          </div>
          <div className="ar-user-row">
            <span className="ar-user-chip">
              <span className="ar-avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="ar-user-meta">
                <strong>{user.displayName}</strong>
                <small>{user.roleLabel}</small>
              </span>
            </span>
            {canCreateAnnouncement && (
              <button
                type="button"
                className="ar-btn ar-btn-primary ar-announce-btn"
                onClick={() => navigate('announcements')}
              >
                <Icon path={ICONS.plus} />
                <span>Pengumuman</span>
              </button>
            )}
            <button
              type="button"
              className="ar-icon-btn"
              onClick={() => setGelap((v) => !v)}
              aria-label={gelap ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
              title={gelap ? 'Mode terang' : 'Mode gelap'}
            >
              <Icon path={gelap ? ICONS.sun : ICONS.moon} />
            </button>
            <button
              type="button"
              className="ar-icon-btn"
              onClick={() => void logout()}
              aria-label="Keluar"
              title="Keluar"
            >
              <Icon path={ICONS.logout} />
            </button>
          </div>
        </div>
      </header>

      <div className="ar-body">
        {/* Sidebar kertas: indeks Romawi berurutan sesuai menu peran */}
        <aside className="ar-sidebar">
          <nav className="ar-side-nav" aria-label="Menu utama">
            {menu.map((entry, index) => (
              <div className="ar-side-entry" key={entry.page}>
                {entry.group !== menu[index - 1]?.group && (
                  <p className="ar-nav-group">{entry.group}</p>
                )}
                <button
                  type="button"
                  className={page === entry.page ? 'ar-side-link is-active' : 'ar-side-link'}
                  aria-current={page === entry.page ? 'page' : undefined}
                  onClick={() => navigate(entry.page)}
                >
                  <span className="ar-roman" aria-hidden="true">
                    {toRoman(index + 1)}
                  </span>
                  <span className="ar-side-label">{entry.label}</span>
                  {entry.badge > 0 && (
                    <span
                      className="ar-menu-badge"
                      aria-label={`${entry.badge} perlu tindakan`}
                    >
                      {entry.badge > 99 ? '99+' : entry.badge}
                    </span>
                  )}
                </button>
              </div>
            ))}
          </nav>
          <p className="ar-sidebar-foot">Data tinggal di server madrasah sendiri.</p>
        </aside>

        <div className="ar-main-column">
          {viewingNonActiveSemester && selectedSemester && (
            <div
              className={
                selectedSemester.isUnlocked
                  ? 'ar-semester-banner is-unlocked'
                  : 'ar-semester-banner'
              }
              role="status"
            >
              <span className="ar-semester-banner-text">
                Anda melihat semester <strong>{semesterLabel(selectedSemester)}</strong>{' '}
                (bukan semester aktif).{' '}
                {selectedSemester.isUnlocked
                  ? 'Kunci dibuka admin, data bisa diubah.'
                  : 'Data hanya-lihat, kecuali admin membuka kunci.'}
              </span>
              <button
                type="button"
                className="ar-btn ar-btn-ghost ar-btn-small"
                onClick={() => activeSemesterId && changeSemester(activeSemesterId)}
              >
                Kembali ke semester aktif
              </button>
            </div>
          )}

          {/* key unit: halaman terpasang ulang dengan unit shell yang baru. */}
          <main className="ar-main" key={`${page}-${unitId ?? 'tanpa-unit'}`}>
            {page === 'master' ? (
              <DataMaster user={user} units={units} initialUnitId={unitId} />
            ) : page === 'schedule' ? (
              <SchedulePage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'attendance' ? (
              <AttendancePage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'journal' ? (
              <JournalPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'materials' ? (
              <MaterialsPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'assignments' ? (
              <AssignmentsPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'bank' ? (
              <BankSoalPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'exams' ? (
              <ExamsPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'grades' ? (
              <BukuNilaiPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'rdm' ? (
              <EksporRdmPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'portal' ? (
              <PortalPage user={user} onNavigate={(target) => setPage(target)} />
            ) : page === 'announcements' ? (
              <AnnouncementsPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'notifications' ? (
              <NotificationsPage user={user} />
            ) : page === 'ramadhan' ? (
              <RamadhanPage user={user} units={units} initialUnitId={unitId} />
            ) : page === 'system' ? (
              <SistemPage user={user} />
            ) : (
              <DashboardHome
                user={user}
                isStaff={isStaff}
                isGuardian={isGuardian}
                dashboard={dashboard}
                dashboardLoading={dashboardLoading}
                dashboardError={dashboardError}
                stats={stats}
                unit={unit}
                actions={actions}
                actionsLoading={actionsLoading}
                actionsError={actionsError}
                scheduleToday={scheduleToday}
                scheduleLoading={scheduleLoading}
                scheduleError={scheduleError}
                inlineActionPanel={actionPanel('inline')}
                railActionPanel={actionPanel('rail')}
                onNavigate={(target) => navigate(target)}
                onRetryDashboard={() => void loadDashboard(unitId)}
                onRetrySchedule={() => void loadScheduleToday()}
              />
            )}
          </main>
        </div>
      </div>

      {/* Navigasi bawah HP */}
      <nav className="ar-bottom-nav" aria-label="Navigasi bawah">
        {bottomMenu.map((entry) => {
          const badge = badgeFor(entry.page);
          return (
            <button
              key={entry.page}
              type="button"
              className={page === entry.page ? 'ar-bottom-link is-active' : 'ar-bottom-link'}
              aria-current={page === entry.page ? 'page' : undefined}
              aria-label={badge > 0 ? `${entry.label}, ${badge} perlu tindakan` : entry.label}
              onClick={() => navigate(entry.page)}
            >
              <span className="ar-bottom-icon">
                <Icon path={entry.icon} />
                {badge > 0 && (
                  <span className="ar-bottom-badge" aria-hidden="true">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span className="ar-bottom-label">{entry.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={menuOpen ? 'ar-bottom-link is-active' : 'ar-bottom-link'}
          aria-haspopup="dialog"
          onClick={() => setMenuOpen(true)}
        >
          <span className="ar-bottom-icon">
            <Icon path={ICONS.menu} />
          </span>
          <span className="ar-bottom-label">Menu</span>
        </button>
      </nav>

      {menuOpen && (
        <div
          className="ar-sheet-backdrop"
          role="presentation"
          onClick={() => setMenuOpen(false)}
        >
          <section
            className="ar-menu-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Semua menu"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="ar-sheet-head">
              <span className="ar-sheet-user">
                <span className="ar-avatar" aria-hidden="true">
                  {initials}
                </span>
                <span className="ar-user-meta">
                  <strong>{user.displayName}</strong>
                  <small>
                    {user.roleLabel} · {institutionName}
                  </small>
                </span>
              </span>
              <button
                type="button"
                className="ar-icon-btn"
                onClick={() => setMenuOpen(false)}
                aria-label="Tutup menu"
              >
                <Icon path={ICONS.close} />
              </button>
            </header>
            <button
              type="button"
              className="ar-search-trigger ar-sheet-search"
              onClick={() => {
                setMenuOpen(false);
                openSearch();
              }}
              aria-haspopup="dialog"
            >
              <Icon path={ICONS.search} />
              <span className="ar-search-trigger-text">Cari siswa, guru, menu…</span>
              <kbd className="ar-kbd">Ctrl K</kbd>
            </button>
            <div className="ar-sheet-context">
              <div className="ar-unit-block">
                <span className="ar-tools-label">Unit madrasah</span>
                {unitSwitch}
              </div>
              {semesterPicker('sheet')}
            </div>
            <nav className="ar-sheet-list" aria-label="Semua menu">
              {menu.map((entry, index) => (
                <div className="ar-side-entry" key={entry.page}>
                  {entry.group !== menu[index - 1]?.group && (
                    <p className="ar-nav-group">{entry.group}</p>
                  )}
                  <button
                    type="button"
                    className={
                      page === entry.page ? 'ar-sheet-link is-active' : 'ar-sheet-link'
                    }
                    aria-current={page === entry.page ? 'page' : undefined}
                    onClick={() => navigate(entry.page)}
                  >
                    <span className="ar-roman" aria-hidden="true">
                      {toRoman(index + 1)}
                    </span>
                    <span className="ar-side-label">{entry.label}</span>
                    {entry.badge > 0 && (
                      <span
                        className="ar-menu-badge"
                        aria-label={`${entry.badge} perlu tindakan`}
                      >
                        {entry.badge > 99 ? '99+' : entry.badge}
                      </span>
                    )}
                  </button>
                </div>
              ))}
            </nav>
            <footer className="ar-sheet-foot">
              <button
                type="button"
                className="ar-btn ar-btn-ghost"
                onClick={() => setGelap((v) => !v)}
              >
                <Icon path={gelap ? ICONS.sun : ICONS.moon} />
                <span>{gelap ? 'Mode terang' : 'Mode gelap'}</span>
              </button>
              <button
                type="button"
                className="ar-btn ar-btn-ghost"
                onClick={() => void logout()}
              >
                <Icon path={ICONS.logout} />
                <span>Keluar</span>
              </button>
            </footer>
          </section>
        </div>
      )}

      {searchOpen && (
        <SearchOverlay
          userRole={user.role}
          menu={menu}
          units={units}
          unitId={unitId}
          onClose={closeSearch}
          onNavigate={(target, targetUnitId) => {
            navigate(target, targetUnitId);
            closeSearch();
          }}
        />
      )}
    </div>
  );
}

/* ============================== Dashboard ============================== */

function DashboardHome({
  user,
  isStaff,
  isGuardian,
  dashboard,
  dashboardLoading,
  dashboardError,
  stats,
  unit,
  actions,
  actionsLoading,
  actionsError,
  scheduleToday,
  scheduleLoading,
  scheduleError,
  inlineActionPanel,
  railActionPanel,
  onNavigate,
  onRetryDashboard,
  onRetrySchedule,
}: {
  user: User;
  isStaff: boolean;
  isGuardian: boolean;
  dashboard: DashboardData | null;
  dashboardLoading: boolean;
  dashboardError: string;
  stats: DashboardData['stats'];
  unit: Unit | null;
  actions: ActionsData | null;
  actionsLoading: boolean;
  actionsError: string;
  scheduleToday: ScheduleTodayData | null;
  scheduleLoading: boolean;
  scheduleError: string;
  inlineActionPanel: React.ReactNode;
  railActionPanel: React.ReactNode;
  onNavigate: (page: Page) => void;
  onRetryDashboard: () => void;
  onRetrySchedule: () => void;
}) {
  const today = dashboard?.today;
  const attendancePercent = today?.attendance.percent ?? null;
  const attendanceRecorded = today?.attendance.recorded ?? 0;
  const attendancePresent = today?.attendance.present ?? 0;
  const attendanceAbsent = Math.max(0, attendanceRecorded - attendancePresent);
  const journalTotal = today?.journals.totalSlots ?? 0;
  const journalFilled = today?.journals.filled ?? 0;
  const journalMissing = Math.max(0, journalTotal - journalFilled);
  const assignmentCount = actions?.counts.assignments;

  /* Judul editorial mengikuti keadaan nyata hari ini, bukan teks tetap. */
  const editorialTitle = dashboard?.empty
    ? 'Arsip masih kosong, mulai dari data master.'
    : user.role === 'student'
      ? typeof assignmentCount === 'number' && assignmentCount > 0
        ? `${numberWord(assignmentCount)} tugas menunggu dikerjakan.`
        : 'Belajar hari ini, catatanmu rapi.'
      : isGuardian
        ? attendanceRecorded > 0
          ? 'Kabar anak hari ini sudah tercatat.'
          : 'Kabar anak hari ini menunggu absensi.'
        : isStaff && journalMissing > 0
          ? `Madrasah berjalan, ${numberWord(journalMissing)} jurnal menunggu.`
          : today && attendanceRecorded === 0
            ? 'Madrasah berjalan, absensi pagi belum tercatat.'
            : typeof assignmentCount === 'number' && assignmentCount > 0
              ? `Madrasah berjalan, ${numberWord(assignmentCount)} tugas menunggu.`
              : 'Madrasah berjalan, catatan hari ini rapi.';

  const percentText =
    attendancePercent === null
      ? '—'
      : `${attendancePercent.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;

  return (
    <div className="ar-dashboard">
      <div className="ar-dashboard-main">
        <header className="ar-dashboard-head">
          <p className="ar-eyebrow">Catatan hari ini</p>
          <h2 className="ar-editorial-title">{editorialTitle}</h2>
          {dashboardError && (
            <p className="ar-alert ar-alert-error" role="alert">
              <span>{dashboardError}</span>
              <button
                type="button"
                className="ar-btn ar-btn-ghost ar-btn-small"
                onClick={onRetryDashboard}
              >
                Coba lagi
              </button>
            </p>
          )}
        </header>

        {dashboard?.empty && (
          <section className="ar-empty">
            <h3>Data masih kosong — mulai dari data master</h3>
            <p>
              Langkah pertama: buat rombel, lalu impor siswa dan guru dari Excel/CSV
              memakai template. Setelah itu absensi, jurnal, dan modul berikutnya
              tinggal memakai data yang sama.
            </p>
            {isStaff ? (
              <button
                type="button"
                className="ar-btn ar-btn-primary"
                onClick={() => onNavigate('master')}
              >
                Buka Data Master
              </button>
            ) : (
              <button
                type="button"
                className="ar-btn ar-btn-primary"
                onClick={() => onNavigate(isGuardian ? 'portal' : 'announcements')}
              >
                {isGuardian ? 'Buka Portal Anak' : 'Lihat Pengumuman'}
              </button>
            )}
          </section>
        )}

        {/* Strip angka serif terbagi garis ledger */}
        <section
          className="ar-ledger"
          aria-label={`Ringkasan ${unit?.name ?? 'madrasah'} hari ini`}
        >
          <article className="ar-ledger-cell">
            <strong className="ar-ledger-value">
              {dashboardLoading && !dashboard ? '—' : stats.students}
            </strong>
            <span className="ar-ledger-label">Siswa aktif</span>
            <em className="ar-ledger-note">{stats.classes} rombel</em>
          </article>
          <article className="ar-ledger-cell">
            <strong className="ar-ledger-value">{percentText}</strong>
            <span className="ar-ledger-label">Kehadiran hari ini</span>
            <em
              className={
                attendanceRecorded > 0 ? 'ar-ledger-note' : 'ar-ledger-note is-warn'
              }
            >
              {attendanceRecorded > 0
                ? `${attendanceAbsent} tidak hadir`
                : 'belum ada absensi'}
            </em>
          </article>
          <article className="ar-ledger-cell">
            <strong className="ar-ledger-value">{stats.teachers}</strong>
            <span className="ar-ledger-label">Guru &amp; tentor</span>
            <em
              className={
                isStaff && journalMissing > 0
                  ? 'ar-ledger-note is-warn'
                  : 'ar-ledger-note'
              }
            >
              {today
                ? journalTotal > 0
                  ? journalMissing > 0
                    ? `${journalMissing} jurnal belum`
                    : 'jurnal lengkap'
                  : 'tidak ada jadwal'
                : 'jurnal belum termuat'}
            </em>
          </article>
          <article className="ar-ledger-cell">
            <strong className="ar-ledger-value">
              {user.role === 'treasurer'
                ? stats.subjects
                : typeof assignmentCount === 'number'
                  ? assignmentCount
                  : '—'}
            </strong>
            <span className="ar-ledger-label">
              {user.role === 'treasurer' ? 'Mata pelajaran' : 'Tugas menunggu'}
            </span>
            <em className="ar-ledger-note">
              {user.role === 'treasurer'
                ? 'di unit ini'
                : actionsError
                  ? 'tindakan gagal dimuat'
                  : actionsLoading && !actions
                    ? 'memuat tindakan…'
                    : `${stats.subjects} mata pelajaran`}
            </em>
          </article>
        </section>

        {/* Panel tindakan versi HP/tablet; di PC panel kolom kanan yang tampil. */}
        <div className="ar-dashboard-actions-inline">{inlineActionPanel}</div>

        <section className="ar-schedule" aria-labelledby="ar-jadwal-berlangsung">
          <header className="ar-section-head">
            <h2 id="ar-jadwal-berlangsung" className="ar-section-title">
              Jadwal berlangsung
            </h2>
            <button
              type="button"
              className="ar-text-btn"
              onClick={() => onNavigate('schedule')}
            >
              Lihat semua jadwal
              <Icon path={ICONS.arrowRight} />
            </button>
          </header>
          {scheduleLoading && !scheduleToday ? (
            <p className="ar-panel-note" role="status">
              Memuat jadwal hari ini…
            </p>
          ) : scheduleError ? (
            <p className="ar-panel-note ar-panel-note-error" role="alert">
              <span>Jadwal hari ini gagal dimuat: {scheduleError}</span>
              <button
                type="button"
                className="ar-btn ar-btn-ghost ar-btn-small"
                onClick={onRetrySchedule}
              >
                Coba lagi
              </button>
            </p>
          ) : !scheduleToday || scheduleToday.data.length === 0 ? (
            <p className="ar-panel-note">
              Tidak ada jadwal hari ini
              {scheduleToday?.dayLabel ? ` (${scheduleToday.dayLabel})` : ''} untuk
              cakupan Anda.
            </p>
          ) : (
            <>
              <div className="ar-table-wrap">
                <table className="ar-table">
                  <thead>
                    <tr>
                      <th scope="col">Jam</th>
                      <th scope="col">Rombel</th>
                      <th scope="col">Mata pelajaran</th>
                      <th scope="col">Guru</th>
                      <th scope="col">Keadaan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scheduleToday.data.slice(0, 8).map((slot) => (
                      <ScheduleRow key={slot.id} slot={slot} />
                    ))}
                  </tbody>
                </table>
              </div>
              {scheduleToday.data.length > 8 && (
                <p className="ar-panel-foot">
                  +{scheduleToday.data.length - 8} jadwal lain hari ini.{' '}
                  <button
                    type="button"
                    className="ar-text-btn"
                    onClick={() => onNavigate('schedule')}
                  >
                    Buka Jadwal
                  </button>
                </p>
              )}
            </>
          )}
        </section>

        {(user.role === 'system_admin' ||
          user.role === 'principal' ||
          (user.role === 'madrasah_admin' && user.unitId === null)) && (
          <div className="ar-dashboard-system">
            <SystemDashboardCard onOpen={() => onNavigate('system')} />
          </div>
        )}
      </div>

      {/* Kolom kanan: kehadiran lengkung mihrab, perlu dikerjakan, pengumuman */}
      <aside className="ar-aside" aria-label="Kehadiran dan tindakan hari ini">
        <section className="ar-attendance" aria-labelledby="ar-kehadiran">
          <p className="ar-eyebrow" id="ar-kehadiran">
            Kehadiran
          </p>
          <div className="ar-att-row">
            <div
              className="ar-arch-chart"
              role="progressbar"
              aria-label="Persentase kehadiran hari ini"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={attendancePercent ?? undefined}
            >
              <div
                className="ar-arch-fill"
                style={{
                  height: `${Math.min(100, Math.max(0, attendancePercent ?? 0))}%`,
                }}
              />
            </div>
            <div className="ar-att-figure">
              <strong className="ar-att-value">
                {today ? attendancePresent : '—'}
              </strong>
              <span className="ar-att-caption">
                {attendanceRecorded > 0
                  ? `dari ${attendanceRecorded} siswa tercatat hadir hari ini (${percentText})`
                  : 'belum ada absensi tercatat hari ini'}
              </span>
            </div>
          </div>
          <div className="ar-note">
            <strong>
              {attendanceRecorded > 0
                ? `${attendanceAbsent} siswa tidak hadir`
                : 'Absensi pagi belum tercatat'}
            </strong>
            <span>
              {attendanceRecorded > 0
                ? 'Rinciannya ada di halaman Absensi untuk ditindaklanjuti wali kelas.'
                : 'Catat kehadiran rombel agar angka hari ini terisi.'}
            </span>
            <button
              type="button"
              className="ar-text-btn"
              onClick={() => onNavigate('attendance')}
            >
              Buka Absensi
              <Icon path={ICONS.arrowRight} />
            </button>
          </div>
          <div className="ar-note">
            <strong>
              {journalTotal > 0
                ? journalMissing > 0
                  ? `${journalMissing} jurnal belum terisi`
                  : 'Jurnal hari ini lengkap'
                : 'Tidak ada slot jadwal hari ini'}
            </strong>
            <span>
              {journalTotal > 0
                ? `${journalFilled} dari ${journalTotal} slot jadwal sudah ada jurnalnya.`
                : 'Jurnal mengikuti jadwal; hari ini tidak ada slot untuk cakupan Anda.'}
            </span>
          </div>
          {isStaff ? (
            <button
              type="button"
              className="ar-btn ar-btn-primary ar-att-cta"
              onClick={() => onNavigate('journal')}
            >
              Isi jurnal hari ini
            </button>
          ) : (
            <button
              type="button"
              className="ar-btn ar-btn-primary ar-att-cta"
              onClick={() => onNavigate(isGuardian ? 'portal' : 'announcements')}
            >
              {isGuardian ? 'Buka Portal Anak' : 'Lihat Pengumuman'}
            </button>
          )}
        </section>

        {railActionPanel}

        <div className="ar-announcements">
          <DashboardAnnouncements onOpen={() => onNavigate('announcements')} />
        </div>
      </aside>
    </div>
  );
}

function ScheduleRow({ slot }: { slot: ScheduleSlot }) {
  const start = slot.effectiveStartTime ?? slot.startTime ?? '';
  const end = slot.effectiveEndTime ?? slot.endTime ?? '';
  const now = new Date();
  const nowText = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}`;
  const isLive = Boolean(start && end && nowText >= start && nowText < end);
  const status = slot.isHoliday
    ? { label: 'Libur', className: 'ar-tag is-off' }
    : slot.teacherAbsent
      ? { label: 'Guru berhalangan', className: 'ar-tag is-wait' }
      : isLive
        ? { label: 'Berlangsung', className: 'ar-tag is-live' }
        : end && nowText >= end
          ? { label: 'Selesai', className: 'ar-tag is-done' }
          : slot.room
            ? { label: `Ruang ${slot.room}`, className: 'ar-tag' }
            : { label: 'Berikutnya', className: 'ar-tag' };
  return (
    <tr className={isLive && !slot.isHoliday ? 'is-now' : undefined}>
      <td className="ar-time">
        {start ? start.replace(':', '.') : '—'}
        {end && <small>–{end.replace(':', '.')}</small>}
      </td>
      <td className="ar-rombel">{slot.className ?? '—'}</td>
      <td>
        <strong>{slot.subjectName ?? '—'}</strong>
      </td>
      <td>{slot.effectiveTeacherName ?? slot.teacherName ?? '—'}</td>
      <td>
        <span className={status.className}>{status.label}</span>
      </td>
    </tr>
  );
}

/* ============================== Panel tindakan ============================== */

function ActionPanel({
  variant,
  data,
  loading,
  error,
  allowedPages,
  onNavigate,
  onRetry,
}: {
  variant: 'rail' | 'inline';
  data: ActionsData | null;
  loading: boolean;
  error: string;
  allowedPages: Set<Page>;
  onNavigate: (page: Page) => void;
  onRetry: () => void;
}) {
  const priorityRank = (priority: ActionItem['priority']): number =>
    typeof priority === 'number'
      ? priority
      : priority === 'high'
        ? 0
        : priority === 'normal'
          ? 1
          : priority === 'low'
            ? 2
            : Number.MAX_SAFE_INTEGER;
  const items = [...(data?.items ?? [])].sort(
    (a, b) => priorityRank(a.priority) - priorityRank(b.priority),
  );
  const headingId = `rg-perlu-dikerjakan-${variant}`;
  return (
    <section
      className={`rg-action-panel rg-action-panel--${variant}`}
      aria-labelledby={headingId}
    >
      <header className="rg-action-head">
        <h2 id={headingId}>Perlu dikerjakan</h2>
        {items.length > 0 && <span className="rg-action-total">{items.length}</span>}
      </header>
      {loading && !data ? (
        <p className="rg-action-note" role="status">
          Memuat daftar tindakan…
        </p>
      ) : error && !data ? (
        <div className="rg-action-note rg-action-note-error" role="alert">
          <p>Daftar tindakan gagal dimuat: {error}</p>
          <button type="button" className="rg-btn rg-btn-ghost rg-btn-small" onClick={onRetry}>
            Coba lagi
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rg-action-empty">
          <span className="rg-action-empty-icon">
            <Icon path={ICONS.checkCircle} />
          </span>
          <p>
            <strong>Tidak ada yang menunggu</strong>
            <span>Semua pekerjaan untuk cakupan Anda sudah beres saat ini.</span>
          </p>
        </div>
      ) : (
        <ul className="rg-action-list">
          {items.map((action) => {
            const target = PAGE_ALIASES[normalizeText(action.page ?? '')];
            const reachable = Boolean(target && allowedPages.has(target));
            return (
              <li key={action.id} className="rg-action-entry">
                <button
                  type="button"
                  className="rg-action-item"
                  disabled={!reachable}
                  title={reachable ? undefined : 'Halaman tujuan tidak tersedia untuk peran Anda'}
                  onClick={() => target && onNavigate(target)}
                >
                  <span className="rg-action-check" aria-hidden="true" />
                  <span className="rg-action-main">
                    <strong>{action.title}</strong>
                    {action.detail && <span>{action.detail}</span>}
                    {action.priority === 'high' && (
                      <span className="rg-action-priority is-high">Penting</span>
                    )}
                  </span>
                  {typeof action.count === 'number' && action.count > 0 && (
                    <span className="rg-action-count">{action.count}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && data && (
        <p className="rg-action-note rg-action-note-error" role="alert">
          Pembaruan daftar gagal: {error}{' '}
          <button type="button" className="rg-text-btn" onClick={onRetry}>
            Coba lagi
          </button>
        </p>
      )}
    </section>
  );
}

/* ============================== Pencarian global ============================== */

function SearchOverlay({
  userRole,
  menu,
  units,
  unitId,
  onClose,
  onNavigate,
}: {
  userRole: string;
  menu: MenuItem[];
  units: Unit[];
  unitId: string | null;
  onClose: () => void;
  onNavigate: (page: Page, unitId: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [serverResults, setServerResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const allowedPagesKey = menu.map((entry) => entry.page).join(',');
  const allowedPages = useMemo(
    () => new Set(allowedPagesKey.split(',').filter(Boolean) as Page[]),
    [allowedPagesKey],
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const trimmed = query.trim();
  const localResults = useMemo<SearchResultItem[]>(() => {
    const needle = normalizeText(trimmed);
    return menu
      .filter(
        (entry) =>
          !needle ||
          normalizeText(entry.label).includes(needle) ||
          normalizeText(entry.group).includes(needle),
      )
      .map((entry) => ({
        key: `menu-${entry.page}`,
        source: 'menu' as const,
        title: entry.label,
        detail: `Menu · ${entry.group}`,
        tag: 'Menu',
        icon: entry.icon,
        page: entry.page,
        unitId: null,
      }));
  }, [menu, trimmed]);

  useEffect(() => {
    const id = ++requestId.current;
    if (trimmed.length < 2) {
      setServerResults([]);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      // Pencarian global lintas unit: hasil membawa unitId, klik berpindah unit.
      const params = new URLSearchParams({ q: trimmed });
      apiFetch<unknown>(`/api/search?${params.toString()}`)
        .then((result) => {
          if (requestId.current !== id) return;
          const root = asRecord(result);
          const rawList = Array.isArray(result)
            ? result
            : Array.isArray(root?.data)
              ? root.data
              : Array.isArray(root?.results)
                ? root.results
                : Array.isArray(root?.items)
                  ? root.items
                  : [];
          const normalized: SearchResultItem[] = [];
          rawList.forEach((raw, index) => {
            const row = asRecord(raw);
            if (!row) return;
            const kind = textOf(row, ['kind', 'type', 'category']);
            const pageText = textOf(row, ['page', 'targetPage', 'route']) || kind;
            const mapped = PAGE_ALIASES[normalizeText(pageText)];
            // Server menandai siswa/guru/rombel/mapel ke Data Master, padahal
            // siswa, orang tua, dan bendahara tidak punya menu itu. Alihkan ke
            // halaman terdekat yang memang haknya; selain itu jangan tampilkan.
            const fallback: Page | undefined =
              userRole === 'guardian'
                ? 'portal'
                : userRole === 'student'
                  ? ['class', 'rombel', 'subject', 'mapel'].includes(normalizeText(kind))
                    ? 'schedule'
                    : 'dashboard'
                  : userRole === 'treasurer'
                    ? 'attendance'
                    : undefined;
            const target =
              mapped && allowedPages.has(mapped)
                ? mapped
                : fallback && allowedPages.has(fallback)
                  ? fallback
                  : undefined;
            if (!target) return;
            const title = textOf(row, ['title', 'label', 'name']) || 'Tanpa judul';
            const detail = textOf(row, ['detail', 'subtitle', 'description', 'meta']);
            const resultUnitId = textOf(row, ['unitId']) || null;
            const unitLevel = resultUnitId
              ? units.find((entry) => entry.id === resultUnitId)?.level
              : undefined;
            normalized.push({
              key: `server-${textOf(row, ['id']) || index}-${target}`,
              source: 'server',
              title,
              detail: [detail, unitLevel && resultUnitId !== unitId ? `Unit ${unitLevel}` : '']
                .filter(Boolean)
                .join(' · '),
              tag: KIND_LABELS[normalizeText(kind)] ?? 'Data',
              icon: PAGE_ICONS[target],
              page: target,
              unitId: resultUnitId,
            });
          });
          setServerResults(normalized);
          setError('');
        })
        .catch((err: unknown) => {
          if (requestId.current !== id) return;
          setServerResults([]);
          setError(
            err instanceof Error ? err.message : 'Pencarian data gagal. Coba lagi.',
          );
        })
        .finally(() => {
          if (requestId.current === id) setLoading(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [trimmed, unitId, units, allowedPages, userRole]);

  const results = useMemo(() => {
    const seen = new Set(
      localResults.map((entry) => `${entry.page}|${normalizeText(entry.title)}`),
    );
    return [
      ...localResults,
      ...serverResults.filter(
        (entry) => !seen.has(`${entry.page}|${normalizeText(entry.title)}`),
      ),
    ];
  }, [localResults, serverResults]);

  useEffect(() => {
    setActiveIndex((current) =>
      results.length === 0 ? 0 : Math.min(current, results.length - 1),
    );
  }, [results.length]);

  useEffect(() => {
    document
      .getElementById(`rg-search-option-${activeIndex}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  function select(entry: SearchResultItem | undefined) {
    if (!entry) return;
    onNavigate(entry.page, entry.unitId);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) =>
        results.length === 0 ? 0 : (current + 1) % results.length,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) =>
        results.length === 0
          ? 0
          : (current - 1 + results.length) % results.length,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      select(results[activeIndex]);
    }
  }

  const renderSection = (
    title: string,
    entries: SearchResultItem[],
    offset: number,
  ) =>
    entries.length > 0 ? (
      <div className="rg-search-section">
        <p className="rg-search-section-title">{title}</p>
        <ul className="rg-search-list" role="listbox" aria-label={title}>
          {entries.map((entry, index) => {
            const flatIndex = offset + index;
            return (
              <li key={entry.key}>
                <div
                  id={`rg-search-option-${flatIndex}`}
                  role="option"
                  aria-selected={flatIndex === activeIndex}
                  className={
                    flatIndex === activeIndex
                      ? 'rg-search-item is-active'
                      : 'rg-search-item'
                  }
                  onMouseEnter={() => setActiveIndex(flatIndex)}
                  onClick={() => select(entry)}
                >
                  <span className="rg-search-item-icon">
                    <Icon path={entry.icon} />
                  </span>
                  <span className="rg-search-item-main">
                    <strong>{entry.title}</strong>
                    {entry.detail && <span>{entry.detail}</span>}
                  </span>
                  <span className="rg-search-item-tag">{entry.tag}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  const menuEntries = results.filter((entry) => entry.source === 'menu');
  const serverEntries = results.filter((entry) => entry.source === 'server');

  return (
    <div className="rg-search-backdrop" role="presentation" onClick={onClose}>
      <section
        className="rg-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Pencarian global"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="rg-search-field">
          <span className="rg-search-field-icon">
            <Icon path={ICONS.search} />
          </span>
          <input
            ref={inputRef}
            className="rg-search-input"
            type="search"
            value={query}
            autoFocus
            placeholder="Cari siswa, guru, rombel, menu…"
            aria-label="Cari siswa, guru, rombel, atau menu"
            aria-activedescendant={
              results.length > 0 ? `rg-search-option-${activeIndex}` : undefined
            }
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd className="rg-kbd">Esc</kbd>
          <button
            type="button"
            className="rg-icon-btn rg-search-close"
            onClick={onClose}
            aria-label="Tutup pencarian"
          >
            <Icon path={ICONS.close} />
          </button>
        </div>

        <div className="rg-search-body">
          {trimmed.length === 1 && (
            <p className="rg-search-status" role="status">
              Ketik minimal 2 huruf untuk mencari data; menu di bawah tetap bisa
              dipilih.
            </p>
          )}
          {loading && (
            <p className="rg-search-status" role="status">
              Mencari “{trimmed}”…
            </p>
          )}
          {error && (
            <p className="rg-search-status is-error" role="alert">
              Pencarian data gagal: {error} Menu di bawah tetap bisa dipilih.
            </p>
          )}
          {renderSection('Menu', menuEntries, 0)}
          {renderSection('Hasil data', serverEntries, menuEntries.length)}
          {!loading &&
            !error &&
            trimmed.length >= 2 &&
            results.length === 0 && (
              <p className="rg-search-empty" role="status">
                Tidak ada hasil untuk “{trimmed}”. Periksa ejaan atau coba kata
                lain.
              </p>
            )}
        </div>

        <footer className="rg-search-footer">
          <span>
            <kbd className="rg-kbd">↑</kbd>
            <kbd className="rg-kbd">↓</kbd> pilih
          </span>
          <span>
            <kbd className="rg-kbd">Enter</kbd> buka
          </span>
          <span>
            <kbd className="rg-kbd">Esc</kbd> tutup
          </span>
        </footer>
      </section>
    </div>
  );
}

/* ============================== Masuk & kata sandi ============================== */

function AuthShell({
  gelap,
  onToggleTheme,
  brandNote,
  children,
}: {
  gelap: boolean;
  onToggleTheme: () => void;
  brandNote: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ar-auth-shell">
      <header className="ar-auth-masthead">
        <span className="ar-brand ar-brand--static">
          <BrandMark />
          <span className="ar-brand-text">
            <strong>
              Madrasah
              <br />
              Open
            </strong>
            <small>Arsip digital madrasah</small>
          </span>
        </span>
        <span className="ar-auth-masthead-side">
          <span className="ar-eyebrow">MI · MTs · MA dalam satu sistem</span>
          <button
            type="button"
            className="ar-icon-btn"
            onClick={onToggleTheme}
            aria-label={gelap ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
            title={gelap ? 'Mode terang' : 'Mode gelap'}
          >
            <Icon path={gelap ? ICONS.sun : ICONS.moon} />
          </button>
        </span>
      </header>
      <div className="ar-auth-body">
        <aside className="ar-auth-editorial">
          <BrandMark className="ar-arch--hero" />
          <p className="ar-eyebrow">Arsip digital madrasah</p>
          <h2 className="ar-auth-headline">
            Dicatat rapi, seperti buku induk madrasah.
          </h2>
          <p className="ar-auth-brand-note">{brandNote}</p>
          <ul className="ar-auth-points">
            <li>
              <span className="ar-roman" aria-hidden="true">I</span>
              Absensi, jurnal, tugas, dan CBT dari jadwal yang sama
            </li>
            <li>
              <span className="ar-roman" aria-hidden="true">II</span>
              Buku nilai sampai ekspor kompatibel template RDM
            </li>
            <li>
              <span className="ar-roman" aria-hidden="true">III</span>
              Portal orang tua dan pengumuman madrasah
            </li>
            <li>
              <span className="ar-roman" aria-hidden="true">IV</span>
              Data anak tinggal di server madrasah sendiri
            </li>
          </ul>
        </aside>
        <main className="ar-auth-form-panel">
          <div className="ar-auth-card">{children}</div>
          <p className="ar-auth-foot">Madrasah Open · Arsip digital madrasah</p>
        </main>
      </div>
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
    <AuthShell
      gelap={gelap}
      onToggleTheme={onToggleTheme}
      brandNote="Ruang kerja guru dan pengelola madrasah: pekerjaan hari ini terlihat, data master cukup diisi sekali."
    >
      <div className="ar-auth-brand-compact">
        <BrandMark />
        <span className="ar-brand-text">
          <strong>Madrasah Open</strong>
          <small>Arsip digital madrasah</small>
        </span>
      </div>
      <p className="ar-eyebrow">Masuk</p>
      <h1 className="ar-auth-title">Assalamu'alaikum</h1>
      <p className="ar-auth-subtitle">
        Masuk untuk mengelola madrasah Anda. Data anak tinggal di server madrasah
        sendiri.
      </p>
      <form onSubmit={submit} className="ar-auth-form">
        <label className="ar-auth-field">
          <span>Nama pengguna</span>
          <input
            required
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="admin"
          />
        </label>
        <label className="ar-auth-field">
          <span>Kata sandi</span>
          <input
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
          />
        </label>
        {error && (
          <p className="ar-alert ar-alert-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="ar-btn ar-btn-primary ar-btn-block"
          disabled={busy}
        >
          {busy ? 'Memeriksa…' : 'Masuk'}
        </button>
      </form>
      <p className="ar-auth-note">
        <Icon path={ICONS.lock} /> Lupa kata sandi? Hubungi admin madrasah Anda.
      </p>
    </AuthShell>
  );
}

function ChangePasswordPage({
  user,
  gelap,
  onToggleTheme,
  onDone,
  onLogout,
}: {
  user: User;
  gelap: boolean;
  onToggleTheme: () => void;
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
    <AuthShell
      gelap={gelap}
      onToggleTheme={onToggleTheme}
      brandNote={`${user.displayName} · ${user.roleLabel}. Satu langkah lagi sebelum masuk ruang kerja madrasah.`}
    >
      <div className="ar-auth-brand-compact">
        <BrandMark />
        <span className="ar-brand-text">
          <strong>Madrasah Open</strong>
          <small>
            {user.displayName} · {user.roleLabel}
          </small>
        </span>
      </div>
      <p className="ar-eyebrow">Keamanan akun</p>
      <h1 className="ar-auth-title">Ganti kata sandi awal</h1>
      <p className="ar-auth-subtitle">
        Demi keamanan, kata sandi awal wajib diganti sebelum melanjutkan. Pilih
        minimal 8 karakter yang hanya Anda ketahui.
      </p>
      <form onSubmit={submit} className="ar-auth-form">
        <label className="ar-auth-field">
          <span>Kata sandi saat ini</span>
          <input
            required
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </label>
        <label className="ar-auth-field">
          <span>Kata sandi baru</span>
          <input
            required
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
        </label>
        <label className="ar-auth-field">
          <span>Ulangi kata sandi baru</span>
          <input
            required
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </label>
        {error && (
          <p className="ar-alert ar-alert-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="ar-btn ar-btn-primary ar-btn-block"
          disabled={busy}
        >
          {busy ? 'Menyimpan…' : 'Simpan Kata Sandi Baru'}
        </button>
        <button type="button" className="ar-btn ar-btn-ghost ar-btn-block" onClick={onLogout}>
          Keluar
        </button>
      </form>
    </AuthShell>
  );
}
