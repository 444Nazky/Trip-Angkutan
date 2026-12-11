-- Sumber pendaftaran no. polisi untuk kartu history di dashboard admin.
--
-- created_source = 'mobile' bila baris dibuat dari aplikasi petugas.
-- officer dan dermaga disimpan supaya kartu history bisa menampilkan
-- siapa yang mendaftarkan dan di dermaga mana.
--
-- Idempoten: aman dijalankan berulang pada database yang sudah ada.

BEGIN;

ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS created_source text;
ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS created_by_officer_id uuid;
ALTER TABLE vehicle_plates ADD COLUMN IF NOT EXISTS created_dermaga_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_plates_created_by_officer_id_fkey'
  ) THEN
    ALTER TABLE vehicle_plates
      ADD CONSTRAINT vehicle_plates_created_by_officer_id_fkey
      FOREIGN KEY (created_by_officer_id) REFERENCES officers(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_plates_created_dermaga_id_fkey'
  ) THEN
    ALTER TABLE vehicle_plates
      ADD CONSTRAINT vehicle_plates_created_dermaga_id_fkey
      FOREIGN KEY (created_dermaga_id) REFERENCES dermagas(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS vehicle_plates_created_source_created_at_idx
  ON vehicle_plates (created_source, created_at DESC);

COMMIT;
