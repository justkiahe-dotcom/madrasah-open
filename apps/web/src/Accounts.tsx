import { useCallback, useEffect, useState } from 'react';
import { apiFetch, apiJson, type Unit, type User } from './api';

interface Account {
  id: string;
  unitId: string | null;
  unitName: string | null;
  username: string;
  email: string | null;
  displayName: string;
  role: string;
  roleLabel: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  teacherId: string | null;
  teacherName: string | null;
  studentId: string | null;
  studentName: string | null;
  guardianId: string | null;
  guardianName: string | null;
  activeSessions: number;
  temporaryPassword?: string;
}

interface OptionRow { id: string; fullName: string }

const ROLES: Array<[string, string]> = [
  ['madrasah_admin', 'Admin Madrasah'],
  ['principal', 'Kepala Madrasah'],
  ['vice_curriculum', 'Wakil Kurikulum'],
  ['teacher', 'Guru'],
  ['student', 'Siswa'],
  ['guardian', 'Orang Tua'],
  ['treasurer', 'Bendahara'],
];

function linkedName(account: Account): string {
  return account.teacherName ?? account.studentName ?? account.guardianName ?? '—';
}

function formatLogin(value: string | null): string {
  if (!value) return 'Belum pernah';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(value)) + ' WIB';
}

