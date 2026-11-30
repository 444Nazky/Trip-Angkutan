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

## 2. `diagram-alur-aplikasi.png` — alur kerja program

1. Cek sesi JWT lokal → login PIN/username bila perlu (`POST /api/auth/login`).
2. Ambil paket master offline (`GET /api/master/offline`) ke penyimpanan lokal.
3. Buat trip: kondisi → rute → kendaraan (OCR plat + cek status), **foto wajib**,
   validasi geofence.
4. Submit: `commitTrip()` menyimpan lokal dan memasukkan antrean (`pending`).
5. Sinkron **manual** (tombol Sinkron / gerbang harian) — bukan otomatis saat
   online. `probeServer()` → perpanjang JWT → `POST /api/trips`.
6. API → PostgREST → PostgreSQL; foto masuk `/data/storage`; respons `201 OK`
   menandai trip `synced` di perangkat. Gagal → retry backoff, antrean tetap ada.
7. Admin melihat trip, mengelola master, menyusun laporan, dan ekspor `.xlsx`.
8. Cabang lain: pembatalan trip (`POST /api/trips/cancel` → `trip_cancellations`)
   dan update APK (`GET /api/app-version` → unduh → verifikasi SHA-256 → pasang).

## Regenerate gambar

Source diagram berupa Graphviz DOT disimpan di samping gambar:

```bash
cd "user guide"
dot -Tpng -Gdpi=130 diagram-arsitektur.dot   -o diagram-arsitektur.png
dot -Tpng -Gdpi=130 diagram-alur-aplikasi.dot -o diagram-alur-aplikasi.png
# opsional: dot -Tsvg ... -o ... untuk versi vektor
```

> Catatan: `Architecture.md` masih menyebut Express + SQLite + CodeIgniter
> (dokumen lama). Arsitektur yang berjalan saat ini adalah Deno + PostgreSQL +
> PostgREST + nginx seperti pada `docker-compose.yml`.
