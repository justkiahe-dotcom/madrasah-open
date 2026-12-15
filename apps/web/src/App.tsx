import { useEffect, useMemo, useState } from 'react';

type ApiState =
  | { kind: 'memuat' }
  | { kind: 'terhubung'; version: string; database: string }
  | { kind: 'gagal' };

type UnitLevel = 'MI' | 'MTs' | 'MA';

const DATABASE_LABEL: Record<string, string> = {
  connected: 'Database terhubung',
  not_configured: 'Database belum dikonfigurasi',
  unreachable: 'Database tidak terjangkau',
};

/* ---------- Ikon SVG inline ---------- */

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
};

/* ---------- Data demo (fiktif, hanya pratinjau tampilan) ---------- */

interface UnitDemo {
  level: UnitLevel;
  nama: string;
  siswa: number;
  guru: number;
  rombel: number;
  hadirPersen: number;
  hadir: number;
  sakit: number;
  izin: number;
  alpa: number;
  jurnalTerisi: number;
  jurnalTotal: number;
  tugasAktif: number;
  ujianBerikut: string;
  mapelUnggulan: string[];
}

const DEMO: Record<UnitLevel, UnitDemo> = {
  MI: {
    level: 'MI',
    nama: 'MI Madrasah Contoh',
    siswa: 342,
    guru: 24,
    rombel: 12,
    hadirPersen: 96,
    hadir: 328,
    sakit: 6,
    izin: 5,
    alpa: 3,
    jurnalTerisi: 11,
    jurnalTotal: 12,
    tugasAktif: 18,
    ujianBerikut: 'Latihan Fikih kelas 5 — Kamis',
    mapelUnggulan: ['Al-Qur\'an Hadis', 'Fikih', 'Bahasa Arab', 'Matematika'],
  },
  MTs: {
    level: 'MTs',
    nama: 'MTs Madrasah Contoh',
    siswa: 486,
    guru: 38,
    rombel: 15,
    hadirPersen: 94,
    hadir: 457,
    sakit: 11,
    izin: 9,
    alpa: 9,
    jurnalTerisi: 41,
    jurnalTotal: 45,
    tugasAktif: 32,
    ujianBerikut: 'PTS Matematika kelas 8 — Senin',
    mapelUnggulan: ['Akidah Akhlak', 'Bahasa Arab', 'IPA', 'Bahasa Inggris'],
  },
  MA: {
    level: 'MA',
    nama: 'MA Madrasah Contoh',
    siswa: 398,
    guru: 34,
    rombel: 12,
    hadirPersen: 95,
    hadir: 378,
    sakit: 8,
    izin: 7,
    alpa: 5,
    jurnalTerisi: 36,
    jurnalTotal: 38,
    tugasAktif: 27,
    ujianBerikut: 'Tryout SNBT kelas 12 — Sabtu',
    mapelUnggulan: ['SKI', 'Bahasa Arab', 'Fikih', 'Matematika'],
  },
};

const MODUL = [
  {
    icon: ICONS.check,
    judul: 'Absensi',
    isi: 'Satu layar per rombel, selesai kurang dari semenit. Orang tua dikabari lewat WhatsApp bila anak alpa.',
  },
  {
    icon: ICONS.book,
    judul: 'Jurnal Mengajar',
    isi: 'Terisi dari jadwal hari itu — guru tinggal menulis materi. Jadi bukti supervisi dan akreditasi.',
  },
  {
    icon: ICONS.clipboard,
    judul: 'Tugas & CBT',
    isi: 'Bank soal termasuk teks Arab, ujian terjadwal, koreksi otomatis, hasil masuk buku nilai.',
  },
  {
    icon: ICONS.award,
    judul: 'Buku Nilai',
    isi: 'Komponen fleksibel, KKTP per mapel, penanda siswa di bawah KKTP untuk remedial.',
  },
  {
    icon: ICONS.file,
    judul: 'Ekspor RDM',
    isi: 'Nilai akhir keluar mengikuti template Rapor Digital Madrasah, siap diunggah operator.',
  },
  {
    icon: ICONS.moon,
    judul: 'Program Ramadhan',
    isi: 'Mode Ramadhan, agenda pesantren kilat, jurnal mutaba\'ah dengan verifikasi orang tua, rekap dan sertifikat.',
  },
  {
    icon: ICONS.message,
    judul: 'Portal Orang Tua',
    isi: 'Kehadiran, nilai, dan pengumuman anak dalam satu akun — kakak-adik beda unit tetap satu.',
  },
];

const MENU = [
  { icon: ICONS.dashboard, label: 'Dashboard', aktif: true },
  { icon: ICONS.users, label: 'Data Master' },
  { icon: ICONS.calendar, label: 'Jadwal' },
  { icon: ICONS.check, label: 'Absensi' },
  { icon: ICONS.book, label: 'Jurnal' },
  { icon: ICONS.clipboard, label: 'Tugas & CBT' },
  { icon: ICONS.award, label: 'Buku Nilai' },
  { icon: ICONS.file, label: 'Ekspor RDM' },
  { icon: ICONS.moon, label: 'Ramadhan' },
  { icon: ICONS.message, label: 'Orang Tua' },
];

