# Kontrak API Buku Nilai dan Ekspor Kompatibel Template RDM

Dokumen ini kontrak untuk pekerja web: semua endpoint di bawah sudah ada di
server dan teruji (`apps/server/test/bukuNilai.test.mjs`, 9 tes).

Bahasa produk yang wajib dipakai di UI: **"kompatibel template RDM"** —
bukan "terintegrasi resmi RDM/EMIS". RDM adalah aplikasi yang diunduh dan
dipasang sendiri oleh madrasah; guru/operator mengunggah berkas template
nilai ke instalasi RDM madrasah itu. Tidak ada API resmi RDM/EMIS dan
database RDM lokal tidak terdokumentasi, jadi aplikasi ini **tidak**
menulis database RDM dan **tidak** mengotomasi login apa pun. Hasilnya
berkas Excel yang diunggah dan diverifikasi manusia (operator).
**Ekspor bawaan bukan format resmi RDM** — itu rekap buku nilai biasa.

## Ketentuan umum

- Semua endpoint wajib login (cookie sesi `lms_session`), kata sandi awal
  sudah diganti. Error selalu JSON Bahasa Indonesia:
  `{ "error": { "code": "...", "message": "...", "fields": { ... } } }`.
- Role: `system_admin`, `madrasah_admin` (admin), `principal` (kepala),
  `vice_curriculum` (waka), `teacher` (guru), `student` (siswa),
  `guardian` (orang tua), `treasurer` (bendahara — tanpa akses buku nilai
  dan RDM, selalu 403).
- `semesterId` boleh dikosongkan di hampir semua endpoint: server memakai
  semester aktif tahun ajaran rombel itu. Bila semester aktif belum diatur,
  error 409 `setup_required`. `semesterId` yang bukan semester tahun ajaran
  rombel ditolak 400.
- Angka nilai boleh dikirim sebagai number atau string; koma desimal
  diterima (`"81,5"`).

## Desain nilai akhir (penting untuk UI)

- Komponen berstatus `published` saja yang **dihitung**; komponen `draft`
  belum dihitung dan tidak tampil ke siswa/orang tua.
- Nilai akhir dihitung **live**: tiap nilai dinormalisasi
  `score / maxScore * 100`, lalu rata-rata berbobot `weight`.
- Nilai kosong: `emptyPolicy: "ignore"` (bawaan) mengabaikannya dari
  pembagi dan menandai `incomplete: true`; `"zero"` menghitungnya 0
  (tetap `incomplete: true`).
- Pembulatan `rounding`: `"integer"` (bawaan), `"one_decimal"`, `"none"`
  (dua desimal).
- Predikat dari nilai efektif: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, E < 60.
- `belowKktp` bila nilai efektif < KKTP mapel. Per sel komponen juga ada
  `belowKktp` terhadap KKTP komponen (`component.kktp`, bila kosong memakai
  KKTP mapel).
- **Snapshot**: `final_grades` ditulis saat publish, lock, remedial, dan
  pengisian deskripsi. Siswa/orang tua hanya membaca snapshot yang sudah
  diterbitkan; perubahan sesudah terbit tidak bocor sebelum diterbitkan
  ulang. Respons buku nilai memuat `summary.snapshotStale: true` bila ada
  perubahan komponen/nilai sesudah publish terakhir — UI tampilkan
  peringatan "terbitkan ulang".
- **Remedial**: `finalAfterRemedial = max(final, min(remedial, KKTP))` —
  tidak menurunkan nilai, hasil akhir paling tinggi KKTP.
- **Kunci**: hanya admin, wajib `reason`. Saat terkunci semua ubah
  komponen/nilai/pengaturan/remedial/deskripsi ditolak 409 `locked`;
  publish/unpublish tetap boleh. Buka kunci juga admin + alasan. Semua
  tercatat di audit.
- Kurikulum Merdeka: komponen `kind: "sumatif_tp"` dengan `tpLabel`
  (label Tujuan Pembelajaran) dan `kktp` per komponen; `kind: "sas"` untuk
  Sumatif Akhir Semester. Kind lain: `formatif`, `sumatif`, `tugas`,
  `pts`, `pas`, `praktik`, `proyek`, `lainnya`.

