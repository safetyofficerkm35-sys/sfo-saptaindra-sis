require('dotenv').config();

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const { createClient } = require('@supabase/supabase-js');

// ==========================================
// KONFIGURASI APLIKASI
// ==========================================

const app = express();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// Folder database lokal dan Vercel
const DATA_DIR = process.env.VERCEL
  ? '/tmp/sfo-data'
  : path.join(__dirname, 'data');

// Pastikan folder tersedia
fs.mkdirSync(DATA_DIR, { recursive: true });

// Lokasi database SQLite
const DB_PATH = path.join(DATA_DIR, 'sfo.sqlite');

// ==========================================
// KONFIGURASI SUPABASE
// ==========================================

if (
  !process.env.SUPABASE_URL ||
  !process.env.SUPABASE_SECRET_KEY
) {
  throw new Error(
    'Konfigurasi Supabase belum lengkap. Periksa file .env'
  );
}

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  }
);


// ==========================================
// DATABASE LOKAL SQLITE
// ==========================================

const db = new DatabaseSync(
  path.join(DATA_DIR, 'sfo.sqlite')
);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS employees (
    nrp TEXT PRIMARY KEY,
    nama TEXT NOT NULL,
    jabatan TEXT DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS observations (
    id TEXT PRIMARY KEY,
    nrp TEXT,
    nama TEXT,
    created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_observations_created_at
  ON observations(created_at);

  CREATE INDEX IF NOT EXISTS idx_observations_nrp
  ON observations(nrp);
`);

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(express.json({ limit: '2mb' }));

app.use(
  express.static(
    path.join(__dirname, 'public'),
    { extensions: ['html'] }
  )
);

// ==========================================
// TES KONEKSI SUPABASE
// ==========================================

app.get('/api/supabase-health', async (_req, res) => {
  try {
    const { error } = await supabaseAdmin.from('employees').select('nrp').limit(1);
    if (error) throw error;
    res.json({ ok: true, connected: true, message: 'Koneksi Supabase berhasil', database: 'Supabase PostgreSQL', table: 'employees', accessible: true });
  } catch (err) {
    console.error('Supabase health error:', err.message);
    res.status(500).json({ ok: false, connected: false, message: 'Koneksi Supabase gagal', detail: err.message });
  }
});

// ==========================================
// API HEALTH CHECK
// ==========================================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'SFO Hauling SIS',
    database: 'SQLite',
    time: new Date().toISOString()
  });
});


// ==========================================
 // MASTER DATA KARYAWAN - SUPABASE
 // ==========================================

app.get('/api/employees', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const offset = Math.max(0, Number.parseInt(req.query.offset || '0', 10) || 0);
    const limit = Math.min(1000, Math.max(1, Number.parseInt(req.query.limit || '1000', 10) || 1000));

    let query = supabaseAdmin
      .from('employees')
      .select('nrp,nama,jabatan,is_active')
      .eq('is_active', true)
      .order('nrp')
      .range(offset, offset + limit - 1);

    if (q) query = query.or(`nrp.eq.${q},nama.ilike.%${q}%`);

    const { data, error } = await query;
    if (error) throw error;

    res.set('Cache-Control', 'no-store');
    res.json(data || []);
  } catch (err) {
    console.error('Supabase employee list error:', err.message);
    res.status(500).json({ error: 'Gagal mengambil master karyawan dari Supabase', detail: err.message });
  }
});

app.get('/api/employees/:nrp', async (req, res) => {
  try {
    const nrp = String(req.params.nrp || '').trim();
    const { data, error } = await supabaseAdmin
      .from('employees')
      .select('nrp,nama,jabatan,is_active')
      .eq('nrp', nrp)
      .eq('is_active', true)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ error: 'NRP tidak ditemukan di master Supabase' });
    }

    res.set('Cache-Control', 'no-store');
    res.json({ nrp: String(data.nrp), nama: data.nama, jabatan: data.jabatan || '' });
  } catch (err) {
    console.error('Supabase employee lookup error:', err.message);
    res.status(500).json({ error: 'Gagal mencari NRP di Supabase', detail: err.message });
  }
});

// ==========================================
// IMPORT DATA KARYAWAN SQLITE
// ==========================================

app.post('/api/employees/import', (req, res) => {
  const rows = req.body?.employees;

  if (!Array.isArray(rows)) {
    return res.status(400).json({
      error: 'employees harus berupa array'
    });
  }

  const insert = db.prepare(`
    INSERT INTO employees (
      nrp,
      nama,
      jabatan,
      updated_at
    )
    VALUES (?, ?, ?, ?)

    ON CONFLICT(nrp) DO UPDATE SET
      nama = excluded.nama,
      jabatan = excluded.jabatan,
      updated_at = excluded.updated_at
  `);

  const tx = db.transaction((items) => {
    let count = 0;

    for (const item of items) {
      const nrp = String(item.nrp || '').trim();
      const nama = String(item.nama || '').trim();
      const jabatan = String(item.jabatan || '').trim();

      if (!nrp || !nama) continue;

      insert.run(
        nrp,
        nama,
        jabatan,
        new Date().toISOString()
      );

      count++;
    }

    return count;
  });

  try {
    const count = tx(rows);

    res.json({
      ok: true,
      imported: count
    });

  } catch (err) {
    res.status(400).json({
      error: 'Gagal mengimpor data karyawan',
      detail: err.message
    });
  }
});

// ==========================================
// SIMPAN OBSERVASI SQLITE
// ==========================================

app.post('/api/observations', (req, res) => {
  const data = req.body?.data;

  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data)
  ) {
    return res.status(400).json({
      error: 'Payload data tidak valid'
    });
  }

  const id = String(
    req.body.id || crypto.randomUUID()
  );

  const createdAt = String(
    req.body.createdAt || new Date().toISOString()
  );

  const nrp = String(data.nrp || '').trim();
  const nama = String(data.nama || '').trim();

  try {
    db.prepare(`
      INSERT OR IGNORE INTO observations (
        id,
        nrp,
        nama,
        created_at,
        payload_json
      )
      VALUES (?, ?, ?, ?, ?)
    `).run(
      id,
      nrp,
      nama,
      createdAt,
      JSON.stringify(data)
    );

    res.json({
      ok: true,
      id,
      stored: true
    });

  } catch (err) {
    res.status(500).json({
      error: 'Gagal menyimpan observasi',
      detail: err.message
    });
  }
});

// ==========================================
// AMBIL DATA OBSERVASI SQLITE
// ==========================================

app.get('/api/observations', (req, res) => {
  const limit = Math.min(
    Math.max(Number(req.query.limit || 100), 1),
    1000
  );

  const rows = db.prepare(`
    SELECT
      id,
      nrp,
      nama,
      created_at,
      payload_json
    FROM observations
    ORDER BY created_at DESC
    LIMIT ?
  `).all(limit).map(row => ({
    ...row,
    data: JSON.parse(row.payload_json)
  }));

  res.json(rows);
});

// ==========================================
// EXPORT EXCEL
// ==========================================

app.get(
  '/api/observations/export.xlsx',
  async (req, res) => {

    try {
      const from = String(req.query.from || '').trim();
      const to = String(req.query.to || '').trim();

      const conditions = [];
      const params = [];

      if (from) {
        conditions.push(
          'date(created_at) >= date(?)'
        );
        params.push(from);
      }

      if (to) {
        conditions.push(
          'date(created_at) <= date(?)'
        );
        params.push(to);
      }

      const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

      const rows = db.prepare(`
        SELECT
          id,
          nrp,
          nama,
          created_at,
          payload_json
        FROM observations
        ${where}
        ORDER BY created_at DESC
      `).all(...params);

      const workbook = new ExcelJS.Workbook();

      workbook.creator = 'SFO Hauling SIS';
      workbook.created = new Date();

      const sheet = workbook.addWorksheet(
        'Database Observasi',
        {
          views: [
            { state: 'frozen', ySplit: 1 }
          ],
          autoFilter: 'A1:AI1'
        }
      );

      const columns = [
        ['ID Observasi', 'id'],
        ['Tanggal Input', 'tanggal'],
        ['Jam', 'jam'],
        ['NRP', 'nrp'],
        ['Nama Karyawan', 'nama'],
        ['Umur', 'umur'],
        ['Pengawas', 'pengawas'],
        ['Hari Kerja Setelah Cuti', 'hari'],
        ['Istirahat Sebelumnya', 'istirahat'],
        ['Riwayat Penyakit', 'riwayat'],
        ['Detail Penyakit', 'penyakit'],
        ['Lebih dari 6 Shift/Minggu', 'shift6'],
        ['Tidur >5 Jam', 'tidur5'],
        ['Fit untuk Bekerja', 'fitkerja'],
        ['Observasi Fisik', 'fisik'],
        ['Observasi Emosional', 'emosional'],
        ['Observasi Mental', 'mental'],
        ['Tidur 24 Jam', 'tidur24'],
        ['Skor 24 Jam', 'skor24'],
        ['Tidur 48 Jam', 'tidur48'],
        ['Skor 48 Jam', 'skor48'],
        ['Jam Terbangun', 'jambangun'],
        ['Skor Jam Bangun', 'skorjambangun'],
        ['Total Skor', 'totalskor'],
        ['Hasil Risiko', 'riskResult'],
        ['Tekanan Darah', 'tekanan'],
        ['Kategori Tekanan', 'kategoriTekanan'],
        ['Nadi', 'nadi'],
        ['SpO2', 'spo2'],
        ['Temperatur', 'temp'],
        ['Kesimpulan Medis', 'hasilMedis'],
        ['Status Akhir', 'statusAkhir'],
        ['Nomor Unit', 'nomor'],
        ['Pernyataan', 'pernyataan'],
        ['Waktu Sinkronisasi', 'created_at']
      ];

      sheet.addRow(
        columns.map(c => c[0])
      );

      for (const row of rows) {
        const d = JSON.parse(row.payload_json);
        const created = new Date(row.created_at);

        sheet.addRow(
          columns.map(([label, key]) => {
            if (key === 'id') return row.id;

            if (key === 'tanggal') {
              return created.toLocaleDateString('id-ID');
            }

            if (key === 'created_at') {
              return created.toLocaleString('id-ID');
            }

            if (key === 'pengawas') {
              return d.pengawas ||
                d.username ||
                d.user ||
                '';
            }

            return d[key] ?? '';
          })
        );
      }

      sheet.getRow(1).font = {
        bold: true,
        color: { argb: 'FFFFFFFF' }
      };

      sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF004D4D' }
      };

      sheet.columns.forEach((col, i) => {
        col.width = Math.min(
          Math.max(columns[i][0].length + 3, 14),
          36
        );
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );

      res.setHeader(
        'Content-Disposition',
        'attachment; filename="SFO-database-observasi.xlsx"'
      );

      await workbook.xlsx.write(res);
      res.end();

    } catch (err) {
      console.error('Export Excel error:', err.message);

      if (!res.headersSent) {
        res.status(500).json({
          error: 'Gagal membuat file Excel'
        });
      }
    }
  }
);

// ==========================================
// EXPORT CSV
// ==========================================

app.get('/api/observations/export.csv', (_req, res) => {
  const rows = db.prepare(`
    SELECT payload_json
    FROM observations
    ORDER BY created_at DESC
  `).all();

  const data = rows.map(
    r => JSON.parse(r.payload_json)
  );

  const keys = [
    ...new Set(
      data.flatMap(x => Object.keys(x))
    )
  ];

  const esc = v =>
    `"${String(v ?? '').replace(/"/g, '""')}"`;

  const csv = [
    keys.map(esc).join(';'),
    ...data.map(row =>
      keys.map(k => esc(row[k])).join(';')
    )
  ].join('\r\n');

  res.setHeader(
    'Content-Type',
    'text/csv; charset=utf-8'
  );

  res.setHeader(
    'Content-Disposition',
    'attachment; filename="sfo-observations.csv"'
  );

  res.send('\uFEFF' + csv);
});

// ==========================================
// FALLBACK API
// ==========================================

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({
      error: 'API tidak ditemukan'
    });
  }

  res.sendFile(
    path.join(__dirname, 'public', 'index.html'),
    err => err && next(err)
  );
});

// ==========================================
// MENJALANKAN SERVER
// ==========================================

app.listen(PORT, HOST, () => {
  console.log('================================');
  console.log('SFO HAULING SIS');
  console.log('================================');
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Host: ${HOST}`);
  console.log('Database lokal: SQLite');
  console.log('Supabase client: configured');
  console.log('================================');
});