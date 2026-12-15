require('dotenv').config();

const ExcelJS = require('exceljs');
const { createClient } = require('@supabase/supabase-js');

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
  throw new Error('SUPABASE_URL atau SUPABASE_SECRET_KEY belum tersedia di .env');
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

function normalizeNrp(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value).replace(/\.0+$/, '');
  return String(value).trim().replace(/\.0+$/, '');
}

function headerKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

async function main() {
  const file = process.argv[2] || 'NAMA KARYAWAN UPDATE.xlsx';
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('Worksheet pertama tidak ditemukan.');

  const headers = {};
  sheet.getRow(1).eachCell((cell, col) => { headers[headerKey(cell.text)] = col; });
  const nrpCol = headers.nrp;
  const namaCol = headers.nama || headers.namakaryawan;
  const jabatanCol = headers.jabatan;
  if (!nrpCol || !namaCol || !jabatanCol) {
    throw new Error('Header wajib: NRP, Nama, Jabatan. Periksa baris pertama Excel.');
  }

  const unique = new Map();
  const invalid = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const nrp = normalizeNrp(row.getCell(nrpCol).value);
    const nama = String(row.getCell(namaCol).text || '').trim();
    const jabatan = String(row.getCell(jabatanCol).text || '').trim();
    if (!nrp && !nama && !jabatan) continue;
    if (!nrp || !nama || !jabatan) {
      invalid.push({ row: r, reason: 'NRP, Nama, atau Jabatan kosong' });
      continue;
    }
    if (unique.has(nrp)) {
      invalid.push({ row: r, reason: `NRP duplikat: ${nrp}` });
      continue;
    }
    unique.set(nrp, { nrp, nama, jabatan, is_active: true, updated_at: new Date().toISOString() });
  }

  const records = [...unique.values()];
  console.log(`Data valid: ${records.length}; baris bermasalah: ${invalid.length}`);
  if (invalid.length) console.log('Contoh baris bermasalah:', invalid.slice(0, 20));

  let insertedOrUpdated = 0;
  for (let i = 0; i < records.length; i += 500) {
    const batch = records.slice(i, i + 500);
    const { error } = await supabase.from('employees').upsert(batch, { onConflict: 'nrp' });
    if (error) throw new Error(`Gagal impor batch mulai data ${i + 1}: ${error.message}`);
    insertedOrUpdated += batch.length;
    console.log(`Tersimpan ${insertedOrUpdated}/${records.length}`);
  }

  console.log('IMPORT SELESAI');
  console.log(`Ditambahkan/diperbarui: ${insertedOrUpdated}`);
  console.log(`Baris gagal validasi: ${invalid.length}`);
  console.log('Data karyawan tidak aktif yang tidak ada di file tidak dihapus.');
}

main().catch(err => {
  console.error('IMPORT GAGAL:', err.message);
  process.exitCode = 1;
});