## Guard per peran

| Aksi | Admin | Kepala/Waka | Guru pengampu | Wali kelas MTs/MA | Wali MI (guru kelas) | Siswa | Orang tua | Bendahara |
|---|---|---|---|---|---|---|---|---|
| Buku nilai rombel+mapel (baca) | unitnya | unitnya | mapel/rombel ajar | rombelnya (semua mapel) | rombelnya | 403 | 403 | 403 |
| Ubah komponen/nilai/pengaturan/publish/remedial/deskripsi/sync/impor | unitnya | 403 read-only | mapel/rombel ajar | 403 (kecuali mapel yang diajar) | semua mapel rombelnya | 403 | 403 | 403 |
| Lock/unlock | ya + alasan | 403 | 403 | 403 | 403 | 403 | 403 | 403 |
| Leger rombel (semua mapel) | unitnya | unitnya | 403 bila bukan wali | rombelnya | rombelnya | 403 | 403 | 403 |
| Rekap satu siswa (semua mapel) | unitnya | unitnya | 403 bila bukan wali | siswa rombelnya | siswa rombelnya | dirinya, terbit saja | anaknya, terbit saja | 403 |
| `/api/grades/my` | 403 | 403 | 403 | 403 | 403 | dirinya | anak-anaknya | 403 |
| Ekspor buku nilai bawaan | unitnya | unitnya | mapel/rombel ajar | rombelnya | rombelnya | 403 | 403 | 403 |
| Template/pemetaan RDM (unggah/ubah) | unitnya | 403 read-only | mapel yang diajar di unit | sesuai mapel ajar | sesuai mapel ajar | 403 | 403 | 403 |
| Pratinjau/ekspor RDM | unitnya | unitnya | mapel/rombel ajar | rombelnya | rombelnya | 403 | 403 | 403 |
| Antrean ekspor: lihat/unduh ulang | unitnya | unitnya | ekspor sendiri + mapel/rombel ajar | rombelnya | rombelnya | 403 | 403 | 403 |
| Antrean ekspor: tandai status | unitnya | 403 | pengekspor/pengampu/wali | rombelnya | rombelnya | 403 | 403 | 403 |

Guru pengampu ditentukan `teaching_assignments` atau slot jadwal untuk
rombel+mapel itu. Guard ditegakkan server; web cukup menyembunyikan menu.

## Buku nilai

### Membaca satu buku nilai

`GET /api/grades/gradebook?classId=&subjectId=&semesterId=` (staf terkait)

```json
{
  "class": { "id": "...", "name": "7A", "gradeLevel": 7, "unitId": "...",
             "unitLevel": "MTs", "homeroomTeacherId": "..." },
  "subject": { "id": "...", "code": "MTK", "name": "Matematika", "category": "general" },
  "semesterId": "...",
  "canWrite": true,
  "isHomeroom": true,
  "settings": {
    "id": "...", "exists": true, "kktp": 75, "rounding": "integer",
    "emptyPolicy": "ignore", "published": false, "publishedAt": null,
    "locked": false, "lockedAt": null, "lockReason": null
  },
  "components": [
    { "id": "...", "name": "Sumatif TP Bilangan Bulat", "kind": "sumatif_tp",
      "kindLabel": "Sumatif per TP", "weight": 1, "maxScore": 100,
      "tpLabel": "TP 3.1 ...", "kktp": 70, "source": "manual",
      "sourceId": null, "status": "published", "teacherId": "..." }
  ],
  "students": [
    { "studentId": "...", "studentName": "...", "nisn": "0000000003",
      "nis": "MTS-001",
      "entries": {
        "<componentId>": { "entryId": "...", "score": 80, "normalized": 80,
          "note": null, "isOverride": false, "sourceScore": null,
          "belowKktp": false }
      },
      "finalScore": 85, "remedialScore": null, "finalAfterRemedial": null,
      "effectiveScore": 85, "predicate": "B", "belowKktp": false,
      "incomplete": false, "description": null,
      "snapshot": null }
  ],
  "summary": { "students": 2, "components": 4, "publishedComponents": 3,
               "belowKktp": 1, "incomplete": 0, "snapshotStale": false },
  "belowKktpStudents": [
    { "studentId": "...", "studentName": "...", "effectiveScore": 60, "kktp": 75 }
  ]
}
```

