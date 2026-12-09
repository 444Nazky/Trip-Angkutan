/**
 * Penjagaan mode tamu (guest mode).
 *
 * Tamu boleh MELIHAT (pratinjau) halaman-halaman aplikasi, tetapi setiap aksi
 * yang mengubah/mengirim data WAJIB diblokir dan memunculkan notifikasi
 * "Masuk dulu untuk ...". Mekanisme notifikasinya event-based supaya:
 * - store (non-komponen) bisa memicunya tanpa akses React state, dan
 * - komponen `GuestLoginPrompt` (dirender sekali di MobileApp) yang
 *   menampilkan toast-nya, sehingga tidak ada duplikasi UI di tiap layar.
 *
 * Pemakaian:
 *   import { notifyGuestBlocked, onGuestBlocked } from '../services/guestGuard'
 *   // di guard: bila tamu -> notifyGuestBlocked('memulai trip'); return false
 *   // di UI: useEffect(() => onGuestBlocked(d => ...), [])
 */

export const GUEST_ID = 'guest'
export const GUEST_NAME = 'Tamu'

/** Event global saat aksi tamu diblokir (detail: { action, message }). */
export const GUEST_LOGIN_PROMPT_EVENT = 'trip.guestLoginPrompt.v1'

export interface GuestBlockedDetail {
  /** Label aksi yang diblokir, mis. 'memulai trip'. */
  action: string
  /** Pesan lengkap untuk ditampilkan, mis. 'Masuk dulu untuk memulai trip.' */
  message: string
}

export function isGuestOfficerId(id: unknown): boolean {
  return String(id ?? '') === GUEST_ID
}

/**
 * Susun pesan blokir untuk satu aksi.
 *
 * Kontrak: pesannya SELALU "Masuk dulu untuk <aksi>."
 */
export function guestBlockMessage(action: string): string {
  const label = String(action ?? '').trim() || 'melakukan aksi ini'
  return `Masuk dulu untuk ${label}.`
}

/**
 * Pancarkan notifikasi blokir tamu. Mengembalikan pesan yang ditampilkan
 * (berguna untuk pengujian / fallback teks).
 */
export function notifyGuestBlocked(action: string): string {
  const message = guestBlockMessage(action)
  try {
    window.dispatchEvent(
      new CustomEvent<GuestBlockedDetail>(GUEST_LOGIN_PROMPT_EVENT, {
        detail: { action: String(action ?? ''), message },
      }),
    )
  } catch {
    /* non-browser (pengujian): abaikan, pesan tetap dikembalikan */
  }
  return message
}

/** Berlangganan notifikasi blokir tamu. Mengembalikan fungsi unsubscribe. */
export function onGuestBlocked(cb: (detail: GuestBlockedDetail) => void): () => void {
  const handler = (event: Event) => {
    cb((event as CustomEvent<GuestBlockedDetail>).detail)
  }
  window.addEventListener(GUEST_LOGIN_PROMPT_EVENT, handler)
  return () => window.removeEventListener(GUEST_LOGIN_PROMPT_EVENT, handler)
}
