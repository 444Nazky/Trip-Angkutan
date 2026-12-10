# Pelajaran: `pin_hash` NULL dari `GET /officers` merusak login offline

Tanggal: 2026-12-10. Commit perbaikan: `756176c4` (`server/api/handlers/officers.ts`).

## Gejala
Login officer selalu gagal ("ID petugas / PIN tidak cocok") walau sudah
sinkron kredensial dari mode tamu (HOME → Server → Sinkronisasi). Roster
petugas ada di HP, tapi verifikasi PIN offline selalu false.

## Akar masalah
`GET /officers` (`server/api/handlers/officers.ts`, fungsi `getOfficers`)
query-nya eksplisit TANPA kolom `pin`:

```ts
.select("id, name, username, region_id, is_active, regions!...")
```

sementara `shapeOfficer` memetakan `pin_hash: o.pin ?? null`.
Akibatnya server selalu mengirim `pin_hash: null` untuk SEMUA petugas,
dan `persistGuestRoster` (`src/services/sync.ts`) menafsirkan null sebagai
"admin mengosongkan PIN" lalu memanggil `db.clearPinHash()` — hash PIN yang
tersimpan di perangkat justru DIHAPUS setiap sinkron. Login offline
(`verifyStoredPin` di `src/services/offlineDb.ts` via
`resolveOfflineCredential` di `src/services/auth.ts`) tidak akan pernah lolos.

Jalur login biasa (`GET /officers/my-region`) tidak kena karena pakai
`SELECT *` sehingga kolom `pin` ikut terkirim.

## Aturan (WAJIB untuk perubahan berikutnya)
1. Setiap endpoint/select baru yang mengembalikan daftar officer untuk
   kebutuhan login offline (`BackendOfficer.pin_hash` di `src/services/officers.ts`)
   WAJIB menyertakan kolom `pin` dari tabel `officers`, atau `pin_hash`
   akan null dan sinkronisasi akan menghapus kredensial di HP, bukan menambah.
2. `pin_hash: null` = "admin mengosongkan PIN" = hash lokal dihapus.
   Jangan pernah mengembalikan null karena kolom tidak di-select.
3. Verifikasi sebelum rilis: `curl /api/officers | cek pin_hash tidak null`
   (hanya cek keberadaan + panjang, JANGAN mencetak isi hash).

## Cara mendeteksi ulang
- Keluhan "gagal login padahal sudah sinkron" → cek `pin_hash` di respons
  `/officers` dan `/officers/my-region`.
- Kalau null padahal PIN ada di dashboard → kolom `pin` hilang dari SELECT.