`snapshot` terisi bila pernah publish/lock/remedial/deskripsi:
`{ finalScore, predicate, finalAfterRemedial, belowKktp, incomplete,
published, lockedAt, computedAt }`.

| Metode | Endpoint | Payload / keterangan |
|---|---|---|
| GET | `/api/grades/components?classId=&subjectId=&semesterId=` | `{ data: [komponen], semesterId }` |
| POST | `/api/grades/components` | `{ classId, subjectId, semesterId?, name, kind?, weight?, maxScore?, tpLabel?, kktp?, status? }` → 201 `{ data: komponen }`. Bawaan: kind `lainnya`, weight 1, maxScore 100, status `draft`. `kktp: null` = ikut KKTP mapel. Komponen sumber tugas/CBT tidak bisa dibuat di sini (400, pakai sync). |
| PUT | `/api/grades/components/:id` | Parsial: `name, kind, weight, maxScore, tpLabel, kktp, status`. Menurunkan maxScore di bawah nilai tertinggi yang ada → 409. maxScore komponen sumber tidak bisa diubah manual → 409. |
| DELETE | `/api/grades/components/:id` | Menghapus komponen + nilainya. `{ ok: true, deletedEntries }` |
| GET | `/api/grades/settings?classId=&subjectId=&semesterId=` | `{ data: settings + classId/subjectId/semesterId/canWrite }`. Belum pernah diatur: `exists: false` dengan bawaan KKTP 75, integer, ignore. |
| PUT | `/api/grades/settings` | `{ classId, subjectId, semesterId?, kktp?, rounding?, emptyPolicy? }` |
| POST | `/api/grades/entries/bulk` | `{ componentId, items: [{ studentId, score, note?, override? }] }`. `score: null` mengosongkan. Maks 500. Respons `{ data: [entry], errors: [{ studentId, message }], saved }` — yang valid tetap tersimpan. Mengubah manual nilai komponen sumber menandai `isOverride: true`; kirim `override: false` untuk melepas override (sinkron berikutnya menimpa lagi). |
| GET | `/api/grades/import-template?format=csv\|xlsx&classId=&subjectId=` | Template impor nilai `nisn,nis,nama,nilai,catatan`; dengan classId+subjectId terisi roster rombel. |
| POST | `/api/grades/components/:id/import/preview?format=csv\|xlsx&filename=` | Body mentah berkas (bukan multipart), pola sama impor master/bank soal. Kolom wajib `nilai` + salah satu `nisn`/`nis`/`nama`. Respons `{ component, summary: { total, valid, invalid }, rows: [{ rowNumber, data, valid, errors, studentId, studentName, score }] }`. |
| POST | `/api/grades/components/:id/import/confirm?...` | Sama; hanya baris valid disimpan. `summary: { total, saved, invalid }`. |
| GET | `/api/grades/sync-sources?classId=&subjectId=&semesterId=` | `{ assignments: [{ id, title, maxScore, status, dueAt, gradedCount, componentId, alreadySynced }], exams: [{ id, title, status, startsAt, endsAt, gradedCount, needsManualGradingCount, componentId, alreadySynced }] }` |
| POST | `/api/grades/sync` | Lihat di bawah. |
| POST | `/api/grades/descriptions/generate` | `{ classId, subjectId, semesterId?, studentIds? }` → `{ data: [{ studentId, studentName, currentDescription, suggestedDescription }] }`. Hanya usulan templat kalimat dari capaian tertinggi/terendah; tidak menyimpan. |
| POST | `/api/grades/descriptions/bulk` | `{ classId, subjectId, semesterId?, items: [{ studentId, description }] }` → `{ data, errors, saved }` |
| POST | `/api/grades/remedial/bulk` | `{ classId, subjectId, semesterId?, items: [{ studentId, remedialScore }] }` (`null` menghapus remedial) → `{ data: [{ studentId, remedialScore, finalAfterRemedial }], errors, saved }` |
| POST | `/api/grades/publish` | `{ classId, subjectId, semesterId? }` → `{ data: gradebook }`. Snapshot semua siswa, siswa/orang tua mulai melihat. |
| POST | `/api/grades/unpublish` | Sama; snapshot disembunyikan lagi dari siswa/orang tua. |
| POST | `/api/grades/lock` | Admin saja, `{ classId, subjectId, semesterId?, reason }` wajib alasan. Membekukan snapshot; status terbit tidak berubah. |
| POST | `/api/grades/unlock` | Admin saja, wajib `reason`. |
| GET | `/api/grades/leger?classId=&semesterId=` | Semua mapel rombel: `{ class, semesterId, subjects: [{ id, code, name, category, kktp, published, locked, snapshotStale, belowKktp }], students: [{ studentId, studentName, nisn, nis, subjects: { "<subjectId>": { finalScore, predicate, belowKktp, incomplete, published, remedialScore } }, average, belowKktpCount, incompleteCount }] }`. Mapel = gabungan penugasan, jadwal, dan yang sudah punya komponen/pengaturan/snapshot semester itu. |
| GET | `/api/grades/students/:studentId/recap?semesterId=` | `{ student, semesterId, subjects: [{ subjectId, subjectCode, subjectName, kktp, published, locked, finalScore, predicate, belowKktp, incomplete, remedialScore, description, components: [{ componentId, name, kind, kindLabel, weight, maxScore, tpLabel, kktp, status, score, normalized }] }], average }`. Untuk siswa/orang tua hanya mapel terbit + komponen published. |
| GET | `/api/grades/my?semesterId=&studentId=` | Siswa: dirinya. Orang tua: semua anaknya (atau satu `studentId` anaknya). `{ data: [rekap terbit per siswa] }`. Mapel belum terbit tidak muncul sama sekali. |
| GET | `/api/grades/export?classId=&subjectId=&semesterId=&format=xlsx\|csv` | Ekspor bawaan per mapel (bukan format resmi RDM). Kolom `nisn,nis,nama,rombel,<komponen...>,nilai_akhir,predikat,deskripsi,keterangan`; komponen draf berlabel `(draf)`. Nilai akhir = snapshot bila terbit/terkunci, selain itu live. |
| GET | `/api/grades/audit?classId=&subjectId=&semesterId=&limit=` | `{ data: [{ id, action, entityType, entityId, studentId, studentName, oldData, newData, reason, actorName, actorRole, createdAt }] }` terbaru dulu, limit bawaan 50 maks 200. Action: `create_component`, `update_component`, `delete_component`, `update_entry`, `import_entry`, `sync_component`, `update_settings`, `publish`, `unpublish`, `lock`, `unlock`, `remedial`, `description`, `export_default`, `export_rdm`. |

