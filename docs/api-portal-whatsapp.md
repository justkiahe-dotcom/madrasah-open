# Kontrak API Portal Orang Tua, Pengumuman, dan WhatsApp

Versi server 0.6.0. Dokumen ini kontrak untuk pekerja web: semua endpoint di
bawah sudah ada di server dan teruji
(`apps/server/test/portalWhatsapp.test.mjs`, 15 tes; suite server penuh
65/65). Migrasi: `0006_portal_pengumuman_whatsapp.sql`.

## Ketentuan umum

- Semua endpoint wajib login (cookie sesi `lms_session`) dan kata sandi awal
  sudah diganti. Error selalu JSON Bahasa Indonesia:
  `{ "error": { "code": "...", "message": "...", "fields": { ... } } }`.
  Kode yang relevan: `validation` (400), `unauthorized` (401), `forbidden`
  (403), `password_change_required` (403), `not_found` (404), `conflict`
  (409), `notification_secret_missing` (400, lihat pengaturan gateway).
- Daftar (`GET` koleksi) menerima `?page=&pageSize=` (bawaan 25, maks 100)
  dan filter per endpoint; respons `{ data, page, pageSize, total }`.
  Endpoint tunggal membungkus hasil di `{ data: ... }`, kecuali yang
  dinyatakan lain di bawah.
- Role: `system_admin`, `madrasah_admin` (admin), `principal` (kepala),
  `vice_curriculum` (waka), `teacher` (guru), `student` (siswa),
  `guardian` (orang tua/wali), `treasurer` (bendahara).
- Tanggal-waktu payload/respons ISO 8601. Tanggal kalender `YYYY-MM-DD`
  menurut Asia/Jakarta (WIB).
- Guard ditegakkan server; web cukup menyembunyikan menu/aksi yang tidak
  relevan. Jangan mengandalkan penyembunyian UI sebagai pengaman.

## Ringkasan endpoint

| Metode | Endpoint | Role |
|---|---|---|
| GET | `/api/announcements` | semua login (sesuai sasaran) |
| POST | `/api/announcements` | admin, kepala, wali kelas |
| GET | `/api/announcements/:id` | sesuai sasaran/pengelola |
| PUT | `/api/announcements/:id` | admin, kepala (unitnya), guru penulis |
| DELETE | `/api/announcements/:id` | admin, kepala (unitnya), guru penulis |
| GET | `/api/portal/children` | guardian |
| GET | `/api/portal/children/:studentId` | guardian (anaknya) |
| GET | `/api/master/guardians` | admin, kepala, waka |
| POST | `/api/master/guardians/:id/account` | admin |
| GET | `/api/notifications/settings` | admin, kepala |
| PUT | `/api/notifications/settings` | admin |
| POST | `/api/notifications/test-send` | admin |
| GET | `/api/notifications/outbox` | admin, kepala |
| POST | `/api/notifications/outbox/:id/retry` | admin |
| GET | `/api/notifications/preferences` | guardian |
| PUT | `/api/notifications/preferences` | guardian |

---

## 1. Pengumuman

Sasaran dinyatakan dengan `unitId`/`classId` + `targetRoles`:

- `unitId: null, classId: null` = seluruh lembaga.
- `unitId` terisi, `classId: null` = satu unit.
- `classId` terisi = satu rombel (`unitId` mengikuti rombel; boleh dikirim
  atau dikosongkan, tetapi bila dikirim harus cocok).
- `targetRoles`: array role, minimal satu, bawaan
  `["guardian", "student", "teacher"]`.

Siapa bisa membuat:

- **Admin**: dalam cakupan unitnya. Admin ber-unit yang mengosongkan
  `unitId` otomatis dibatasi ke unitnya (tidak bisa membuat pengumuman
  seluruh lembaga).
- **Kepala madrasah**: hanya unitnya (`unitId` kosong = unit kepala).
  Ini pengecualian dari read-only kepala di modul lain.
