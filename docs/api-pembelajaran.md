# Kontrak API Pembelajaran — Materi, Tugas, Bank Soal, CBT

Versi server 0.4.0. Dokumen ini kontrak untuk pekerja web: semua endpoint di
bawah sudah ada di server dan teruji (`apps/server/test/pembelajaran.test.mjs`).

## Ketentuan umum

- Semua endpoint wajib login (cookie sesi `lms_session`), kata sandi awal
  sudah diganti. Error selalu JSON Bahasa Indonesia:
  `{ "error": { "code": "...", "message": "...", "fields": { ... } } }`.
- Daftar (`GET` koleksi) menerima `?page=&pageSize=&search=` dan filter yang
  disebut per endpoint; respons `{ data, page, pageSize, total }`.
- Role: `system_admin`, `madrasah_admin` (admin), `principal` (kepala),
  `vice_curriculum` (waka), `teacher` (guru), `student` (siswa),
  `guardian` (orang tua), `treasurer` (bendahara — tanpa akses pembelajaran).
  Kepala + waka selalu **read-only** unitnya.
- Guru hanya menulis untuk mapel/rombel yang diajar
  (`teaching_assignments`/slot jadwal) atau rombel perwaliannya (guru kelas
  MI = semua mapel rombelnya). Siswa hanya rombelnya, orang tua hanya
  anaknya. Guard ditegakkan server; web cukup menyembunyikan menu.
- Tanggal-waktu payload/respons: ISO 8601 (mis. `2027-06-10T23:59:00+07:00`).

### Unggahan berkas (multipart)

Endpoint yang menerima berkas menerima **dua bentuk**:

1. `multipart/form-data`: field teks biasa + berkas di field **`file`**
   (juga menerima `image`/`attachment`). Field yang berisi JSON (diawali
   `{`/`[`) diurai server menjadi objek — pakai ini untuk `options`,
   `correctAnswer`, `classIds` bila mengirim multipart.
2. JSON biasa dengan `fileId`/`attachmentFileId`/`imageFileId` dari unggahan
   sebelumnya (`POST /api/files`). Berkas harus milik pengunggah (atau admin).

Batas ukuran: env `MAX_UPLOAD_MB` (bawaan 20 MB) per berkas. Tipe yang
diizinkan: PDF, JPG/JPEG/PNG/GIF/WebP, DOC/DOCX/XLS/XLSX/PPT/PPTX, TXT, CSV,
MP3, MP4 — divalidasi ekstensi + mime + magic bytes. Berkas disimpan dengan
nama acak di `DATA_DIR/uploads/...` dan **tidak pernah** disajikan statis;
unduhan hanya lewat `GET /api/files/:id` setelah hak diperiksa. Objek berkas
di respons: `{ id, originalName, mimeType, sizeBytes, downloadUrl }` —
web memakai `downloadUrl` apa adanya.

| Metode | Endpoint | Role | Keterangan |
|---|---|---|---|
| POST | `/api/files` | admin, guru, siswa, ortu | Multipart field `file`. Respons 201 `{ data: berkas }`. |
| GET | `/api/files/:id` | sesuai hak entitas terkait | Unduh berkas (attachment). 403 bila tidak berhak. |
| DELETE | `/api/files/:id` | pemilik/admin | 409 bila masih dipakai materi/tugas/soal. |

## Materi

Sasaran materi: `classId` terisi = satu rombel; `classId` kosong +
`gradeLevel` terisi = semua rombel tingkat itu di unit; keduanya kosong =
seluruh unit. `kind`: `file` (unggah/`fileId`), `link` (`url` http/https),
`text` (`body`). `status`: `draft` (hanya penulis/admin/kepala/waka) atau
`published`. Materi terbit bisa dibaca guru seunit (kolaborasi); menulis
tetap dibatasi mapel/rombel ajar.

| Metode | Endpoint | Role | Payload / filter |
|---|---|---|---|
| GET | `/api/materials` | semua kecuali bendahara | `search, unitId, subjectId, classId, status, kind` |
| POST | `/api/materials` | admin, guru | `{ title, description?, subjectId, unitId?, classId?, gradeLevel?, kind, url?, body?, status?, fileId? }` atau multipart + `file`. `unitId` boleh kosong bila `classId` terisi. |
| GET | `/api/materials/:id` | sesuai sasaran | |
| PUT | `/api/materials/:id` | penulis/admin | Sama seperti POST (parsial). Ganti berkas: kirim `file` baru atau `fileId`; `fileId: null` melepas. |
| DELETE | `/api/materials/:id` | penulis/admin | Berkas ikut terhapus bila tidak dirujuk lain. |

Objek materi memuat `unitId/unitName/unitLevel, subjectId/subjectName/
subjectCode/subjectCategory, classId/className, gradeLevel, teacherId/
teacherName, title, description, kind, url, body, status, file, createdAt,
updatedAt`.

