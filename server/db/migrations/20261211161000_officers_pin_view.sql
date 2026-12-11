-- PIN yang bisa dibaca admin di dashboard.
--
-- Login tetap memakai hash bcrypt di kolom `officers.pin`. Kolom `pin_view`
-- menyimpan salinan terenkripsi AES-GCM (server/api/_pinVault.ts) supaya admin
-- bisa menampilkan PIN petugas. PIN lama yang dibuat sebelum kolom ini ada
-- tidak bisa dipulihkan (hash satu arah); PIN akan terisi setelah diganti.
ALTER TABLE officers ADD COLUMN IF NOT EXISTS pin_view text;