### Sinkronisasi tugas/CBT

`POST /api/grades/sync`
`{ classId, subjectId, semesterId?, source: "assignment"|"exam", sourceId,
   name?, kind?, weight?, tpLabel?, kktp?, status? }`

- Tugas: nilai dari `submissions.score`, `maxScore` komponen =
  `assignments.max_score`. Tugas harus milik rombel+mapel itu.
- CBT: nilai dari `exam_sessions.score_percent` (0–100) sesi
  `submitted`/`expired`, `maxScore` komponen 100. Ujian harus untuk rombel
  itu dan mapel itu. Sesi yang masih butuh koreksi essay tetap ditarik
  dengan persen sementaranya dan dihitung di `needsManualGrading`.
- Komponen sumber yang sama untuk rombel+mapel+semester yang sama **tidak
  pernah digandakan**; sinkron ulang memperbarui nilai. Bawaan komponen
  baru: status `published`, kind `tugas` (tugas) / `sumatif` (CBT),
  weight 1, nama = judul sumber.
- Nilai yang diubah manual (`isOverride`) **tidak ditimpa**; dilaporkan di
  `skippedOverride` dan `sourceScore` diperbarui untuk perbandingan.
- Respons: `{ component, created, source, sourceId, inserted, updated,
  unchanged, skippedOverride: [{ studentId, score, sourceScore }],
  skippedNotInClass, needsManualGrading, gradedInSource }`.

