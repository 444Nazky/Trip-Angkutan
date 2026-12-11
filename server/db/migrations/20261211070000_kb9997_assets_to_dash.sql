-- Aset yang memakai KB 9997 INT dipindah ke label "gada nomerny" (11 Des 2026).
--
-- KB 9997 INT hanya dipakai satu baris default (sid DEFAULT). 48 aset yang
-- di spreadsheet memakai nomor itu diubah menjadi "gada nomerny" supaya nomor default
-- tetap tunggal dan mudah dikenali.
--
-- Idempoten: hanya baris yang nomornya belum "gada nomerny" yang diperbarui.

BEGIN;

UPDATE vehicle_plates
SET plate = 'gada nomerny'
WHERE plate IS DISTINCT FROM 'gada nomerny'
  AND sid IN (
  'A000846',
  'A000847',
  'A000848',
  'A000849',
  'A001011',
  'A001012',
  'A001067',
  'A001564',
  'A001600',
  'A001601',
  'A001616',
  'A001622',
  'A001639',
  'A001640',
  'A001644',
  'A001645',
  'A001825',
  'A001857',
  'A001927',
  'A001928',
  'A002055',
  'A002056',
  'A002094',
  'A002272',
  'A002277',
  'A002286',
  'A002288',
  'A002352',
  'A002386',
  'A002390',
  'X000005',
  'X000006',
  'X000007',
  'X000008',
  'X000013',
  'X000014',
  'X000015',
  'X000016',
  'X000044',
  'X000045',
  'X000048',
  'X000049',
  'X000050',
  'X000051',
  'X000052',
  'X000053',
  'X000055',
  'X000056'
  );

COMMIT;
