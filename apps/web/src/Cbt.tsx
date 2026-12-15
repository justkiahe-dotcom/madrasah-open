import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, apiJson, downloadFile, type Unit, type User } from './api';
import {
  Dialog,
  PageHead,
  STAFF_ROLES,
  UnitFilter,
  WRITER_ROLES,
  errText,
  fetchAll,
  fmtDateTime,
  fromLocalInput,
  num,
  s,
  toLocalInput,
  useSelectors,
  type Row,
} from './Pembelajaran';
import { QUESTION_TYPES, QuestionPreview, RichText, typeLabel } from './BankSoal';

const PHASE_LABELS: Record<string, string> = {
  draft: 'Draf',
  scheduled: 'Terjadwal',
  open: 'Terbuka',
  ended: 'Jendela lewat',
  closed: 'Ditutup',
};

const SHOW_RESULT_LABELS: Record<string, string> = {
  immediate: 'Langsung setelah kumpul',
  after_close: 'Setelah ujian ditutup',
  never: 'Tidak ditampilkan ke siswa',
};

const SESSION_LABELS: Record<string, string> = {
  not_started: 'Belum mulai',
  in_progress: 'Sedang mengerjakan',
  submitted: 'Sudah kumpul',
  expired: 'Waktu habis',
};

function phaseBadge(exam: Row) {
  const phase = s(exam.phase) || s(exam.status);
  return (
    <span className={`status-badge st-phase-${phase}`}>
      {PHASE_LABELS[phase] ?? phase}
    </span>
  );
}