## Ekspor kompatibel template RDM

### Batasan format (wajib ditampilkan jujur di UI)

Library Excel server (`read-excel-file`/`write-excel-file`) hanya membaca
dan menulis **nilai sel**. Ekspor mempertahankan nama sheet, urutan
baris/kolom, baris sebelum header, dan isi sel template (termasuk sheet
lain), tetapi **tidak** mempertahankan warna/font, lebar kolom, sel
gabungan (merge), rumus (terbaca sebagai hasil hitung terakhir), format
angka, dan validasi data. Operator wajib memeriksa berkas hasil ekspor
sebelum mengunggahnya ke instalasi RDM madrasah. NISN yang di template
disimpan sebagai angka kehilangan nol depannya di Excel itu sendiri;
pencocokan server membandingkan NISN/NIS tanpa nol depan agar tetap cocok,
dan NISN hasil ekspor ditulis sebagai teks persis dari data siswa.

Perilaku baris saat ekspor:

- Baris template yang cocok dengan siswa aplikasi: kolom terpetakan diisi
  nilai aplikasi; kolom tidak terpetakan/`keep` mempertahankan isi template.
- Baris template yang tidak ada di aplikasi: **dipertahankan apa adanya**
  dan dilaporkan di `matchReport.templateRowsNotInApp` (operator yang
  memutuskan menghapusnya).
- Siswa aplikasi yang tidak ada di template: **ditambahkan sebagai baris
  baru di akhir** dan dilaporkan di
  `matchReport.appStudentsNotInTemplate`, agar tidak ada nilai hilang
  diam-diam.
- Nilai yang dipakai: snapshot bila terbit/terkunci, selain itu hitungan
  live; pratinjau memberi `warnings` (belum terbit, snapshot basi, belum
  lengkap, di bawah KKTP, komponen rombel lain, belum ada SAS).

### Template

| Metode | Endpoint | Payload / keterangan |
|---|---|---|
| GET | `/api/rdm/templates?unitId=&semesterId=&subjectId=` | `{ data: [template], fieldLabels }`. Tanpa unitId dibatasi cakupan peran. Filter subjectId juga memuat template umum (`subjectId: null`). |
| POST | `/api/rdm/templates` | Multipart: field `file` (.xlsx wajib) + `unitId` wajib, `subjectId?`, `semesterId?`, `name?`, `sheetName?` (bawaan sheet pertama), `headerRow?` (1-based, bawaan 1). → 201 `{ data: template }`. Berkas asli disimpan terdaftar; semua sheet disimpan. |
| GET | `/api/rdm/templates/:id` | `{ data: template + templateRows }` |
| PUT | `/api/rdm/templates/:id` | `{ name?, subjectId?, sheetName?, headerRow? }` — ganti sheet/baris header menurunkan ulang `headers` dari sheet tersimpan. |
| DELETE | `/api/rdm/templates/:id` | Menghapus template + pemetaannya; berkas ikut terhapus bila tak dirujuk lain. |
| GET | `/api/rdm/example-template` | Unduh template contoh **fiktif** berlabel "BUKAN FORMAT RESMI RDM" untuk mencoba pemetaan. |

Objek template: `{ id, unitId, semesterId, subjectId, name, sheetName,
headerRow, headers: [...], sheets: [{ name, rowCount }], dataRowCount,
previewRows: [5 baris data pertama], fileId, originalFilename, isExample,
exampleNote, createdBy, createdAt, updatedAt }`.

Data contoh seed memuat satu template contoh fiktif MTs Matematika
(`isExample: true`, header baris 2) beserta pemetaannya, dengan satu baris
siswa fiktif yang tidak ada di aplikasi — untuk melihat laporan kecocokan.

### Pemetaan kolom

