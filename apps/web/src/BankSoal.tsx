import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiFetch,
  apiJson,
  apiRawFile,
  downloadFile,
  uploadWithProgress,
  type Unit,
  type User,
} from './api';
import {
  Dialog,
  PageHead,
  UnitFilter,
  UploadProgress,
  WRITER_ROLES,
  errText,
  fetchAll,
  fmtBytes,
  s,
  useSelectors,
  type Row,
} from './Pembelajaran';

export const QUESTION_TYPES: Array<{ value: string; label: string }> = [
  { value: 'multiple_choice', label: 'Pilihan Ganda' },
  { value: 'multiple_response', label: 'PG Kompleks' },
  { value: 'true_false', label: 'Benar–Salah' },
  { value: 'matching', label: 'Menjodohkan' },
  { value: 'short_answer', label: 'Isian Singkat' },
  { value: 'essay', label: 'Essay' },
];

export function typeLabel(type: string): string {
  return QUESTION_TYPES.find((item) => item.value === type)?.label ?? type;
}

const DIFFICULTIES = [
  { value: 'mudah', label: 'Mudah' },
  { value: 'sedang', label: 'Sedang' },
  { value: 'sulit', label: 'Sulit' },
];

/**
 * Render teks soal: Arab RTL lewat dir="auto"; LaTeX sederhana $...$ dan
 * $$...$$ ditampilkan rapi (superscript/subscript/pecahan sederhana) tanpa
 * library berat. Rumus kompleks tampil apa adanya di dalam kotak rumus.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo(() => splitMath(text ?? ''), [text]);
  return (
    <span className={className} dir="auto">
      {parts.map((part, index) =>
        part.math ? (
          <span key={index} className="math-inline" dir="ltr">
            {renderSimpleMath(part.text)}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}

function splitMath(text: string): Array<{ text: string; math: boolean }> {
  const parts: Array<{ text: string; math: boolean }> = [];
  const pattern = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index), math: false });
    parts.push({ text: match[1] ?? match[2] ?? '', math: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), math: false });
  return parts.length > 0 ? parts : [{ text, math: false }];
}

function renderSimpleMath(source: string): React.ReactNode {
  // Ubah perintah umum menjadi simbol; sisanya tampil apa adanya.
  let text = source
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\leq/g, '≤')
    .replace(/\\geq/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\pi/g, 'π')
    .replace(/\\infty/g, '∞')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\\cdot/g, '·')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\theta/g, 'θ')
    .replace(/\\degree/g, '°')
    .replace(/\^\{?o\}?/g, '°');
  const nodes: React.ReactNode[] = [];
  const pattern = /([_^])\{([^}]+)\}|([_^])([A-Za-z0-9+-])/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const kind = match[1] ?? match[3];
    const content = match[2] ?? match[4];
    nodes.push(
      kind === '^' ? <sup key={key++}>{content}</sup> : <sub key={key++}>{content}</sub>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  text = '';
  return nodes;
}

export interface QuestionLike {
  id: string;
  type: string;
  stem: string;
  options: unknown;
  points?: number;
  image?: Row | null;
}

/** Pratinjau soal persis tampilan siswa (tanpa kunci). */
export function QuestionPreview({ question }: { question: QuestionLike }) {
  const options = question.options;
  return (
    <div className="question-preview">
      <div className="question-stem" dir="auto">
        <RichText text={question.stem} />
      </div>
      {question.image && Boolean(question.image.downloadUrl) && (
        <img
          className="question-image"
          src={s(question.image.downloadUrl)}
          alt="Gambar soal"
          loading="lazy"
        />
      )}
      {(question.type === 'multiple_choice' || question.type === 'multiple_response') &&
        Array.isArray(options) && (
          <ol className="option-list">
            {(options as Row[]).map((option, index) => (
              <li key={s(option.id) || index}>
                <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                <span className="option-body">
                  <RichText text={s(option.text)} />
                  {Boolean((option.image as Row | null)?.downloadUrl) && (
                    <img
                      className="option-image"
                      src={s((option.image as Row).downloadUrl)}
                      alt={`Gambar pilihan ${String.fromCharCode(65 + index)}`}
                      loading="lazy"
                    />
                  )}
                  {!option.image && Boolean(option.imageFileId) && (
                    <img
                      className="option-image"
                      src={`/api/files/${s(option.imageFileId)}`}
                      alt={`Gambar pilihan ${String.fromCharCode(65 + index)}`}
                      loading="lazy"
                    />
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      {question.type === 'true_false' && (
        <ol className="option-list">
          <li><span className="option-letter">A</span>Benar</li>
          <li><span className="option-letter">B</span>Salah</li>
        </ol>
      )}
      {question.type === 'matching' &&
        Boolean(options) &&
        typeof options === 'object' &&
        !Array.isArray(options) && (
          <div className="matching-preview">
            <ol className="option-list">
              {(((options as Row).left as Row[]) ?? []).map((item, index) => (
                <li key={s(item.id) || index}>
                  <span className="option-letter">{index + 1}</span>
                  <span className="option-body">
                    <RichText text={s(item.text)} />
                    {Boolean(item.imageFileId) && (
                      <img
                        className="option-image"
                        src={`/api/files/${s(item.imageFileId)}`}
                        alt={`Gambar kiri ${index + 1}`}
                        loading="lazy"
                      />
                    )}
                  </span>
                </li>
              ))}
            </ol>
            <ol className="option-list">
              {(((options as Row).right as Row[]) ?? []).map((item, index) => (
                <li key={s(item.id) || index}>
                  <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                  <span className="option-body">
                    <RichText text={s(item.text)} />
                    {Boolean(item.imageFileId) && (
                      <img
                        className="option-image"
                        src={`/api/files/${s(item.imageFileId)}`}
                        alt={`Gambar kanan ${String.fromCharCode(65 + index)}`}
                        loading="lazy"
                      />
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      {question.type === 'short_answer' && (
        <p className="answer-placeholder">Siswa mengisi jawaban singkat…</p>
      )}
      {question.type === 'essay' && (
        <p className="answer-placeholder">Siswa menulis jawaban essay (dinilai guru)…</p>
      )}
    </div>
  );
}

function correctSummary(question: Row): string {
  const answer = question.correctAnswer as Row | null;
  if (!answer) return question.type === 'essay' ? 'Dinilai guru' : '—';
  if (question.type === 'multiple_choice') {
    const options = (question.options as Row[]) ?? [];
    const found = options.find((option) => s(option.id) === s(answer.optionId));
    return found ? `Kunci: ${s(found.text)}` : 'Kunci: —';
  }
  if (question.type === 'multiple_response') {
    const options = (question.options as Row[]) ?? [];
    const ids = (answer.optionIds as string[]) ?? [];
    return `Kunci: ${options.filter((o) => ids.includes(s(o.id))).map((o) => s(o.text)).join(', ') || '—'}`;
  }
  if (question.type === 'true_false') return `Kunci: ${answer.value ? 'Benar' : 'Salah'}`;
  if (question.type === 'matching') {
    const options = question.options as Row;
    const pairs = (answer.pairs as Record<string, string>) ?? {};
    const left = (options?.left as Row[]) ?? [];
    const right = (options?.right as Row[]) ?? [];
    return (
      'Kunci: ' +
      left
        .map((item) => {
          const match = right.find((r) => s(r.id) === pairs[s(item.id)]);
          return `${s(item.text)} → ${match ? s(match.text) : '?'}`;
        })
        .join(' · ')
    );
  }
  if (question.type === 'short_answer') {
    return `Jawaban diterima: ${((answer.answers as string[]) ?? []).join(' / ')}`;
  }
  return '—';
}

/* ================= Halaman bank soal ================= */

export function BankSoalPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const canWrite = WRITER_ROLES.includes(user.role);
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const { subjects } = useSelectors(user, unitId);
  const [banks, setBanks] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [level, setLevel] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [openBank, setOpenBank] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (unitId) params.set('unitId', unitId);
      if (search.trim()) params.set('search', search.trim());
      if (subjectId) params.set('subjectId', subjectId);
      if (level) params.set('level', level);
      setBanks(await fetchAll(`/api/question-banks?${params}`));
    } catch (err) {
      setError(errText(err, 'Gagal memuat bank soal.'));
    } finally {
      setLoading(false);
    }
  }, [unitId, search, subjectId, level]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function remove(bank: Row) {
    if (!window.confirm(`Hapus bank "${s(bank.name)}" beserta soalnya?`)) return;
    try {
      await apiFetch(`/api/question-banks/${s(bank.id)}`, { method: 'DELETE' });
      setNotice('Bank soal dihapus.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus bank soal.'));
    }
  }

  if (openBank) {
    return (
      <BankDetail
        user={user}
        bank={openBank}
        banks={banks}
        onBack={() => {
          setOpenBank(null);
          void load();
        }}
      />
    );
  }

  return (
    <div className="master">
      <PageHead
        title="Bank Soal"
        description="Kumpulan soal per mapel dan jenjang — pilihan ganda, PG kompleks, benar–salah, menjodohkan, isian, essay. Teks Arab dan rumus dasar didukung."
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Buat Bank Soal
            </button>
          ) : undefined
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari bank soal</span>
          <input
            type="search"
            placeholder="Cari nama bank…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <UnitFilter units={units} unitId={unitId} onChange={setUnitId} />
        <label className="select-field">
          <span className="sr-only">Mata pelajaran</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Mata pelajaran">
            <option value="">Semua mapel</option>
            {subjects.map((subject) => (
              <option key={s(subject.id)} value={s(subject.id)}>{s(subject.name)}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Jenjang</span>
          <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Jenjang">
            <option value="">Semua jenjang</option>
            <option value="MI">MI</option>
            <option value="MTs">MTs</option>
            <option value="MA">MA</option>
          </select>
        </label>
        <span className="master-total">{banks.length} bank</span>
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat bank soal…</p>
      ) : banks.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada bank soal</h3>
          <p>
            {canWrite
              ? 'Buat bank pertama, lalu isi soal satu per satu atau impor dari Excel/CSV.'
              : 'Belum ada bank soal bersama di unit ini.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Bank Soal
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="card-grid">
          {banks.map((bank) => (
            <article key={s(bank.id)} className="learn-card">
              <div className="learn-card-top">
                <span className="kind-badge">{s(bank.level)}</span>
                <span className="status-badge st-neutral">
                  {bank.visibility === 'unit' ? 'Bersama unit' : 'Pribadi'}
                </span>
                <span className="learn-card-subject ellipsis">{s(bank.subjectName)}</span>
              </div>
              <h3 className="ellipsis-2" dir="auto">{s(bank.name)}</h3>
              {Boolean(bank.description) && <p className="ellipsis-2">{s(bank.description)}</p>}
              <p className="learn-meta">
                {s(bank.questionCount)} soal
                {bank.ownerTeacherName ? ` · ${s(bank.ownerTeacherName)}` : ''}
                {bank.unitName ? ` · ${s(bank.unitName)}` : ''}
              </p>
              <div className="learn-actions">
                <button type="button" className="btn btn-primary btn-small" onClick={() => setOpenBank(bank)}>
                  Buka Soal
                </button>
                {canWrite && (
                  <>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(bank)}>
                      Ubah
                    </button>
                    <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(bank)}>
                      Hapus
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <BankDialog
          units={units}
          subjects={subjects}
          initial={editing}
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
    </div>
  );
}

function BankDialog({
  units,
  subjects,
  initial,
  onClose,
  onSaved,
}: {
  units: Unit[];
  subjects: Row[];
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(s(initial?.name));
  const [description, setDescription] = useState(s(initial?.description));
  const [subjectId, setSubjectId] = useState(s(initial?.subjectId) || s(subjects[0]?.id));
  const [level, setLevel] = useState(s(initial?.level) || units[0]?.level || 'MTs');
  const [visibility, setVisibility] = useState(s(initial?.visibility) || 'private');
  const [unitId, setUnitId] = useState(
    s(initial?.unitId) || units.find((unit) => unit.level === level)?.id || units[0]?.id || '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload = {
      name,
      description: description || null,
      subjectId,
      level,
      visibility,
      unitId: visibility === 'unit' ? unitId : null,
    };
    try {
      if (initial) await apiJson(`/api/question-banks/${s(initial.id)}`, 'PUT', payload);
      else await apiJson('/api/question-banks', 'POST', payload);
      onSaved(initial ? 'Bank soal diperbarui.' : 'Bank soal dibuat.');
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan bank soal.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Bank Soal' : 'Buat Bank Soal'} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Nama bank
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Fikih Kelas 8 — Bab Thaharah" dir="auto" />
        </label>
        <label className="wide">
          Keterangan (opsional)
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          Mata pelajaran
          <select required value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="">— pilih mapel —</option>
            {subjects.map((subject) => (
              <option key={s(subject.id)} value={s(subject.id)}>{s(subject.name)}</option>
            ))}
          </select>
        </label>
        <label>
          Jenjang
          <select value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="MI">MI</option>
            <option value="MTs">MTs</option>
            <option value="MA">MA</option>
          </select>
        </label>
        <label>
          Visibilitas
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            <option value="private">Pribadi — hanya saya</option>
            <option value="unit">Bersama — guru seunit bisa memakai</option>
          </select>
        </label>
        {visibility === 'unit' && (
          <label>
            Unit
            <select required value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">— pilih unit —</option>
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>{unit.level} — {unit.name}</option>
              ))}
            </select>
          </label>
        )}
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Bank'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function BankDetail({
  user,
  bank,
  banks,
  onBack,
}: {
  user: User;
  bank: Row;
  banks: Row[];
  onBack: () => void;
}) {
  const canWrite = WRITER_ROLES.includes(user.role);
  const [questions, setQuestions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (type) params.set('type', type);
      if (difficulty) params.set('difficulty', difficulty);
      setQuestions(await fetchAll(`/api/question-banks/${s(bank.id)}/questions?${params}`));
    } catch (err) {
      setError(errText(err, 'Gagal memuat soal.'));
    } finally {
      setLoading(false);
    }
  }, [bank.id, search, type, difficulty]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function remove(question: Row) {
    if (!window.confirm('Hapus soal ini dari bank?')) return;
    try {
      await apiFetch(`/api/questions/${s(question.id)}`, { method: 'DELETE' });
      setNotice('Soal dihapus.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus soal.'));
    }
  }

  async function duplicate(question: Row) {
    try {
      await apiJson(`/api/questions/${s(question.id)}/duplicate`, 'POST', {});
      setNotice('Soal diduplikat — salinannya bebas diubah.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menduplikat soal.'));
    }
  }

  return (
    <div className="master">
      <PageHead
        title={s(bank.name)}
        description={`${s(bank.subjectName)} · ${s(bank.level)} · ${bank.visibility === 'unit' ? 'bersama unit' : 'pribadi'}${bank.ownerTeacherName ? ` · ${s(bank.ownerTeacherName)}` : ''}`}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={onBack}>
              ← Semua Bank
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                void downloadFile(`/api/question-banks/${s(bank.id)}/export?format=xlsx`).catch(
                  (err) => setError(errText(err, 'Gagal mengekspor.')),
                )
              }
            >
              Ekspor Excel
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                void downloadFile(`/api/question-banks/${s(bank.id)}/export?format=csv`).catch(
                  (err) => setError(errText(err, 'Gagal mengekspor.')),
                )
              }
            >
              Ekspor CSV
            </button>
            {canWrite && (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setImporting(true)}>
                  Impor Soal
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                  + Tambah Soal
                </button>
              </>
            )}
          </>
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari soal</span>
          <input
            type="search"
            placeholder="Cari bunyi soal…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="select-field">
          <span className="sr-only">Tipe soal</span>
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Tipe soal">
            <option value="">Semua tipe</option>
            {QUESTION_TYPES.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className="select-field">
          <span className="sr-only">Kesulitan</span>
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} aria-label="Kesulitan">
            <option value="">Semua kesulitan</option>
            {DIFFICULTIES.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <span className="master-total">{questions.length} soal</span>
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat soal…</p>
      ) : questions.length === 0 ? (
        <section className="empty-state">
          <h3>Bank ini belum punya soal</h3>
          <p>
            {canWrite
              ? 'Tambah soal satu per satu, atau impor massal dari Word/Excel/CSV memakai template.'
              : 'Belum ada soal di bank ini.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Tambah Soal
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setImporting(true)}>
                Impor dari Word/Excel
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="question-list">
          {questions.map((question, index) => (
            <article key={s(question.id)} className="question-card">
              <div className="question-card-head">
                <span className="question-number">{index + 1}</span>
                <span className="kind-badge">{typeLabel(s(question.type))}</span>
                <span className="status-badge st-neutral">
                  {DIFFICULTIES.find((d) => d.value === question.difficulty)?.label ?? s(question.difficulty)}
                </span>
                <span className="status-badge st-neutral">{s(question.points)} poin</span>
                {Boolean(question.topic) && (
                  <span className="status-badge st-neutral">Topik: {s(question.topic)}</span>
                )}
                {question.usedInExam === true && (
                  <span className="status-badge st-locked" title="Sudah dipakai ujian — duplikat untuk mengubah">
                    🔒 Terpakai ujian
                  </span>
                )}
              </div>
              <QuestionPreview
                question={{
                  id: s(question.id),
                  type: s(question.type),
                  stem: s(question.stem),
                  options: question.options,
                  image: question.image as Row | null,
                }}
              />
              <p className="answer-key" dir="auto">{correctSummary(question)}</p>
              {Boolean(question.explanation) && (
                <p className="explanation" dir="auto">
                  Pembahasan: <RichText text={s(question.explanation)} />
                </p>
              )}
              {canWrite && (
                <div className="learn-actions">
                  {question.usedInExam === true ? (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => void duplicate(question)}>
                      Duplikat untuk Mengubah
                    </button>
                  ) : (
                    <>
                      <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(question)}>
                        Ubah
                      </button>
                      <button type="button" className="btn btn-ghost btn-small" onClick={() => void duplicate(question)}>
                        Duplikat
                      </button>
                      <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(question)}>
                        Hapus
                      </button>
                    </>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <QuestionDialog
          bank={bank}
          initial={editing}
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
      {importing && (
        <ImportQuestionsDialog
          bank={bank}
          onClose={() => setImporting(false)}
          onImported={async (message) => {
            setImporting(false);
            setNotice(message);
            await load();
          }}
        />
      )}
      <span className="sr-only">{banks.length} bank tersedia</span>
    </div>
  );
}

interface OptionDraft {
  id: string;
  text: string;
  imageFileId?: string | null;
}

let optionSeq = 0;
function newOption(text = ''): OptionDraft {
  optionSeq += 1;
  return { id: `o${Date.now()}-${optionSeq}`, text };
}

function QuestionDialog({
  bank,
  initial,
  onClose,
  onSaved,
}: {
  bank: Row;
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const initialOptions = useMemo<OptionDraft[]>(() => {
    if (Array.isArray(initial?.options)) {
      return (initial.options as Row[]).map((option) => ({
        id: s(option.id) || newOption().id,
        text: s(option.text),
        imageFileId: s(option.imageFileId) || null,
      }));
    }
    return [newOption(), newOption(), newOption(), newOption()];
  }, [initial]);
  const initialMatching = useMemo(() => {
    const options = initial?.options as Row | undefined;
    const left = Array.isArray(options?.left) ? (options.left as Row[]) : [];
    const right = Array.isArray(options?.right) ? (options.right as Row[]) : [];
    const pairs = ((initial?.correctAnswer as Row | null)?.pairs as Record<string, string>) ?? {};
    if (left.length >= 2) {
      return left.map((item) => {
        const match = right.find((r) => s(r.id) === pairs[s(item.id)]);
        return { left: s(item.text), right: match ? s(match.text) : '' };
      });
    }
    return [
      { left: '', right: '' },
      { left: '', right: '' },
      { left: '', right: '' },
      { left: '', right: '' },
    ];
  }, [initial]);

  const [type, setType] = useState(s(initial?.type) || 'multiple_choice');
  const [stem, setStem] = useState(s(initial?.stem));
  const [explanation, setExplanation] = useState(s(initial?.explanation));
  const [difficulty, setDifficulty] = useState(s(initial?.difficulty) || 'sedang');
  const [points, setPoints] = useState(s(initial?.points) || '1');
  const [topic, setTopic] = useState(s(initial?.topic));
  const [options, setOptions] = useState<OptionDraft[]>(initialOptions);
  const [correctIds, setCorrectIds] = useState<string[]>(() => {
    const answer = initial?.correctAnswer as Row | null;
    if (!answer) return [];
    if (answer.optionId) return [s(answer.optionId)];
    if (Array.isArray(answer.optionIds)) return answer.optionIds.map(String);
    return [];
  });
  const [trueFalse, setTrueFalse] = useState<boolean>(
    ((initial?.correctAnswer as Row | null)?.value as boolean) ?? true,
  );
  const [pairs, setPairs] = useState<Array<{ left: string; right: string }>>(initialMatching);
  const [answersText, setAnswersText] = useState(
    (((initial?.correctAnswer as Row | null)?.answers as string[]) ?? []).join('\n'),
  );
  const [image, setImage] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const previewQuestion: QuestionLike = useMemo(() => {
    let previewOptions: unknown = [];
    if (type === 'multiple_choice' || type === 'multiple_response') {
      previewOptions = options;
    } else if (type === 'matching') {
      previewOptions = {
        left: pairs.map((pair, index) => ({ id: `L${index}`, text: pair.left })),
        right: pairs.map((pair, index) => ({ id: `R${index}`, text: pair.right })),
      };
    }
    return {
      id: 'pratinjau',
      type,
      stem: stem || 'Bunyi soal tampil di sini…',
      options: previewOptions,
      image: (initial?.image as Row | null) ?? null,
    };
  }, [type, stem, options, pairs, initial]);

  function buildPayload(): Record<string, unknown> | string {
    const base: Record<string, unknown> = {
      type,
      stem,
      explanation: explanation || null,
      difficulty,
      points: Number(points),
      topic: topic || null,
    };
    if (type === 'multiple_choice' || type === 'multiple_response') {
      const filled = options.filter((option) => option.text.trim() || option.imageFileId);
      if (filled.length < 2) return 'Isi minimal dua pilihan jawaban.';
      const validCorrect = correctIds.filter((id) => filled.some((option) => option.id === id));
      if (type === 'multiple_choice' && validCorrect.length !== 1) {
        return 'Tandai tepat satu pilihan sebagai kunci jawaban.';
      }
      if (type === 'multiple_response' && validCorrect.length === 0) {
        return 'Tandai minimal satu pilihan benar.';
      }
      base.options = filled;
      base.correctAnswer =
        type === 'multiple_choice'
          ? { optionId: validCorrect[0] }
          : { optionIds: validCorrect };
    } else if (type === 'true_false') {
      base.options = [
        { id: 'true', text: 'Benar' },
        { id: 'false', text: 'Salah' },
      ];
      base.correctAnswer = { value: trueFalse };
    } else if (type === 'matching') {
      const filled = pairs.filter((pair) => pair.left.trim() && pair.right.trim());
      if (filled.length < 2) return 'Isi minimal dua pasangan menjodohkan.';
      const left = filled.map((pair, index) => ({ id: `L${index + 1}`, text: pair.left.trim() }));
      const right = filled.map((pair, index) => ({ id: `R${index + 1}`, text: pair.right.trim() }));
      base.options = { left, right };
      base.correctAnswer = {
        pairs: Object.fromEntries(left.map((item, index) => [item.id, right[index].id])),
      };
    } else if (type === 'short_answer') {
      const answers = answersText.split('\n').map((item) => item.trim()).filter(Boolean);
      if (answers.length === 0) return 'Isi minimal satu jawaban yang diterima.';
      base.options = [];
      base.correctAnswer = { answers };
    } else {
      base.options = [];
      base.correctAnswer = null;
    }
    return base;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const payload = buildPayload();
    if (typeof payload === 'string') {
      setError(payload);
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (image) {
        const form = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          if (value === null || value === undefined) continue;
          form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
        }
        form.append('file', image);
        setProgress(0);
        await uploadWithProgress(
          initial
            ? `/api/questions/${s(initial.id)}`
            : `/api/question-banks/${s(bank.id)}/questions`,
          initial ? 'PUT' : 'POST',
          form,
          setProgress,
        );
      } else if (initial) {
        await apiJson(`/api/questions/${s(initial.id)}`, 'PUT', payload);
      } else {
        await apiJson(`/api/question-banks/${s(bank.id)}/questions`, 'POST', payload);
      }
      onSaved(initial ? 'Soal diperbarui.' : 'Soal ditambahkan ke bank.');
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan soal.'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Soal' : 'Tambah Soal'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          Tipe soal
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {QUESTION_TYPES.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <label>
          Kesulitan
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            {DIFFICULTIES.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className="wide">
          Bunyi soal (boleh teks Arab; rumus tulis $…$, mis. $x^2+3x$)
          <textarea required rows={4} value={stem} onChange={(e) => setStem(e.target.value)} dir="auto" />
        </label>

        {(type === 'multiple_choice' || type === 'multiple_response') && (
          <fieldset className="check-group wide">
            <legend>
              Pilihan jawaban — tandai {type === 'multiple_choice' ? 'satu kunci' : 'semua yang benar'}
            </legend>
            <div className="option-editor">
              {options.map((option, index) => (
                <div key={option.id} className="option-row">
                  <label className="check-label option-check">
                    <input
                      type={type === 'multiple_choice' ? 'radio' : 'checkbox'}
                      name="kunci"
                      checked={correctIds.includes(option.id)}
                      onChange={() =>
                        setCorrectIds(
                          type === 'multiple_choice'
                            ? [option.id]
                            : correctIds.includes(option.id)
                              ? correctIds.filter((id) => id !== option.id)
                              : [...correctIds, option.id],
                        )
                      }
                    />
                    <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                  </label>
                  <input
                    value={option.text}
                    placeholder={`Pilihan ${String.fromCharCode(65 + index)}`}
                    dir="auto"
                    onChange={(e) =>
                      setOptions((prev) =>
                        prev.map((item) => (item.id === option.id ? { ...item, text: e.target.value } : item)),
                      )
                    }
                  />
                  {Boolean(option.imageFileId) && (
                    <img
                      className="option-image option-image-small"
                      src={`/api/files/${option.imageFileId}`}
                      alt={`Gambar pilihan ${String.fromCharCode(65 + index)}`}
                      loading="lazy"
                    />
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Hapus pilihan"
                    disabled={options.length <= 2}
                    onClick={() => setOptions((prev) => prev.filter((item) => item.id !== option.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setOptions((prev) => [...prev, newOption()])}
              >
                + Tambah Pilihan
              </button>
            </div>
          </fieldset>
        )}

        {type === 'true_false' && (
          <fieldset className="check-group wide">
            <legend>Kunci jawaban</legend>
            <label className="check-label">
              <input type="radio" name="benar-salah" checked={trueFalse} onChange={() => setTrueFalse(true)} />
              Benar
            </label>
            <label className="check-label">
              <input type="radio" name="benar-salah" checked={!trueFalse} onChange={() => setTrueFalse(false)} />
              Salah
            </label>
          </fieldset>
        )}

        {type === 'matching' && (
          <fieldset className="check-group wide">
            <legend>Pasangan yang benar (kolom kanan diacak untuk siswa)</legend>
            <div className="option-editor">
              {pairs.map((pair, index) => (
                <div key={index} className="option-row matching-row">
                  <input
                    value={pair.left}
                    placeholder={`Kiri ${index + 1}`}
                    dir="auto"
                    onChange={(e) =>
                      setPairs((prev) => prev.map((item, i) => (i === index ? { ...item, left: e.target.value } : item)))
                    }
                  />
                  <span aria-hidden="true">→</span>
                  <input
                    value={pair.right}
                    placeholder={`Pasangannya`}
                    dir="auto"
                    onChange={(e) =>
                      setPairs((prev) => prev.map((item, i) => (i === index ? { ...item, right: e.target.value } : item)))
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Hapus pasangan"
                    disabled={pairs.length <= 2}
                    onClick={() => setPairs((prev) => prev.filter((_, i) => i !== index))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setPairs((prev) => [...prev, { left: '', right: '' }])}
              >
                + Tambah Pasangan
              </button>
            </div>
          </fieldset>
        )}

        {type === 'short_answer' && (
          <label className="wide">
            Jawaban yang diterima (satu per baris — huruf besar/kecil dan tanda baca diabaikan)
            <textarea
              rows={3}
              value={answersText}
              onChange={(e) => setAnswersText(e.target.value)}
              placeholder={'lima\n5'}
              dir="auto"
            />
          </label>
        )}
        {type === 'essay' && (
          <p className="alert alert-warn wide" role="note">
            Essay dinilai manual oleh guru setelah ujian; tidak ada kunci otomatis.
          </p>
        )}

        <label>
          Topik/materi (opsional)
          <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="mis. Rukun Islam" />
        </label>
        <label>
          Poin
          <input required type="number" min={0} step="any" value={points} onChange={(e) => setPoints(e.target.value)} />
        </label>
        <label className="file-field">
          Gambar soal (opsional)
          <input type="file" accept="image/*" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
          {image && <small>{image.name} · {fmtBytes(image.size)}</small>}
          {!image && Boolean((initial?.image as Row | null)?.originalName) && (
            <small>Gambar sekarang: {s((initial?.image as Row).originalName)}</small>
          )}
        </label>
        <label className="wide">
          Pembahasan (opsional, tampil setelah hasil dibuka)
          <textarea rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} dir="auto" />
        </label>

        <div className="wide preview-box">
          <p className="preview-label">Pratinjau tampilan siswa</p>
          <QuestionPreview question={previewQuestion} />
        </div>
        <div className="wide"><UploadProgress percent={progress} /></div>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan Soal'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function ImportQuestionsDialog({
  bank,
  onClose,
  onImported,
}: {
  bank: Row;
  onClose: () => void;
  onImported: (message: string) => void;
}) {
  const [mode, setMode] = useState<'word' | 'excel'>('word');
  return (
    <Dialog title={`Impor Soal — ${s(bank.name)}`} onClose={onClose} wide>
      <div className="import-body">
        <div className="segmented" role="tablist" aria-label="Sumber impor">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'word'}
            className={mode === 'word' ? 'aktif' : ''}
            onClick={() => setMode('word')}
          >
            Dari Word (.docx)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'excel'}
            className={mode === 'excel' ? 'aktif' : ''}
            onClick={() => setMode('excel')}
          >
            Dari Excel/CSV
          </button>
        </div>
        {mode === 'word' ? (
          <ImportWordSection bank={bank} onClose={onClose} onImported={onImported} />
        ) : (
          <ImportExcelSection bank={bank} onClose={onClose} onImported={onImported} />
        )}
      </div>
    </Dialog>
  );
}

interface WordRowState {
  number: number;
  status: string;
  errors: string[];
  warnings: string[];
  duplicate: boolean;
  include: boolean;
  question: Row;
}

function ImportWordSection({
  bank,
  onClose,
  onImported,
}: {
  bank: Row;
  onClose: () => void;
  onImported: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<WordRowState[] | null>(null);
  const [summary, setSummary] = useState<Row | null>(null);
  const [defaultTopic, setDefaultTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const rowsRef = useRef<WordRowState[] | null>(null);
  rowsRef.current = rows;
  // Dialog ditutup lewat tombol X: gambar pratinjau yang belum terhubung
  // soal dibersihkan (yang sudah tersimpan ditolak server, dibiarkan).
  useEffect(
    () => () => {
      void cleanupImages(rowsRef.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function previewImageIds(list: WordRowState[]): string[] {
    const ids = new Set<string>();
    const collect = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        const record = value as Row;
        if (record.imageFileId) ids.add(s(record.imageFileId));
        Object.values(record).forEach(collect);
      }
    };
    list.forEach((row) => collect(row.question));
    return [...ids];
  }

  async function cleanupImages(list: WordRowState[] | null, keep: WordRowState[] = []) {
    if (!list) return;
    const keepIds = new Set(previewImageIds(keep));
    for (const id of previewImageIds(list)) {
      if (keepIds.has(id)) continue;
      // Gambar pratinjau yang tidak jadi dipakai dihapus; yang sudah
      // terhubung soal akan ditolak server (409) dan dibiarkan.
      await apiFetch(`/api/files/${id}`, { method: 'DELETE' }).catch(() => undefined);
    }
  }

  async function doPreview() {
    if (!file) return;
    setBusy(true);
    setError('');
    setResult('');
    try {
      const data = await apiRawFile<Row>(
        `/api/question-banks/${s(bank.id)}/import-word/preview?filename=${encodeURIComponent(file.name)}`,
        file,
      );
      const previewRows = ((data.rows as Row[]) ?? []).map((row) => ({
        number: Number(row.number),
        status: s(row.status),
        errors: (row.errors as string[]) ?? [],
        warnings: (row.warnings as string[]) ?? [],
        duplicate: row.duplicate === true,
        include: row.status !== 'gagal' && row.duplicate !== true,
        question: (row.question as Row) ?? {},
      }));
      setRows(previewRows);
      setSummary((data.summary as Row) ?? null);
    } catch (err) {
      setError(errText(err, 'Gagal membaca berkas Word.'));
    } finally {
      setBusy(false);
    }
  }

  function updateRow(index: number, patch: Partial<WordRowState>) {
    setRows((prev) =>
      prev ? prev.map((row, i) => (i === index ? { ...row, ...patch } : row)) : prev,
    );
  }

  function updateQuestion(index: number, patch: Row) {
    setRows((prev) =>
      prev
        ? prev.map((row, i) =>
            i === index ? { ...row, question: { ...row.question, ...patch } } : row,
          )
        : prev,
    );
  }

  async function doConfirm() {
    if (!rows) return;
    setBusy(true);
    setError('');
    try {
      const data = await apiJson<Row>(
        `/api/question-banks/${s(bank.id)}/import-word/confirm`,
        'POST',
        {
          filename: file?.name ?? '',
          topic: defaultTopic || null,
          rows: rows.map((row) => ({
            number: row.number,
            include: row.include,
            question: row.question,
          })),
        },
      );
      const kept = rows.filter((row) => row.include);
      await cleanupImages(rows, kept);
      const failures = ((data.results as Row[]) ?? []).filter(
        (item) => item.status === 'gagal',
      );
      onImported(
        `Impor Word selesai: ${s(data.imported)} soal masuk ke ${s(bank.name)} (${s(bank.subjectName)} · ${s(bank.level)}), ${s(data.skipped)} dilewati.` +
          (failures.length > 0
            ? ` Gagal: ${failures.map((f) => `nomor ${s(f.number)} (${s(f.error)})`).join('; ')}`
            : ''),
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan hasil impor Word.'));
    } finally {
      setBusy(false);
    }
  }

  const included = rows?.filter((row) => row.include).length ?? 0;

  return (
    <>
      <ol className="import-steps">
        <li>Unduh templat Word, atau pakai dokumen soal yang sudah ada.</li>
        <li>Unggah berkas .docx untuk pratinjau — soal siap, perlu dicek, dan gagal ditandai.</li>
        <li>Perbaiki kunci/tipe/teks di pratinjau, lalu simpan ke bank ini.</li>
      </ol>
      <details className="import-guide">
        <summary>Format Word yang didukung</summary>
        <ul>
          <li>Soal diawali nomor: <code>1. Bunyi soal</code> (penomoran otomatis Word juga dibaca).</li>
          <li>Pilihan <code>A.</code> sampai <code>E.</code>; kunci ditandai <code>*</code> di depan pilihan benar, pilihan ditebalkan, atau baris <code>Kunci: B</code> (PG kompleks: <code>Kunci: A,C</code>).</li>
          <li>Tipe khusus sesudah nomor: <code>[PG-KOMPLEKS]</code>, <code>[BENAR-SALAH]</code> + <code>Kunci: Benar</code>, <code>[PENJODOHAN]</code> dengan baris <code>kiri = kanan</code>, <code>[ISIAN]</code> + <code>Kunci: jawaban</code>, <code>[ESSAY]</code>.</li>
          <li>Bacaan bersama: awali <code>Bacaan untuk nomor 1-3:</code> lalu isi bacaan sebelum soal 1; bacaan ditempel ke soal-soal itu.</li>
          <li>Per soal boleh ditambah baris <code>Topik:</code>, <code>Tingkat: mudah/sedang/sulit</code>, <code>Poin:</code>, <code>Pembahasan:</code>.</li>
          <li>Gambar boleh ditempel di bunyi soal maupun di pilihan; teks Arab dan rumus Equation Word dibaca.</li>
        </ul>
      </details>
      <div className="import-actions">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() =>
            void downloadFile('/api/question-banks/import-template?format=docx').catch((err) =>
              setError(errText(err, 'Gagal mengunduh templat Word.')),
            )
          }
        >
          Templat Word (.docx)
        </button>
      </div>
      <label className="file-field">
        Pilih berkas soal Word (.docx, maks 20 MB)
        <input
          type="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(e) => {
            void cleanupImages(rows);
            setFile(e.target.files?.[0] ?? null);
            setRows(null);
            setSummary(null);
          }}
        />
        {file && <small>{file.name} · {fmtBytes(file.size)}</small>}
      </label>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {result && <p className="alert alert-ok" role="status">{result}</p>}

      {rows && (
        <div className="import-preview">
          <p>
            <strong>{s(summary?.siap ?? 0)} siap</strong>
            {' · '}{s(summary?.perluDicek ?? 0)} perlu dicek
            {' · '}{s(summary?.gagal ?? 0)} gagal
            {' · '}{s(summary?.duplikat ?? 0)} duplikat
            {' dari '}{s(summary?.total ?? rows.length)} soal.
            {' '}Tujuan: <strong>{s(bank.name)}</strong> ({s(bank.subjectName)} · {s(bank.level)}
            {bank.unitName ? ` · ${s(bank.unitName)}` : ''}).
          </p>
          <div className="word-import-defaults">
            <label>
              Topik untuk soal tanpa topik
              <input
                value={defaultTopic}
                onChange={(e) => setDefaultTopic(e.target.value)}
                placeholder="mis. Bab 3 — Puasa"
              />
            </label>
            <label>
              Tingkat kesulitan semua soal
              <select
                defaultValue=""
                onChange={(e) => {
                  const value = e.target.value;
                  if (!value) return;
                  setRows((prev) =>
                    prev
                      ? prev.map((row) => ({
                          ...row,
                          question: { ...row.question, difficulty: value },
                        }))
                      : prev,
                  );
                }}
              >
                <option value="">— sesuai berkas —</option>
                {DIFFICULTIES.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="word-rows">
            {rows.map((row, index) => (
              <WordPreviewRow
                key={row.number}
                row={row}
                onToggle={(include) => updateRow(index, { include })}
                onQuestion={(patch) => updateQuestion(index, patch)}
              />
            ))}
          </div>
        </div>
      )}

      <div className="dialog-footer">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            void cleanupImages(rows);
            onClose();
          }}
        >
          Batal
        </button>
        {!rows ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!file || busy}
            onClick={() => void doPreview()}
          >
            {busy ? 'Membaca…' : 'Pratinjau Impor Word'}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || included === 0}
            onClick={() => void doConfirm()}
          >
            {busy ? 'Menyimpan…' : `Simpan ${included} Soal ke Bank`}
          </button>
        )}
      </div>
    </>
  );
}

function WordPreviewRow({
  row,
  onToggle,
  onQuestion,
}: {
  row: WordRowState;
  onToggle: (include: boolean) => void;
  onQuestion: (patch: Row) => void;
}) {
  const question = row.question;
  const type = s(question.type);
  const options = Array.isArray(question.options) ? (question.options as Row[]) : [];
  const matching =
    question.options && typeof question.options === 'object' && !Array.isArray(question.options)
      ? (question.options as Row)
      : null;
  const correct = (question.correctAnswer as Row | null) ?? null;
  const statusLabel =
    row.status === 'siap' ? 'Siap' : row.status === 'gagal' ? 'Gagal' : 'Perlu dicek';
  const statusClass =
    row.status === 'siap'
      ? 'status-badge st-graded'
      : row.status === 'gagal'
        ? 'status-badge st-absent'
        : 'status-badge st-late';

  function setOptionText(optionIndex: number, text: string) {
    onQuestion({
      options: options.map((option, i) => (i === optionIndex ? { ...option, text } : option)),
    });
  }

  function toggleKey(optionId: string) {
    if (type === 'multiple_choice') {
      onQuestion({ correctAnswer: { optionId } });
    } else {
      const current = ((correct?.optionIds as string[]) ?? []).map(String);
      onQuestion({
        correctAnswer: {
          optionIds: current.includes(optionId)
            ? current.filter((id) => id !== optionId)
            : [...current, optionId],
        },
      });
    }
  }

  function changeType(nextType: string) {
    const patch: Row = { type: nextType };
    if (nextType === 'multiple_choice' || nextType === 'multiple_response') {
      if (!Array.isArray(question.options) || options.length < 2) {
        patch.options = ['A', 'B', 'C', 'D'].map((id) => ({ id, text: '', imageFileId: null }));
      }
      patch.correctAnswer =
        nextType === 'multiple_choice' ? { optionId: '' } : { optionIds: [] };
    } else if (nextType === 'true_false') {
      patch.options = [
        { id: 'true', text: 'Benar' },
        { id: 'false', text: 'Salah' },
      ];
      patch.correctAnswer = { value: true };
    } else if (nextType === 'matching') {
      if (!matching) {
        const left = [1, 2].map((n) => ({ id: `L${n}`, text: '', imageFileId: null }));
        const right = [1, 2].map((n) => ({ id: `R${n}`, text: '', imageFileId: null }));
        patch.options = { left, right };
        patch.correctAnswer = { pairs: { L1: 'R1', L2: 'R2' } };
      }
    } else if (nextType === 'short_answer') {
      patch.options = [];
      patch.correctAnswer = { answers: [] };
    } else {
      patch.options = [];
      patch.correctAnswer = null;
    }
    onQuestion(patch);
  }

  const pairs = (() => {
    if (!matching) return [];
    const left = (matching.left as Row[]) ?? [];
    const right = (matching.right as Row[]) ?? [];
    const pairMap = ((correct?.pairs as Record<string, string>) ?? {});
    return left.map((item) => {
      const match = right.find((r) => s(r.id) === pairMap[s(item.id)]);
      return { left: item, rightText: match ? s(match.text) : '', rightId: match ? s(match.id) : '' };
    });
  })();

  return (
    <article className={`word-row word-row-${row.status}`}>
      <header className="word-row-head">
        <label className="check-label">
          <input
            type="checkbox"
            checked={row.include}
            onChange={(e) => onToggle(e.target.checked)}
          />
          <strong>Nomor {row.number}</strong>
        </label>
        <span className="kind-badge">{typeLabel(type)}</span>
        <span className={statusClass}>{statusLabel}</span>
        {row.duplicate && <span className="status-badge st-pending">Duplikat</span>}
        <span className="word-row-stem" dir="auto">{s(question.stem).slice(0, 140)}</span>
      </header>
      {row.errors.length > 0 && (
        <p className="import-errors">{row.errors.join(' ')}</p>
      )}
      {row.warnings.length > 0 && (
        <p className="word-row-warnings">{row.warnings.join(' ')}</p>
      )}
      {row.duplicate && (
        <p className="word-row-warnings">
          Centang nomor ini bila tetap ingin menyimpan salinannya; kosongkan untuk melewati.
        </p>
      )}
      <details open={row.status !== 'siap'}>
        <summary>Periksa / perbaiki soal ini</summary>
        <div className="word-row-editor">
          <label>
            Tipe soal
            <select value={type} onChange={(e) => changeType(e.target.value)}>
              {QUESTION_TYPES.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </label>
          <label>
            Tingkat
            <select
              value={s(question.difficulty) || 'sedang'}
              onChange={(e) => onQuestion({ difficulty: e.target.value })}
            >
              {DIFFICULTIES.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </label>
          <label>
            Poin
            <input
              type="number"
              min={0}
              step="any"
              value={s(question.points) || '1'}
              onChange={(e) => onQuestion({ points: Number(e.target.value) })}
            />
          </label>
          <label>
            Topik
            <input
              value={s(question.topic)}
              onChange={(e) => onQuestion({ topic: e.target.value || null })}
              placeholder="Topik/materi"
            />
          </label>
          <label className="wide">
            Bunyi soal
            <textarea
              rows={3}
              value={s(question.stem)}
              dir="auto"
              onChange={(e) => onQuestion({ stem: e.target.value })}
            />
          </label>
          {Boolean((question.image as Row | null)?.downloadUrl) && (
            <img
              className="question-image wide"
              src={s((question.image as Row).downloadUrl)}
              alt={`Gambar soal nomor ${row.number}`}
              loading="lazy"
            />
          )}

          {(type === 'multiple_choice' || type === 'multiple_response') && (
            <fieldset className="check-group wide">
              <legend>
                Pilihan — tandai {type === 'multiple_choice' ? 'satu kunci' : 'semua yang benar'}
              </legend>
              <div className="option-editor">
                {options.map((option, optionIndex) => {
                  const checked =
                    type === 'multiple_choice'
                      ? s(correct?.optionId) === s(option.id)
                      : ((correct?.optionIds as string[]) ?? []).map(String).includes(s(option.id));
                  return (
                    <div key={s(option.id) || optionIndex} className="option-row">
                      <label className="check-label option-check">
                        <input
                          type={type === 'multiple_choice' ? 'radio' : 'checkbox'}
                          name={`kunci-word-${row.number}`}
                          checked={checked}
                          onChange={() => toggleKey(s(option.id))}
                        />
                        <span className="option-letter">{s(option.id)}</span>
                      </label>
                      <input
                        value={s(option.text)}
                        dir="auto"
                        onChange={(e) => setOptionText(optionIndex, e.target.value)}
                      />
                      {Boolean((option.image as Row | null)?.downloadUrl) && (
                        <img
                          className="option-image option-image-small"
                          src={s((option.image as Row).downloadUrl)}
                          alt={`Gambar pilihan ${s(option.id)}`}
                          loading="lazy"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </fieldset>
          )}

          {type === 'true_false' && (
            <fieldset className="check-group wide">
              <legend>Kunci jawaban</legend>
              <label className="check-label">
                <input
                  type="radio"
                  name={`tf-word-${row.number}`}
                  checked={correct?.value === true}
                  onChange={() => onQuestion({ correctAnswer: { value: true } })}
                />
                Benar
              </label>
              <label className="check-label">
                <input
                  type="radio"
                  name={`tf-word-${row.number}`}
                  checked={correct?.value === false}
                  onChange={() => onQuestion({ correctAnswer: { value: false } })}
                />
                Salah
              </label>
            </fieldset>
          )}

          {type === 'matching' && matching && (
            <fieldset className="check-group wide">
              <legend>Pasangan yang benar</legend>
              <div className="option-editor">
                {pairs.map((pair, pairIndex) => (
                  <div key={s(pair.left.id) || pairIndex} className="option-row matching-row">
                    <input
                      value={s(pair.left.text)}
                      dir="auto"
                      aria-label={`Kiri ${pairIndex + 1}`}
                      onChange={(e) => {
                        const left = ((matching.left as Row[]) ?? []).map((item, i) =>
                          i === pairIndex ? { ...item, text: e.target.value } : item,
                        );
                        onQuestion({ options: { ...matching, left } });
                      }}
                    />
                    <span aria-hidden="true">→</span>
                    <input
                      value={pair.rightText}
                      dir="auto"
                      aria-label={`Pasangan ${pairIndex + 1}`}
                      onChange={(e) => {
                        const right = ((matching.right as Row[]) ?? []).map((item) =>
                          s(item.id) === pair.rightId ? { ...item, text: e.target.value } : item,
                        );
                        onQuestion({ options: { ...matching, right } });
                      }}
                    />
                    {Boolean(pair.left.imageFileId) && (
                      <img
                        className="option-image option-image-small"
                        src={`/api/files/${s(pair.left.imageFileId)}`}
                        alt={`Gambar kiri ${pairIndex + 1}`}
                        loading="lazy"
                      />
                    )}
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          {type === 'short_answer' && (
            <label className="wide">
              Jawaban yang diterima (satu per baris)
              <textarea
                rows={2}
                value={(((correct?.answers as string[]) ?? []).join('\n'))}
                dir="auto"
                onChange={(e) =>
                  onQuestion({
                    correctAnswer: {
                      answers: e.target.value.split('\n').map((v) => v.trim()).filter(Boolean),
                    },
                  })
                }
              />
            </label>
          )}
          {type === 'essay' && (
            <p className="alert alert-warn wide" role="note">
              Essay dinilai manual oleh guru; tidak ada kunci otomatis.
            </p>
          )}
          <label className="wide">
            Pembahasan (opsional)
            <textarea
              rows={2}
              value={s(question.explanation)}
              dir="auto"
              onChange={(e) => onQuestion({ explanation: e.target.value || null })}
            />
          </label>
        </div>
      </details>
    </article>
  );
}

function ImportExcelSection({
  bank,
  onClose,
  onImported,
}: {
  bank: Row;
  onClose: () => void;
  onImported: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function importPath(action: 'preview' | 'confirm', target: File): string {
    const format = target.name.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
    return `/api/question-banks/${s(bank.id)}/import/${action}?format=${format}&filename=${encodeURIComponent(target.name)}`;
  }

  async function doPreview() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      setPreview(await apiRawFile<Row>(importPath('preview', file), file));
    } catch (err) {
      setError(errText(err, 'Gagal membaca berkas impor.'));
    } finally {
      setBusy(false);
    }
  }

  async function doConfirm() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiRawFile<Row>(importPath('confirm', file), file);
      onImported(
        `Impor selesai: ${s(result.imported)} soal masuk, ${s(result.skipped)} baris dilewati.`,
      );
    } catch (err) {
      setError(errText(err, 'Gagal mengimpor soal.'));
    } finally {
      setBusy(false);
    }
  }

  const rows = (preview?.rows as Row[] | undefined) ?? [];
  const summary = preview?.summary as Row | undefined;

  return (
    <>
      <ol className="import-steps">
        <li>Unduh template, isi soal mengikuti contoh semua tipe.</li>
        <li>Unggah berkas Excel (.xlsx) atau CSV untuk pratinjau.</li>
        <li>Periksa baris yang gagal, lalu konfirmasi impor.</li>
      </ol>
      <div className="import-actions">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() =>
            void downloadFile('/api/question-banks/import-template?format=xlsx').catch((err) =>
              setError(errText(err, 'Gagal mengunduh template.')),
            )
          }
        >
          Template Excel
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() =>
            void downloadFile('/api/question-banks/import-template?format=csv').catch((err) =>
              setError(errText(err, 'Gagal mengunduh template.')),
            )
          }
        >
          Template CSV
        </button>
      </div>
      <label className="file-field">
        Pilih berkas soal (.xlsx / .csv)
        <input
          type="file"
          accept=".xlsx,.csv"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPreview(null);
          }}
        />
        {file && <small>{file.name} · {fmtBytes(file.size)}</small>}
      </label>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {preview && (
        <div className="import-preview">
          <p>
            <strong>{s(summary?.valid ?? rows.filter((row) => row.valid).length)} baris siap</strong>
            {' · '}
            {s(summary?.invalid ?? rows.filter((row) => !row.valid).length)} baris bermasalah
            {' dari '}
            {s(summary?.total ?? rows.length)} baris.
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Baris</th>
                  <th>Soal</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const question = row.question as Row | null;
                  const data = row.data as Row | null;
                  const errors = (row.errors as string[] | undefined) ?? [];
                  return (
                    <tr key={s(row.rowNumber)} className={row.valid ? '' : 'row-invalid'}>
                      <td data-label="Baris">{s(row.rowNumber)}</td>
                      <td data-label="Soal">
                        <span className="ellipsis-2" dir="auto">
                          {s(question?.stem) || s(data?.soal) || '—'}
                        </span>
                        {question ? <small>{typeLabel(s(question.type))}</small> : null}
                      </td>
                      <td data-label="Status">
                        {row.valid ? (
                          <span className="status-badge st-graded">Siap</span>
                        ) : (
                          <span className="import-errors">{errors.join(' ') || 'Tidak valid'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="dialog-footer">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
        {!preview ? (
          <button type="button" className="btn btn-primary" disabled={!file || busy} onClick={() => void doPreview()}>
            {busy ? 'Membaca…' : 'Pratinjau Impor'}
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void doConfirm()}>
            {busy ? 'Mengimpor…' : 'Konfirmasi Impor Baris Siap'}
          </button>
        )}
      </div>
    </>
  );
}
