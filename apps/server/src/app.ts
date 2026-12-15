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

function serveStatic(config: Config, urlPath: string, res: http.ServerResponse): boolean {
  const indexFile = path.join(config.webDist, 'index.html');
  if (!fs.existsSync(indexFile)) return false;

  const requested = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(config.webDist, requested));
  if (!filePath.startsWith(path.normalize(config.webDist))) {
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
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(file.buffer);
}

export function createApp(config: Config, deps: AppDeps = {}): http.Server {
  const db: Db | null =
    deps.db !== undefined
      ? deps.db
      : config.databaseUrl
        ? createPgDb(config.databaseUrl)
        : null;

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

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method ?? 'GET';
      const secure = isSecureRequest(req, config.cookieSecure);

      if (pathname === '/health' || pathname === '/api/info') {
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
            'LMS gratis dan open source untuk madrasah MI, MTs, dan MA, dipasang di server madrasah sendiri.',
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
          pathname === '/api/units' ||
          /^\/api\/(units|students|teachers|classes|subjects)(\/|$)/.test(pathname) ||
          pathname.startsWith('/api/import/') ||
          pathname.startsWith('/api/export/') ||
          pathname.startsWith('/api/schedule') ||
          pathname.startsWith('/api/attendance') ||
          pathname.startsWith('/api/journals') ||
          pathname.startsWith('/api/leave-requests');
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

        if (pathname === '/api/dashboard' && method === 'GET') {
          const result = await dashboard(database, user, url);
          const unitId = (result.unit as { id?: string } | null)?.id ?? null;
          sendJson(res, 200, {
            ...result,
            today: await dashboardToday(database, user, unitId),
          });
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

      if (method === 'GET' && serveStatic(config, pathname, res)) {
        return;
      }

      throw new ApiError(
        404,
        'not_found',
        'Halaman tidak ditemukan. Build web belum tersedia di server ini.',
      );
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
