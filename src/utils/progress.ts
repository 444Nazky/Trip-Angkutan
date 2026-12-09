/**
 * Guard terpusat untuk rasio progres (0..1) yang dipakai sebagai lebar
 * progress bar (`style={{ width: ... }}`).
 *
 * Tanpa guard ini, `done / total` menghasilkan `NaN` (total = 0) atau
 * `Infinity`, sehingga lebar bar menjadi `NaN%`/`Infinity%` yang invalid.
 * Selalu pakai helper ini sebelum merender lebar bar; untuk teks fraksi
 * pendamping (`loaded/total`, mis. `0/0`) pakai kelas `tabular-nums` supaya
 * angka tidak bergeser saat nilai berubah.
 */

/** Rasio aman 0..1 untuk `done/total`. Total 0 / non-finite -> 0. */
export function safeRatio(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0
  if (done <= 0) return 0
  return Math.max(0, Math.min(1, done / total))
}