- **Wali kelas** (guru dengan `classes.homeroom_teacher_id` = dirinya):
  wajib `classId` rombel perwaliannya, dan `targetRoles` hanya boleh
  `guardian`/`student`/`teacher`.
- Role lain: 403.

Siapa bisa membaca (`GET` daftar dan `:id`):

- Admin/kepala/waka: semua pengumuman dalam cakupan unitnya, **termasuk**
  yang terjadwal (`isScheduled`) dan kedaluwarsa (`isExpired`) — tampilan
  pengelolaan/supervisi.
- Guru penulis: pengumumannya sendiri, termasuk yang terjadwal.
- Guru lain: sudah terbit, belum kedaluwarsa, `targetRoles` mencakup
  `teacher`, dan unit/rombelnya cocok dengan tempat ia mengajar/wali.
- Siswa: sudah terbit, belum kedaluwarsa, sasaran `student`, unit/rombel
  dirinya. Orang tua: sama untuk sasaran `guardian` dan unit/rombel
  **anaknya** (salah satu anak cukup).
- Bendahara: hanya bila sasaran mencakup `treasurer` dan unit cocok.

Pengumuman **penting** (`important: true`) yang sasarannya mencakup
`guardian` diteruskan ke WhatsApp orang tua sasaran (lihat bagian 4).
Pengumuman terjadwal penting dikirim worker saat `publishAt` tiba
(jendela sapu 7 hari; anti-ganda lewat `dedupeKey`).

### GET /api/announcements

Filter: `unitId`, `classId`, `important=1|0`, `mine=1` (buatan sendiri),
`q` (cari judul/isi), `page`, `pageSize`. Urut `publishAt` terbaru dulu.

### POST /api/announcements — 201 `{ data }`

```json
{
  "title": "Libur besok",
  "body": "Besok madrasah libur.",
  "unitId": null,
  "classId": null,
  "targetRoles": ["guardian", "student", "teacher"],
  "important": false,
  "publishAt": "2026-12-16T07:00:00+07:00",
  "expiresAt": null,
  "attachmentFileId": null
}
```

- `title` wajib, maks 200 karakter. `body` wajib, maks 10000 karakter.
- `publishAt` opsional (bawaan sekarang), `expiresAt` opsional dan harus
  sesudah `publishAt`.
- `attachmentFileId` opsional: berkas yang **sudah diunggah** lewat
  `POST /api/files` (multipart field `file`) dan milik pengunggah (atau
  admin). Unduhan lampiran lewat `attachment.downloadUrl`
  (`GET /api/files/:id`) mengikuti hak baca pengumumannya: sasaran bisa
  unduh, bukan sasaran 403.

### GET /api/announcements/:id — `{ data }`

404 bila tidak ada, 403 bila ada tetapi bukan untuk pengguna ini.

### PUT /api/announcements/:id — `{ data }`

Payload sama seperti POST, semua field opsional (yang tidak dikirim
mempertahankan nilai lama). `attachmentFileId: null` melepas lampiran.
Mengubah pengumuman menjadi penting + sudah terbit akan mengantrekan
WhatsApp (anti-ganda: orang tua yang sudah dikabari tidak dikabari lagi).

### DELETE /api/announcements/:id — `{ ok: true }`

Hapus permanen pengumumannya; berkas lampirannya tidak ikut dihapus.

### Bentuk objek pengumuman

```json
{
  "id": "uuid",
  "institutionId": "uuid",
  "unitId": "uuid|null", "unitName": "MTs Madrasah Contoh|null",
  "unitLevel": "MTs|null",
  "classId": "uuid|null", "className": "7A|null",
  "targetRoles": ["guardian", "student"],
  "title": "...", "body": "...",
  "important": true,
  "publishAt": "ISO", "expiresAt": "ISO|null",
  "isPublished": true, "isScheduled": false, "isExpired": false,
  "attachment": null,
  "createdBy": "uuid|null", "createdByName": "Admin Demo|null",
  "canEdit": true,
  "createdAt": "ISO", "updatedAt": "ISO"
}
```

