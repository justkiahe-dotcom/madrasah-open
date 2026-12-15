import { useCallback, useEffect, useState } from 'react';
import {
  apiFetch,
  apiJson,
  downloadFile,
  uploadWithProgress,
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

  if (!status) {
    return (
      <section className="panel">
        {error ? <p className="alert alert-error">{error}</p> : <p>Memuat status sistem…</p>}
      </section>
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