## Tugas dan pengumpulan

Tugas per rombel+mapel; `classIds: [...]` membuat satu tugas per rombel
sekaligus (respons `{ data: [...] }`), `classId` tunggal respons
`{ data: tugas }`. Lampiran opsional (`file` multipart atau
`attachmentFileId`). `dueAt`, `allowLate` (bawaan true), `maxScore` (bawaan
100), `status` draft/published.

Status pengumpulan terhitung: `not_submitted` (belum), `submitted`
(kumpul), `late` (terlambat), `graded` (dinilai).

| Metode | Endpoint | Role | Payload / respons |
|---|---|---|---|
| GET | `/api/assignments` | semua kecuali bendahara | Filter `search, unitId, subjectId, classId, status`. Siswa/ortu: tiap tugas berisi `mySubmission`, `mySubmissions`, `myStatus`. Guru/admin/kepala/waka: `submissionSummary { submitted, graded, students }`. |
| POST | `/api/assignments` | admin, guru | `{ title, instructions?, subjectId, classId \| classIds, dueAt, allowLate?, maxScore?, status? }` + lampiran opsional. |
| GET | `/api/assignments/:id` | sesuai rombel | Siswa/ortu berisi `mySubmission/myStatus` (nilai + `feedback` bila sudah dinilai). |
| PUT | `/api/assignments/:id` | penulis/admin | Parsial; lampiran diganti lewat `file`/`attachmentFileId` (`null` melepas). |
| DELETE | `/api/assignments/:id` | penulis/admin | Pengumpulan + berkasnya ikut terhapus. |
| POST | `/api/assignments/:id/submissions` | siswa; ortu khusus anak **MI** | `{ text?, studentId? }` atau multipart + `file` (foto/PDF). Ortu wajib `studentId` bila anak lebih dari satu. Revisi mengganti isi dan **mengosongkan nilai lama**. Lewat tenggat: diterima + `isLate: true` bila `allowLate`, selain itu 409 `deadline_passed`. |
| GET | `/api/assignments/:id/submissions` | admin, kepala, waka, guru kelas/mapel | `{ assignment, data: [{ studentId, studentName, nisn, nis, status, submission }], summary }` — semua siswa rombel, termasuk yang belum kumpul. |
| PUT | `/api/assignments/:id/submissions/:submissionId/grade` | guru pemilik/pengampu, admin | `{ score, feedback? }`, `0 ≤ score ≤ maxScore`. |
| POST | `/api/assignments/:id/submissions/grade-bulk` | sama | `{ items: [{ submissionId, score, feedback? }] }` → `{ data, errors, graded }`. |

Objek pengumpulan: `{ id, assignmentId, studentId, studentName, nisn, nis,
submittedBy, submittedByRole: "student"|"guardian", text, file, submittedAt,
isLate, score, feedback, gradedBy, gradedAt, status }`. `score`/`maxScore`
tersimpan siap buku nilai.

## Bank soal

Bank per mapel + jenjang (`level`: MI/MTs/MA). `visibility: "private"` milik
guru; `"unit"` bersama satu unit (`unitId` wajib) — guru seunit boleh
membaca/memakai untuk ujian, mengubah tetap pemilik/admin. Kepala/waka
read-only bank unitnya. Siswa/ortu/bendahara tidak ada akses.

### Bentuk soal per tipe

`options` dan `correctAnswer` JSON terstruktur, divalidasi server. Jawaban
siswa memakai bentuk yang sama (isian/essay: `{ text }`). `stem` disimpan apa
adanya, termasuk teks Arab RTL/harakat — web menampilkan dengan `dir="auto"`.

| `type` | `options` | `correctAnswer` |
|---|---|---|
| `multiple_choice` | `[{ id, text }, …]` (≥2) | `{ optionId }` |
| `multiple_response` | `[{ id, text }, …]` (≥2) | `{ optionIds: [...] }` |
| `true_false` | otomatis Benar/Salah | `{ value: true\|false }` |
| `matching` | `{ left: [{id,text}], right: [{id,text}] }` (sama banyak, ≥2) | `{ pairs: { leftId: rightId } }` |
| `short_answer` | `[]` | `{ answers: ["lima", "5"] }` alternatif yang diterima |
| `essay` | `[]` | `null` (dinilai guru) |

Field lain: `explanation?`, `difficulty: mudah|sedang|sulit` (bawaan
sedang), `points` (bawaan 1), gambar opsional (`file` multipart gambar atau
`imageFileId`). Soal yang sudah dipakai ujian **terkunci** ubah/hapus
(409 `question_locked`) — duplikat dulu.

