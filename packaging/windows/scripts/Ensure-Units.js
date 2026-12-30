'use strict';

/*
 * Memastikan unit MI/MTs/MA hasil pilihan setup ada di database.
 *
 * setup-cli aplikasi hanya membuat unit pertama. Helper ini menambahkan
 * unit lain ke lembaga yang sama dengan query terparameterisasi ($1, $2,
 * dst.), dalam satu transaksi, dan aman dijalankan ulang: unit yang sudah
 * ada dengan jenjang/nama/kode sama tidak digandakan.
 */

const fs = require('node:fs');
const path = require('node:path');

const LEVEL_ORDER = ['MI', 'MTs', 'MA'];

function normalizeUnitsInput(units) {
  // Pertahanan kedua: berkas JSON satu unit dari PowerShell lama bisa
  // berbentuk objek tunggal, bukan array.
  if (units && typeof units === 'object' && !Array.isArray(units)) return [units];
  return units;
}

function validateUnits(rawUnits) {
  const units = normalizeUnitsInput(rawUnits);
  if (!Array.isArray(units) || units.length === 0) {
    throw new Error('Daftar unit kosong. Minimal satu unit madrasah harus dipilih.');
  }
  const byLevel = new Map();
  const codes = new Map();
  for (const raw of units) {
    if (!raw || typeof raw !== 'object') throw new Error('Data unit kosong.');
    const level = String(raw.level || raw.Level || '').trim();
    if (!LEVEL_ORDER.includes(level)) {
      throw new Error(`Jenjang unit '${level}' tidak valid. Jenjang harus MI, MTs, atau MA.`);
    }
    if (byLevel.has(level)) throw new Error(`Jenjang ${level} dipilih lebih dari satu kali.`);
    const name = String(raw.name || raw.Name || '').trim();
    if (!name) throw new Error(`Nama madrasah/unit ${level} wajib diisi.`);
    if (name.length > 200) throw new Error(`Nama madrasah/unit ${level} terlalu panjang. Maksimal 200 karakter.`);
    const code = String(raw.code || raw.Code || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) {
      throw new Error(`Kode unit ${level} harus 2-20 karakter huruf, angka, atau strip.`);
    }
    if (codes.has(code)) {
      throw new Error(`Kode unit '${code}' sudah dipakai unit ${codes.get(code)}. Pakai kode lain untuk ${level}.`);
    }
    codes.set(code, level);
    byLevel.set(level, { level, name, code });
  }
  return LEVEL_ORDER.filter((level) => byLevel.has(level)).map((level) => byLevel.get(level));
}

function planUnitChanges(existingUnits, desiredUnits) {
  const desired = validateUnits(desiredUnits);
  const existingByLevel = new Map();
  const existingByCode = new Map();
  for (const unit of existingUnits || []) {
    const level = String(unit.level || '').trim();
    const code = String(unit.code || '').trim().toUpperCase();
    if (level) existingByLevel.set(level, unit);
    if (code) existingByCode.set(code, unit);
  }

  const insert = [];
  const alreadyPresent = [];
  for (const unit of desired) {
    const sameLevel = existingByLevel.get(unit.level);
    const sameCode = existingByCode.get(unit.code);
    if (sameLevel) {
      const existingName = String(sameLevel.name || '').trim();
      const existingCode = String(sameLevel.code || '').trim().toUpperCase();
      if (existingName !== unit.name || existingCode !== unit.code) {
        throw new Error(
          `Unit ${unit.level} sudah ada dengan nama/kode berbeda ('${existingName}' / ${existingCode}). ` +
          'Data lama tidak diubah. Samakan isian dengan data lama atau minta bantuan teknisi.'
        );
      }
      alreadyPresent.push(unit.level);
      continue;
    }
    if (sameCode) {
      throw new Error(
        `Kode unit '${unit.code}' sudah dipakai unit ${sameCode.level}. Data lama tidak diubah. Pakai kode lain untuk ${unit.level}.`
      );
    }
    insert.push(unit);
  }
  return { desired, insert, alreadyPresent };
}