`attachment` bila ada:
`{ fileId, originalName, mimeType, sizeBytes, downloadUrl }`.
`canEdit` petunjuk UI saja; server tetap memeriksa saat PUT/DELETE.

---

## 2. Portal orang tua

Hanya role `guardian` yang akunnya terhubung ke data orang tua
(`guardians.user_id`). Akun guardian yang belum terhubung: 403 dengan
pesan menghubungi admin. Satu akun bisa beberapa anak lintas unit.

### GET /api/portal/children

Respons **tanpa** bungkus `data` tunggal:

```json
{
  "guardian": { "id": "uuid", "fullName": "...", "phoneWhatsapp": "08..." },
  "today": "2026-12-15",
  "data": [ { "…ringkasan per anak…" } ],
  "announcements": [ { "…pengumuman relevan semua anak, maks 10…" } ]
}
```

### GET /api/portal/children/:studentId

`{ guardian, today, data: { …detail satu anak… } }`.
Anak orang lain: **403** `"Siswa ini bukan anak Anda."` (pola yang sama
dengan izin/tugas). ID bukan UUID: 404.

### Bentuk ringkasan anak

```json
{
  "studentId": "uuid", "fullName": "...", "nisn": "...|null",
  "nis": "...|null", "gender": "L|P|null", "status": "active",
  "relationship": "orang_tua", "isPrimaryGuardian": true,
  "unit": { "id": "uuid", "name": "MTs Madrasah Contoh", "level": "MTs" },
  "class": { "id": "uuid", "name": "7A", "gradeLevel": 7,
             "homeroomTeacherName": "...|null" },
  "attendance": {
    "today": { "date": "2026-12-15", "status": "present|null",
               "statusLabel": "Hadir|Belum dicatat", "note": null },
    "month": { "month": "2026-12", "present": 10, "sick": 1,
               "permission": 0, "absent": 1, "late": 2,
               "recordedDays": 14, "presentPercent": 86 }
  },
  "assignments": {
    "unsubmittedCount": 2,
    "nearestDue": { "id": "uuid", "title": "...", "dueAt": "ISO",
                    "subjectName": "...", "teacherName": "...|null",
                    "overdue": false },
    "unsubmitted": [ "…maks 3 di daftar, 10 di detail…" ]
  },
  "latestGrades": [
    { "id": "uuid", "subjectName": "Matematika", "semesterName": "Ganjil",
      "finalScore": 85, "finalAfterRemedial": null, "predicate": "B",
      "description": "...|null", "belowKktp": false, "incomplete": false,
      "computedAt": "ISO" }
  ],
  "scheduleToday": {
    "date": "2026-12-15", "dayOfWeek": 2, "dayLabel": "Selasa",
    "slots": [
      { "id": "uuid", "period": 1, "startTime": "07:00", "endTime": "07:40",
        "room": "Ruang 7A|null", "subjectName": "Matematika",
        "teacherName": "...", "exceptionKind": null,
        "exceptionNote": null, "substituteTeacherName": null }
    ]
  },
  "announcements": [
    { "id": "uuid", "title": "...", "body": "...", "important": true,
      "publishAt": "ISO", "expiresAt": null, "unitId": "uuid|null",
      "classId": "uuid|null", "attachmentFileId": "uuid|null" }
  ]
}
```

Catatan jujur untuk web:

- `attendance.today.status: null` berarti **belum dicatat**, bukan hadir.
  `presentPercent: null` bila belum ada hari tercatat bulan ini.
  Kehadiran yang dihitung absensi **harian** (bukan per mapel).
- `assignments` hanya tugas `published` rombel anak yang belum ada
  pengumpulannya, termasuk yang sudah lewat tenggat (`overdue: true`).
  `nearestDue` = tenggat paling awal di antara yang belum terkumpul.