**Skor objektif**: PG/benar-salah penuh atau 0. PG kompleks parsial:
`max(0, (benarDipilih − salahDipilih) / totalBenar) × poin`. Menjodohkan
parsial per pasangan benar. Isian singkat dinormalisasi (huruf kecil, spasi,
tanda baca, harakat Arab, diakritik) lalu dicocokkan ke `answers`.

| Metode | Endpoint | Role | Keterangan |
|---|---|---|---|
| GET | `/api/question-banks` | admin, kepala, waka, guru | Filter `search, unitId, subjectId, level`. Tiap bank berisi `questionCount`. |
| POST | `/api/question-banks` | admin, guru | `{ name, description?, subjectId, level, unitId?, visibility }` |
| GET/PUT/DELETE | `/api/question-banks/:id` | baca: sesuai visibilitas; ubah/hapus: pemilik/admin | Hapus 409 bila ada soal terpakai ujian. |
| GET | `/api/question-banks/:id/questions` | pembaca bank | Filter `search, type, difficulty`. Soal berisi `usedInExam`, `image`. |
| POST | `/api/question-banks/:id/questions` | pemilik/admin | Bentuk soal di atas; multipart untuk gambar. |
| PUT/DELETE | `/api/questions/:id` | pemilik/admin | 409 bila terkunci. |
| POST | `/api/questions/:id/duplicate` | pembaca bank asal + pemilik bank tujuan | `{ bankId? }` (bawaan bank yang sama) → soal baru bebas edit. |
| GET | `/api/question-banks/import-template?format=csv\|xlsx\|docx` | staf | Template impor + contoh semua tipe (docx = templat Word). |
| POST | `/api/question-banks/:id/import/preview?format=&filename=` | pemilik/admin | Body mentah berkas CSV/XLSX. Respons `{ bank, rows: [{ rowNumber, data, valid, errors, question }], summary }`. |
| POST | `/api/question-banks/:id/import/confirm?...` | pemilik/admin | Sama; baris valid diimpor, gagal dilewati. `{ imported, skipped, summary, rows }`. |
| POST | `/api/question-banks/:id/import-word/preview?filename=` | pemilik/admin | Body mentah .docx (maks 20 MB, 500 soal). Parse nomor/pilihan A-E/kunci `*` atau `Kunci:`/penanda tipe/bacaan bersama/gambar tertanam/OMML; gambar disimpan sebagai berkas milik pengunggah. Respons `{ bank, filename, rows: [{ number, status: siap\|perlu_dicek\|gagal, errors, warnings, duplicate, question }], summary }`. `question` berbentuk payload soal + `topic`, `imageFileId`, opsi boleh `imageFileId`. |
| POST | `/api/question-banks/:id/import-word/confirm` | pemilik/admin | JSON `{ filename, topic?, difficulty?, rows: [{ number, include, question }] }` hasil perbaikan pratinjau. Baris tidak dipilih/tidak valid dilewati dan dilaporkan. `{ imported, skipped, results }`. Audit `import_word`. |
| GET | `/api/question-banks/:id/export?format=csv\|xlsx` | pembaca bank | Format sama dengan template (bisa diimpor kembali). |

Kolom template: `tipe, soal, opsi, jawaban_benar, pembahasan,
tingkat_kesulitan, poin`. `tipe`: `pilihan_ganda`, `pg_kompleks`,
`benar_salah`, `menjodohkan`, `isian_singkat`, `essay`. `opsi` dipisah `|`;
menjodohkan `kiri=kanan|kiri=kanan`. `jawaban_benar`: huruf (`B`), PG
kompleks `A,C`, benar-salah `benar`/`salah`, isian alternatif dipisah `|`.
Impor Word (.docx) **belum** ada di batch ini.

## CBT / ujian

Ujian per mapel, bisa multi-rombel (`classIds`, satu unit). Soal dipilih
manual (`questionIds`) dan/atau acak (`random: { bankId, count, type?,
difficulty? }` atau daftarnya), lalu **di-snapshot**: mengubah bank tidak
mengubah ujian. Terbit menghasilkan `token` 6 karakter. `showResult`:
`immediate` (setelah kumpul), `after_close` (setelah ditutup/jendela lewat),
`never`. Satu sesi per siswa per ujian; guru bisa mereset sesi.