export function AccountsSection({ user, units }: { user: User; units: Unit[] }) {
  const [items, setItems] = useState<Account[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Account | null>(null);
  const [creating, setCreating] = useState(false);
  const [temporary, setTemporary] = useState<Account | null>(null);
  const [teachers, setTeachers] = useState<OptionRow[]>([]);
  const [students, setStudents] = useState<OptionRow[]>([]);
  const [guardians, setGuardians] = useState<OptionRow[]>([]);
  const [form, setForm] = useState({
    username: '', displayName: '', email: '', role: 'teacher', unitId: '',
    teacherId: '', studentId: '', guardianId: '', isActive: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (query.trim()) params.set('q', query.trim());
      if (role) params.set('role', role);
      if (active) params.set('isActive', active);
      const result = await apiFetch<{ data: Account[]; total: number }>(
        `/api/master/accounts?${params}`,
      );
      setItems(result.data ?? []);
      setTotal(result.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat akun pengguna.');
    } finally {
      setLoading(false);
    }
  }, [page, query, role, active]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const loadOptions = async (path: string, set: (rows: OptionRow[]) => void) => {
      try {
        const result = await apiFetch<{ data: OptionRow[] }>(`${path}?pageSize=100`);
        set(result.data ?? []);
      } catch { set([]); }
    };
    void loadOptions('/api/teachers', setTeachers);
    void loadOptions('/api/students', setStudents);
    void loadOptions('/api/master/guardians', setGuardians);
  }, []);

  function openCreate() {
    setEditing(null);
    setForm({
      username: '', displayName: '', email: '', role: 'teacher',
      unitId: user.unitId ?? '', teacherId: '', studentId: '', guardianId: '',
      isActive: true,
    });
    setCreating(true);
  }

  function openEdit(account: Account) {
    setCreating(false);
    setEditing(account);
    setForm({
      username: account.username, displayName: account.displayName,
      email: account.email ?? '', role: account.role, unitId: account.unitId ?? '',
      teacherId: account.teacherId ?? '', studentId: account.studentId ?? '',
      guardianId: account.guardianId ?? '', isActive: account.isActive,
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy('save');
    setError('');
    setNotice('');
    const payload = {
      username: form.username.trim(), displayName: form.displayName.trim(),
      email: form.email.trim() || null, role: form.role,
      unitId: ['system_admin', 'guardian'].includes(form.role) ? null : form.unitId || null,
      teacherId: form.role === 'teacher' ? form.teacherId || null : null,
      studentId: form.role === 'student' ? form.studentId || null : null,
      guardianId: form.role === 'guardian' ? form.guardianId || null : null,
      isActive: form.isActive,
    };
    try {
      if (editing) {
        await apiJson(`/api/master/accounts/${editing.id}`, 'PUT', payload);
        setNotice(`Akun ${payload.username} disimpan.`);
      } else {
        const result = await apiJson<{ data: Account }>('/api/master/accounts', 'POST', payload);
        setTemporary(result.data);
        setNotice(`Akun ${payload.username} dibuat. Kata sandi sementara hanya tampil sekali.`);
      }
      setCreating(false);
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan akun.');
    } finally { setBusy(''); }
  }

  async function act(account: Account, kind: 'reset' | 'revoke' | 'toggle') {
    const labels = {
      reset: `Reset kata sandi ${account.username}? Semua sesinya akan dicabut.`,
      revoke: `Cabut semua sesi ${account.username}?`,
      toggle: account.isActive
        ? `Nonaktifkan akun ${account.username}? Semua sesinya akan dicabut.`
        : `Aktifkan kembali akun ${account.username}?`,
    };
    if (!window.confirm(labels[kind])) return;
    setBusy(`${kind}-${account.id}`);
    setError('');
    setNotice('');
    try {
      if (kind === 'reset') {
        const result = await apiJson<{ data: Account }>(
          `/api/master/accounts/${account.id}/reset-password`, 'POST', {},
        );
        setTemporary(result.data);
        setNotice(`Kata sandi ${account.username} direset. Kata sandi sementara hanya tampil sekali.`);
      } else if (kind === 'revoke') {
        const result = await apiJson<{ data: { revokedSessions: number } }>(
          `/api/master/accounts/${account.id}/revoke-sessions`, 'POST', {},
        );
        setNotice(`${result.data.revokedSessions} sesi ${account.username} dicabut.`);
      } else {
        await apiJson(`/api/master/accounts/${account.id}`, 'PUT', {
          displayName: account.displayName, email: account.email, role: account.role,
          unitId: account.unitId, teacherId: account.teacherId,
          studentId: account.studentId, guardianId: account.guardianId,
          isActive: !account.isActive,
        });
        setNotice(`Akun ${account.username} ${account.isActive ? 'dinonaktifkan' : 'diaktifkan kembali'}.`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tindakan akun gagal.');
    } finally { setBusy(''); }
  }

  async function copyTemporary() {
    if (!temporary?.temporaryPassword) return;
    await navigator.clipboard.writeText(
      `Akun Madrasah Open\nNama pengguna: ${temporary.username}\nKata sandi sementara: ${temporary.temporaryPassword}\nWajib diganti saat pertama masuk.`,
    );
    setNotice('Nama pengguna dan kata sandi sementara disalin.');
  }

  const roleOptions = user.role === 'system_admin'
    ? [['system_admin', 'Admin Sistem'] as [string, string], ...ROLES]
    : ROLES;
  const linkOptions = form.role === 'teacher' ? teachers
    : form.role === 'student' ? students
      : form.role === 'guardian' ? guardians : [];
  const linkValue = form.role === 'teacher' ? form.teacherId
    : form.role === 'student' ? form.studentId : form.guardianId;
  const pageCount = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="units-section">
      <p className="panel-note">
        Kelola akun guru, siswa, orang tua, dan staf dari data master yang sudah ada.
        Kata sandi sementara dibuat server, hanya tampil sekali, dan wajib diganti
        saat pertama masuk.
      </p>
      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari akun</span>
          <input type="search" placeholder="Cari nama atau nama pengguna…" value={query}
            onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
        </label>
        <label className="select-field">
          <span className="sr-only">Filter peran</span>
          <select value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
            <option value="">Semua peran</option>
            {roleOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Filter status</span>
          <select value={active} onChange={(event) => { setActive(event.target.value); setPage(1); }}>
            <option value="">Semua status</option>
            <option value="true">Aktif</option>
            <option value="false">Nonaktif</option>
          </select>
        </label>
        <span className="master-total">{total} akun</span>
        <button type="button" className="btn btn-primary" onClick={openCreate}>+ Buat Akun</button>
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}
      {temporary?.temporaryPassword && (
        <div className="alert alert-warn" role="status">
          <strong>Kata sandi sementara {temporary.username}: {temporary.temporaryPassword}</strong>
          <p>Salin sekarang dan berikan hanya kepada pemilik akun. Kata sandi ini tidak akan ditampilkan lagi.</p>
          <button type="button" className="btn btn-ghost" onClick={() => void copyTemporary()}>
            Salin akun dan kata sandi
          </button>{' '}
          <button type="button" className="btn btn-ghost" onClick={() => setTemporary(null)}>
            Sudah dicatat
          </button>
        </div>
      )}

      {loading ? <p className="empty-state">Memuat akun…</p> : items.length === 0 ? (
        <div className="empty-state"><h3>Belum ada akun yang cocok</h3></div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr>
              <th>Pengguna</th><th>Peran</th><th>Unit</th><th>Data terhubung</th>
              <th>Status</th><th>Sesi aktif</th><th>Terakhir masuk</th><th>Aksi</th>
            </tr></thead>
            <tbody>
              {items.map((account) => (
                <tr key={account.id}>
                  <td data-label="Pengguna"><strong>{account.displayName}</strong><br />{account.username}</td>
                  <td data-label="Peran">{account.roleLabel}</td>
                  <td data-label="Unit">{account.unitName ?? 'Tingkat lembaga'}</td>
                  <td data-label="Data terhubung">{linkedName(account)}</td>
                  <td data-label="Status">{account.isActive ? 'Aktif' : 'Nonaktif'}{account.mustChangePassword ? ' · wajib ganti sandi' : ''}</td>
                  <td data-label="Sesi aktif">{account.activeSessions}</td>
                  <td data-label="Terakhir masuk">{formatLogin(account.lastLoginAt)}</td>
                  <td data-label="Aksi">
                    <button type="button" className="btn btn-ghost" onClick={() => openEdit(account)}>Ubah</button>{' '}
                    <button type="button" className="btn btn-ghost" disabled={busy !== ''}
                      onClick={() => void act(account, 'reset')}>Reset sandi</button>{' '}
                    <button type="button" className="btn btn-ghost" disabled={busy !== '' || account.activeSessions === 0}
                      onClick={() => void act(account, 'revoke')}>Cabut sesi</button>{' '}
                    <button type="button" className="btn btn-ghost" disabled={busy !== '' || account.id === user.id}
                      onClick={() => void act(account, 'toggle')}>
                      {account.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="pagination">
          <button type="button" className="btn btn-ghost" disabled={page <= 1}
            onClick={() => setPage(page - 1)}>Sebelumnya</button>
          <span>Halaman {page} dari {pageCount}</span>
          <button type="button" className="btn btn-ghost" disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}>Berikutnya</button>
        </div>
      )}

      {(creating || editing) && (
        <div className="dialog-backdrop" role="presentation">
          <section className="dialog" role="dialog" aria-modal="true"
            aria-label={editing ? 'Ubah akun pengguna' : 'Buat akun pengguna'}>
            <header>
              <h3>{editing ? 'Ubah Akun Pengguna' : 'Buat Akun Pengguna'}</h3>
              <button type="button" className="btn btn-ghost"
                onClick={() => { setCreating(false); setEditing(null); }}>Tutup</button>
            </header>
            <form className="dialog-form" onSubmit={(event) => void submit(event)}>
              <label className="field">
                <span>Nama pengguna</span>
                <input required minLength={3} maxLength={64} disabled={Boolean(editing)}
                  pattern="[A-Za-z0-9._-]+" value={form.username}
                  onChange={(event) => setForm({ ...form, username: event.target.value })} />
                <small>Huruf, angka, titik, garis bawah, atau strip.</small>
              </label>
              <label className="field">
                <span>Nama tampilan</span>
                <input required value={form.displayName}
                  onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
              </label>
              <label className="field">
                <span>Peran</span>
                <select value={form.role} onChange={(event) => setForm({
                  ...form, role: event.target.value, teacherId: '', studentId: '', guardianId: '',
                })}>
                  {roleOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Unit</span>
                <select value={form.unitId}
                  disabled={['system_admin', 'guardian'].includes(form.role) || Boolean(user.unitId)}
                  onChange={(event) => setForm({ ...form, unitId: event.target.value })}>
                  <option value="">Tingkat lembaga / mengikuti data terhubung</option>
                  {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </select>
              </label>
              {linkOptions.length > 0 && (
                <label className="field wide">
                  <span>Data {form.role === 'teacher' ? 'guru' : form.role === 'student' ? 'siswa' : 'orang tua'} terhubung</span>
                  <select value={linkValue} onChange={(event) => setForm({
                    ...form,
                    teacherId: form.role === 'teacher' ? event.target.value : '',
                    studentId: form.role === 'student' ? event.target.value : '',
                    guardianId: form.role === 'guardian' ? event.target.value : '',
                  })}>
                    <option value="">Belum ditautkan</option>
                    {linkOptions.map((row) => <option key={row.id} value={row.id}>{row.fullName}</option>)}
                  </select>
                </label>
              )}
              <label className="field wide">
                <span>Email (opsional)</span>
                <input type="email" value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })} />
              </label>
              {editing && (
                <label className="check-label wide">
                  <input type="checkbox" checked={form.isActive}
                    onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />
                  Akun aktif
                </label>
              )}
              {!editing && <p className="panel-note wide">Kata sandi sementara dibuat otomatis dan hanya tampil sekali setelah akun dibuat.</p>}
              <footer className="wide">
                <button type="button" className="btn btn-ghost"
                  onClick={() => { setCreating(false); setEditing(null); }}>Batal</button>
                <button type="submit" className="btn btn-primary" disabled={busy !== ''}>
                  {busy === 'save' ? 'Menyimpan…' : editing ? 'Simpan Akun' : 'Buat Akun'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