| Metode | Endpoint | Payload / keterangan |
|---|---|---|
| GET | `/api/rdm/mappings?unitId=&semesterId=&subjectId=` | `{ data: pemetaan tersimpan atau null, semesterId, fieldLabels }`. Pemetaan khusus mapel didahulukan dari pemetaan umum unit. |
| PUT | `/api/rdm/mappings` | `{ templateId, unitId?, semesterId?, subjectId?, matchField, columns: [{ index, header?, field, constant? }] }` → `{ data: pemetaan }`. Disimpan per unit+semester+mapel (subjectId kosong = umum) agar semester berikutnya tinggal pakai; simpan ulang menimpa pemetaan yang sama. |

`matchField`: `nisn` | `nis` | `nama` — kunci mencocokkan baris template ke
siswa; satu kolom wajib dipetakan ke field yang sama. `index` adalah indeks
kolom 0-based sesuai `headers` template.

Field kolom yang dikenal:

| Field | Isi |
|---|---|
| `nisn`, `nis`, `nama`, `rombel` | Identitas siswa/rombel dari aplikasi |
| `nilai_akhir` | Nilai efektif (snapshot terbit/terkunci, selain itu live; setelah remedial bila ada) |
| `predikat` | A–E |
| `deskripsi` | Deskripsi capaian tersimpan |
| `kktp` | KKTP mata pelajaran |
| `sas` | Nilai komponen `kind: "sas"` terbit terakhir, ternormalisasi 0–100, dibulatkan sesuai pengaturan |
| `component:<componentId>` | Nilai komponen itu (mis. sumatif per TP), ternormalisasi 0–100 |
| `component_tp:<componentId>` | Label TP komponen itu (atau namanya bila label kosong) |
| `component_kktp:<componentId>` | KKTP komponen itu (atau KKTP mapel bila kosong) |
| `constant` | Nilai tetap dari `constant` |
| `empty` | Kosongkan kolom |
| `keep` | Pertahankan isi template (juga perilaku kolom tak terpetakan) |

Komponen pada pemetaan harus komponen unit (dan mapel, bila subjectId
diisi) yang sama — divalidasi 400. Komponen itu milik rombel tertentu;
mengekspor rombel lain dengan pemetaan yang sama mengosongkan kolom
komponen tersebut dan memberi peringatan di pratinjau.

### Pratinjau dan ekspor

| Metode | Endpoint | Keterangan |
|---|---|---|
| GET | `/api/rdm/preview?templateId=&classId=&subjectId=&semesterId=` | `{ template, mapping, class, subject, semesterId, headers, previewRows: [5 baris terisi pertama: { rowNumber, studentId, studentName, values, appended }], totalRows, matchReport: { matched, appStudentsNotInTemplate, templateRowsNotInApp, duplicateTemplateKeys }, warnings, formatNote }`. Pemetaan belum disimpan → 409 `mapping_required`. |
| GET | `/api/rdm/export?templateId=&classId=&subjectId=&semesterId=` | Berkas .xlsx hasil pengisian template. Header respons `X-Rdm-Export-Id` berisi id catatan antrean ekspor. Salinan berkas disimpan untuk unduh ulang dari antrean. |
| GET | `/api/rdm/export-default?classId=&subjectId=&semesterId=&format=xlsx\|csv` | Ekspor bawaan per mapel, **bukan format resmi RDM**. Juga membuat catatan antrean (`kind: "default"`, tanpa salinan berkas) dan header `X-Rdm-Export-Id`. |

### Antrean ekspor (guru → operator)

Setiap ekspor RDM (template maupun bawaan lewat `/api/rdm/*`) otomatis
membuat catatan `rdm_exports` berstatus `belum_diunggah`. Operator/admin
(atau guru pengekspor) menandainya `sudah_diunggah` setelah berkas benar
diunggah ke instalasi RDM madrasah. Aplikasi tidak mengunggah apa pun
sendiri.

| Metode | Endpoint | Keterangan |
|---|---|---|
| GET | `/api/rdm/exports?unitId=&status=&classId=&subjectId=` | `{ data: [catatan] }` terbaru dulu, maks 200. |
| PUT/PATCH | `/api/rdm/exports/:id` | `{ status: "belum_diunggah"\|"sudah_diunggah", note? }` → `{ data: catatan }` dengan `markedByName`, `markedAt`. |
| GET | `/api/rdm/exports/:id/download` | Unduh ulang berkas ekspor template tersimpan. Ekspor bawaan tidak menyimpan berkas → 404 dengan pesan ekspor ulang. |

