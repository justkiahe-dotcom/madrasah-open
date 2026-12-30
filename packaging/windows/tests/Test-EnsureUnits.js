'use strict';

const assert = require('node:assert/strict');
const { normalizeUnitsInput, validateUnits, planUnitChanges, ensureUnits } = require('../scripts/Ensure-Units.js');

let passed = 0;
function ok(condition, name) {
  assert.ok(condition, name);
  passed += 1;
  console.log(`[LULUS] ${name}`);
}

async function main() {
  const ordered = validateUnits([
    { level: 'MA', name: 'MA Contoh', code: 'ma' },
    { level: 'MI', name: 'MI Contoh', code: 'MI' },
    { level: 'MTs', name: 'MTs Contoh', code: 'MTS' },
  ]);
  ok(ordered.map((u) => u.level).join(',') === 'MI,MTs,MA', 'Unit diurutkan MI, MTs, MA');
  ok(ordered[2].code === 'MA', 'Kode unit dinormalisasi huruf besar');
  ok(normalizeUnitsInput({ level: 'MI', name: 'MI A', code: 'MI' }).length === 1, 'JSON satu unit berbentuk objek tunggal dinormalisasi menjadi array');
  ok(validateUnits({ level: 'MI', name: 'MI A', code: 'MI' })[0].level === 'MI', 'Satu unit berbentuk objek tunggal diterima');

  assert.throws(
    () => validateUnits([
      { level: 'MI', name: 'MI A', code: 'SAMA' },
      { level: 'MA', name: 'MA A', code: 'sama' },
    ]),
    /sudah dipakai/
  );
  ok(true, 'Kode unit duplikat ditolak');

  const plan = planUnitChanges(
    [{ level: 'MI', name: 'MI Contoh', code: 'MI' }],
    ordered
  );
  ok(plan.insert.map((u) => u.level).join(',') === 'MTs,MA', 'Rencana hanya menambah unit yang kurang');
  ok(plan.alreadyPresent.join(',') === 'MI', 'Unit lama dikenali sebagai sudah ada');

  assert.throws(
    () => planUnitChanges(
      [{ level: 'MI', name: 'MI Lama', code: 'MI' }],
      [{ level: 'MI', name: 'MI Baru', code: 'MI' }]
    ),
    /nama\/kode berbeda/
  );
  ok(true, 'Konflik nama unit lama ditolak tanpa mengubah data');

  // Mock client stateful untuk membuktikan parameterisasi + idempotensi.
  const institution = { id: 'lembaga-1', name: 'Lembaga Contoh' };
  let units = [{ id: 'unit-mi', level: 'MI', name: "MI Nurul 'Ilmi", code: 'MI' }];
  const calls = [];
  let transactionSnapshot = null;
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql === 'BEGIN') { transactionSnapshot = units.map((u) => ({ ...u })); return { rows: [] }; }
      if (sql === 'COMMIT') { transactionSnapshot = null; return { rows: [] }; }
      if (sql === 'ROLLBACK') {
        if (transactionSnapshot) units = transactionSnapshot;
        transactionSnapshot = null;
        return { rows: [] };
      }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('FROM institutions')) return { rows: [institution] };
      if (sql.includes('FROM units')) return { rows: units.map((u) => ({ ...u })) };
      if (sql.includes('INSERT INTO units')) {
        const row = { id: `unit-${params[1].toLowerCase()}`, level: params[1], name: params[2], code: params[3] };
        units.push(row);
        return { rows: [row] };
      }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [] };
      throw new Error(`Query mock tidak dikenal: ${sql}`);
    },
  };

  const desired = [
    { level: 'MI', name: "MI Nurul 'Ilmi", code: 'MI' },
    { level: 'MTs', name: "MTs Nurul 'Ilmi; DROP TABLE units; --", code: 'MTS' },
    { level: 'MA', name: 'MA Nurul Ilmi', code: 'MA' },
  ];
  const first = await ensureUnits(client, desired);
  ok(first.inserted.join(',') === 'MTs,MA', 'Unit tambahan MTs dan MA dibuat');
  ok(first.units.length === 3, 'Hasil akhir berisi tiga unit');

  const insertCalls = calls.filter((call) => call.sql.includes('INSERT INTO units'));
  ok(insertCalls.every((call) => call.sql.includes('VALUES ($1, $2, $3, $4)')), 'Insert unit memakai placeholder parameter');
  ok(insertCalls.every((call) => !call.sql.includes('Nurul')), 'Nama berapostrof tidak masuk string SQL');
  ok(
    insertCalls.some((call) => call.params[2] === "MTs Nurul 'Ilmi; DROP TABLE units; --"),
    'Nama berkarakter khusus diteruskan sebagai parameter'
  );

  const second = await ensureUnits(client, desired);
  ok(second.inserted.length === 0, 'Jalan ulang tidak menggandakan unit');
  ok(second.alreadyPresent.join(',') === 'MI,MTs,MA', 'Jalan ulang mengenali tiga unit sudah ada');
  ok(units.length === 3, 'Jumlah unit tetap tiga sesudah resume');

  // Konflik di tengah transaksi harus rollback.
  const beforeConflict = units.length;
  await assert.rejects(
    () => ensureUnits(client, [
      { level: 'MI', name: 'MI Berbeda', code: 'MI' },
      { level: 'MTs', name: "MTs Nurul 'Ilmi; DROP TABLE units; --", code: 'MTS' },
      { level: 'MA', name: 'MA Nurul Ilmi', code: 'MA' },
    ]),
    /nama\/kode berbeda/
  );
  ok(units.length === beforeConflict, 'Konflik membatalkan transaksi tanpa unit baru');
  ok(calls.some((call) => call.sql === 'ROLLBACK'), 'Rollback dijalankan saat konflik');

  console.log(`Hasil tes Ensure-Units: ${passed} lulus, 0 gagal.`);
}

main().catch((error) => {
  console.error(`[GAGAL] ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