- `latestGrades` hanya snapshot nilai akhir yang **sudah diterbitkan**
  (maks 3 di daftar, 20 di detail), terbaru dulu. `finalScore` sudah
  nilai efektif (setelah remedial bila ada).
- `scheduleToday.exceptionKind`: `libur` | `tukar_jam` |
  `guru_berhalangan` | `pengganti` | `null`.
- `class: null` bila anak belum punya rombel aktif; `assignments` dan
  `scheduleToday.slots` kosong dalam keadaan itu.
- Detail (`GET .../:studentId`) menambah: `recentAttendance` (14 hari
  tercatat terakhir: `{date, status, statusLabel, note}`),
  `recentSubmissions` (5 pengumpulan terakhir: `{assignmentId, title,
  subjectName, dueAt, submittedAt, isLate, score, maxScore, feedback}`),
  `recentLeaveRequests` (5 terakhir: `{id, kind, startsOn, endsOn,
  reason, status, decisionNote, createdAt}`).

Pengajuan izin/sakit orang tua tetap endpoint lama
`POST /api/leave-requests` (lihat kontrak akademik); keputusannya
mengantrekan WhatsApp ke orang tua pengaju.

---

## 3. Data & akun orang tua (admin)

### GET /api/master/guardians

Role admin/kepala/waka. Filter: `q` (nama orang tua/nomor/nama anak),
`unitId`, `page`, `pageSize`. Admin/kepala/waka ber-unit hanya melihat
orang tua yang anaknya di unit itu.

```json
{
  "data": [
    {
      "id": "uuid", "fullName": "...", "phoneWhatsapp": "0800...|null",
      "phoneNormalized": "62800...|null",
      "email": null, "address": null,
      "userId": "uuid|null", "username": "62800...|null",
      "hasAccount": false,
      "children": [
        { "guardianId": "uuid", "studentId": "uuid", "fullName": "...",
          "unitId": "uuid", "unitName": "...", "unitLevel": "MI",
          "classId": "uuid|null", "className": "1A|null",
          "relationship": "orang_tua", "isPrimary": true }
      ],
      "createdAt": "ISO", "updatedAt": "ISO"
    }
  ],
  "page": 1, "pageSize": 25, "total": 2
}
```

`phoneNormalized: null` berarti nomor WhatsApp belum valid — perbaiki di
data master siswa/orang tua atau beri `username` manual saat membuat akun.

### POST /api/master/guardians/:id/account — admin, 201 `{ data }`

Akun portal **dibuatkan admin**; tidak ada aktivasi mandiri oleh orang
tua. Tautan akun memakai `guardians.user_id` (satu akun, banyak anak
lintas unit). Body semua opsional:

```json
{ "username": "pilihan.admin", "existingUserId": null, "resetPassword": false }
```

- Tanpa body: username = nomor WhatsApp ternormalisasi
  (`08...` → `628...`), kata sandi awal acak, `mustChangePassword: true`.
  Nomor tidak valid dan username tidak dikirim: 400.
- `username` pilihan admin: 3–64 karakter `[a-z0-9._-]`, unik per lembaga
  (bentrok: 409).
- `existingUserId`: hubungkan akun role `guardian` yang sudah ada di
  lembaga ini dan belum terhubung ke orang tua lain. Respons
  `initialPassword: null, linkedExisting: true`.
- Sudah punya akun: 409, kecuali `resetPassword: true` — kata sandi
  diatur ulang acak, wajib ganti, sesi lama dicabut.

Respons:

```json
{
  "data": {
    "guardianId": "uuid", "userId": "uuid", "username": "6281234567890",
    "initialPassword": "K7mP-9xQ2-...",
    "mustChangePassword": true, "linkedExisting": false
  }
}
```

