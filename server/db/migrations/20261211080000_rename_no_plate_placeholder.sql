-- Satukan label tanpa nomor polisi menjadi "gada nomerny" (11 Des 2026).
--
-- Label lama "-" dan "gada nomernya" diganti supaya seluruh aset tanpa nomor
-- memakai teks yang sama. KB 9997 INT tetap khusus satu baris default.

BEGIN;

UPDATE vehicle_plates
SET plate = 'gada nomerny'
WHERE plate IN ('-', 'gada nomernya')
   OR lower(trim(plate)) = 'gada nomernya';

COMMIT;
