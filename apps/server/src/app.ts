import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  changePassword,
  clearedSessionCookie,
  isSecureRequest,
  login,
  logout,
  publicUser,
  requireUser,
  sessionCookie,
} from './auth';
import { APP_DISPLAY_NAME, APP_NAME, APP_VERSION, type Config } from './config';
import { checkDatabase, createPgDb, type Db } from './db';
import {
  ApiError,
  assertSameOrigin,
  readBody,
  readJson,
  sendError,
  sendJson,
} from './http';
import {
  attendanceRoster,
  attendanceSummary,
  copySchedule,
  createJournal,
  createLeaveRequest,
  createScheduleException,
  createScheduleSlot,
  dashboardToday,
  decideLeaveRequest,
  deleteScheduleException,
  deleteScheduleSlot,
  exportAttendance,
  exportJournals,
  journalSummary,
  journalsToday,
  listJournals,
  listLeaveRequests,
  listSchedule,
  listScheduleExceptions,
  myAttendance,
  saveAttendanceBulk,
  scheduleOnDate,
  updateJournal,
  updateScheduleSlot,
} from './akademik';
import {
  assertExportKind,
  assertImportKind,
  exportMaster,
  importConfirm,
  importPreview,
  templateFile,
} from './importExport';
import {
  createClass,
  createStudent,
  createSubject,
  createTeacher,
  dashboard,
  listClasses,
  listStudents,
  listSubjects,
  listTeachers,
  listUnits,
  updateClass,
  updateStudent,
  updateSubject,
  updateTeacher,
  updateUnit,
} from './master';
import {
  createAssignment,
  createMaterial,
  deleteAssignment,
  deleteMaterial,
  getAssignment,
  getMaterial,
  gradeSubmission,
  gradeSubmissionsBulk,
  listAssignments,
  listMaterials,
  listSubmissions,
  submitAssignment,
  updateAssignment,
  updateMaterial,
  type UploadContext,
} from './pembelajaran';
import {
  createQuestion,
  createQuestionBank,
  deleteQuestion,
  deleteQuestionBank,
  duplicateQuestion,
  exportQuestions,
  getQuestionBank,
  importQuestionsConfirm,
  importQuestionsPreview,
  importWordConfirm,
  importWordPreview,
  listQuestionBanks,
  listQuestions,
  questionTemplateFile,
  updateQuestion,
  updateQuestionBank,
} from './bankSoal';
import {
  autosaveAnswer,
  closeExam,
  createExam,
  deleteExam,
  enterExam,
  examAnalysis,
  examEvents,
  examResults,
  examSessionAnswers,
  exportExamResults,
  getExam,
  getExamQuestions,
  gradeExamAnswer,
  listExams,
  myExamResult,
  myExamSession,
  publishExam,
  regenerateExamToken,
  recordExamEvent,
  resetExamSession,
  submitExamSession,
  updateExam,
} from './cbt';
import {
  deleteUploadedFile,
  downloadFile,
  parseMultipart,
  publicFile,
  storeUpload,
  validateUpload,
  type UploadedPart,
} from './files';
import {
  createComponent,
  deleteComponent,
  exportGradebookDefault,
  generateDescriptions,
  getGradebook,
  getLeger,
  getMyGrades,
  getSettings,
  getStudentRecap,
  gradeImportTemplate,
  importEntriesConfirm,
  importEntriesPreview,
  listComponents,
  listGradeAudit,
  listSyncSources,
  lockGrades,
  publishGrades,
  saveDescriptionsBulk,
  saveEntriesBulk,
  saveRemedialBulk,
  syncComponent,
  unlockGrades,
  unpublishGrades,
  updateComponent,
  updateSettings,
} from './bukuNilai';
import {
  deleteRdmTemplate,
  downloadRdmExport,
  exampleRdmTemplate,
  exportRdmDefault,
  exportRdmTemplate,
  getRdmMapping,
  getRdmTemplate,
  listRdmExports,
  listRdmTemplates,
  markRdmExport,
  previewRdmExport,
  saveRdmMapping,
  updateRdmTemplate,
  uploadRdmTemplate,
} from './rdm';
import { requireRole } from './auth';
import { isPathInside } from './paths';
import {
  createAccount,
  listAccounts,
  resetAccountPassword,
  revokeAccountSessions,
  updateAccount,
} from './accounts';
import { institutionOrThrow } from './master';
import {
  createAnnouncement,
  createGuardianAccount,
  deleteAnnouncement,
  getAnnouncement,
  listAnnouncements,
  listGuardians,
  portalChild,
  portalChildren,
  updateAnnouncement,
} from './portal';
import {
  getNotificationPreferences,
  getNotificationSettings,
  listOutbox,
  retryOutbox,
  testSendNotification,
  updateNotificationPreferences,
  updateNotificationSettings,
} from './notifications';
import {
  addRamadhanGroupMembers,
  applyRamadhanTemplate,
  createRamadhanEvent,
  createRamadhanGroup,
  createRamadhanProgram,
  createRamadhanTadarusRecord,
  deleteRamadhanEvent,
  deleteRamadhanGroup,
  deleteRamadhanProgram,
  deleteRamadhanZakat,
  exportRamadhanAttendance,
  exportRamadhanRecap,
  exportRamadhanZakat,
  getRamadhanCertificate,
  getRamadhanEventAttendance,
  getRamadhanGroup,
  getRamadhanJournal,
  getRamadhanJournalClass,
  getRamadhanProgram,
  getRamadhanRecap,
  createRamadhanZakat,
  listRamadhanPrograms,
  listRamadhanZakat,
  notifyRamadhanEvent,
  removeRamadhanGroupMember,
  saveRamadhanEventAttendance,
  saveRamadhanJournal,
  setRamadhanParticipant,
  updateRamadhanEvent,
  updateRamadhanGroup,
  updateRamadhanProgram,
  updateRamadhanZakat,
  verifyRamadhanJournal,
} from './ramadhan';
import {
  activateSemester,
  assertSemesterWritable,
  createAcademicYear,
  listSemesters,
  promoteClasses,
  setSemesterUnlocked,
  type SemesterInfo,
} from './semester';
import {
  checkForUpdate,
  createBackupForAdmin,
  deleteBackup,
  downloadBackup,
  listBackups,
  restoreBackup,
  systemStatus,
  updateSystemSettings,
  type SystemContext,
} from './system';
import { actionSummary, globalSearch } from './search';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface AppDeps {
  /** Database suntikan untuk pengujian; produksi memakai DATABASE_URL. */
  db?: Db | null;
}

export const WEB_NOT_BUILT_MESSAGE =
  'Frontend (tampilan web) belum ter-build di server ini, jadi halaman ' +
  'belum bisa dibuka. Cara paling mudah: pasang lewat Docker dengan ' +
  'image siap pasang (docker compose pull && docker compose up -d), ' +
  'tidak perlu build apa pun. Bila menjalankan manual tanpa Docker, ' +
  'jalankan dulu npm ci lalu npm run build di folder madrasah-open, ' +
  'kemudian nyalakan ulang server.';