**`initialPassword` hanya tampil pada respons ini, sekali.** Web wajib
menampilkannya untuk diserahkan admin ke orang tua (mis. tombol salin +
peringatan), dan tidak menyimpannya. Saat masuk pertama, endpoint lain
menolak dengan 403 `password_change_required` sampai kata sandi diganti
lewat `POST /api/auth/change-password` (alur lama).

---

## 4. Notifikasi WhatsApp

Gateway dipilih dan **dibayar madrasah sendiri**; aplikasi menyediakan
konektornya. Semua pesan melewati antrean (`notification_outbox`):
anti-ganda, coba ulang berjeda, jam tenang, dan terlihat admin.

Jenis pesan (`kind`):

| kind | Pemicu | Penerima |
|---|---|---|
| `attendance` | Absensi harian disimpan `absent`/`sick`/`permission` (perubahan status; simpan ulang status sama tidak mengulang) | Orang tua anak itu |
| `announcement` | Pengumuman penting terbit (termasuk terjadwal saat waktunya) | Orang tua sasaran |
| `grade_published` | Nilai akhir diterbitkan (`POST /api/grades/publish`) | Orang tua rombel |
| `assignment` | Tugas diterbitkan (buat langsung terbit, atau draf → terbit) | Orang tua rombel, 1 pesan per orang tua per tugas |
| `leave_decision` | Izin/sakit disetujui/ditolak (termasuk dicatat langsung disetujui admin/wali) | Orang tua pengaju; bila dicatat admin/guru, semua orang tua anak |
| `test` | Uji kirim admin | Nomor yang diisi admin |

Aturan antrean:

- Nomor dinormalisasi `08...`/`+62...`/`628...` → `628...`. Nomor tidak
  valid masuk antrean sebagai `failed` permanen dengan `lastError`
  penjelasan (tidak hilang diam-diam, tidak dicoba ulang otomatis).
- Jenis yang dimatikan admin (`enabledKinds`) atau dimatikan orang tua
  sendiri (preferensi) **tidak diantrekan sama sekali**.
- Jam tenang bawaan 21.00–05.00 Asia/Jakarta menunda pesan biasa sampai
  jam tenang berakhir; pengumuman penting dan uji kirim menembusnya.
- Worker server memproses antrean berkala (env
  `NOTIFICATION_WORKER_INTERVAL_MS`, bawaan 60000; `0` = mati).
  Kegagalan kirim dicoba ulang setelah 1 menit, 5 menit, 30 menit,
  2 jam; percobaan ke-5 gagal = `failed`. Admin bisa retry manual.
- Gateway belum aktif (`provider: "none"`): pesan tetap `queued` apa
  adanya, percobaan tidak dihitung, dan akan terkirim setelah gateway
  diatur. Ini keadaan jujur yang harus ditampilkan web apa adanya.

### GET /api/notifications/settings — admin, kepala

```json
{
  "data": {
    "provider": "none|webhook|fonnte|waha",
    "baseUrl": "https://...|null",
    "sessionName": "default",
    "hasToken": true,
    "tokenMasked": "••••9876",
    "enabledKinds": { "attendance": true, "announcement": true,
                      "grade_published": true, "assignment": true,
                      "leave_decision": true },
    "templates": { "attendance": "Assalamu'alaikum ...", "…": "…" },
    "defaultTemplates": { "attendance": "…", "…": "…" },
    "templateVariables": ["namaAnak", "namaOrangTua", "madrasah",
                          "tanggal", "judul", "isi", "rombel", "mapel",
                          "status", "keputusan", "catatan", "tenggat",
                          "semester"],
    "quietHours": { "enabled": true, "start": "21:00", "end": "05:00" },
    "secretConfigured": true,
    "kinds": [{ "kind": "attendance", "label": "Ketidakhadiran anak" }],
    "providers": ["none", "webhook", "fonnte", "waha"],
    "updatedAt": "ISO|null"
  }
}
```