async function listUnits(client) {
  const institutions = await client.query('SELECT id, name FROM institutions ORDER BY created_at, id');
  if (institutions.rows.length === 0) {
    throw new Error('Lembaga belum ada di database. Setup pertama harus dijalankan dulu.');
  }
  if (institutions.rows.length > 1) {
    throw new Error('Database berisi lebih dari satu lembaga. Penambahan unit dihentikan agar tidak salah lembaga.');
  }
  const institution = institutions.rows[0];
  const units = await client.query(
    `SELECT id, level, name, code
       FROM units
      WHERE institution_id = $1 AND is_active
      ORDER BY CASE level WHEN 'MI' THEN 1 WHEN 'MTs' THEN 2 ELSE 3 END, name`,
    [institution.id]
  );
  return {
    institutionId: institution.id,
    institutionName: institution.name,
    units: units.rows.map((row) => ({ id: row.id, level: row.level, name: row.name, code: row.code })),
  };
}

async function ensureUnits(client, desiredUnits) {
  const desired = validateUnits(desiredUnits);
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['madrasah-open-ensure-units']);
    const current = await listUnits(client);
    const plan = planUnitChanges(current.units, desired);
    const inserted = [];

    for (const unit of plan.insert) {
      const result = await client.query(
        `INSERT INTO units (institution_id, level, name, code)
         VALUES ($1, $2, $3, $4)
         RETURNING id, level, name, code`,
        [current.institutionId, unit.level, unit.name, unit.code]
      );
      const row = result.rows[0];
      inserted.push(row.level);
      await client.query(
        `INSERT INTO audit_logs
           (institution_id, unit_id, actor_user_id, action, entity_type, entity_id, after_data)
         VALUES ($1, $2, NULL, 'create_unit_installer', 'unit', $3, $4::jsonb)`,
        [
          current.institutionId,
          row.id,
          row.id,
          JSON.stringify({ level: row.level, name: row.name, code: row.code, source: 'windows-installer' }),
        ]
      );
    }

    const verified = await listUnits(client);
    // Verifikasi akhir di dalam transaksi yang sama: semua unit pilihan
    // harus ada persis jenjang/nama/kodenya sebelum COMMIT.
    planUnitChanges(verified.units, desired);
    for (const unit of desired) {
      const found = verified.units.find((item) => item.level === unit.level);
      if (!found || found.name !== unit.name || String(found.code).toUpperCase() !== unit.code) {
        throw new Error(`Verifikasi unit ${unit.level} gagal sesudah penambahan. Transaksi dibatalkan.`);
      }
    }

    await client.query('COMMIT');
    return {
      institutionId: current.institutionId,
      institutionName: current.institutionName,
      inserted,
      alreadyPresent: plan.alreadyPresent,
      units: verified.units,
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* abaikan */ }
    throw error;
  }
}

function loadPg() {
  try {
    return require('pg');
  } catch (_) {
    return require(path.join(__dirname, '..', 'app', 'node_modules', 'pg'));
  }
}

async function main(argv) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL belum diatur untuk penambahan unit.');
  const listOnly = argv.includes('--list');
  const fileIndex = argv.indexOf('--file');
  if (!listOnly && (fileIndex < 0 || !argv[fileIndex + 1])) {
    throw new Error('Berkas daftar unit tidak diberikan.');
  }

  const { Client } = loadPg();
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (listOnly) {
      const result = await listUnits(client);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }
    const units = JSON.parse(fs.readFileSync(argv[fileIndex + 1], 'utf8'));
    const result = await ensureUnits(client, units);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error && error.message ? error.message : String(error)}\n`);
    process.exit(1);
  });
}

module.exports = { LEVEL_ORDER, normalizeUnitsInput, validateUnits, planUnitChanges, listUnits, ensureUnits };
