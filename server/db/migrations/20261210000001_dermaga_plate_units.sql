-- Unit no. polisi yang boleh ditarik per dermaga (10 Des 2026).
--
-- Admin mengatur daftar UNIT per dermaga lewat halaman Pengaturan.
-- Paket offline (/master/offline) hanya memuat plat yang unit-nya termasuk
-- dalam gabungan unit dermaga-dermaga milik petugas yang login; plat tanpa
-- unit (termasuk plat default KB 9997 INT / KB 9998 LKL) selalu ikut supaya
-- form kendaraan tidak kehilangan pilihan.
--
-- Idempoten: aman dijalankan berulang pada database yang sudah ada.

BEGIN;

CREATE TABLE IF NOT EXISTS dermaga_plate_units (
  dermaga_id uuid NOT NULL CONSTRAINT dermaga_plate_units_dermaga_id_fkey REFERENCES dermagas(id) ON DELETE CASCADE,
  unit text NOT NULL,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (dermaga_id, unit)
);

COMMIT;