- `templates` adalah templat efektif (kustom admin atau bawaan);
  `defaultTemplates` untuk tombol "kembalikan bawaan".
- Token **tidak pernah** keluar utuh dari API, hanya `tokenMasked`
  (4 karakter terakhir). Web tidak boleh meminta/menampilkan token lama.
- `secretConfigured: false` berarti env `NOTIFICATION_SECRET` belum
  diatur di server: penyimpanan token akan ditolak (lihat PUT). Web
  tampilkan peringatan untuk operator server.

### PUT /api/notifications/settings — admin, `{ data }` sama seperti GET

Semua field opsional (parsial):

```json
{
  "provider": "webhook",
  "baseUrl": "https://gateway.contoh/hook",
  "sessionName": "default",
  "token": "token-baru",
  "clearToken": false,
  "enabledKinds": { "assignment": false },
  "templates": { "attendance": "Halo {namaOrangTua}, ..." },
  "quietHours": { "enabled": true, "start": "21:00", "end": "05:00" }
}
```

- `provider`: `none` | `webhook` | `fonnte` | `waha`.
  - `webhook`: `baseUrl` wajib (URL POST tujuan).
  - `waha`: `baseUrl` wajib (alamat dasar server WAHA, mis.
    `http://localhost:3000`); `sessionName` nama sesi WAHA.
  - `fonnte`: `baseUrl` kosong = `https://api.fonnte.com/send`.
- `token`: tidak dikirim = token lama dipertahankan; string = ganti;
  `clearToken: true` = hapus. Token disimpan terenkripsi AES-256-GCM
  dengan kunci env `NOTIFICATION_SECRET`. **Bila secret itu kosong di
  server, PUT dengan token ditolak 400** kode
  `notification_secret_missing` dengan pesan cara memperbaikinya —
  aplikasi tidak mengarang kunci turunan. Mengganti
  `NOTIFICATION_SECRET` setelah token tersimpan membuat token lama tidak
  terbaca; admin harus memasukkan ulang tokennya.
- `enabledKinds`: objek parsial `{kind: boolean}` (5 kind di atas,
  tanpa `test`).
- `templates`: objek parsial `{kind: teks}` termasuk `test`; teks kosong
  atau `null` = kembali ke templat bawaan. Maks 2000 karakter. Variabel
  `{namaAnak}` dsb. diganti saat pesan dibuat; variabel tak dikenal
  menjadi kosong.
- `quietHours.start/end` format `HH:MM` (Asia/Jakarta).

Bentuk kiriman per provider (untuk panduan admin di web, bukan untuk
dipanggil web):

- **webhook**: `POST baseUrl`, JSON
  `{to, phone, message, text, title, kind, dedupeKey, guardianId,
  studentId}`, header `Authorization: Bearer <token>` bila token ada.
- **Fonnte**: `POST https://api.fonnte.com/send` (atau `baseUrl`),
  form `target=628...&message=...`, header `Authorization: <token>`.
- **WAHA**: `POST {baseUrl}/api/sendText`, JSON
  `{chatId: "628...@c.us", text, session}`, header `X-Api-Key: <token>`
  bila token ada.

### POST /api/notifications/test-send — admin, 201

```json
{ "phone": "0812-3456-7890", "message": "opsional" }
```

Mengantrekan pesan `test` (menembus jam tenang, sakelar, dan preferensi)
lalu langsung mencoba mengirimnya sekali. `message` kosong = templat
`test`. Respons:

```json
{
  "data": { "…objek antrean…" },
  "provider": "waha",
  "gatewayActive": true,
  "processSummary": { "processed": 1, "sent": 1, "failed": 0,
                      "retried": 0, "deferredQuietHours": 0,
                      "skippedNoProvider": 0 },
  "message": "hanya ada bila gateway belum aktif: penjelasan antre"
}
```

