# Diagram Sistem Trip Angkutan

Dua gambar di folder ini merangkum cara kerja sistem (dibuat dari hasil
`graphify query` pada `graphify-out/graph.json`, lalu diverifikasi terhadap
`docker-compose.yml`, `nginx.conf`, `src/services/*`, dan `server/api/*`).

## 1. `diagram-arsitektur.png` — hubungan antar komponen

```
Pengguna → Web Server → Aplikasi/API → Database
```

- **Petugas** memakai aplikasi Android (Capacitor) dan menyimpan data di
  perangkat (IndexedDB/localStorage/SQLite) agar tetap bisa kerja offline.
- **Admin** membuka dashboard di `http://<host>:8000`; nginx hanya menyajikan
  file statis React dari `www/` (port `5173` untuk build mobile mode web).
- **API intranet Deno** di port `3000` memegang auth JWT, rate limit, cache,
  dan semua handler (`/api/trips`, `/api/reports`, `/api/master`, dll).
- API menulis foto/APK ke `/data/storage`, lalu memakai **PostgREST** internal
  untuk query ke **PostgreSQL 16** (jaringan `backend`, tidak expose ke LAN).
- `db-backup` membuat dump harian pukul 02.00 ke `./data/backups`.

## 2. `diagram-alur-aplikasi.png` — alur kerja program (landscape)

1. **Di perangkat:** cek sesi JWT → login PIN/username bila perlu
   (`POST /api/auth/login`) → ambil paket master offline
   (`GET /api/master/offline`) ke IndexedDB/localStorage.
2. **Buat & submit trip:** kondisi → rute → kendaraan (OCR plat + cek status),
   **foto wajib**, geofence → `commitTrip()` menyimpan lokal dan memasukkan
   antrean (`pending`).
3. **Sinkron manual** (tombol Sinkron / gerbang harian) — bukan otomatis saat
   online. `probeServer()` → perpanjang JWT → `POST /api/trips`.
4. **Server:** API Deno → PostgREST → PostgreSQL; foto masuk `/data/storage`;
   respons `201 OK` menandai trip `synced`. Gagal → retry backoff, antrean tetap ada.
5. **Admin:** melihat trip, mengelola master, menyusun laporan, ekspor `.xlsx`.

Di luar jalur utama (tidak digambar agar tetap landscape): pembatalan trip
(`POST /api/trips/cancel` → `trip_cancellations`) dan update APK
(`GET /api/app-version` → unduh → verifikasi SHA-256 → pasang).

## 3. `diagram-alur-pengguna.png` — alur untuk pengguna

Diagram ini memetakan alur dari sisi pengguna tanpa detail teknis. Petugas
memulai trip baru, memilih kondisi dan rute, lalu mengikuti salah satu jalur:

- Ponton kosong: foto bukti ponton kosong dan swafoto.
- Ponton dengan muatan: isi formulir kendaraan berulang sampai tidak ada
  kendaraan lain, lalu lanjut ke ringkasan.

Setelah foto bukti trip dan swafoto diambil, trip disimpan di perangkat.
Trip tetap di perangkat sampai petugas menyinkronkannya. Setelah dikirim,
trip tampil di dashboard admin untuk dilihat dan diekspor.

## Regenerate gambar

Source diagram berupa Graphviz DOT disimpan di samping gambar:

```bash
cd "user guide"
dot -Tpng -Gdpi=130 diagram-arsitektur.dot   -o diagram-arsitektur.png
dot -Tpng -Gdpi=130 diagram-alur-aplikasi.dot -o diagram-alur-aplikasi.png
dot -Tpng -Gdpi=140 diagram-alur-pengguna.dot -o diagram-alur-pengguna.png
# opsional: dot -Tsvg ... -o ... untuk versi vektor
```

> Catatan: `Architecture.md` masih menyebut Express + SQLite + CodeIgniter
> (dokumen lama). Arsitektur yang berjalan saat ini adalah Deno + PostgreSQL +
> PostgREST + nginx seperti pada `docker-compose.yml`.
