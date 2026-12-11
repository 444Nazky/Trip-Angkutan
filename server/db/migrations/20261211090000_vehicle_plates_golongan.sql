-- Golongan kendaraan pada master no. polisi (11 Des 2026).
--
-- Plat baru yang didaftarkan dari mobile ikut membawa golongan tarif
-- (I..V) dari jenis kendaraan yang dipilih petugas. Dashboard admin
-- menampilkannya supaya admin tahu golongan yang dimaksud sebelum
-- memindahkan plat dari kartu Tambahan.
--
-- Idempoten: aman dijalankan berulang pada database yang sudah ada.

BEGIN;

ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS golongan text DEFAULT '';

COMMIT;