export function ExamsPage({
  user,
  units,
  initialUnitId,
}: {
  user: User;
  units: Unit[];
  initialUnitId: string | null;
}) {
  const isStaff = STAFF_ROLES.includes(user.role);
  const canWrite = WRITER_ROLES.includes(user.role);
  const [unitId, setUnitId] = useState(initialUnitId ?? '');
  const { classes, subjects } = useSelectors(user, unitId);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [entering, setEntering] = useState<Row | null>(null);
  const [room, setRoom] = useState<Row | null>(null);
  const [resultExam, setResultExam] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (unitId) params.set('unitId', unitId);
      if (search.trim()) params.set('search', search.trim());
      if (subjectId) params.set('subjectId', subjectId);
      if (classId) params.set('classId', classId);
      setRows(await fetchAll(`/api/exams?${params}`));
    } catch (err) {
      setError(errText(err, 'Gagal memuat ujian.'));
    } finally {
      setLoading(false);
    }
  }, [unitId, search, subjectId, classId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function act(exam: Row, action: 'publish' | 'token' | 'close') {
    if (action === 'close' && !window.confirm('Tutup ujian sekarang? Sesi yang berjalan dinilai dari jawaban tersimpan.')) return;
    if (action === 'token' && !window.confirm('Ganti token? Token lama langsung tidak berlaku.')) return;
    try {
      const result = await apiJson<{ data: Row }>(`/api/exams/${s(exam.id)}/${action}`, 'POST');
      setNotice(
        action === 'publish'
          ? `Ujian diterbitkan. Token masuk: ${s(result.data.token)}`
          : action === 'token'
            ? `Token baru: ${s(result.data.token)}`
            : 'Ujian ditutup.',
      );
      await load();
      if (detail && s(detail.id) === s(exam.id)) setDetail(result.data);
    } catch (err) {
      setError(errText(err, 'Aksi gagal.'));
    }
  }

  async function remove(exam: Row) {
    if (!window.confirm(`Hapus ujian "${s(exam.title)}"?`)) return;
    try {
      await apiFetch(`/api/exams/${s(exam.id)}`, { method: 'DELETE' });
      setNotice('Ujian dihapus.');
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal menghapus ujian.'));
    }
  }

  if (room) {
    return (
      <ExamRoom
        exam={room}
        onExit={() => {
          setRoom(null);
          void load();
        }}
      />
    );
  }
  if (detail) {
    return (
      <ExamDetail
        user={user}
        exam={detail}
        onBack={() => {
          setDetail(null);
          void load();
        }}
        onExamChanged={(exam) => setDetail(exam)}
      />
    );
  }

  return (
    <div className="master">
      <PageHead
        title="CBT — Ujian"
        description={
          isStaff
            ? 'Susun ujian dari bank soal, terbitkan dengan token, pantau peserta, nilai essay, dan lihat analisis butir.'
            : user.role === 'guardian'
              ? 'Ujian anak Anda beserta hasilnya sesuai kebijakan guru.'
              : 'Ujian untuk rombel Anda. Masuk dengan token dari guru saat jendela ujian terbuka.'
        }
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Buat Ujian
            </button>
          ) : undefined
        }
      />
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      <div className="master-filters">
        <label className="search-field">
          <span className="sr-only">Cari ujian</span>
          <input
            type="search"
            placeholder="Cari judul ujian…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <UnitFilter units={units} unitId={unitId} onChange={setUnitId} />
        <label className="select-field">
          <span className="sr-only">Mata pelajaran</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Mata pelajaran">
            <option value="">Semua mapel</option>
            {(subjects.length > 0
              ? subjects.map((subject) => ({ id: s(subject.id), name: s(subject.name) }))
              : [...new Map(rows.map((row) => [s(row.subjectId), s(row.subjectName)])).entries()].map(
                  ([id, name]) => ({ id, name }),
                )
            ).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        {isStaff && (
          <label className="select-field">
            <span className="sr-only">Rombel</span>
            <select value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Rombel">
              <option value="">Semua rombel</option>
              {classes.map((item) => (
                <option key={s(item.id)} value={s(item.id)}>{s(item.name)}</option>
              ))}
            </select>
          </label>
        )}
        <span className="master-total">{rows.length} ujian</span>
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat ujian…</p>
      ) : rows.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada ujian</h3>
          <p>
            {canWrite
              ? 'Buat ujian pertama dari bank soal — pilih manual, acak, atau gabungan keduanya.'
              : 'Belum ada ujian untuk rombel ini.'}
          </p>
          {canWrite && (
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                + Buat Ujian
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="card-grid">
          {rows.map((exam) => {
            const examClasses = (exam.classes as Row[] | undefined) ?? [];
            const mySessions = (exam.mySessions as Row[] | undefined) ?? [];
            const myStatus = mySessions[0] ? s(mySessions[0].status) : '';
            return (
              <article key={s(exam.id)} className="learn-card">
                <div className="learn-card-top">
                  <span className="kind-badge">{s(exam.subjectName)}</span>
                  {phaseBadge(exam)}
                  <span className="learn-card-subject ellipsis">
                    {examClasses.map((item) => s(item.name)).join(', ')}
                  </span>
                </div>
                <h3 className="ellipsis-2" dir="auto">{s(exam.title)}</h3>
                {Boolean(exam.description) && <p className="ellipsis-2">{s(exam.description)}</p>}
                <p className="learn-meta">
                  {fmtDateTime(exam.startsAt)} — {fmtDateTime(exam.endsAt)}
                  <br />
                  Durasi {s(exam.durationMinutes)} menit · {s(exam.questionCount)} soal
                  {exam.shuffleQuestions ? ' · soal diacak' : ''}
                  {exam.shuffleOptions ? ' · pilihan diacak' : ''}
                </p>
                {isStaff && exam.status !== 'draft' && Boolean(exam.token) && (
                  <p className="token-display" aria-label={`Token ujian ${s(exam.token)}`}>
                    Token <strong>{s(exam.token)}</strong>
                  </p>
                )}
                {!isStaff && myStatus && (
                  <div className="learn-status">
                    <span className={`status-badge st-session-${myStatus}`}>
                      {SESSION_LABELS[myStatus] ?? myStatus}
                    </span>
                  </div>
                )}
                <div className="learn-actions">
                  {isStaff && (
                    <>
                      <button type="button" className="btn btn-primary btn-small" onClick={() => setDetail(exam)}>
                        Rekap & Hasil
                      </button>
                      {canWrite && exam.status === 'draft' && (
                        <button type="button" className="btn btn-ghost btn-small" onClick={() => void act(exam, 'publish')}>
                          Terbitkan
                        </button>
                      )}
                      {canWrite && exam.status !== 'draft' && exam.phase !== 'closed' && (
                        <>
                          <button type="button" className="btn btn-ghost btn-small" onClick={() => void act(exam, 'token')}>
                            Ganti Token
                          </button>
                          <button type="button" className="btn btn-ghost btn-small" onClick={() => void act(exam, 'close')}>
                            Tutup Ujian
                          </button>
                        </>
                      )}
                      {canWrite && (
                        <>
                          <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(exam)}>
                            Ubah
                          </button>
                          <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void remove(exam)}>
                            Hapus
                          </button>
                        </>
                      )}
                    </>
                  )}
                  {user.role === 'student' && (
                    <>
                      {exam.phase === 'open' && myStatus !== 'submitted' && myStatus !== 'expired' && (
                        <button type="button" className="btn btn-primary btn-small" onClick={() => setEntering(exam)}>
                          {myStatus === 'in_progress' ? 'Lanjutkan Ujian' : 'Masuk Ujian'}
                        </button>
                      )}
                      {(myStatus === 'submitted' || myStatus === 'expired' || exam.phase === 'ended' || exam.phase === 'closed') && (
                        <button type="button" className="btn btn-ghost btn-small" onClick={() => setResultExam(exam)}>
                          Lihat Hasil
                        </button>
                      )}
                      {exam.phase === 'scheduled' && (
                        <span className="learn-meta">Belum dibuka — mulai {fmtDateTime(exam.startsAt)}</span>
                      )}
                    </>
                  )}
                  {user.role === 'guardian' && (
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setResultExam(exam)}>
                      Lihat Hasil Anak
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(creating || editing) && (
        <ExamDialog
          classes={classes}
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
      {entering && (
        <EnterDialog
          exam={entering}
          onClose={() => setEntering(null)}
          onEntered={() => {
            setEntering(null);
            setRoom(entering);
          }}
        />
      )}
      {resultExam && (
        <ResultDialog exam={resultExam} onClose={() => setResultExam(null)} />
      )}
    </div>
  );
}

function EnterDialog({
  exam,
  onClose,
  onEntered,
}: {
  exam: Row;
  onClose: () => void;
  onEntered: () => void;
}) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/exams/${s(exam.id)}/enter`, 'POST', { token: token.trim() });
      onEntered();
    } catch (err) {
      setError(errText(err, 'Gagal masuk ujian.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Masuk Ujian — ${s(exam.title)}`} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <p className="learn-meta wide">
          {s(exam.subjectName)} · durasi {s(exam.durationMinutes)} menit · {s(exam.questionCount)} soal.
          Waktu berjalan sejak Anda masuk. Jawaban tersimpan otomatis.
        </p>
        <label className="wide">
          Token dari guru
          <input
            required
            value={token}
            onChange={(e) => setToken(e.target.value.toUpperCase())}
            placeholder="mis. K7P2QX"
            autoComplete="off"
            className="token-input"
          />
        </label>
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Memeriksa…' : 'Mulai / Lanjutkan'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Susun ujian ================= */

function ExamDialog({
  classes,
  subjects,
  initial,
  onClose,
  onSaved,
}: {
  classes: Row[];
  subjects: Row[];
  initial: Row | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isDraft = !initial || initial.status === 'draft';
  const [title, setTitle] = useState(s(initial?.title));
  const [description, setDescription] = useState(s(initial?.description));
  const [subjectId, setSubjectId] = useState(s(initial?.subjectId) || s(subjects[0]?.id));
  const [classIds, setClassIds] = useState<string[]>(
    ((initial?.classes as Row[] | undefined) ?? []).map((item) => s(item.id)),
  );
  const [startsAt, setStartsAt] = useState(
    initial ? toLocalInput(initial.startsAt) : toLocalInput(new Date(Date.now() + 864e5).toISOString()),
  );
  const [endsAt, setEndsAt] = useState(
    initial ? toLocalInput(initial.endsAt) : toLocalInput(new Date(Date.now() + 864e5 + 2 * 36e5).toISOString()),
  );
  const [duration, setDuration] = useState(s(initial?.durationMinutes) || '60');
  const [shuffleQuestions, setShuffleQuestions] = useState(initial?.shuffleQuestions !== false);
  const [shuffleOptions, setShuffleOptions] = useState(initial?.shuffleOptions !== false);
  const [showResult, setShowResult] = useState(s(initial?.showResult) || 'after_close');
  const [banks, setBanks] = useState<Row[]>([]);
  const [bankId, setBankId] = useState('');
  const [bankQuestions, setBankQuestions] = useState<Row[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [randomCount, setRandomCount] = useState('0');
  const [randomType, setRandomType] = useState('');
  const [randomDifficulty, setRandomDifficulty] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isDraft || !initial) return;
    // Muat soal yang sudah terpasang agar mengubah draf tidak mengosongkannya.
    apiFetch<{ data: Row[] }>(`/api/exams/${s(initial.id)}/questions`)
      .then((result) =>
        setPicked(
          result.data.map((question) => s(question.questionId)).filter(Boolean),
        ),
      )
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isDraft) return;
    fetchAll('/api/question-banks')
      .then((data) => {
        setBanks(data);
        if (data[0]) setBankId(s(data[0].id));
      })
      .catch(() => setBanks([]));
  }, [isDraft]);

  useEffect(() => {
    if (!bankId) {
      setBankQuestions([]);
      return;
    }
    fetchAll(`/api/question-banks/${bankId}/questions`)
      .then(setBankQuestions)
      .catch(() => setBankQuestions([]));
  }, [bankId]);

  const visibleBanks = banks.filter(
    (bank) => !subjectId || s(bank.subjectId) === subjectId,
  );

  function toggleClass(id: string) {
    setClassIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }
  function toggleQuestion(id: string) {
    setPicked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload: Record<string, unknown> = {
      title,
      description: description || null,
      subjectId,
      startsAt: fromLocalInput(startsAt),
      endsAt: fromLocalInput(endsAt),
      durationMinutes: Number(duration),
      shuffleQuestions,
      shuffleOptions,
      showResult,
    };
    if (isDraft) {
      payload.classIds = classIds;
      payload.questionIds = picked;
      const count = Number(randomCount);
      if (count > 0 && bankId) {
        payload.random = {
          bankId,
          count,
          ...(randomType ? { type: randomType } : {}),
          ...(randomDifficulty ? { difficulty: randomDifficulty } : {}),
        };
      }
    }
    try {
      if (initial) await apiJson(`/api/exams/${s(initial.id)}`, 'PUT', payload);
      else await apiJson('/api/exams', 'POST', payload);
      onSaved(
        initial
          ? 'Ujian diperbarui.'
          : 'Ujian dibuat sebagai draf. Terbitkan untuk mendapat token.',
      );
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan ujian.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={initial ? 'Ubah Ujian' : 'Buat Ujian'} onClose={onClose} wide>
      <form className="dialog-form" onSubmit={submit}>
        <label className="wide">
          Judul ujian
          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="mis. PTS Fikih Semester Ganjil" dir="auto" />
        </label>
        <label className="wide">
          Keterangan (opsional)
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          Mata pelajaran
          <select required value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!isDraft}>
            <option value="">— pilih mapel —</option>
            {subjects.map((subject) => (
              <option key={s(subject.id)} value={s(subject.id)}>{s(subject.name)}</option>
            ))}
          </select>
        </label>
        <label>
          Durasi (menit)
          <input required type="number" min={1} max={600} value={duration} onChange={(e) => setDuration(e.target.value)} />
        </label>
        <label>
          Jendela mulai
          <input required type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </label>
        <label>
          Jendela selesai
          <input required type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </label>
        <label>
          Hasil untuk siswa
          <select value={showResult} onChange={(e) => setShowResult(e.target.value)}>
            {Object.entries(SHOW_RESULT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <div className="check-stack">
          <label className="check-label">
            <input type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} />
            Acak urutan soal per siswa
          </label>
          <label className="check-label">
            <input type="checkbox" checked={shuffleOptions} onChange={(e) => setShuffleOptions(e.target.checked)} />
            Acak urutan pilihan per siswa
          </label>
        </div>

        {isDraft && (
          <>
            <fieldset className="check-group wide">
              <legend>Rombel peserta (satu unit, boleh lebih dari satu)</legend>
              {classes.length === 0 && <span>Belum ada rombel yang bisa dipilih.</span>}
              {classes.map((item) => (
                <label key={s(item.id)} className="check-label">
                  <input
                    type="checkbox"
                    checked={classIds.includes(s(item.id))}
                    onChange={() => toggleClass(s(item.id))}
                  />
                  <span className="ellipsis">
                    {s(item.name)}{item.unitLevel ? ` (${s(item.unitLevel)})` : ''}
                  </span>
                </label>
              ))}
            </fieldset>

            <fieldset className="check-group wide">
              <legend>Soal dari bank soal</legend>
              <div className="option-editor">
                <label>
                  Bank soal
                  <select value={bankId} onChange={(e) => setBankId(e.target.value)}>
                    <option value="">— pilih bank —</option>
                    {visibleBanks.map((bank) => (
                      <option key={s(bank.id)} value={s(bank.id)}>
                        {s(bank.name)} ({s(bank.questionCount)} soal)
                      </option>
                    ))}
                  </select>
                </label>
                {banks.length === 0 && (
                  <p className="learn-meta">Belum ada bank soal — buat dulu di menu Bank Soal.</p>
                )}
                <div className="random-row">
                  <label>
                    Ambil acak (soal)
                    <input type="number" min={0} max={200} value={randomCount} onChange={(e) => setRandomCount(e.target.value)} />
                  </label>
                  <label>
                    Tipe acak
                    <select value={randomType} onChange={(e) => setRandomType(e.target.value)}>
                      <option value="">Semua tipe</option>
                      {QUESTION_TYPES.map((item) => (
                        <option key={item.value} value={item.value}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Kesulitan acak
                    <select value={randomDifficulty} onChange={(e) => setRandomDifficulty(e.target.value)}>
                      <option value="">Semua</option>
                      <option value="mudah">Mudah</option>
                      <option value="sedang">Sedang</option>
                      <option value="sulit">Sulit</option>
                    </select>
                  </label>
                </div>
                <p className="learn-meta">
                  Atau pilih manual di bawah. Terpilih manual: {picked.length} soal
                  {Number(randomCount) > 0 ? ` + ${randomCount} acak` : ''}. Soal di-snapshot —
                  mengubah bank tidak mengubah ujian.
                </p>
                <div className="pick-list">
                  {bankQuestions.map((question) => (
                    <label key={s(question.id)} className="check-label pick-row">
                      <input
                        type="checkbox"
                        checked={picked.includes(s(question.id))}
                        onChange={() => toggleQuestion(s(question.id))}
                      />
                      <span className="pick-text">
                        <span className="kind-badge">{typeLabel(s(question.type))}</span>{' '}
                        <span dir="auto"><RichText text={s(question.stem)} /></span>
                      </span>
                    </label>
                  ))}
                  {bankId && bankQuestions.length === 0 && (
                    <p className="learn-meta">Bank ini belum punya soal.</p>
                  )}
                </div>
              </div>
            </fieldset>
          </>
        )}
        {!isDraft && (
          <p className="alert alert-warn wide" role="note">
            Ujian sudah diterbitkan: rombel dan soal terkunci, yang bisa diubah
            hanya keterangan, jendela waktu, durasi, dan kebijakan hasil.
          </p>
        )}
        {error && <p className="alert alert-error wide" role="alert">{error}</p>}
        <footer className="wide">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Batal</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : initial ? 'Simpan Ujian' : 'Buat Draf Ujian'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* ================= Rekap guru ================= */

function ExamDetail({
  user,
  exam: initialExam,
  onBack,
  onExamChanged,
}: {
  user: User;
  exam: Row;
  onBack: () => void;
  onExamChanged: (exam: Row) => void;
}) {
  const canWrite = WRITER_ROLES.includes(user.role);
  const [exam, setExam] = useState(initialExam);
  const [tab, setTab] = useState<'results' | 'analysis' | 'events' | 'questions'>('results');
  const [results, setResults] = useState<{ rows: Row[]; summary: Row } | null>(null);
  const [analysis, setAnalysis] = useState<Row[]>([]);
  const [events, setEvents] = useState<Row[]>([]);
  const [questions, setQuestions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [gradingSession, setGradingSession] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [resultData, analysisData, eventData, questionData] = await Promise.all([
        apiFetch<{ data: Row[]; summary: Row }>(`/api/exams/${s(exam.id)}/results`),
        apiFetch<{ data: Row[] }>(`/api/exams/${s(exam.id)}/analysis`).catch(() => ({ data: [] })),
        apiFetch<{ data: Row[] }>(`/api/exams/${s(exam.id)}/events`).catch(() => ({ data: [] })),
        apiFetch<{ data: Row[] }>(`/api/exams/${s(exam.id)}/questions`).catch(() => ({ data: [] })),
      ]);
      setResults({ rows: resultData.data, summary: resultData.summary });
      setAnalysis(analysisData.data);
      setEvents(eventData.data);
      setQuestions(questionData.data);
    } catch (err) {
      setError(errText(err, 'Gagal memuat rekap ujian.'));
    } finally {
      setLoading(false);
    }
  }, [exam.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: 'publish' | 'token' | 'close') {
    if (action === 'close' && !window.confirm('Tutup ujian sekarang? Sesi berjalan dinilai dari jawaban tersimpan.')) return;
    if (action === 'token' && !window.confirm('Ganti token? Token lama langsung tidak berlaku.')) return;
    try {
      const result = await apiJson<{ data: Row }>(`/api/exams/${s(exam.id)}/${action}`, 'POST');
      setExam(result.data);
      onExamChanged(result.data);
      setNotice(
        action === 'close' ? 'Ujian ditutup.' : `Token ujian: ${s(result.data.token)}`,
      );
      await load();
    } catch (err) {
      setError(errText(err, 'Aksi gagal.'));
    }
  }

  async function resetSession(row: Row) {
    if (!window.confirm(`Reset sesi ${s(row.studentName)}? Siswa bisa mengerjakan ulang dari awal.`)) return;
    try {
      await apiFetch(`/api/exam-sessions/${s(row.sessionId)}`, { method: 'DELETE' });
      setNotice(`Sesi ${s(row.studentName)} direset.`);
      await load();
    } catch (err) {
      setError(errText(err, 'Gagal mereset sesi.'));
    }
  }

  const summary = results?.summary;

  return (
    <div className="master">
      <PageHead
        title={s(exam.title)}
        description={`${s(exam.subjectName)} · ${((exam.classes as Row[]) ?? []).map((item) => s(item.name)).join(', ')} · ${fmtDateTime(exam.startsAt)} — ${fmtDateTime(exam.endsAt)} · durasi ${s(exam.durationMinutes)} menit`}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={onBack}>← Semua Ujian</button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                void downloadFile(`/api/exams/${s(exam.id)}/export?format=xlsx`).catch((err) =>
                  setError(errText(err, 'Gagal mengekspor hasil.')),
                )
              }
            >
              Ekspor Excel
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                void downloadFile(`/api/exams/${s(exam.id)}/export?format=csv`).catch((err) =>
                  setError(errText(err, 'Gagal mengekspor hasil.')),
                )
              }
            >
              Ekspor CSV
            </button>
          </>
        }
      />
      <div className="exam-status-bar">
        {phaseBadge(exam)}
        {exam.status !== 'draft' && Boolean(exam.token) && (
          <span className="token-display">Token <strong>{s(exam.token)}</strong></span>
        )}
        <span className="learn-meta">Hasil siswa: {SHOW_RESULT_LABELS[s(exam.showResult)] ?? s(exam.showResult)}</span>
        {canWrite && exam.status === 'draft' && (
          <button type="button" className="btn btn-primary btn-small" onClick={() => void act('publish')}>
            Terbitkan Ujian
          </button>
        )}
        {canWrite && exam.status !== 'draft' && exam.phase !== 'closed' && (
          <>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void act('token')}>
              Ganti Token
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void act('close')}>
              Tutup Ujian
            </button>
          </>
        )}
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void load()}>
          Muat Ulang
        </button>
      </div>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {notice && <p className="alert alert-ok" role="status">{notice}</p>}

      {summary && (
        <section className="stats stats-compact" aria-label="Ringkasan peserta">
          <article className="stat"><div><strong>{s(summary.students ?? results?.rows.length ?? 0)}</strong><span>Peserta</span></div></article>
          <article className="stat"><div><strong>{s(summary.submitted ?? 0)}</strong><span>Sudah kumpul</span></div></article>
          <article className="stat"><div><strong>{s(summary.inProgress ?? 0)}</strong><span>Sedang mengerjakan</span></div></article>
          <article className="stat"><div><strong>{summary.averagePercent === null || summary.averagePercent === undefined ? '—' : s(summary.averagePercent)}</strong><span>Rata-rata skor</span></div></article>
        </section>
      )}

      <div className="master-tabs" role="tablist" aria-label="Bagian rekap">
        {(
          [
            ['results', 'Peserta & Skor'],
            ['analysis', 'Analisis Butir'],
            ['events', 'Kejadian Mencurigakan'],
            ['questions', 'Soal & Kunci'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? 'master-tab aktif' : 'master-tab'}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="loading-note" role="status">Memuat rekap…</p>
      ) : tab === 'results' ? (
        !results || results.rows.length === 0 ? (
          <section className="empty-state">
            <h3>Belum ada peserta</h3>
            <p>Rombel peserta belum punya siswa, atau ujian masih draf.</p>
          </section>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Siswa</th>
                  <th>Rombel</th>
                  <th>Status</th>
                  <th>Skor</th>
                  <th>Kejadian</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {results.rows.map((row) => (
                  <tr key={s(row.studentId)}>
                    <td data-label="Siswa">
                      <strong className="ellipsis">{s(row.studentName)}</strong>
                      <small>{s(row.nisn) || s(row.nis) || ''}</small>
                    </td>
                    <td data-label="Rombel">{s(row.className)}</td>
                    <td data-label="Status">
                      <span className={`status-badge st-session-${s(row.status)}`}>
                        {SESSION_LABELS[s(row.status)] ?? s(row.status)}
                      </span>
                      {row.needsManualGrading === true && (
                        <span className="status-badge st-late">Essay belum dinilai</span>
                      )}
                    </td>
                    <td data-label="Skor">
                      {row.scorePercent === null || row.scorePercent === undefined
                        ? '—'
                        : `${s(row.scorePercent)} (${s(row.scorePoints)}/${s(row.maxPoints)})`}
                    </td>
                    <td data-label="Kejadian">
                      {num(row.suspiciousEventCount) ? `${s(row.suspiciousEventCount)}×` : '—'}
                    </td>
                    <td data-label="Aksi">
                      <div className="learn-actions">
                        {Boolean(row.sessionId) && (
                          <button type="button" className="btn btn-ghost btn-small" onClick={() => setGradingSession(row)}>
                            Jawaban & Essay
                          </button>
                        )}
                        {canWrite && Boolean(row.sessionId) && (
                          <button type="button" className="btn btn-ghost btn-small btn-danger" onClick={() => void resetSession(row)}>
                            Reset Sesi
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'analysis' ? (
        analysis.length === 0 ? (
          <section className="empty-state">
            <h3>Belum ada analisis</h3>
            <p>Analisis butir muncul setelah ada siswa yang menyelesaikan ujian.</p>
          </section>
        ) : (
          <div className="question-list">
            {analysis.map((row, index) => {
              const percent = num(row.percentCorrect);
              return (
                <article key={s(row.examQuestionId) || index} className="question-card">
                  <div className="question-card-head">
                    <span className="question-number">{index + 1}</span>
                    <span className="kind-badge">{typeLabel(s(row.type))}</span>
                    <span className="status-badge st-neutral">
                      {percent === null ? 'belum ada data' : `${percent}% benar`}
                    </span>
                  </div>
                  <div className="question-stem" dir="auto"><RichText text={s(row.stem)} /></div>
                  <div className="analysis-bar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }} />
                  </div>
                  <p className="learn-meta">
                    Dijawab {s(row.answeredCount)} · benar {s(row.correctCount)} · rata-rata skor{' '}
                    {row.averageScore === null || row.averageScore === undefined ? '—' : s(row.averageScore)}
                    {' dari '}{s(row.finishedSessions)} sesi selesai
                  </p>
                </article>
              );
            })}
          </div>
        )
      ) : tab === 'events' ? (
        events.length === 0 ? (
          <section className="empty-state">
            <h3>Tidak ada kejadian tercatat</h3>
            <p>Keluar tab/aplikasi selama ujian akan tercatat di sini.</p>
          </section>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Waktu</th><th>Siswa</th><th>Kejadian</th></tr>
              </thead>
              <tbody>
                {events.map((event, index) => (
                  <tr key={s(event.id) || index}>
                    <td data-label="Waktu">{fmtDateTime(event.createdAt)}</td>
                    <td data-label="Siswa">{s(event.studentName) || '—'}</td>
                    <td data-label="Kejadian">{eventLabel(s(event.kind))}{event.detail ? ` — ${s(event.detail)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : questions.length === 0 ? (
        <section className="empty-state">
          <h3>Belum ada soal</h3>
          <p>Tambahkan soal saat menyusun draf ujian.</p>
        </section>
      ) : (
        <div className="question-list">
          {questions.map((question, index) => (
            <article key={s(question.id)} className="question-card">
              <div className="question-card-head">
                <span className="question-number">{index + 1}</span>
                <span className="kind-badge">{typeLabel(s(question.type))}</span>
                <span className="status-badge st-neutral">{s(question.points)} poin</span>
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
            </article>
          ))}
        </div>
      )}

      {gradingSession && (
        <EssayGradingDialog
          exam={exam}
          student={gradingSession}
          canGrade={canWrite}
          onClose={() => setGradingSession(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  );
}

function eventLabel(kind: string): string {
  const labels: Record<string, string> = {
    blur: 'Keluar dari jendela ujian',
    focus: 'Kembali ke jendela ujian',
    visibility_hidden: 'Tab/aplikasi disembunyikan',
    visibility_visible: 'Tab/aplikasi tampil lagi',
    fullscreen_exit: 'Keluar layar penuh',
    copy: 'Menyalin teks',
    paste: 'Menempel teks',
    other: 'Kejadian lain',
  };
  return labels[kind] ?? kind;
}

function answerSummary(question: Row, answer: unknown): string {
  if (!answer || typeof answer !== 'object') return 'Tidak dijawab';
  const value = answer as Row;
  const options = question.options;
  if (question.type === 'multiple_choice') {
    const found = (options as Row[] | undefined)?.find((o) => s(o.id) === s(value.optionId));
    return found ? s(found.text) : 'Tidak dijawab';
  }
  if (question.type === 'multiple_response') {
    const ids = (value.optionIds as string[]) ?? [];
    const chosen = (options as Row[] | undefined)?.filter((o) => ids.includes(s(o.id))) ?? [];
    return chosen.length ? chosen.map((o) => s(o.text)).join(', ') : 'Tidak dijawab';
  }
  if (question.type === 'true_false') {
    return value.value === true ? 'Benar' : value.value === false ? 'Salah' : 'Tidak dijawab';
  }
  if (question.type === 'matching') {
    const pairs = (value.pairs as Record<string, string>) ?? {};
    const left = ((options as Row)?.left as Row[]) ?? [];
    const right = ((options as Row)?.right as Row[]) ?? [];
    const parts = left.map((item) => {
      const match = right.find((r) => s(r.id) === pairs[s(item.id)]);
      return `${s(item.text)} → ${match ? s(match.text) : '—'}`;
    });
    return parts.join(' · ') || 'Tidak dijawab';
  }
  return s(value.text) || 'Tidak dijawab';
}

function EssayGradingDialog({
  exam,
  student,
  canGrade,
  onClose,
  onChanged,
}: {
  exam: Row;
  student: Row;
  canGrade: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scores, setScores] = useState<Record<string, string>>({});
  const [feedbacks, setFeedbacks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<Row>(`/api/exam-sessions/${s(student.sessionId)}/answers`);
      setData(result);
      const nextScores: Record<string, string> = {};
      const nextFeedbacks: Record<string, string> = {};
      for (const question of (result.data as Row[] | undefined) ?? []) {
        nextScores[s(question.examQuestionId)] =
          question.score === null || question.score === undefined ? '' : s(question.score);
        nextFeedbacks[s(question.examQuestionId)] = s(question.feedback);
      }
      setScores(nextScores);
      setFeedbacks(nextFeedbacks);
    } catch (err) {
      setError(errText(err, 'Gagal memuat jawaban siswa.'));
    } finally {
      setLoading(false);
    }
  }, [student.sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function grade(question: Row) {
    setBusy(true);
    setError('');
    try {
      await apiJson(
        `/api/exam-sessions/${s(student.sessionId)}/answers/${s(question.examQuestionId)}/grade`,
        'PUT',
        { score: Number(scores[s(question.examQuestionId)]), feedback: feedbacks[s(question.examQuestionId)] || null },
      );
      setNotice('Nilai essay tersimpan, total dihitung ulang.');
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err, 'Gagal menyimpan nilai essay.'));
    } finally {
      setBusy(false);
    }
  }

  const questions = (data?.data as Row[] | undefined) ?? [];

  return (
    <Dialog title={`Jawaban — ${s(student.studentName)}`} onClose={onClose} wide>
      <div className="dialog-body">
        <p className="learn-meta">
          {s(exam.title)} · {SESSION_LABELS[s(student.status)] ?? s(student.status)}
          {student.scorePercent !== null && student.scorePercent !== undefined
            ? ` · skor ${s(student.scorePercent)} (${s(student.scorePoints)}/${s(student.maxPoints)})`
            : ''}
        </p>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {notice && <p className="alert alert-ok" role="status">{notice}</p>}
        {loading ? (
          <p className="loading-note" role="status">Memuat jawaban…</p>
        ) : questions.length === 0 ? (
          <section className="empty-state"><h3>Tidak ada jawaban</h3><p>Sesi ini belum punya jawaban tersimpan.</p></section>
        ) : (
          <div className="question-list">
            {questions.map((question, index) => (
              <article key={s(question.examQuestionId)} className="question-card">
                <div className="question-card-head">
                  <span className="question-number">{index + 1}</span>
                  <span className="kind-badge">{typeLabel(s(question.type))}</span>
                  <span className="status-badge st-neutral">
                    {question.score === null || question.score === undefined
                      ? `belum dinilai / ${s(question.points)}`
                      : `${s(question.score)}/${s(question.points)} poin`}
                  </span>
                  {question.isCorrect === true && <span className="status-badge st-graded">Benar</span>}
                  {question.isCorrect === false && <span className="status-badge st-absent">Salah</span>}
                </div>
                <QuestionPreview
                  question={{
                    id: s(question.examQuestionId),
                    type: s(question.type),
                    stem: s(question.stem),
                    options: question.options,
                    image: question.image as Row | null,
                  }}
                />
                <p className="student-answer" dir="auto">
                  <strong>Jawaban siswa:</strong> {answerSummary(question, question.answer)}
                </p>
                {question.type === 'essay' && canGrade && (
                  <div className="grade-inputs">
                    <label>
                      Nilai / {s(question.points)}
                      <input
                        type="number"
                        min={0}
                        max={num(question.points) ?? undefined}
                        step="any"
                        inputMode="decimal"
                        value={scores[s(question.examQuestionId)] ?? ''}
                        onChange={(e) => setScores((prev) => ({ ...prev, [s(question.examQuestionId)]: e.target.value }))}
                      />
                    </label>
                    <label className="grade-feedback">
                      Umpan balik
                      <input
                        value={feedbacks[s(question.examQuestionId)] ?? ''}
                        onChange={(e) => setFeedbacks((prev) => ({ ...prev, [s(question.examQuestionId)]: e.target.value }))}
                        dir="auto"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      disabled={busy || scores[s(question.examQuestionId)] === '' || scores[s(question.examQuestionId)] === undefined}
                      onClick={() => void grade(question)}
                    >
                      Simpan Nilai
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ================= Ruang ujian siswa ================= */

type AnswerValue = Row | null;
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

function isAnswered(answer: AnswerValue): boolean {
  if (!answer) return false;
  if (answer.optionId) return true;
  if (Array.isArray(answer.optionIds)) return answer.optionIds.length > 0;
  if (typeof answer.value === 'boolean') return true;
  if (answer.pairs && typeof answer.pairs === 'object') {
    return Object.values(answer.pairs as Record<string, unknown>).some(Boolean);
  }
  if (typeof answer.text === 'string') return answer.text.trim().length > 0;
  return false;
}

function ExamRoom({ exam, onExit }: { exam: Row; onExit: () => void }) {
  const [session, setSession] = useState<Row | null>(null);
  const [questions, setQuestions] = useState<Row[]>([]);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [current, setCurrent] = useState(0);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [finished, setFinished] = useState<Row | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const offsetRef = useRef(0);
  const deadlineRef = useRef(0);
  const timersRef = useRef<Record<string, number>>({});
  const finishedRef = useRef(false);

  const applySession = useCallback((data: Row) => {
    const nextSession = data.session as Row;
    setSession(nextSession);
    const serverNow = new Date(s(nextSession.serverNow)).getTime();
    if (Number.isFinite(serverNow)) offsetRef.current = serverNow - Date.now();
    deadlineRef.current = new Date(s(nextSession.deadlineAt)).getTime();
    const nextQuestions = (data.questions as Row[] | undefined) ?? [];
    setQuestions(nextQuestions);
    const nextAnswers: Record<string, AnswerValue> = {};
    for (const question of nextQuestions) {
      nextAnswers[s(question.id)] = (question.answer as AnswerValue) ?? null;
    }
    setAnswers(nextAnswers);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<Row>(`/api/exams/${s(exam.id)}/my-session`)
      .then((data) => {
        if (!active) return;
        if (!data.session || (data.session as Row).status !== 'in_progress') {
          finishedRef.current = true;
          void apiFetch<Row>(`/api/exams/${s(exam.id)}/my-result`)
            .then((result) => {
              if (active) setFinished(result);
            })
            .catch(() => {
              if (active) setFinished({ resultVisible: false, message: 'Ujian sudah selesai.' });
            });
        } else {
          applySession(data);
        }
      })
      .catch((err) => {
        if (active) setError(errText(err, 'Gagal memuat sesi ujian.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [exam.id, applySession]);

  const submitFinal = useCallback(
    async (auto: boolean) => {
      if (!session || finishedRef.current) return;
      finishedRef.current = true;
      setSubmitting(true);
      try {
        const result = await apiJson<Row>(
          `/api/exam-sessions/${s(session.id)}/submit`,
          'POST',
        );
        setFinished({ ...result, autoSubmitted: auto });
      } catch (err) {
        // Waktu habis di server: ambil hasil apa adanya.
        try {
          const result = await apiFetch<Row>(`/api/exams/${s(exam.id)}/my-result`);
          setFinished({ ...result, autoSubmitted: auto });
        } catch {
          finishedRef.current = false;
          setError(errText(err, 'Gagal mengirim jawaban. Coba lagi.'));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [session, exam.id],
  );

  // Timer dari deadlineAt dikoreksi serverNow.
  useEffect(() => {
    if (!session || finished) return;
    const tick = () => {
      const remaining = deadlineRef.current - (Date.now() + offsetRef.current);
      setRemainingMs(Math.max(0, remaining));
      if (remaining <= 0) void submitFinal(true);
    };
    tick();
    const interval = window.setInterval(tick, 500);
    return () => window.clearInterval(interval);
  }, [session, finished, submitFinal]);

  // Catat kejadian keluar tab/jendela ke server.
  useEffect(() => {
    if (!session || finished) return;
    const send = (kind: string) => {
      void apiJson(`/api/exam-sessions/${s(session.id)}/events`, 'POST', { kind }).catch(
        () => undefined,
      );
    };
    const onVisibility = () => {
      send(document.hidden ? 'visibility_hidden' : 'visibility_visible');
    };
    const onBlur = () => send('blur');
    const onFocus = () => send('focus');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [session, finished]);

  const saveAnswer = useCallback(
    (questionId: string, answer: AnswerValue) => {
      if (!session) return;
      window.clearTimeout(timersRef.current[questionId]);
      setSaveState((prev) => ({ ...prev, [questionId]: 'saving' }));
      timersRef.current[questionId] = window.setTimeout(() => {
        apiJson(`/api/exam-sessions/${s(session.id)}/answers/${questionId}`, 'PUT', {
          answer,
        })
          .then(() => setSaveState((prev) => ({ ...prev, [questionId]: 'saved' })))
          .catch((err) => {
            setSaveState((prev) => ({ ...prev, [questionId]: 'error' }));
            if (err && typeof err === 'object' && (err as Row).code === 'time_expired') {
              void submitFinal(true);
            }
          });
      }, 400);
    },
    [session, submitFinal],
  );

  function setAnswer(questionId: string, answer: AnswerValue) {
    setAnswers((prev) => ({ ...prev, [questionId]: answer }));
    saveAnswer(questionId, answer);
  }

  if (loading) {
    return <p className="loading-note" role="status">Memuat ruang ujian…</p>;
  }
  if (finished) {
    return (
      <div className="master">
        <PageHead title={s(exam.title)} description="Ujian selesai." />
        {finished.autoSubmitted === true && (
          <p className="alert alert-warn" role="status">
            Waktu habis — jawaban yang tersimpan terkirim otomatis.
          </p>
        )}
        <ResultView result={finished} />
        <div>
          <button type="button" className="btn btn-primary" onClick={onExit}>
            Kembali ke Daftar Ujian
          </button>
        </div>
      </div>
    );
  }
  if (error && !session) {
    return (
      <div className="master">
        <PageHead title={s(exam.title)} description="Ruang ujian" />
        <p className="alert alert-error" role="alert">{error}</p>
        <div>
          <button type="button" className="btn btn-ghost" onClick={onExit}>
            ← Kembali
          </button>
        </div>
      </div>
    );
  }

  const question = questions[current];
  const answeredCount = questions.filter((item) => isAnswered(answers[s(item.id)])).length;
  const unanswered = questions.length - answeredCount;
  const savingAny = Object.values(saveState).some((state) => state === 'saving');
  const errorAny = Object.entries(saveState).filter(([, state]) => state === 'error');
  const remainingSeconds = remainingMs === null ? null : Math.ceil(remainingMs / 1000);
  const timerLabel =
    remainingSeconds === null
      ? '—'
      : `${String(Math.floor(remainingSeconds / 3600)).padStart(2, '0')}:${String(
          Math.floor((remainingSeconds % 3600) / 60),
        ).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;

  function confirmSubmit() {
    const flaggedCount = flagged.size;
    const message =
      `Kirim jawaban final?${unanswered > 0 ? ` Masih ada ${unanswered} soal belum dijawab.` : ''}` +
      `${flaggedCount > 0 ? ` ${flaggedCount} soal ditandai ragu-ragu.` : ''}` +
      ' Setelah terkirim tidak bisa diubah.';
    if (window.confirm(message)) void submitFinal(false);
  }

  return (
    <div className="exam-room">
      <header className="exam-room-head">
        <div className="page-head-text">
          <h2 className="ellipsis">{s(exam.title)}</h2>
          <p>
            {s(exam.subjectName)} · terjawab {answeredCount}/{questions.length}
            {flagged.size > 0 ? ` · ragu-ragu ${flagged.size}` : ''}
          </p>
        </div>
        <div className="exam-room-tools">
          <span
            className={`save-indicator${errorAny.length ? ' save-error' : ''}`}
            role="status"
          >
            {errorAny.length
              ? 'Gagal menyimpan — periksa koneksi, ubah jawaban untuk coba lagi'
              : savingAny
                ? 'Menyimpan…'
                : 'Semua jawaban tersimpan'}
          </span>
          <span
            className={`exam-timer${remainingSeconds !== null && remainingSeconds < 300 ? ' timer-danger' : ''}`}
            role="timer"
            aria-label={`Sisa waktu ${timerLabel}`}
          >
            {timerLabel}
          </span>
        </div>
      </header>
      {error && <p className="alert alert-error" role="alert">{error}</p>}

      <div className="exam-room-body">
        <nav className="question-nav" aria-label="Navigasi nomor soal">
          {questions.map((item, index) => (
            <button
              key={s(item.id)}
              type="button"
              className={[
                'question-nav-btn',
                index === current ? 'aktif' : '',
                isAnswered(answers[s(item.id)]) ? 'answered' : '',
                flagged.has(s(item.id)) ? 'flagged' : '',
              ].join(' ')}
              aria-current={index === current ? 'true' : undefined}
              aria-label={`Soal ${s(item.number) || index + 1}${isAnswered(answers[s(item.id)]) ? ', sudah dijawab' : ''}${flagged.has(s(item.id)) ? ', ragu-ragu' : ''}`}
              onClick={() => setCurrent(index)}
            >
              {s(item.number) || index + 1}
            </button>
          ))}
          <div className="question-nav-legend">
            <span><i className="legend-dot answered" /> Terjawab</span>
            <span><i className="legend-dot flagged" /> Ragu-ragu</span>
          </div>
        </nav>

        {question && (
          <section className="exam-question" aria-label={`Soal ${s(question.number) || current + 1}`}>
            <div className="question-card-head">
              <span className="question-number">{s(question.number) || current + 1}</span>
              <span className="kind-badge">{typeLabel(s(question.type))}</span>
              <span className="status-badge st-neutral">{s(question.points)} poin</span>
              <button
                type="button"
                className={flagged.has(s(question.id)) ? 'btn btn-small btn-flag aktif' : 'btn btn-ghost btn-small btn-flag'}
                aria-pressed={flagged.has(s(question.id))}
                onClick={() =>
                  setFlagged((prev) => {
                    const next = new Set(prev);
                    if (next.has(s(question.id))) next.delete(s(question.id));
                    else next.add(s(question.id));
                    return next;
                  })
                }
              >
                {flagged.has(s(question.id)) ? '⚑ Ragu-ragu' : 'Tandai ragu-ragu'}
              </button>
            </div>
            <div className="question-stem exam-stem" dir="auto">
              <RichText text={s(question.stem)} />
            </div>
            {Boolean((question.image as Row | null)?.downloadUrl) && (
              <img
                className="question-image"
                src={s((question.image as Row).downloadUrl)}
                alt="Gambar soal"
              />
            )}
            <AnswerInput
              question={question}
              answer={answers[s(question.id)] ?? null}
              onChange={(answer) => setAnswer(s(question.id), answer)}
            />
            <p className="save-note" role="status">
              {saveState[s(question.id)] === 'saving'
                ? 'Menyimpan jawaban…'
                : saveState[s(question.id)] === 'error'
                  ? 'Gagal menyimpan — ubah jawaban untuk mencoba lagi.'
                  : saveState[s(question.id)] === 'saved'
                    ? 'Jawaban tersimpan.'
                    : ''}
            </p>
            <div className="exam-nav-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={current === 0}
                onClick={() => setCurrent((value) => Math.max(0, value - 1))}
              >
                ← Sebelumnya
              </button>
              {current < questions.length - 1 ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setCurrent((value) => Math.min(questions.length - 1, value + 1))}
                >
                  Berikutnya →
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={submitting}
                  onClick={confirmSubmit}
                >
                  {submitting ? 'Mengirim…' : 'Kirim Jawaban Final'}
                </button>
              )}
            </div>
            {current < questions.length - 1 && (
              <button
                type="button"
                className="btn btn-ghost btn-block"
                disabled={submitting}
                onClick={confirmSubmit}
              >
                {submitting ? 'Mengirim…' : `Kirim Jawaban Final${unanswered > 0 ? ` (${unanswered} belum dijawab)` : ''}`}
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function AnswerInput({
  question,
  answer,
  onChange,
}: {
  question: Row;
  answer: AnswerValue;
  onChange: (answer: AnswerValue) => void;
}) {
  const type = s(question.type);
  if (type === 'multiple_choice' || type === 'multiple_response') {
    const options = (question.options as Row[] | undefined) ?? [];
    const selected =
      type === 'multiple_choice'
        ? answer?.optionId
          ? [s(answer.optionId)]
          : []
        : ((answer?.optionIds as string[] | undefined) ?? []);
    return (
      <div className="answer-options" role={type === 'multiple_choice' ? 'radiogroup' : 'group'}>
        {options.map((option, index) => {
          const active = selected.includes(s(option.id));
          return (
            <button
              key={s(option.id)}
              type="button"
              role={type === 'multiple_choice' ? 'radio' : 'checkbox'}
              aria-checked={active}
              className={active ? 'answer-option aktif' : 'answer-option'}
              onClick={() => {
                if (type === 'multiple_choice') {
                  onChange({ optionId: s(option.id) });
                } else {
                  const next = active
                    ? selected.filter((id) => id !== s(option.id))
                    : [...selected, s(option.id)];
                  onChange({ optionIds: next });
                }
              }}
            >
              <span className="option-letter">{String.fromCharCode(65 + index)}</span>
              <span className="option-body" dir="auto">
                <RichText text={s(option.text)} />
                {Boolean(option.imageFileId) && (
                  <img
                    className="option-image"
                    src={`/api/files/${s(option.imageFileId)}`}
                    alt={`Gambar pilihan ${String.fromCharCode(65 + index)}`}
                    loading="lazy"
                  />
                )}
              </span>
            </button>
          );
        })}
      </div>
    );
  }
  if (type === 'true_false') {
    return (
      <div className="answer-options" role="radiogroup">
        {[
          { value: true, label: 'Benar' },
          { value: false, label: 'Salah' },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            role="radio"
            aria-checked={answer?.value === item.value}
            className={answer?.value === item.value ? 'answer-option aktif' : 'answer-option'}
            onClick={() => onChange({ value: item.value })}
          >
            <span className="option-letter">{item.value ? 'A' : 'B'}</span>
            {item.label}
          </button>
        ))}
      </div>
    );
  }
  if (type === 'matching') {
    const options = question.options as Row;
    const left = (options?.left as Row[] | undefined) ?? [];
    const right = (options?.right as Row[] | undefined) ?? [];
    const pairs = (answer?.pairs as Record<string, string> | undefined) ?? {};
    return (
      <div className="matching-input">
        {right.some((option) => Boolean(option.imageFileId)) && (
          <ol className="option-list">
            {right.map((option, rightIndex) => (
              <li key={s(option.id)}>
                <span className="option-letter">{String.fromCharCode(65 + rightIndex)}</span>
                <span className="option-body">
                  <RichText text={s(option.text)} />
                  {Boolean(option.imageFileId) && (
                    <img
                      className="option-image"
                      src={`/api/files/${s(option.imageFileId)}`}
                      alt={`Gambar pilihan pasangan ${String.fromCharCode(65 + rightIndex)}`}
                      loading="lazy"
                    />
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
        {left.map((item, index) => (
          <div key={s(item.id)} className="matching-row-input">
            <span className="matching-left" dir="auto">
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
            </span>
            <select
              aria-label={`Pasangan untuk ${s(item.text)}`}
              value={pairs[s(item.id)] ?? ''}
              onChange={(e) =>
                onChange({ pairs: { ...pairs, [s(item.id)]: e.target.value } })
              }
            >
              <option value="">— pilih pasangan —</option>
              {right.map((option, rightIndex) => (
                <option key={s(option.id)} value={s(option.id)}>
                  {String.fromCharCode(65 + rightIndex)}. {s(option.text)}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    );
  }
  if (type === 'short_answer') {
    return (
      <label className="answer-text">
        Jawaban singkat
        <input
          value={s(answer?.text)}
          onChange={(e) => onChange({ text: e.target.value })}
          dir="auto"
          autoComplete="off"
        />
      </label>
    );
  }
  return (
    <label className="answer-text">
      Jawaban essay
      <textarea
        rows={8}
        value={s(answer?.text)}
        onChange={(e) => onChange({ text: e.target.value })}
        dir="auto"
        placeholder="Tulis jawaban Anda di sini…"
      />
    </label>
  );
}

/* ================= Hasil siswa/orang tua ================= */

function ResultDialog({ exam, onClose }: { exam: Row; onClose: () => void }) {
  const [result, setResult] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<Row>(`/api/exams/${s(exam.id)}/my-result`)
      .then(setResult)
      .catch((err) => setError(errText(err, 'Gagal memuat hasil.')))
      .finally(() => setLoading(false));
  }, [exam.id]);

  return (
    <Dialog title={`Hasil — ${s(exam.title)}`} onClose={onClose} wide>
      <div className="dialog-body">
        {loading ? (
          <p className="loading-note" role="status">Memuat hasil…</p>
        ) : error ? (
          <p className="alert alert-error" role="alert">{error}</p>
        ) : result ? (
          <ResultView result={result} />
        ) : null}
      </div>
    </Dialog>
  );
}

export function ResultView({ result }: { result: Row }) {
  if (result.resultVisible !== true) {
    return (
      <section className="empty-state">
        <h3>Hasil belum ditampilkan</h3>
        <p>{s(result.message) || 'Nilai akan tampil sesuai kebijakan guru.'}</p>
      </section>
    );
  }
  const questions = (result.questions as Row[] | undefined) ?? [];
  return (
    <div className="result-view">
      <section className="result-score">
        <strong>{result.scorePercent === null || result.scorePercent === undefined ? '—' : s(result.scorePercent)}</strong>
        <span>
          Skor {s(result.scorePoints)}/{s(result.maxPoints)} poin
          {result.needsManualGrading === true
            ? ' · essay masih menunggu penilaian guru, skor bisa berubah'
            : ''}
        </span>
      </section>
      <div className="question-list">
        {questions.map((question, index) => (
          <article key={s(question.id) || index} className="question-card">
            <div className="question-card-head">
              <span className="question-number">{s(question.number) || index + 1}</span>
              <span className="kind-badge">{typeLabel(s(question.type))}</span>
              <span className="status-badge st-neutral">
                {question.score === null || question.score === undefined
                  ? `belum dinilai / ${s(question.points)}`
                  : `${s(question.score)}/${s(question.points)} poin`}
              </span>
              {question.isCorrect === true && <span className="status-badge st-graded">Benar</span>}
              {question.isCorrect === false && <span className="status-badge st-absent">Salah</span>}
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
            <p className="student-answer" dir="auto">
              <strong>Jawaban Anda:</strong> {answerSummary(question, question.answer)}
            </p>
            {question.correctAnswer !== null && question.correctAnswer !== undefined && (
              <p className="answer-key" dir="auto">
                Kunci: {answerSummary(question, question.correctAnswer)}
              </p>
            )}
            {Boolean(question.feedback) && (
              <p className="feedback-text" dir="auto">Umpan balik guru: “{s(question.feedback)}”</p>
            )}
            {Boolean(question.explanation) && (
              <p className="explanation" dir="auto">
                Pembahasan: <RichText text={s(question.explanation)} />
              </p>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