Nomor tidak valid: tetap 201 dengan `data.status: "failed"` dan
`data.lastError` penjelasan. Gateway belum aktif: `data.status:
"queued"`, `gatewayActive: false`, dan `message` penjelasan — web
tampilkan apa adanya, jangan klaim terkirim.

### GET /api/notifications/outbox — admin, kepala

Filter: `status=queued|sent|failed`, `kind`, `q` (nomor/judul/isi/nama
orang tua/nama anak), `page`, `pageSize`. Admin/kepala ber-unit hanya
melihat antrean anak unitnya (+ pesan uji). Respons daftar + statistik:

```json
{
  "data": [ { "…objek antrean…" } ],
  "page": 1, "pageSize": 25, "total": 42,
  "stats": { "queued": 3, "sent": 37, "failed": 2 }
}
```

Objek antrean:

```json
{
  "id": "uuid", "guardianId": "uuid|null", "guardianName": "...|null",
  "studentId": "uuid|null", "studentName": "...|null",
  "phone": "6281234567890", "kind": "attendance",
  "kindLabel": "Ketidakhadiran anak",
  "title": "...", "body": "pesan utuh yang dikirim",
  "dedupeKey": "attendance:...",
  "status": "queued|sent|failed", "attempts": 1,
  "nextAttemptAt": "ISO", "lastError": "...|null",
  "relatedType": "attendance|null", "relatedId": "...|null",
  "important": false, "sentAt": "ISO|null",
  "createdAt": "ISO", "updatedAt": "ISO"
}
```

### POST /api/notifications/outbox/:id/retry — admin, `{ data }`

Mengembalikan pesan `failed`/`queued` ke antrean (`attempts` di-reset 0,
segera jatuh tempo; worker yang mengirim). Pesan `sent`: 409. Tidak ada
atau di luar cakupan unit admin: 404.

### GET /api/notifications/preferences — guardian

```json
{
  "data": [
    { "kind": "attendance", "label": "Ketidakhadiran anak", "enabled": true }
  ],
  "phoneWhatsapp": "0800...|null"
}
```

Lima kind (tanpa `test`); belum pernah diatur = `enabled: true`.

### PUT /api/notifications/preferences — guardian

Dua bentuk diterima:
`{ "preferences": { "attendance": false, "assignment": true } }` atau
`{ "kind": "attendance", "enabled": false }`.
Respons sama seperti GET. Preferensi hanya milik orang tua login sendiri.

---

## 5. Keadaan kosong dan hal yang harus jujur di web

- Orang tua tanpa anak terhubung: `data: []` — tampilkan panduan
  menghubungi admin, bukan error.
- Gateway `none`: pengaturan dan antrean tetap bisa dilihat; pesan
  berstatus `queued` dengan penjelasan gateway belum diatur.
- `secretConfigured: false`: form token dinonaktifkan/diberi peringatan
  operator (atur `NOTIFICATION_SECRET` di `.env` server, mulai ulang).
- Nomor orang tua tidak valid (`phoneNormalized: null` di daftar
  guardian, atau antrean `failed`): arahkan admin memperbaiki nomor di
  data master.
- Pengumuman terjadwal hanya terlihat pengelola; sasaran melihatnya
  setelah `publishAt`.

## 6. Lisensi (untuk halaman Tentang/footer web)

Mulai versi 0.6.0 Madrasah Open memakai **Lisensi Madrasah Open 1.0**:
kode sumber terbuka, gratis untuk madrasah, bebas dipakai/disebarluaskan,
**tidak boleh dijual** (termasuk biaya lisensi/akses/langganan untuk
perangkat lunak atau turunannya); jasa pemasangan, pelatihan, dukungan,
dan hosting berbayar diperbolehkan. Versi s.d. 0.5.0 sempat MIT dan
salinan versi itu tetap MIT. Web jangan mengklaim "open source MIT";
sebut atribusi Madrasah Open dan rujuk berkas `LICENSE`.
