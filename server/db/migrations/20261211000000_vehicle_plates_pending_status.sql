-- Golongan sementara untuk plat "tambahan" hasil input mobile (11 Des 2026).
--
-- Petugas memilih kategori Lokal atau Eksternal di form kendaraan mobile.
-- Plat baru yang belum ada di master disimpan berstatus 'tambahan' dengan
-- pilihan itu di `pending_status`, supaya dashboard admin menampilkan
-- golongan yang dimaksud petugas dan dropdown "Pindah" langsung terisi.
--
-- Nilai sah: 'lokal' | 'eksternal'. Baris lama bernilai NULL (belum dipilih).
-- Kolom dibersihkan (NULL) begitu admin memindahkan plat ke golongan utama.
--
-- Idempoten: aman dijalankan berulang pada database yang sudah ada.

BEGIN;

ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS pending_status text;

COMMIT;
