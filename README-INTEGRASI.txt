SFO - Integrasi Master Karyawan Supabase

Isi:
- server.cjs: API pencarian dan daftar master karyawan membaca Supabase.
- public/js/app.js: pencarian NRP online dan cache offline IndexedDB.
- public/index.html: halaman form (struktur sama dengan file yang Anda kirim).
- import-employees.cjs: skrip impor Excel satu kali ke Supabase.

CARA PENERAPAN:
1. Backup folder proyek D:\sfo-node-offline terlebih dahulu.
2. Salin server.cjs ke folder utama, timpa file lama.
3. Salin public\js\app.js, timpa file lama.
4. Salin public\index.html, timpa file lama (file ini tidak mengubah tampilan form).
5. Letakkan NAMA KARYAWAN UPDATE.xlsx di folder utama proyek.
6. Pastikan package exceljs, dotenv, dan @supabase/supabase-js sudah terpasang.
7. Jalankan: node import-employees.cjs "NAMA KARYAWAN UPDATE.xlsx"
8. Setelah impor sukses, restart server: npm start
9. Buka http://localhost:3000 lalu tes NRP yang ada di file Excel.

PENTING:
- Skrip impor menggunakan SUPABASE_SECRET_KEY hanya dari .env di komputer server.
- Jangan pernah menaruh secret key di app.js, index.html, atau file browser.
- Endpoint admin/import belum ditambahkan; impor awal dilakukan dari terminal server.
- Server tetap menyimpan observasi ke SQLite pada versi ini. Perubahan ini khusus master karyawan.
- RLS tetap aktif. Server memakai secret key di backend; jangan mempublikasikan backend tanpa autentikasi dan pemeriksaan otorisasi admin.
- Skrip tidak menghapus karyawan lama yang tidak ada dalam Excel. Ia hanya menambah/memperbarui berdasarkan NRP.