export default function App() {
  const [api, setApi] = useState<ApiState>({ kind: 'memuat' });
  const [unit, setUnit] = useState<UnitLevel>('MTs');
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
    let aktif = true;
    fetch('/api/info')
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then((body) => {
        if (aktif) {
          setApi({
            kind: 'terhubung',
            version: body.version,
            database: DATABASE_LABEL[body.database?.status] ?? 'Status database tidak diketahui',
          });
        }
      })
      .catch(() => {
        if (aktif) setApi({ kind: 'gagal' });
      });
    return () => {
      aktif = false;
    };
  }, []);

  const demo = useMemo(() => DEMO[unit], [unit]);
  const totalKehadiran = demo.hadir + demo.sakit + demo.izin + demo.alpa;
  const bar = (nilai: number) => `${Math.max(2, Math.round((nilai / totalKehadiran) * 100))}%`;

  return (
    <div className="shell">
      {/* ---------- Sidebar (PC) ---------- */}
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 100 100"><path d="M50 14 L82 42 H70 V84 H30 V42 H18 Z" fill="currentColor" opacity="0.95" /><rect x="43" y="58" width="14" height="26" rx="7" fill="var(--sidebar-bg)" /></svg>
          </span>
          <span>
            <strong>LMS Madrasah</strong>
            <small>MI · MTs · MA</small>
          </span>
        </div>

        <nav className="side-nav" aria-label="Menu utama">
          {MENU.map((item) => (
            <a
              key={item.label}
              href="#"
              className={item.aktif ? 'side-link aktif' : 'side-link'}
              aria-current={item.aktif ? 'page' : undefined}
              onClick={(e) => e.preventDefault()}
              title={item.aktif ? undefined : 'Pratinjau — modul belum dibangun'}
            >
              <Icon path={item.icon} />
              <span>{item.label}</span>
              {!item.aktif && <span className="soon">segera</span>}
            </a>
          ))}
        </nav>

        <div className="side-foot">
          <p>Gratis · Open Source MIT</p>
          <p>Data tinggal di server madrasah sendiri.</p>
        </div>
      </aside>

      {/* ---------- Konten ---------- */}
      <div className="content">
        <header className="topbar">
          <div className="topbar-title">
            <strong>Dashboard</strong>
            <span>Madrasah Contoh</span>
          </div>
          <div className="topbar-actions">
            <span className="demo-chip">Data demo</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setGelap((v) => !v)}
              aria-label={gelap ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
              title={gelap ? 'Mode terang' : 'Mode gelap'}
            >
              <Icon path={gelap ? ICONS.sun : ICONS.moon} />
            </button>
            <span className="avatar" aria-hidden="true">A</span>
          </div>
        </header>

        <main className="main">
          <section className="hero">
            <div className="hero-text">
              <p className="eyebrow">Assalamu'alaikum, Admin Madrasah</p>
              <h1>Guru mengisi sekali,<br />semuanya mengalir.</h1>
              <p>
                Data master mengalir ke absensi, jurnal, tugas/CBT, dan buku
                nilai — lalu keluar sebagai berkas siap RDM, dan orang tua
                menerima kabar lewat WhatsApp.
              </p>
              <div className="status" role="status">
                <span
                  className={
                    'dot ' +
                    (api.kind === 'terhubung' ? 'dot-ok' : api.kind === 'gagal' ? 'dot-error' : 'dot-loading')
                  }
                  aria-hidden="true"
                />
                {api.kind === 'memuat' && 'Memeriksa koneksi ke server…'}
                {api.kind === 'terhubung' && `Server terhubung · versi ${api.version} · ${api.database}`}
                {api.kind === 'gagal' && 'Server belum terjangkau — periksa layanan API.'}
              </div>
            </div>
            <div className="hero-panel" aria-label="Pilih unit">
              <p className="hero-panel-label">Mode unit</p>
              <div className="unit-switch" role="tablist" aria-label="Jenjang madrasah">
                {(Object.keys(DEMO) as UnitLevel[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    role="tab"
                    aria-selected={unit === level}
                    className={unit === level ? 'unit-btn aktif' : 'unit-btn'}
                    onClick={() => setUnit(level)}
                  >
                    {level}
                  </button>
                ))}
              </div>
              <p className="hero-unit-name">{demo.nama}</p>
              <p className="hero-unit-note">
                {unit === 'MI' && 'Guru kelas · login PIN/QR · orang tua aktor utama'}
                {unit === 'MTs' && 'Guru per mapel · CBT PTS/PAS · buku nilai per mapel'}
                {unit === 'MA' && 'Peminatan · tryout · persiapan PTKIN & SNBT'}
              </p>
            </div>
          </section>

          {/* ---------- Statistik ---------- */}
          <section className="stats" aria-label={`Statistik ${demo.nama} (data demo)`}>
            <article className="stat">
              <span className="stat-icon"><Icon path={ICONS.users} /></span>
              <div>
                <strong>{demo.siswa}</strong>
                <span>Siswa aktif</span>
              </div>
              <small>{demo.rombel} rombel</small>
            </article>
            <article className="stat">
              <span className="stat-icon"><Icon path={ICONS.book} /></span>
              <div>
                <strong>{demo.guru}</strong>
                <span>Guru</span>
              </div>
              <small>jurnal {demo.jurnalTerisi}/{demo.jurnalTotal} terisi</small>
            </article>
            <article className="stat">
              <span className="stat-icon"><Icon path={ICONS.check} /></span>
              <div>
                <strong>{demo.hadirPersen}%</strong>
                <span>Kehadiran hari ini</span>
              </div>
              <small>{demo.hadir} dari {totalKehadiran} siswa</small>
            </article>
            <article className="stat">
              <span className="stat-icon"><Icon path={ICONS.clipboard} /></span>
              <div>
                <strong>{demo.tugasAktif}</strong>
                <span>Tugas aktif</span>
              </div>
              <small>{demo.ujianBerikut}</small>
            </article>
          </section>

          {/* ---------- Kehadiran + mapel ---------- */}
          <section className="panels">
            <article className="panel">
              <header>
                <h2>Kehadiran hari ini</h2>
                <span className="demo-chip">demo</span>
              </header>
              <div className="attendance">
                <div className="ring" style={{ '--pct': demo.hadirPersen } as React.CSSProperties}>
                  <strong>{demo.hadirPersen}%</strong>
                  <span>hadir</span>
                </div>
                <ul className="legend">
                  <li><span className="swatch hadir" />Hadir <b>{demo.hadir}</b></li>
                  <li><span className="swatch sakit" />Sakit <b>{demo.sakit}</b></li>
                  <li><span className="swatch izin" />Izin <b>{demo.izin}</b></li>
                  <li><span className="swatch alpa" />Alpa <b>{demo.alpa}</b></li>
                </ul>
              </div>
              <div className="stack-bar" aria-hidden="true">
                <span className="seg hadir" style={{ width: bar(demo.hadir) }} />
                <span className="seg sakit" style={{ width: bar(demo.sakit) }} />
                <span className="seg izin" style={{ width: bar(demo.izin) }} />
                <span className="seg alpa" style={{ width: bar(demo.alpa) }} />
              </div>
              <p className="panel-note">
                Orang tua siswa alpa menerima kabar WhatsApp otomatis (pratinjau).
              </p>
            </article>

            <article className="panel">
              <header>
                <h2>Alur nilai sampai RDM</h2>
                <span className="demo-chip">pratinjau</span>
              </header>
              <ol className="flow">
                <li><span>1</span><div><strong>Impor data master</strong><small>Excel dari data EMIS operator</small></div></li>
                <li><span>2</span><div><strong>Absensi, jurnal, tugas, CBT</strong><small>terisi dari jadwal dan rombel yang sama</small></div></li>
                <li><span>3</span><div><strong>Buku nilai</strong><small>komponen fleksibel + KKTP</small></div></li>
                <li><span>4</span><div><strong>Ekspor template RDM</strong><small>siap diunggah operator</small></div></li>
              </ol>
              <div className="subjects">
                {demo.mapelUnggulan.map((mapel) => (
                  <span key={mapel} className="subject-chip">{mapel}</span>
                ))}
              </div>
              <p className="panel-note">
                PAI dirinci: Al-Qur'an Hadis, Akidah Akhlak, Fikih, SKI, Bahasa Arab.
              </p>
            </article>
          </section>

          {/* ---------- Modul ---------- */}
          <section aria-labelledby="modul">
            <div className="section-head">
              <h2 id="modul">Modul inti</h2>
              <span className="demo-chip">pratinjau — belum dibangun</span>
            </div>
            <div className="modules">
              {MODUL.map((modul) => (
                <article className="module" key={modul.judul}>
                  <span className="module-icon"><Icon path={modul.icon} /></span>
                  <h3>{modul.judul}</h3>
                  <p>{modul.isi}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="honest">
            <span className="honest-icon"><Icon path={ICONS.spark} /></span>
            <div>
              <h2>Status proyek, apa adanya</h2>
              <p>
                Fondasi sudah siap: struktur aplikasi, skema database MI/MTs/MA,
                data contoh, dan paket pemasangan Docker. Angka di halaman ini
                data demo untuk pratinjau tampilan. Langkah berikutnya:
                autentikasi, impor data master, lalu absensi dan jurnal.
              </p>
            </div>
          </section>

          <footer className="footer">
            <p>
              <Icon path={ICONS.database} /> Self-hosted di server madrasah ·
              gratis · open source MIT · nama kerja sementara
            </p>
          </footer>
        </main>
      </div>

      {/* ---------- Navigasi bawah (HP) ---------- */}
      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {MENU.slice(0, 5).map((item) => (
          <a
            key={item.label}
            href="#"
            className={item.aktif ? 'bottom-link aktif' : 'bottom-link'}
            aria-current={item.aktif ? 'page' : undefined}
            onClick={(e) => e.preventDefault()}
          >
            <Icon path={item.icon} />
            <span>{item.label.replace('Data Master', 'Data').replace('Tugas & CBT', 'CBT')}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
