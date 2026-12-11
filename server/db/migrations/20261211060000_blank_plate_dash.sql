-- Aset tanpa nomor polisi di spreadsheet ditampilkan sebagai "gada nomerny" (11 Des 2026).
--
-- 36 baris aset di spreadsheet tidak punya nomor polisi. Sebelumnya baris ini
-- memakai placeholder KB 9997 INT. Di dashboard admin cukup ditampilkan "gada nomerny",
-- sedangkan 48 aset yang memang memakai KB 9997 INT tetap memakai nomor itu.
--
-- Idempoten: hanya baris yang nomornya belum "gada nomerny" yang diperbarui.

BEGIN;

UPDATE vehicle_plates
SET plate = 'gada nomerny'
WHERE plate IS DISTINCT FROM 'gada nomerny'
  AND sid IN (
  'A000115',
  'A000116',
  'A000117',
  'A000119',
  'A000121',
  'A000276',
  'A000277',
  'A000278',
  'A000279',
  'A000280',
  'A000332',
  'A000333',
  'A000334',
  'A000335',
  'A000336',
  'A001068',
  'A001069',
  'A001070',
  'A001071',
  'A001072',
  'A001073',
  'A001074',
  'A001075',
  'A001076',
  'A001196',
  'A001197',
  'A001198',
  'A001199',
  'A001308',
  'A001309',
  'A001374',
  'A001375',
  'A001376',
  'A001377',
  'A001378',
  'A001379'
  );

COMMIT;