Objek catatan: `{ id, unitId, classId, className, subjectId, subjectCode,
subjectName, semesterId, templateId, templateName, mappingId, kind:
"template"|"default", filename, fileId, rowCount, status, note, createdBy,
createdByName, markedBy, markedByName, markedAt, createdAt, updatedAt }`.

## Arsitektur ekspor dan fase bridge (belum dibangun)

Jalur yang didukung batch ini adalah **ekspor template Excel RDM**
(kompatibel template RDM, bukan terintegrasi resmi) sebagai fallback
resmi produk: berkas diisi dari buku nilai, lalu operator mengunggah dan
memverifikasinya sendiri ke instalasi RDM madrasah.

**Bridge tulis database RDM tidak dibangun di batch ini.** Belum ada
instalasi/clone database RDM sungguhan untuk memetakan skemanya, dan
spesifikasi bridge itu sendiri mewajibkan staging + reverse engineering
dulu. Bridge adalah fase terpisah yang opsional, menunggu contoh database
RDM staging dari pengguna madrasah; sampai itu ada, tidak ada penulisan
langsung ke database RDM dan tidak ada otomasi login.

Agar fase itu tidak terkunci, logika ekspor dipisah di server:
`collectFinalGrades` (service pengumpulan data nilai akhir terstruktur
skala 0–100 per rombel+mapel+semester, termasuk nilai per komponen TP,
SAS, KKTP, predikat, deskripsi, status snapshot) terpisah dari penulisan
berkas template (`rdm.ts`). Adapter bridge masa depan memakai sumber data
yang sama, dengan guard, validasi 0–100, larangan menimpa nilai terkunci,
dan audit yang sama.

## Identitas madrasah (NSM/NPSN)

`units` kini punya `nsm` (12 digit) di samping `npsn` (8 digit yang sudah
ada). Keduanya opsional, tetapi bila diisi formatnya divalidasi server dan
database. `GET /api/units` mengembalikan `nsm` dan `npsn`;
`PUT /api/units/:id` (admin) menerima `nsm`/`npsn` parsial (tidak dikirim =
tidak berubah, string kosong = dikosongkan). Format salah → 400 dengan
`fields.nsm`/`fields.npsn`. NISN siswa sudah ada di data master dan menjadi
kunci pencocokan utama pemetaan RDM.

## Alur UI yang disarankan

1. Guru membuka Buku Nilai → pilih rombel+mapel (dari penugasan/wali) →
   grid komponen × siswa dari `GET /api/grades/gradebook`; sel di bawah
   KKTP ditandai; komponen draf berlabel "draf — belum dihitung".
2. Tambah komponen (termasuk sumatif per TP + label TP + KKTP komponen, dan
   SAS), atau tarik dari tugas/CBT lewat `sync-sources` → `sync`; tampilkan
   laporan sync termasuk `skippedOverride`.
3. Isi nilai massal di grid (`entries/bulk`) atau impor Excel/CSV
   (template → pratinjau baris gagal → konfirmasi).
4. Atur KKTP/pembulatan/kebijakan kosong; lihat daftar di bawah KKTP;
   isi remedial dan deskripsi (usulan templat bisa disunting sebelum simpan).
5. Terbitkan nilai → siswa/orang tua melihat rekap terbit. Bila
   `snapshotStale`, ingatkan terbitkan ulang. Admin mengunci di akhir
   semester dengan alasan.
6. Wali kelas/kepala membuka Leger rombel; rekap per siswa untuk rapor.
7. Ekspor RDM: operator/guru unggah template dari RDM madrasah → pilih
   sheet + baris header → petakan kolom (simpan per unit+semester+mapel) →
   pratinjau 5 baris + laporan kecocokan + peringatan batasan format →
   ekspor → berkas masuk antrean `belum_diunggah` → operator mengunggah ke
   RDM, memverifikasi, lalu menandai `sudah_diunggah` dengan catatan.
8. Ekspor bawaan diberi label jelas "Rekap buku nilai — bukan format resmi
   RDM".
