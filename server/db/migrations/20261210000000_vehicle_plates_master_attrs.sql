-- Atribut master no. polisi untuk halaman admin (10 Des 2026).
--
-- Kolom baru di vehicle_plates: sid, unit, application, object_type.
-- Kolom lama `owner` TIDAK dihapus (masih dipakai API check + data lama),
-- hanya disembunyikan dari tabel admin.
--
-- Idempoten: aman dijalankan berulang pada database yang sudah ada.

BEGIN;

ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS sid text DEFAULT '';
ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS unit text DEFAULT '';
ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS application text DEFAULT '';
ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS object_type text DEFAULT '';

COMMIT;