function serveStatic(config: Config, urlPath: string, res: http.ServerResponse): boolean {
  const indexFile = path.join(config.webDist, 'index.html');
  if (!fs.existsSync(indexFile)) return false;

  const requested = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(config.webDist, requested));
  if (!isPathInside(config.webDist, filePath)) {
    sendError(res, new ApiError(403, 'forbidden', 'Akses ditolak.'));
    return true;
  }

  const target =
    fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : indexFile;
  const ext = path.extname(target);
  const isIndex = target === indexFile;
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(target).pipe(res);
  return true;
}

function sendFile(
  res: http.ServerResponse,
  file: { buffer: Buffer; contentType: string; filename: string },
): void {
  res.writeHead(200, {
    'Content-Type': file.contentType,
    'Content-Length': file.buffer.length,
    'Content-Disposition':
      `attachment; filename="${file.filename.replace(/["\r\n]/g, '_')}"; ` +
      `filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'Cache-Control': 'no-store',
  });
  res.end(file.buffer);
}

/**
 * Payload endpoint pembelajaran: JSON biasa, atau multipart/form-data dengan
 * field teks + satu berkas di field "file" (juga menerima "image"/"attachment").
 * Field multipart yang berisi JSON (diawali { atau [) diurai menjadi objek.
 */
async function readPayload(
  req: http.IncomingMessage,
  maxUploadBytes: number,
): Promise<{ body: Record<string, unknown>; file: UploadedPart | null }> {
  const contentType = req.headers['content-type'] ?? '';
  if (contentType.toLowerCase().startsWith('multipart/form-data')) {
    const buffer = await readBody(req, maxUploadBytes + 1024 * 1024);
    const multipart = parseMultipart(buffer, contentType);
    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(multipart.fields)) {
      const trimmed = value.trim();
      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          body[key] = JSON.parse(trimmed);
          continue;
        } catch {
          // biarkan sebagai teks
        }
      }
      body[key] = value;
    }
    const file =
      multipart.files.find((part) =>
        ['file', 'image', 'attachment'].includes(part.fieldName),
      ) ??
      multipart.files[0] ??
      null;
    return { body, file };
  }
  return { body: await readJson<Record<string, unknown>>(req), file: null };
}

export function createApp(config: Config, deps: AppDeps = {}): http.Server {
  const db: Db | null =
    deps.db !== undefined
      ? deps.db
      : config.databaseUrl
        ? createPgDb(config.databaseUrl)
        : null;

  // Tes lama menyuntikkan config tanpa dataDir/maxUploadBytes: beri bawaan.
  const dataDir = config.dataDir ?? path.resolve(process.cwd(), 'data');
  const maxUploadBytes = config.maxUploadBytes ?? 20 * 1024 * 1024;
  const uploadContext = (file: UploadedPart | null): UploadContext => ({
    dataDir,
    maxUploadBytes,
    file,
  });

  const notificationSecret = config.notificationSecret;
  const systemContext: SystemContext = {
    dataDir,
    maxArchiveBytes: config.backupMaxBytes ?? 512 * 1024 * 1024,
  };

  const requireDb = (): Db => {
    if (!db) {
      throw new ApiError(
        503,
        'database_not_configured',
        'Database belum dikonfigurasi di server ini. Atur DATABASE_URL lalu mulai ulang.',
      );
    }
    return db;
  };

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; " +
        "base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method ?? 'GET';
      const secure = isSecureRequest(req, config.cookieSecure, config.trustProxy);
      if (secure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }

      if (pathname === '/health' || pathname === '/ready' || pathname === '/api/info') {
        if (method !== 'GET') {
          throw new ApiError(405, 'method_not_allowed', 'Metode tidak diizinkan.');
        }
        if (pathname === '/health') {
          sendJson(res, 200, {
            status: 'ok',
            service: APP_NAME,
            version: APP_VERSION,
            time: new Date().toISOString(),
          });
          return;
        }
        if (pathname === '/ready') {
          const database = db
            ? await db
                .query('SELECT 1')
                .then(() => 'connected' as const)
                .catch(() => 'unreachable' as const)
            : await checkDatabase(config.databaseUrl);
          const ready = database === 'connected';
          sendJson(res, ready ? 200 : 503, {
            status: ready ? 'ready' : 'not_ready',
            service: APP_NAME,
            version: APP_VERSION,
            database: { status: database },
            time: new Date().toISOString(),
          });
          return;
        }
        const database = db
          ? await db
              .query('SELECT 1')
              .then(() => 'connected' as const)
              .catch(() => 'unreachable' as const)
          : await checkDatabase(config.databaseUrl);
        sendJson(res, 200, {
          name: APP_NAME,
          displayName: APP_DISPLAY_NAME,
          version: APP_VERSION,
          description:
            'Sistem informasi madrasah MI, MTs, dan MA dalam satu aplikasi, dipasang di server madrasah sendiri.',
          database: { status: database },
          auth: 'tersedia',
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (method !== 'GET') assertSameOrigin(req);
        const knownApi =
          pathname.startsWith('/api/auth/') ||
          pathname === '/api/dashboard' ||
          pathname === '/api/search' ||
          pathname === '/api/actions' ||
          pathname === '/api/units' ||
          /^\/api\/(units|students|teachers|classes|subjects)(\/|$)/.test(pathname) ||
          pathname.startsWith('/api/import/') ||
          pathname.startsWith('/api/export/') ||
          pathname.startsWith('/api/schedule') ||
          pathname.startsWith('/api/attendance') ||
          pathname.startsWith('/api/journals') ||
          pathname.startsWith('/api/leave-requests') ||
          pathname.startsWith('/api/files') ||
          pathname.startsWith('/api/materials') ||
          pathname.startsWith('/api/assignments') ||
          pathname.startsWith('/api/question-banks') ||
          pathname.startsWith('/api/questions') ||
          pathname.startsWith('/api/exams') ||
          pathname.startsWith('/api/exam-sessions') ||
          pathname.startsWith('/api/grades') ||
          pathname.startsWith('/api/rdm') ||
          pathname.startsWith('/api/announcements') ||
          pathname.startsWith('/api/portal') ||
          pathname.startsWith('/api/notifications') ||
          pathname.startsWith('/api/ramadhan') ||
          pathname.startsWith('/api/master/') ||
          pathname.startsWith('/api/semesters') ||
          pathname.startsWith('/api/system');
        if (!knownApi) {
          throw new ApiError(404, 'not_found', 'Endpoint tidak ditemukan.');
        }
        const database = requireDb();

        // --- Autentikasi ---
        if (pathname === '/api/auth/login' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          const { user, token } = await login(
            database,
            req,
            body.username,
            body.password,
            config.sessionTtlDays,
            config.trustProxy,
          );
          sendJson(res, 200, { user: publicUser(user) }, {
            'Set-Cookie': sessionCookie(token, config.sessionTtlDays, secure),
          });
          return;
        }
        if (pathname === '/api/auth/me' && method === 'GET') {
          const user = await requireUser(database, req, {
            allowMustChangePassword: true,
          });
          sendJson(res, 200, { user: publicUser(user) });
          return;
        }
        if (pathname === '/api/auth/logout' && method === 'POST') {
          const user = await requireUser(database, req, {
            allowMustChangePassword: true,
          });
          await logout(database, user);
          sendJson(res, 200, { ok: true }, {
            'Set-Cookie': clearedSessionCookie(secure),
          });
          return;
        }
        if (pathname === '/api/auth/change-password' && method === 'POST') {
          const user = await requireUser(database, req, {
            allowMustChangePassword: true,
          });
          const body = await readJson<Record<string, unknown>>(req);
          await changePassword(database, user, body.currentPassword, body.newPassword);
          sendJson(res, 200, {
            user: publicUser({ ...user, mustChangePassword: false }),
          });
          return;
        }

        // Semua endpoint di bawah wajib login dan kata sandi awal sudah diganti.
        const user = await requireUser(database, req);

        // Guard tulis semester terkunci: ubah-data saat memilih semester
        // non-aktif yang belum dibuka kuncinya ditolak. Tanpa header
        // x-selected-semester-id perilaku lama persis. Dikecualikan:
        // auth (di atas), semester itu sendiri, sistem, dan preferensi
        // notifikasi pribadi.
        const semesterWriteExempt =
          pathname.startsWith('/api/semesters') ||
          pathname.startsWith('/api/system') ||
          (pathname === '/api/notifications/preferences' &&
            (method === 'POST' || method === 'PUT'));
        if (
          !['GET', 'HEAD', 'OPTIONS'].includes(method) &&
          !semesterWriteExempt
        ) {
          await assertSemesterWritable(
            database, user, req.headers['x-selected-semester-id'],
          );
        }

        // --- Semester & tahun ajaran ---
        if (pathname === '/api/semesters' && method === 'GET') {
          sendJson(res, 200, await listSemesters(database, user));
          return;
        }
        if (pathname === '/api/semesters/academic-years' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createAcademicYear(database, user, body));
          return;
        }
        if (pathname === '/api/semesters/promote' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await promoteClasses(database, user, body));
          return;
        }
        const semesterActivateMatch = pathname.match(
          /^\/api\/semesters\/([^/]+)\/activate$/,
        );
        if (semesterActivateMatch && method === 'POST') {
          sendJson(
            res, 200,
            await activateSemester(database, user, semesterActivateMatch[1]),
          );
          return;
        }
        const semesterUnlockMatch = pathname.match(
          /^\/api\/semesters\/([^/]+)\/unlock$/,
        );
        if (semesterUnlockMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(
            res, 200,
            await setSemesterUnlocked(database, user, semesterUnlockMatch[1], body),
          );
          return;
        }

        if (pathname === '/api/dashboard' && method === 'GET') {
          const result = await dashboard(database, user, url);
          const unitId = (result.unit as { id?: string } | null)?.id ?? null;
          const selectedSemester =
            (result as { selectedSemester?: SemesterInfo }).selectedSemester ?? null;
          sendJson(res, 200, {
            ...result,
            today: await dashboardToday(database, user, unitId, selectedSemester),
          });
          return;
        }

        // --- Pencarian global & panel Perlu dikerjakan ---
        if (pathname === '/api/search' && method === 'GET') {
          sendJson(res, 200, await globalSearch(database, user, url));
          return;
        }
        if (pathname === '/api/actions' && method === 'GET') {
          sendJson(res, 200, await actionSummary(database, user, url));
          return;
        }

        // --- Jadwal pelajaran ---
        if (pathname === '/api/schedule' && method === 'GET') {
          sendJson(res, 200, await listSchedule(database, user, url));
          return;
        }
        if (pathname === '/api/schedule' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createScheduleSlot(database, user, body) });
          return;
        }
        if (pathname === '/api/schedule/today' && method === 'GET') {
          sendJson(res, 200, await scheduleOnDate(database, user, url));
          return;
        }
        if (pathname === '/api/schedule/copy' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await copySchedule(database, user, body));
          return;
        }
        if (pathname === '/api/schedule/exceptions' && method === 'GET') {
          sendJson(res, 200, await listScheduleExceptions(database, user, url));
          return;
        }
        if (pathname === '/api/schedule/exceptions' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createScheduleException(database, user, body) });
          return;
        }
        const exceptionMatch = pathname.match(/^\/api\/schedule\/exceptions\/([^/]+)$/);
        if (exceptionMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteScheduleException(database, user, exceptionMatch[1]));
          return;
        }
        const slotMatch = pathname.match(/^\/api\/schedule\/([^/]+)$/);
        if (slotMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateScheduleSlot(database, user, slotMatch[1], body) });
          return;
        }
        if (slotMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteScheduleSlot(database, user, slotMatch[1]));
          return;
        }

        // --- Absensi & izin ---
        if (pathname === '/api/attendance/roster' && method === 'GET') {
          sendJson(res, 200, await attendanceRoster(database, user, url));
          return;
        }
        if (pathname === '/api/attendance/bulk' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveAttendanceBulk(database, user, body));
          return;
        }
        if (pathname === '/api/attendance/summary' && method === 'GET') {
          sendJson(res, 200, await attendanceSummary(database, user, url));
          return;
        }
        if (pathname === '/api/attendance/my' && method === 'GET') {
          sendJson(res, 200, await myAttendance(database, user, url));
          return;
        }
        if (pathname === '/api/attendance/export' && method === 'GET') {
          sendFile(res, await exportAttendance(database, user, url));
          return;
        }
        if (pathname === '/api/leave-requests' && method === 'GET') {
          sendJson(res, 200, await listLeaveRequests(database, user, url));
          return;
        }
        if (pathname === '/api/leave-requests' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createLeaveRequest(database, user, body) });
          return;
        }
        const leaveMatch = pathname.match(/^\/api\/leave-requests\/([^/]+)\/decide$/);
        if (leaveMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await decideLeaveRequest(database, user, leaveMatch[1], body) });
          return;
        }

        // --- Jurnal mengajar ---
        if (pathname === '/api/journals/today' && method === 'GET') {
          sendJson(res, 200, await journalsToday(database, user, url));
          return;
        }
        if (pathname === '/api/journals/summary' && method === 'GET') {
          sendJson(res, 200, await journalSummary(database, user, url));
          return;
        }
        if (pathname === '/api/journals/export' && method === 'GET') {
          sendFile(res, await exportJournals(database, user, url));
          return;
        }
        if (pathname === '/api/journals' && method === 'GET') {
          sendJson(res, 200, await listJournals(database, user, url));
          return;
        }
        if (pathname === '/api/journals' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createJournal(database, user, body) });
          return;
        }
        const journalMatch = pathname.match(/^\/api\/journals\/([^/]+)$/);
        if (journalMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateJournal(database, user, journalMatch[1], body) });
          return;
        }
        if (pathname === '/api/units' && method === 'GET') {
          sendJson(res, 200, await listUnits(database, user));
          return;
        }
        const unitMatch = pathname.match(/^\/api\/units\/([^/]+)$/);
        if (unitMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateUnit(database, user, unitMatch[1], body) });
          return;
        }

        const collections = {
          students: {
            list: listStudents,
            create: createStudent,
            update: updateStudent,
            label: 'siswa',
          },
          teachers: {
            list: listTeachers,
            create: createTeacher,
            update: updateTeacher,
            label: 'guru',
          },
          classes: {
            list: listClasses,
            create: createClass,
            update: updateClass,
            label: 'rombel',
          },
          subjects: {
            list: listSubjects,
            create: createSubject,
            update: updateSubject,
            label: 'mata pelajaran',
          },
        } as const;

        for (const [name, handlers] of Object.entries(collections)) {
          if (pathname === `/api/${name}` && method === 'GET') {
            sendJson(res, 200, await handlers.list(database, user, url));
            return;
          }
          if (pathname === `/api/${name}` && method === 'POST') {
            const body = await readJson<Record<string, unknown>>(req);
            sendJson(res, 201, { data: await handlers.create(database, user, body) });
            return;
          }
          const itemMatch = pathname.match(new RegExp(`^/api/${name}/([^/]+)$`));
          if (itemMatch && method === 'PUT') {
            const body = await readJson<Record<string, unknown>>(req);
            sendJson(res, 200, {
              data: await handlers.update(database, user, itemMatch[1], body),
            });
            return;
          }
          if (itemMatch && method === 'DELETE') {
            throw new ApiError(
              405,
              'method_not_allowed',
              `Data ${handlers.label} tidak dihapus permanen. Ubah statusnya menjadi tidak aktif/lulus/pindah/keluar agar riwayatnya tetap ada.`,
            );
          }
        }

        // --- Berkas unggahan (unduhan selalu terautorisasi) ---
        if (pathname === '/api/files' && method === 'POST') {
          requireRole(user, ['system_admin', 'madrasah_admin', 'teacher', 'student', 'guardian']);
          const institutionId = await institutionOrThrow(database, user);
          const { file } = await readPayload(req, maxUploadBytes);
          if (!file) {
            throw new ApiError(400, 'validation', 'Berkas wajib diunggah di field "file".');
          }
          const stored = await storeUpload(
            database,
            user,
            dataDir,
            validateUpload(file, maxUploadBytes),
            { institutionId, unitId: user.unitId },
          );
          sendJson(res, 201, {
            data: publicFile(stored as unknown as Record<string, unknown>),
          });
          return;
        }
        const fileMatch = pathname.match(/^\/api\/files\/([^/]+)$/);
        if (fileMatch && method === 'GET') {
          sendFile(res, await downloadFile(database, user, dataDir, fileMatch[1]));
          return;
        }
        if (fileMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteUploadedFile(database, user, dataDir, fileMatch[1]));
          return;
        }

        // --- Materi ---
        if (pathname === '/api/materials' && method === 'GET') {
          sendJson(res, 200, await listMaterials(database, user, url));
          return;
        }
        if (pathname === '/api/materials' && method === 'POST') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 201, {
            data: await createMaterial(database, user, body, uploadContext(file)),
          });
          return;
        }
        const materialMatch = pathname.match(/^\/api\/materials\/([^/]+)$/);
        if (materialMatch && method === 'GET') {
          sendJson(res, 200, { data: await getMaterial(database, user, materialMatch[1]) });
          return;
        }
        if (materialMatch && method === 'PUT') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 200, {
            data: await updateMaterial(database, user, materialMatch[1], body, uploadContext(file)),
          });
          return;
        }
        if (materialMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteMaterial(database, user, materialMatch[1], uploadContext(null)));
          return;
        }

        // --- Tugas & pengumpulan ---
        if (pathname === '/api/assignments' && method === 'GET') {
          sendJson(res, 200, await listAssignments(database, user, url));
          return;
        }
        if (pathname === '/api/assignments' && method === 'POST') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          const created = await createAssignment(database, user, body, uploadContext(file));
          sendJson(res, 201, Array.isArray((created as { data?: unknown }).data) ? created : { data: created });
          return;
        }
        const gradeBulkMatch = pathname.match(/^\/api\/assignments\/([^/]+)\/submissions\/grade-bulk$/);
        if (gradeBulkMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await gradeSubmissionsBulk(database, user, gradeBulkMatch[1], body));
          return;
        }
        const gradeMatch = pathname.match(/^\/api\/assignments\/([^/]+)\/submissions\/([^/]+)\/grade$/);
        if (gradeMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await gradeSubmission(database, user, gradeMatch[1], gradeMatch[2], body),
          });
          return;
        }
        const submissionsMatch = pathname.match(/^\/api\/assignments\/([^/]+)\/submissions$/);
        if (submissionsMatch && method === 'GET') {
          sendJson(res, 200, await listSubmissions(database, user, submissionsMatch[1]));
          return;
        }
        if (submissionsMatch && method === 'POST') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 201, {
            data: await submitAssignment(database, user, submissionsMatch[1], body, uploadContext(file)),
          });
          return;
        }
        const assignmentMatch = pathname.match(/^\/api\/assignments\/([^/]+)$/);
        if (assignmentMatch && method === 'GET') {
          sendJson(res, 200, { data: await getAssignment(database, user, assignmentMatch[1], url) });
          return;
        }
        if (assignmentMatch && method === 'PUT') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 200, {
            data: await updateAssignment(database, user, assignmentMatch[1], body, uploadContext(file)),
          });
          return;
        }
        if (assignmentMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteAssignment(database, user, assignmentMatch[1], uploadContext(null)));
          return;
        }

        // --- Bank soal ---
        if (pathname === '/api/question-banks/import-template' && method === 'GET') {
          requireRole(user, ['system_admin', 'madrasah_admin', 'principal', 'vice_curriculum', 'teacher']);
          sendFile(res, await questionTemplateFile(url.searchParams.get('format') ?? 'csv'));
          return;
        }
        if (pathname === '/api/question-banks' && method === 'GET') {
          sendJson(res, 200, await listQuestionBanks(database, user, url));
          return;
        }
        if (pathname === '/api/question-banks' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createQuestionBank(database, user, body) });
          return;
        }
        const bankImportMatch = pathname.match(/^\/api\/question-banks\/([^/]+)\/import\/(preview|confirm)$/);
        if (bankImportMatch && method === 'POST') {
          const buffer = await readBody(req, 10 * 1024 * 1024);
          const format = url.searchParams.get('format') ?? '';
          const filename =
            url.searchParams.get('filename') ??
            (typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '');
          sendJson(
            res,
            200,
            bankImportMatch[2] === 'preview'
              ? await importQuestionsPreview(database, user, bankImportMatch[1], buffer, format, filename)
              : await importQuestionsConfirm(database, user, bankImportMatch[1], buffer, format, filename),
          );
          return;
        }
        const bankWordMatch = pathname.match(
          /^\/api\/question-banks\/([^/]+)\/import-word\/(preview|confirm)$/,
        );
        if (bankWordMatch && method === 'POST') {
          if (bankWordMatch[2] === 'preview') {
            const buffer = await readBody(req, 20 * 1024 * 1024);
            const filename =
              url.searchParams.get('filename') ??
              (typeof req.headers['x-file-name'] === 'string'
                ? req.headers['x-file-name']
                : 'soal.docx');
            sendJson(
              res,
              200,
              await importWordPreview(
                database, user, bankWordMatch[1], buffer, filename, uploadContext(null),
              ),
            );
          } else {
            const body = await readJson<Record<string, unknown>>(req);
            sendJson(
              res,
              200,
              await importWordConfirm(
                database, user, bankWordMatch[1], body, uploadContext(null),
              ),
            );
          }
          return;
        }
        const bankExportMatch = pathname.match(/^\/api\/question-banks\/([^/]+)\/export$/);
        if (bankExportMatch && method === 'GET') {
          sendFile(
            res,
            await exportQuestions(database, user, bankExportMatch[1], url.searchParams.get('format') ?? 'csv'),
          );
          return;
        }
        const bankQuestionsMatch = pathname.match(/^\/api\/question-banks\/([^/]+)\/questions$/);
        if (bankQuestionsMatch && method === 'GET') {
          sendJson(res, 200, await listQuestions(database, user, bankQuestionsMatch[1], url));
          return;
        }
        if (bankQuestionsMatch && method === 'POST') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 201, {
            data: await createQuestion(database, user, bankQuestionsMatch[1], body, uploadContext(file)),
          });
          return;
        }
        const bankMatch = pathname.match(/^\/api\/question-banks\/([^/]+)$/);
        if (bankMatch && method === 'GET') {
          sendJson(res, 200, { data: await getQuestionBank(database, user, bankMatch[1]) });
          return;
        }
        if (bankMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateQuestionBank(database, user, bankMatch[1], body) });
          return;
        }
        if (bankMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteQuestionBank(database, user, bankMatch[1], uploadContext(null)));
          return;
        }
        const duplicateMatch = pathname.match(/^\/api\/questions\/([^/]+)\/duplicate$/);
        if (duplicateMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await duplicateQuestion(database, user, duplicateMatch[1], body) });
          return;
        }
        const questionMatch = pathname.match(/^\/api\/questions\/([^/]+)$/);
        if (questionMatch && method === 'PUT') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 200, {
            data: await updateQuestion(database, user, questionMatch[1], body, uploadContext(file)),
          });
          return;
        }
        if (questionMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteQuestion(database, user, questionMatch[1], uploadContext(null)));
          return;
        }

        // --- CBT / ujian ---
        if (pathname === '/api/exams' && method === 'GET') {
          sendJson(res, 200, await listExams(database, user, url));
          return;
        }
        if (pathname === '/api/exams' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createExam(database, user, body) });
          return;
        }
        const examActionMatch = pathname.match(
          /^\/api\/exams\/([^/]+)\/(publish|close|token|enter|my-session|my-result|results|analysis|events|export|questions)$/,
        );
        if (examActionMatch) {
          const [, examId, action] = examActionMatch;
          if (action === 'publish' && method === 'POST') {
            sendJson(res, 200, { data: await publishExam(database, user, examId) });
            return;
          }
          if (action === 'token' && method === 'POST') {
            sendJson(res, 200, { data: await regenerateExamToken(database, user, examId) });
            return;
          }
          if (action === 'close' && method === 'POST') {
            sendJson(res, 200, { data: await closeExam(database, user, examId) });
            return;
          }
          if (action === 'enter' && method === 'POST') {
            const body = await readJson<Record<string, unknown>>(req);
            sendJson(res, 200, await enterExam(database, user, examId, body));
            return;
          }
          if (action === 'my-session' && method === 'GET') {
            sendJson(res, 200, await myExamSession(database, user, examId));
            return;
          }
          if (action === 'my-result' && method === 'GET') {
            sendJson(res, 200, await myExamResult(database, user, examId, url));
            return;
          }
          if (action === 'results' && method === 'GET') {
            sendJson(res, 200, await examResults(database, user, examId));
            return;
          }
          if (action === 'analysis' && method === 'GET') {
            sendJson(res, 200, await examAnalysis(database, user, examId));
            return;
          }
          if (action === 'events' && method === 'GET') {
            sendJson(res, 200, await examEvents(database, user, examId, url));
            return;
          }
          if (action === 'export' && method === 'GET') {
            sendFile(res, await exportExamResults(database, user, examId, url.searchParams.get('format') ?? 'csv'));
            return;
          }
          if (action === 'questions' && method === 'GET') {
            sendJson(res, 200, await getExamQuestions(database, user, examId));
            return;
          }
        }
        const examMatch = pathname.match(/^\/api\/exams\/([^/]+)$/);
        if (examMatch && method === 'GET') {
          sendJson(res, 200, { data: await getExam(database, user, examMatch[1]) });
          return;
        }
        if (examMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateExam(database, user, examMatch[1], body) });
          return;
        }
        if (examMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteExam(database, user, examMatch[1]));
          return;
        }
        const sessionAnswerMatch = pathname.match(
          /^\/api\/exam-sessions\/([^/]+)\/answers\/([^/]+)(\/grade)?$/,
        );
        if (sessionAnswerMatch && method === 'PUT' && !sessionAnswerMatch[3]) {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await autosaveAnswer(database, user, sessionAnswerMatch[1], sessionAnswerMatch[2], body));
          return;
        }
        if (sessionAnswerMatch && method === 'PUT' && sessionAnswerMatch[3]) {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await gradeExamAnswer(database, user, sessionAnswerMatch[1], sessionAnswerMatch[2], body),
          });
          return;
        }
        const sessionActionMatch = pathname.match(
          /^\/api\/exam-sessions\/([^/]+)\/(submit|events|answers)$/,
        );
        if (sessionActionMatch && sessionActionMatch[2] === 'submit' && method === 'POST') {
          sendJson(res, 200, await submitExamSession(database, user, sessionActionMatch[1]));
          return;
        }
        if (sessionActionMatch && sessionActionMatch[2] === 'events' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await recordExamEvent(database, user, sessionActionMatch[1], body));
          return;
        }
        if (sessionActionMatch && sessionActionMatch[2] === 'answers' && method === 'GET') {
          sendJson(res, 200, await examSessionAnswers(database, user, sessionActionMatch[1]));
          return;
        }
        const sessionMatch = pathname.match(/^\/api\/exam-sessions\/([^/]+)$/);
        if (sessionMatch && method === 'DELETE') {
          sendJson(res, 200, await resetExamSession(database, user, sessionMatch[1]));
          return;
        }


        // --- Buku nilai ---
        if (pathname === '/api/grades/gradebook' && method === 'GET') {
          sendJson(res, 200, await getGradebook(database, user, url));
          return;
        }
        if (pathname === '/api/grades/components' && method === 'GET') {
          sendJson(res, 200, await listComponents(database, user, url));
          return;
        }
        if (pathname === '/api/grades/components' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createComponent(database, user, body) });
          return;
        }
        const componentImportMatch = pathname.match(
          /^\/api\/grades\/components\/([^/]+)\/import\/(preview|confirm)$/,
        );
        if (componentImportMatch && method === 'POST') {
          const buffer = await readBody(req, 10 * 1024 * 1024);
          const format = url.searchParams.get('format') ?? '';
          const filename =
            url.searchParams.get('filename') ??
            (typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '');
          sendJson(
            res, 200,
            componentImportMatch[2] === 'preview'
              ? await importEntriesPreview(database, user, componentImportMatch[1], buffer, format, filename)
              : await importEntriesConfirm(database, user, componentImportMatch[1], buffer, format, filename),
          );
          return;
        }
        const componentMatch = pathname.match(/^\/api\/grades\/components\/([^/]+)$/);
        if (componentMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateComponent(database, user, componentMatch[1], body) });
          return;
        }
        if (componentMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteComponent(database, user, componentMatch[1]));
          return;
        }
        if (pathname === '/api/grades/settings' && method === 'GET') {
          sendJson(res, 200, await getSettings(database, user, url));
          return;
        }
        if (pathname === '/api/grades/settings' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateSettings(database, user, body) });
          return;
        }
        if (pathname === '/api/grades/entries/bulk' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveEntriesBulk(database, user, body));
          return;
        }
        if (pathname === '/api/grades/import-template' && method === 'GET') {
          sendFile(res, await gradeImportTemplate(database, user, url));
          return;
        }
        if (pathname === '/api/grades/sync-sources' && method === 'GET') {
          sendJson(res, 200, await listSyncSources(database, user, url));
          return;
        }
        if (pathname === '/api/grades/sync' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await syncComponent(database, user, body));
          return;
        }
        if (pathname === '/api/grades/descriptions/bulk' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveDescriptionsBulk(database, user, body));
          return;
        }
        if (pathname === '/api/grades/descriptions/generate' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await generateDescriptions(database, user, body));
          return;
        }
        if (pathname === '/api/grades/remedial/bulk' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveRemedialBulk(database, user, body));
          return;
        }
        const gradeActionMatch = pathname.match(
          /^\/api\/grades\/(publish|unpublish|lock|unlock)$/,
        );
        if (gradeActionMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          const action = gradeActionMatch[1];
          sendJson(res, 200, {
            data: action === 'publish'
              ? await publishGrades(database, user, body)
              : action === 'unpublish'
                ? await unpublishGrades(database, user, body)
                : action === 'lock'
                  ? await lockGrades(database, user, body)
                  : await unlockGrades(database, user, body),
          });
          return;
        }
        if (pathname === '/api/grades/leger' && method === 'GET') {
          sendJson(res, 200, await getLeger(database, user, url));
          return;
        }
        if (pathname === '/api/grades/my' && method === 'GET') {
          sendJson(res, 200, await getMyGrades(database, user, url));
          return;
        }
        const recapMatch = pathname.match(/^\/api\/grades\/students\/([^/]+)\/recap$/);
        if (recapMatch && method === 'GET') {
          sendJson(res, 200, await getStudentRecap(database, user, recapMatch[1], url));
          return;
        }
        if (pathname === '/api/grades/export' && method === 'GET') {
          sendFile(res, await exportGradebookDefault(database, user, url));
          return;
        }
        if (pathname === '/api/grades/audit' && method === 'GET') {
          sendJson(res, 200, await listGradeAudit(database, user, url));
          return;
        }

        // --- Ekspor kompatibel template RDM ---
        if (pathname === '/api/rdm/example-template' && method === 'GET') {
          sendFile(res, await exampleRdmTemplate(user));
          return;
        }
        if (pathname === '/api/rdm/templates' && method === 'GET') {
          sendJson(res, 200, await listRdmTemplates(database, user, url));
          return;
        }
        if (pathname === '/api/rdm/templates' && method === 'POST') {
          const { body, file } = await readPayload(req, maxUploadBytes);
          sendJson(res, 201, {
            data: await uploadRdmTemplate(database, user, body, {
              dataDir, maxUploadBytes, file,
            }),
          });
          return;
        }
        const rdmTemplateMatch = pathname.match(/^\/api\/rdm\/templates\/([^/]+)$/);
        if (rdmTemplateMatch && method === 'GET') {
          sendJson(res, 200, { data: await getRdmTemplate(database, user, rdmTemplateMatch[1]) });
          return;
        }
        if (rdmTemplateMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await updateRdmTemplate(database, user, rdmTemplateMatch[1], body) });
          return;
        }
        if (rdmTemplateMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteRdmTemplate(database, user, rdmTemplateMatch[1], dataDir));
          return;
        }
        if (pathname === '/api/rdm/mappings' && method === 'GET') {
          sendJson(res, 200, await getRdmMapping(database, user, url));
          return;
        }
        if (pathname === '/api/rdm/mappings' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, { data: await saveRdmMapping(database, user, body) });
          return;
        }
        if (pathname === '/api/rdm/preview' && method === 'GET') {
          sendJson(res, 200, await previewRdmExport(database, user, url));
          return;
        }
        if (pathname === '/api/rdm/export' && method === 'GET') {
          const file = await exportRdmTemplate(database, user, url, {
            dataDir, maxUploadBytes, file: null,
          });
          res.setHeader('X-Rdm-Export-Id', file.exportId);
          sendFile(res, file);
          return;
        }
        if (pathname === '/api/rdm/export-default' && method === 'GET') {
          const file = await exportRdmDefault(database, user, url);
          res.setHeader('X-Rdm-Export-Id', file.exportId);
          sendFile(res, file);
          return;
        }
        if (pathname === '/api/rdm/exports' && method === 'GET') {
          sendJson(res, 200, await listRdmExports(database, user, url));
          return;
        }
        const rdmExportDownloadMatch = pathname.match(
          /^\/api\/rdm\/exports\/([^/]+)\/download$/,
        );
        if (rdmExportDownloadMatch && method === 'GET') {
          sendFile(
            res,
            await downloadRdmExport(database, user, rdmExportDownloadMatch[1], dataDir),
          );
          return;
        }
        const rdmExportMatch = pathname.match(/^\/api\/rdm\/exports\/([^/]+)$/);
        if (rdmExportMatch && (method === 'PUT' || method === 'PATCH')) {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await markRdmExport(database, user, rdmExportMatch[1], body),
          });
          return;
        }

        // --- Pengumuman ---
        if (pathname === '/api/announcements' && method === 'GET') {
          sendJson(res, 200, await listAnnouncements(database, user, url));
          return;
        }
        if (pathname === '/api/announcements' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createAnnouncement(database, user, body) });
          return;
        }
        const announcementMatch = pathname.match(/^\/api\/announcements\/([^/]+)$/);
        if (announcementMatch && method === 'GET') {
          sendJson(res, 200, { data: await getAnnouncement(database, user, announcementMatch[1]) });
          return;
        }
        if (announcementMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await updateAnnouncement(database, user, announcementMatch[1], body),
          });
          return;
        }
        if (announcementMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteAnnouncement(database, user, announcementMatch[1]));
          return;
        }

        // --- Portal orang tua ---
        if (pathname === '/api/portal/children' && method === 'GET') {
          sendJson(res, 200, await portalChildren(database, user, url));
          return;
        }
        const portalChildMatch = pathname.match(/^\/api\/portal\/children\/([^/]+)$/);
        if (portalChildMatch && method === 'GET') {
          sendJson(res, 200, await portalChild(database, user, portalChildMatch[1], url));
          return;
        }

        // --- Manajemen akun (admin) ---
        if (pathname === '/api/master/accounts' && method === 'GET') {
          sendJson(res, 200, await listAccounts(database, user, url));
          return;
        }
        if (pathname === '/api/master/accounts' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, { data: await createAccount(database, user, body) });
          return;
        }
        const accountResetMatch = pathname.match(
          /^\/api\/master\/accounts\/([^/]+)\/reset-password$/,
        );
        if (accountResetMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await resetAccountPassword(database, user, accountResetMatch[1], body),
          });
          return;
        }
        const accountRevokeMatch = pathname.match(
          /^\/api\/master\/accounts\/([^/]+)\/revoke-sessions$/,
        );
        if (accountRevokeMatch && method === 'POST') {
          sendJson(res, 200, {
            data: await revokeAccountSessions(database, user, accountRevokeMatch[1]),
          });
          return;
        }
        const accountMatch = pathname.match(/^\/api\/master\/accounts\/([^/]+)$/);
        if (accountMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await updateAccount(database, user, accountMatch[1], body),
          });
          return;
        }

        // --- Data & akun orang tua (admin) ---
        if (pathname === '/api/master/guardians' && method === 'GET') {
          sendJson(res, 200, await listGuardians(database, user, url));
          return;
        }
        const guardianAccountMatch = pathname.match(
          /^\/api\/master\/guardians\/([^/]+)\/account$/,
        );
        if (guardianAccountMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, {
            data: await createGuardianAccount(database, user, guardianAccountMatch[1], body),
          });
          return;
        }

        // --- Notifikasi WhatsApp ---
        if (pathname === '/api/notifications/settings' && method === 'GET') {
          sendJson(res, 200, await getNotificationSettings(database, user, notificationSecret));
          return;
        }
        if (pathname === '/api/notifications/settings' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await updateNotificationSettings(database, user, body, notificationSecret),
          });
          return;
        }
        if (pathname === '/api/notifications/test-send' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await testSendNotification(database, user, body, notificationSecret));
          return;
        }
        if (pathname === '/api/notifications/outbox' && method === 'GET') {
          sendJson(res, 200, await listOutbox(database, user, url));
          return;
        }
        const outboxRetryMatch = pathname.match(
          /^\/api\/notifications\/outbox\/([^/]+)\/retry$/,
        );
        if (outboxRetryMatch && method === 'POST') {
          sendJson(res, 200, { data: await retryOutbox(database, user, outboxRetryMatch[1]) });
          return;
        }
        if (pathname === '/api/notifications/preferences' && method === 'GET') {
          sendJson(res, 200, await getNotificationPreferences(database, user));
          return;
        }
        if (pathname === '/api/notifications/preferences' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await updateNotificationPreferences(database, user, body));
          return;
        }

        // --- Program Ramadhan ---
        if (pathname === '/api/ramadhan/programs' && method === 'GET') {
          sendJson(res, 200, await listRamadhanPrograms(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/programs' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createRamadhanProgram(database, user, body));
          return;
        }
        const ramadhanTemplateMatch = pathname.match(
          /^\/api\/ramadhan\/programs\/([^/]+)\/apply-template$/,
        );
        if (ramadhanTemplateMatch && method === 'POST') {
          sendJson(res, 200, await applyRamadhanTemplate(database, user, ramadhanTemplateMatch[1]));
          return;
        }
        const ramadhanZakatExportMatch = pathname.match(
          /^\/api\/ramadhan\/programs\/([^/]+)\/zakat\/export$/,
        );
        if (ramadhanZakatExportMatch && method === 'GET') {
          sendFile(res, await exportRamadhanZakat(database, user, ramadhanZakatExportMatch[1], url));
          return;
        }
        const ramadhanZakatListMatch = pathname.match(
          /^\/api\/ramadhan\/programs\/([^/]+)\/zakat$/,
        );
        if (ramadhanZakatListMatch && method === 'GET') {
          sendJson(res, 200, await listRamadhanZakat(database, user, ramadhanZakatListMatch[1], url));
          return;
        }
        if (ramadhanZakatListMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createRamadhanZakat(database, user, ramadhanZakatListMatch[1], body));
          return;
        }
        const ramadhanZakatMatch = pathname.match(
          /^\/api\/ramadhan\/zakat\/([^/]+)$/,
        );
        if (ramadhanZakatMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await updateRamadhanZakat(database, user, ramadhanZakatMatch[1], body));
          return;
        }
        if (ramadhanZakatMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteRamadhanZakat(database, user, ramadhanZakatMatch[1]));
          return;
        }
        const ramadhanProgramMatch = pathname.match(
          /^\/api\/ramadhan\/programs\/([^/]+)$/,
        );
        if (ramadhanProgramMatch && method === 'GET') {
          sendJson(res, 200, await getRamadhanProgram(database, user, ramadhanProgramMatch[1]));
          return;
        }
        if (ramadhanProgramMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await updateRamadhanProgram(database, user, ramadhanProgramMatch[1], body));
          return;
        }
        if (ramadhanProgramMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteRamadhanProgram(database, user, ramadhanProgramMatch[1]));
          return;
        }
        if (pathname === '/api/ramadhan/events' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createRamadhanEvent(database, user, body));
          return;
        }
        const ramadhanEventAttendanceMatch = pathname.match(
          /^\/api\/ramadhan\/events\/([^/]+)\/attendance$/,
        );
        if (ramadhanEventAttendanceMatch && method === 'GET') {
          sendJson(res, 200, await getRamadhanEventAttendance(database, user, ramadhanEventAttendanceMatch[1]));
          return;
        }
        if (ramadhanEventAttendanceMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveRamadhanEventAttendance(database, user, ramadhanEventAttendanceMatch[1], body));
          return;
        }
        const ramadhanEventNotifyMatch = pathname.match(
          /^\/api\/ramadhan\/events\/([^/]+)\/notify$/,
        );
        if (ramadhanEventNotifyMatch && method === 'POST') {
          sendJson(res, 200, await notifyRamadhanEvent(database, user, ramadhanEventNotifyMatch[1]));
          return;
        }
        const ramadhanEventMatch = pathname.match(
          /^\/api\/ramadhan\/events\/([^/]+)$/,
        );
        if (ramadhanEventMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await updateRamadhanEvent(database, user, ramadhanEventMatch[1], body));
          return;
        }
        if (ramadhanEventMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteRamadhanEvent(database, user, ramadhanEventMatch[1]));
          return;
        }
        if (pathname === '/api/ramadhan/groups' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createRamadhanGroup(database, user, body));
          return;
        }
        const ramadhanGroupMemberMatch = pathname.match(
          /^\/api\/ramadhan\/groups\/([^/]+)\/members\/([^/]+)$/,
        );
        if (ramadhanGroupMemberMatch && method === 'DELETE') {
          sendJson(res, 200, await removeRamadhanGroupMember(database, user, ramadhanGroupMemberMatch[1], ramadhanGroupMemberMatch[2]));
          return;
        }
        const ramadhanGroupMembersMatch = pathname.match(
          /^\/api\/ramadhan\/groups\/([^/]+)\/members$/,
        );
        if (ramadhanGroupMembersMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await addRamadhanGroupMembers(database, user, ramadhanGroupMembersMatch[1], body));
          return;
        }
        const ramadhanGroupRecordsMatch = pathname.match(
          /^\/api\/ramadhan\/groups\/([^/]+)\/records$/,
        );
        if (ramadhanGroupRecordsMatch && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, await createRamadhanTadarusRecord(database, user, ramadhanGroupRecordsMatch[1], body));
          return;
        }
        const ramadhanGroupMatch = pathname.match(
          /^\/api\/ramadhan\/groups\/([^/]+)$/,
        );
        if (ramadhanGroupMatch && method === 'GET') {
          sendJson(res, 200, await getRamadhanGroup(database, user, ramadhanGroupMatch[1]));
          return;
        }
        if (ramadhanGroupMatch && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await updateRamadhanGroup(database, user, ramadhanGroupMatch[1], body));
          return;
        }
        if (ramadhanGroupMatch && method === 'DELETE') {
          sendJson(res, 200, await deleteRamadhanGroup(database, user, ramadhanGroupMatch[1]));
          return;
        }
        if (pathname === '/api/ramadhan/participants' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await setRamadhanParticipant(database, user, body));
          return;
        }
        if (pathname === '/api/ramadhan/journal/class' && method === 'GET') {
          sendJson(res, 200, await getRamadhanJournalClass(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/journal/verify' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await verifyRamadhanJournal(database, user, body));
          return;
        }
        if (pathname === '/api/ramadhan/journal' && method === 'GET') {
          sendJson(res, 200, await getRamadhanJournal(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/journal' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, await saveRamadhanJournal(database, user, body));
          return;
        }
        if (pathname === '/api/ramadhan/recap/export' && method === 'GET') {
          sendFile(res, await exportRamadhanRecap(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/recap' && method === 'GET') {
          sendJson(res, 200, await getRamadhanRecap(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/attendance/export' && method === 'GET') {
          sendFile(res, await exportRamadhanAttendance(database, user, url));
          return;
        }
        if (pathname === '/api/ramadhan/certificate' && method === 'GET') {
          sendJson(res, 200, await getRamadhanCertificate(database, user, url));
          return;
        }

        // --- Sistem: backup, restore, cek update ---
        if (pathname === '/api/system/status' && method === 'GET') {
          sendJson(res, 200, await systemStatus(database, user, systemContext));
          return;
        }
        if (pathname === '/api/system/settings' && method === 'PUT') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 200, {
            data: await updateSystemSettings(database, user, body),
          });
          return;
        }
        if (pathname === '/api/system/backups' && method === 'GET') {
          sendJson(res, 200, await listBackups(database, user, systemContext));
          return;
        }
        if (pathname === '/api/system/backups' && method === 'POST') {
          const body = await readJson<Record<string, unknown>>(req);
          sendJson(res, 201, {
            data: await createBackupForAdmin(database, user, systemContext, body),
          });
          return;
        }
        const backupDownloadMatch = pathname.match(
          /^\/api\/system\/backups\/([^/]+)\/download$/,
        );
        if (backupDownloadMatch && method === 'GET') {
          sendFile(
            res,
            await downloadBackup(database, user, systemContext, backupDownloadMatch[1]),
          );
          return;
        }
        const backupMatch = pathname.match(/^\/api\/system\/backups\/([^/]+)$/);
        if (backupMatch && method === 'DELETE') {
          sendJson(res, 200, {
            data: await deleteBackup(database, user, systemContext, backupMatch[1]),
          });
          return;
        }
        if (pathname === '/api/system/restore' && method === 'POST') {
          const { body, file } = await readPayload(req, systemContext.maxArchiveBytes);
          if (!file) {
            throw new ApiError(400, 'invalid_backup', 'Pilih berkas arsip backup dulu.');
          }
          sendJson(res, 200, {
            data: await restoreBackup(database, user, systemContext, file.data, {
              confirm: typeof body.confirm === 'string' ? body.confirm : '',
              password: typeof body.password === 'string' ? body.password : '',
            }),
          });
          return;
        }
        if (pathname === '/api/system/update-check' && method === 'POST') {
          sendJson(res, 200, {
            data: await checkForUpdate(database, user, systemContext),
          });
          return;
        }

        // --- Impor & ekspor ---
        const templateMatch = pathname.match(/^\/api\/import\/templates\/([^/]+)$/);
        if (templateMatch && method === 'GET') {
          const kind = assertImportKind(templateMatch[1]);
          sendFile(res, await templateFile(kind, url.searchParams.get('format') ?? 'csv'));
          return;
        }
        const importMatch = pathname.match(/^\/api\/import\/([^/]+)\/(preview|confirm)$/);
        if (importMatch && method === 'POST') {
          const kind = assertImportKind(importMatch[1]);
          const buffer = await readBody(req, 10 * 1024 * 1024);
          const format = url.searchParams.get('format') ?? '';
          const filename =
            url.searchParams.get('filename') ??
            (typeof req.headers['x-file-name'] === 'string'
              ? req.headers['x-file-name']
              : '');
          if (importMatch[2] === 'preview') {
            sendJson(
              res,
              200,
              await importPreview(database, user, kind, buffer, format, filename),
            );
          } else {
            sendJson(
              res,
              200,
              await importConfirm(
                database,
                user,
                kind,
                buffer,
                format,
                filename,
                url.searchParams.get('createAccounts') === '1',
              ),
            );
          }
          return;
        }
        const exportMatch = pathname.match(/^\/api\/export\/([^/]+)$/);
        if (exportMatch && method === 'GET') {
          const kind = assertExportKind(exportMatch[1]);
          sendFile(
            res,
            await exportMaster(
              database,
              user,
              kind,
              url.searchParams.get('format') ?? 'csv',
              url,
            ),
          );
          return;
        }

        throw new ApiError(404, 'not_found', 'Endpoint tidak ditemukan.');
      }

      // Folder unggahan tidak pernah disajikan statis; unduhan hanya lewat
      // /api/files/:id yang terautorisasi.
      if (pathname.startsWith('/uploads/')) {
        throw new ApiError(404, 'not_found', 'Halaman tidak ditemukan.');
      }

      if (method === 'GET') {
        if (serveStatic(config, pathname, res)) return;
        // Berkas build frontend tidak ada: ini bukan halaman yang salah,
        // melainkan pemasangan manual yang belum menjalankan build.
        // Beri arahan yang jelas, bukan 404 membingungkan.
        throw new ApiError(503, 'web_not_built', WEB_NOT_BUILT_MESSAGE);
      }

      throw new ApiError(404, 'not_found', 'Halaman tidak ditemukan.');
    } catch (error) {
      if (error instanceof ApiError) {
        if (!res.headersSent) sendError(res, error);
        else res.end();
        return;
      }
      console.error('Kesalahan server:', error);
      if (!res.headersSent) {
        sendError(res, new ApiError(500, 'internal_error', 'Terjadi kesalahan di server.'));
      } else {
        res.end();
      }
    }
  });
}
