import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

// Menguji migrasi + seed terhadap PostgreSQL sungguhan (PGlite, WASM),
// bukan mock. Ini membuktikan SQL-nya valid dan relasinya bekerja.
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function freshDatabase() {
  const db = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.length >= 1, 'minimal satu berkas migrasi');
  for (const file of migrationFiles) {
    await db.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  return db;
}

test('migrasi + seed menghasilkan yayasan MI/MTs/MA contoh', async () => {
  const db = await freshDatabase();
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await db.exec(seed);
  // Seed aman dijalankan ulang tanpa menggandakan data.
  await db.exec(seed);

  const count = async (sql) => Number((await db.query(sql)).rows[0].count);
  assert.equal(await count('SELECT count(*) FROM institutions'), 1);
  assert.equal(await count('SELECT count(*) FROM units'), 3);
  assert.equal(
    await count("SELECT count(*) FROM units WHERE level IN ('MI','MTs','MA')"),
    3,
  );
  assert.equal(await count("SELECT count(*) FROM subjects WHERE category = 'pai'"), 5);
  assert.equal(await count('SELECT count(*) FROM students'), 6);
  assert.equal(await count('SELECT count(*) FROM classes'), 4); // 3 aktif + 1 rombel tahun lampau
  assert.equal(await count('SELECT count(*) FROM teaching_assignments'), 4);

  const pai = await db.query(
    "SELECT name FROM subjects WHERE category = 'pai' ORDER BY code",
  );
  assert.deepEqual(
    pai.rows.map((row) => row.name).sort(),
    ['Akidah Akhlak', 'Al-Qur\'an Hadis', 'Bahasa Arab', 'Fikih', 'Sejarah Kebudayaan Islam'].sort(),
  );

  const admin = await db.query(
    "SELECT role, must_change_password FROM users WHERE username = 'admin'",
  );
  assert.equal(admin.rows[0].role, 'system_admin');
  assert.equal(admin.rows[0].must_change_password, true);

  // Guru Bahasa Arab contoh mengajar lintas unit MTs dan MA.
  assert.equal(
    await count(
      `SELECT count(*) FROM teacher_units tu
       JOIN teachers t ON t.id = tu.teacher_id
       WHERE t.full_name LIKE 'Fatimah Contoh%'`,
    ),
    2,
  );

  await db.close();
});

test('foreign key menolak siswa dengan unit yang tidak ada', async () => {
  const db = await freshDatabase();
  await assert.rejects(
    db.query(
      `INSERT INTO students (unit_id, full_name)
       VALUES ('99999999-0000-4000-8000-000000000099', 'Siswa Tanpa Unit')`,
    ),
  );
  await db.close();
});
