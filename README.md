# SFO Hauling SIS — Node.js + SQLite + PWA Offline

Starter migrasi dari Firebase Hosting / Firestore dan Google Apps Script ke Node.js + SQLite.

## Rekomendasi arsitektur
- **Node.js + Express**: backend/API dan penyajian web.
- **SQLite (`node:sqlite`)**: database lokal pada komputer server, tanpa biaya layanan database dan tanpa server database terpisah.
- **IndexedDB + Service Worker**: cache aplikasi, cache karyawan, dan antrean data saat server/internet tidak terjangkau.
- **Bootstrap + Tailwind CSS**: keduanya dibundel lokal; tidak memakai CDN saat aplikasi dijalankan.

## Kebutuhan
- Node.js **22.13.0 atau lebih baru** (disarankan rilis LTS yang masih didukung).
- npm.
- Instalasi dependency dan build CSS pertama kali memerlukan internet. Setelah itu aplikasi dapat dijalankan di jaringan lokal tanpa internet.

## Menjalankan di Windows
1. Ekstrak ZIP.
2. Buka folder `sfo-node-offline` di VS Code.
3. Buka Terminal pada folder tersebut.
4. Jalankan:
   ```bash
   npm install
   npm run build:css
   npm start
   ```
5. Buka `http://localhost:3000`.

## Akses dari HP / komputer lain pada Wi-Fi/LAN yang sama
1. Jalankan server di komputer utama.
2. Cari IPv4 komputer utama dengan `ipconfig`.
3. Dari perangkat lain buka `http://IP-KOMPUTER:3000`.
4. Pastikan firewall Windows mengizinkan koneksi masuk ke port 3000.

**Catatan PWA:** Service Worker membutuhkan secure context. `localhost` didukung; untuk instalasi PWA di perangkat lain melalui LAN, gunakan HTTPS pada jaringan internal. Jika dibuka melalui HTTP IP lokal, halaman tetap dapat diakses saat server hidup, tetapi kemampuan instalasi/offline PWA dapat dibatasi browser.

## Cara kerja offline
- Saat perangkat pernah membuka aplikasi, file inti aplikasi tersimpan di cache browser.
- Data karyawan yang sudah berhasil dimuat disimpan di IndexedDB agar pencarian NRP dapat dilakukan offline.
- Jika server tidak terjangkau, submit disimpan ke antrean IndexedDB perangkat.
- Saat server kembali dapat dijangkau, antrean dikirim otomatis ke SQLite. ID unik mencegah duplikasi saat pengiriman ulang.
- **Penting:** saat benar-benar offline, data masih berada di perangkat tersebut, belum masuk database pusat. Jangan hapus data browser/cache sebelum antrean tersinkron.

## Import karyawan
Pilih CSV dengan format kolom:
`NRP;Nama;Jabatan`

Contoh:
```csv
NRP;Nama;Jabatan
123456;Budi Santoso;Operator Hauling
```
Import harus dilakukan saat perangkat terhubung ke server Node lokal.

## Database dan backup
Database dibuat otomatis di `data/sfo.sqlite`. Hentikan server dan salin file database untuk backup. Simpan backup terenkripsi dan batasi akses ke komputer server.

## Endpoint API
- `GET /api/health`
- `GET /api/employees?q=...`
- `GET /api/employees/:nrp`
- `POST /api/employees/import`
- `POST /api/observations`
- `GET /api/observations?limit=100`
- `GET /api/observations/export.csv`

## Hal yang perlu diselesaikan sebelum go-live
1. Tambahkan login, peran pengguna, dan audit log.
2. Terapkan HTTPS untuk akses multi-perangkat dan keamanan sesi.
3. Buat backup otomatis, uji restore, dan kebijakan retensi data.
4. Tentukan siapa yang boleh melihat/mengekspor data observasi dan tanda vital.
5. Validasi ulang rumus fatigue dan kategori tanda vital bersama penanggung jawab medis/HSE. Logika awal pada starter ini dipindahkan dari HTML yang diberikan; bukan validasi klinis.
6. Rencanakan migrasi data lama dari Firestore dan Google Sheet. File Apps Script/Google Sheet yang berisi sumber data historis belum disertakan dalam paket ini.

## Batasan arsitektur
SQLite berada di komputer server Node. Jika komputer server mati, perangkat lain tidak dapat mengirim data ke SQLite sampai server hidup kembali; data yang sudah diisi akan antre di IndexedDB masing-masing perangkat. Untuk banyak perangkat, gunakan satu komputer/server lokal yang selalu aktif dan jangan menaruh file SQLite di folder sinkronisasi cloud/network share.