| Metode | Endpoint | Role | Keterangan |
|---|---|---|---|
| GET | `/api/exams` | semua kecuali bendahara | Filter `search, unitId, subjectId, classId, status`. Siswa/ortu: hanya terbit rombelnya, **tanpa token**, berisi `mySessions`. `phase`: draft/scheduled/open/ended/closed. |
| POST | `/api/exams` | admin, guru | `{ title, description?, subjectId, classIds, startsAt, endsAt, durationMinutes, shuffleQuestions?, shuffleOptions?, showResult?, questionIds?, random? }` → draf. |
| GET | `/api/exams/:id` | staf terkait / siswa-ortu rombel | Siswa/ortu tanpa token. |
| PUT | `/api/exams/:id` | penulis/admin | Draf: semua termasuk `classIds/questionIds/random`. Terbit: hanya metadata/jendela/kebijakan. |
| DELETE | `/api/exams/:id` | penulis/admin | 409 bila sudah ada sesi siswa. |
| POST | `/api/exams/:id/publish` | penulis/admin | Validasi soal+rombel ada; respons berisi `token` untuk dibagikan ke siswa. |
| POST | `/api/exams/:id/token` | penulis/admin | Ganti token ujian terbit (token lama langsung tidak berlaku). |
| POST | `/api/exams/:id/close` | penulis/admin | Sesi berjalan ditutup + dinilai dari jawaban tersimpan. |
| GET | `/api/exams/:id/questions` | staf terkait | Soal snapshot **dengan kunci** (untuk guru). |
| POST | `/api/exams/:id/enter` | siswa | `{ token }`. Di luar jendela 409, token salah 403 `invalid_token`, sudah kumpul 409 `already_submitted`. Respons sesi (di bawah). Masuk lagi saat sesi berjalan = melanjutkan. |
| GET | `/api/exams/:id/my-session` | siswa | Lanjutkan setelah refresh/putus, tanpa token. |
| PUT | `/api/exam-sessions/:sessionId/answers/:examQuestionId` | siswa pemilik | Autosave `{ answer }` bentuk per tipe. Waktu habis → 409 `time_expired`, sesi ditutup server, jawaban tersimpan tetap dinilai. |
| POST | `/api/exam-sessions/:sessionId/submit` | siswa pemilik | Kumpul final → respons hasil sesuai `showResult`. |
| POST | `/api/exam-sessions/:sessionId/events` | siswa pemilik | `{ kind, detail? }`; kind: `blur, focus, visibility_hidden, visibility_visible, fullscreen_exit, copy, paste, other`. |
| GET | `/api/exams/:id/my-result?studentId=` | siswa, ortu | Hasil bila kebijakan mengizinkan; selain itu `resultVisible: false` + `message`, tanpa nilai/kunci. |
| GET | `/api/exams/:id/results` | staf terkait | Rekap roster: `{ exam, data: [{ studentId, studentName, nisn, nis, className, sessionId, status: not_started\|in_progress\|submitted\|expired, scorePoints, maxPoints, scorePercent, needsManualGrading, suspiciousEventCount }], summary }`. |
| GET | `/api/exams/:id/analysis` | staf terkait | Per soal: `answeredCount, correctCount, percentCorrect, averageScore, finishedSessions`. |
| GET | `/api/exams/:id/events?sessionId=` | staf terkait | Kejadian anti-cheat tercatat. |
| GET | `/api/exams/:id/export?format=csv\|xlsx` | staf terkait | Rekap hasil. |
| GET | `/api/exam-sessions/:sessionId/answers` | staf terkait | Jawaban satu siswa + kunci (untuk nilai essay). |
| PUT | `/api/exam-sessions/:sessionId/answers/:examQuestionId/grade` | penulis/admin | Nilai essay `{ score, feedback? }` (0..poin soal); total dihitung ulang. Soal objektif 409. |
| DELETE | `/api/exam-sessions/:sessionId` | penulis/admin | Reset sesi (kesempatan ulang). |

Respons sesi (`enter`/`my-session`):

```json
{
  "exam": { "...": "tanpa token" },
  "session": { "id": "...", "status": "in_progress", "startedAt": "...",
               "deadlineAt": "...", "serverNow": "..." },
  "questions": [
    { "id": "...", "number": 1, "type": "multiple_choice", "stem": "...",
      "options": [{ "id": "B", "text": "..." }], "points": 1,
      "image": { "id": "...", "downloadUrl": "/api/files/..." },
      "answer": null }
  ]
}
```

- Urutan soal/pilihan (termasuk kolom kanan menjodohkan) diacak
  **deterministik per sesi** dan dibekukan: refresh tidak mengacak ulang.
  Web menampilkan urutan apa adanya; `number` adalah nomor tampil.
- `deadlineAt = min(mulai + durationMinutes, endsAt)`. Hitung mundur dari
  `deadlineAt` terhadap jam server (`serverNow` untuk koreksi jam perangkat).
- Kunci jawaban dan pembahasan **tidak pernah** ada di respons sesi; hanya
  muncul di hasil bila `showResult` mengizinkan. Hasil berisi
  `scorePoints, maxPoints, scorePercent, needsManualGrading` dan per soal
  `answer, correctAnswer, explanation, score, isCorrect, feedback`.
- Essay belum dinilai: `needsManualGrading: true`, skor sementara hanya dari
  soal objektif (+ essay yang sudah dinilai).
