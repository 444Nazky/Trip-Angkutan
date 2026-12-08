/**
 * Tema tampilan aplikasi mobile (terang/gelap).
 *
 * Disimpan di perangkat supaya pilihan petugas tidak hilang saat aplikasi
 * ditutup. Nilai `dark` memakai palet biru-slate gelap yang dikalibrasi —
 * latar halaman #0b1b2b, kartu #12283a, tombol terangkat #1b4058, teks
 * #eaf4fb (bukan hitam #000). Token warnanya ada di `src/index.css` pada
 * `html[data-mobile-theme="dark"]`.
 */
export type MobileThemeMode = 'light' | 'dark'

const STORAGE_KEY = 'trip.mobile.theme.v1'

export function loadMobileTheme(): MobileThemeMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function applyMobileTheme(mode: MobileThemeMode): void {
  if (typeof document === 'undefined') return
  const el = document.documentElement
  el.dataset['mobileTheme'] = mode
  el.style.colorScheme = mode === 'dark' ? 'dark' : 'light'
}

export function saveMobileTheme(mode: MobileThemeMode): void {
  try { localStorage.setItem(STORAGE_KEY, mode) } catch { /* storage penuh */ }
  applyMobileTheme(mode)
}

export function applyStoredMobileTheme(): MobileThemeMode {
  const mode = loadMobileTheme()
  applyMobileTheme(mode)
  return mode
}
