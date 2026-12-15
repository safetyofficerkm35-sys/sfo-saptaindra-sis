const $ = (id) => document.getElementById(id);
const DB_NAME = 'sfo-offline-db';
const STORE = 'pending';
const EMP_STORE = 'employees';
let localDb;

function openLocalDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(EMP_STORE)) db.createObjectStore(EMP_STORE, { keyPath: 'nrp' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function storeTx(store, mode = 'readonly') { return localDb.transaction(store, mode).objectStore(store); }
function putLocal(store, value) { return new Promise((resolve, reject) => { const r = storeTx(store, 'readwrite').put(value); r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); }); }
function getAllLocal(store) { return new Promise((resolve, reject) => { const r = storeTx(store).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
function deleteLocal(store, key) { return new Promise((resolve, reject) => { const r = storeTx(store, 'readwrite').delete(key); r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); }); }

async function cacheEmployees(rows) {
  for (const row of rows) await putLocal(EMP_STORE, row);
}
async function refreshEmployeeCache() {
  try {
    let offset = 0;
    const pageSize = 1000;
    let total = 0;

    while (true) {
      const res = await fetch(`/api/employees?offset=${offset}&limit=${pageSize}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Gagal mengunduh master karyawan dari server');
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Format master karyawan tidak valid');
      if (rows.length) {
        await cacheEmployees(rows.map(row => ({ nrp: String(row.nrp).trim(), nama: row.nama, jabatan: row.jabatan || '' })));
        total += rows.length;
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }

    const hint = $('employeeHint');
    if (hint && total) hint.textContent = `Master karyawan diperbarui: ${total.toLocaleString('id-ID')} data tersedia di perangkat.`;
  } catch (err) {
    console.warn('Employee cache refresh:', err.message);
    // Cache lokal yang sudah ada tetap dipakai saat offline.
  }
}
async function lookupEmployee(nrp) {
  if (!nrp) return;
  const normalizedNrp = String(nrp).trim();
  $('employeeHint').textContent = 'Mencari data karyawan…';

  try {
    const res = await fetch(`/api/employees/${encodeURIComponent(normalizedNrp)}`, { cache: 'no-store' });
    if (res.ok) {
      const employee = await res.json();
      $('nama').value = employee.nama || '';
      $('nama').readOnly = true;
      $('nama').classList.remove('border-warning');
      $('employeeHint').textContent = employee.jabatan
        ? `Ditemukan: ${employee.jabatan}`
        : 'Data karyawan ditemukan di master Supabase.';
      await putLocal(EMP_STORE, { ...employee, nrp: String(employee.nrp).trim() });
      return;
    }
    if (res.status !== 404) throw new Error('Server gagal mencari NRP');
  } catch (err) {
    console.warn('Lookup online gagal, mencoba cache offline:', err.message);
  }

  const employee = await new Promise((resolve, reject) => {
    const request = storeTx(EMP_STORE).get(normalizedNrp);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });

  if (employee) {
    $('nama').value = employee.nama || '';
    $('nama').readOnly = true;
    $('nama').classList.remove('border-warning');
    $('employeeHint').textContent = `Data dari cache perangkat (offline)${employee.jabatan ? ` · ${employee.jabatan}` : ''}`;
  } else {
    $('nama').value = '';
    $('employeeHint').textContent = 'NRP tidak ditemukan di master karyawan. Periksa kembali NRP atau hubungi Admin.';
  }
}
let lookupTimer;
$('nrp').addEventListener('input', () => {
  clearTimeout(lookupTimer);
  const nrp = $('nrp').value.trim();
  $('nama').value = '';
  $('nama').readOnly = true;
  $('nama').classList.remove('border-warning');
  $('employeeHint').textContent = nrp.length >= 3 ? 'Menyiapkan pencarian NRP…' : 'Masukkan NRP untuk mencari nama karyawan.';
  if (nrp.length >= 3) lookupTimer = setTimeout(() => lookupEmployee(nrp), 350);
});

function fillOptions(id, max) {
  for (let i = 0; i <= max; i++) $(id).add(new Option(String(i), String(i)));
}
fillOptions('tidur24', 12); fillOptions('tidur48', 24); fillOptions('jambangun', 24);

// Kategori tekanan darah mengikuti ambang yang tertulis pada website lama.
function categoryPressure(value) {
  const m = value.match(/^(\d{2,3})\/(\d{2,3})$/);
  if (!m) return '';
  const sys = Number(m[1]), dia = Number(m[2]);
  if (sys >= 180 || dia >= 120) return 'Darurat (UNFIT)';
  if (sys >= 160 || dia >= 100) return 'Hipertensi 2 (UNFIT)';
  if (sys >= 141 && dia >= 90) return 'Hipertensi 1 (UNFIT)';
  if (sys >= 140 && dia <= 89) return 'Hipertensi Sistolik Terisolasi (UNFIT)';
  if (sys >= 121 || dia >= 81) return 'Pra-Hipertensi';
  return 'Normal';
}
// Rumus skor tidur dipertahankan dari index.html lama:
// tidur24 < 5: (5 - tidur24) * 2; tidur48 < 12: (12 - tidur48) * 2;
// jam bangun >=17: 4 poin; >=13: 2 poin; selain itu: 0.
function calculate() {
  const t24 = Number($('tidur24').value), t48 = Number($('tidur48').value), jb = Number($('jambangun').value);
  const sx = t24 < 5 ? (5 - t24) * 2 : 0;
  const sy = t48 < 12 ? (12 - t48) * 2 : 0;
  const sz = jb >= 17 ? 4 : jb >= 13 ? 2 : 0;
  const total = sx + sy + sz;
  let risk = 'Melanjutkan pekerjaan';
  if (total > 0 && total <= 4) risk = 'Rendah – Catat dan Laporkan ke Pengawas, Lanjut Pekerjaan & Self Monitoring';
  else if (total <= 8 && total > 4) risk = 'Sedang – Catat dan Laporkan ke Pengawas, Lanjutkan Pekerjaan & Self Monitoring, Melengkapi Checklist Evaluasi Fatigue, Monitoring oleh tim rekan kerja';
  else if (total > 8) risk = 'Tinggi – Stop pekerjaan, pemeriksaan lanjut oleh petugas medis, direkomendasikan istirahat & konseling, setelah istirahat melengkapi checklist Evaluasi Fatigue';
  $('skor24').value = sx; $('skor48').value = sy; $('skorjambangun').value = sz;
  $('totalskor').value = total; $('riskResult').value = risk;
  evaluateVitals();
}
function evaluateVitals() {
  const pressure = $('tekanan').value.trim();
  const nadi = $('nadi').value === '' ? null : Number($('nadi').value);
  const spo2 = $('spo2').value === '' ? null : Number($('spo2').value);
  const temp = $('temp').value === '' ? null : Number($('temp').value);
  const m = pressure.match(/^(\d{2,3})\/(\d{2,3})$/);
  let medical = 0;
  if (m) {
    const sys = Number(m[1]), dia = Number(m[2]);
    if (sys >= 180 || dia >= 120 || sys >= 160 || dia >= 100) medical = 3;
    else if ((sys >= 141 && dia >= 91)) medical = 2;
    else if (sys >= 121 || dia >= 81) medical = 1;
  }
  if (nadi !== null && (nadi > 100 || nadi < 50)) medical = Math.max(medical, 2);
  if (spo2 !== null && spo2 < 90) medical = Math.max(medical, 2);
  if (temp !== null && (temp >= 39 || temp <= 33)) medical = Math.max(medical, 2);
  const fatigue = Number($('totalskor').value || 0);
  const fatigueLevel = fatigue === 0 ? 0 : fatigue <= 8 ? 1 : 3;
  const final = Math.max(medical, fatigueLevel);
  const status = final === 3 ? 'UNFIT TO WORK' : final === 2 ? 'STOP PEKERJAAN LAPOR MEDIS' : final === 1 ? 'LANJUT BEKERJA (Monitoring / Waspada)' : 'FIT TO WORK';
  $('kategoriTekanan').value = categoryPressure(pressure);
  $('hasilMedis').value = status;
  $('statusAkhir').value = status;
}
['tidur24','tidur48','jambangun'].forEach(id => $(id).addEventListener('change', calculate));
['tekanan','nadi','spo2','temp'].forEach(id => $(id).addEventListener('input', evaluateVitals));
$('tekanan').addEventListener('input', e => {
  const digits = e.target.value.replace(/\D/g, '');
  e.target.value = digits.length > 3 ? digits.slice(0,3) + '/' + digits.slice(3,5) : digits;
  evaluateVitals();
});
$('riwayat').addEventListener('change', () => {
  $('detailPenyakitWrap').classList.toggle('d-none', $('riwayat').value !== 'Ya');
  if ($('riwayat').value !== 'Ya') $('penyakit').value = '';
});
function formObject() {
  const data = {};
  for (const [key, value] of new FormData($('sfoForm')).entries()) data[key] = String(value).trim();
  return data;
}
async function updateQueueCount() {
  const pending = await getAllLocal(STORE);
  $('queueStatus').textContent = `Antrean lokal: ${pending.length} data`;
}
function message(text, type='info') {
  $('formMessage').innerHTML = `<div class="alert alert-${type} py-2">${text}</div>`;
}
async function saveObservation(data) {
  const item = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), data };
  try {
    const res = await fetch('/api/observations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item)
    });
    if (!res.ok) throw new Error('Server belum dapat menerima data');
    message('Data berhasil dikirim ke server.', 'success');
  } catch (_) {
    await putLocal(STORE, item);
    message('Server tidak terjangkau. Data aman disimpan sementara di perangkat dan akan disinkronkan otomatis saat server tersedia.', 'warning');
  }
  await updateQueueCount();
}
async function syncQueue() {
  const pending = await getAllLocal(STORE);
  let sent = 0;
  for (const item of pending) {
    try {
      const res = await fetch('/api/observations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item)
      });
      if (!res.ok) break;
      await deleteLocal(STORE, item.id);
      sent++;
    } catch (_) { break; }
  }
  await updateQueueCount();
  if (sent) message(`${sent} data dari antrean offline berhasil disinkronkan ke server.`, 'success');
}
$('sfoForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('sfoForm').reportValidity()) return;
  await saveObservation(formObject());
});
$('sfoForm').addEventListener('reset', () => setTimeout(() => { calculate(); $('formMessage').innerHTML=''; }, 0));
$('syncButton').addEventListener('click', syncQueue);

function parseCsvLine(line) {
  // Parser sederhana untuk format impor lama: NRP;Nama;Jabatan.
  return line.split(';').map(v => v.trim());
}
$('csvFile').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  const lines = (await file.text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const employees = [];
  lines.forEach((line, index) => {
    if (index === 0 && line.toLowerCase().includes('nrp')) return;
    const [nrp, nama, jabatan=''] = parseCsvLine(line);
    if (nrp && nama) employees.push({ nrp, nama, jabatan });
  });
  try {
    const res = await fetch('/api/employees/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employees })
    });
    if (!res.ok) throw new Error('Server tidak tersedia. Import CSV memerlukan koneksi ke server lokal.');
    const result = await res.json();
    await cacheEmployees(employees);
    $('importMessage').textContent = `Berhasil import/update ${result.imported} data karyawan.`;
  } catch (err) {
    $('importMessage').textContent = err.message;
  }
  e.target.value = '';
});

function updateConnection() {
  const online = navigator.onLine;
  $('connectionStatus').textContent = online ? 'Perangkat online' : 'Offline';
  const statusText = $('connectionStatusText');
  if (statusText) statusText.textContent = online ? 'Perangkat terhubung jaringan; server akan diuji saat sinkronisasi.' : 'OFFLINE — input tetap dapat disimpan di perangkat.';
  $('connectionStatus').className = `badge rounded-pill status-pill ${online ? 'text-bg-success' : 'text-bg-warning'}`;
}
window.addEventListener('online', async () => { updateConnection(); await syncQueue(); await refreshEmployeeCache(); });
window.addEventListener('offline', updateConnection);

(async function init() {
  localDb = await openLocalDb();
  updateConnection();
  await refreshEmployeeCache();
  await updateQueueCount();
  await syncQueue();
  calculate();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);
})();

$('editNama').addEventListener('click', () => { $('nama').readOnly = false; $('nama').focus(); $('nama').classList.add('border-warning'); });
