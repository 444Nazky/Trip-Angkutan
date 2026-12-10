/**
 * Event bus toast sukses global untuk aplikasi mobile.
 *
 * Meniru pola `guestGuard.ts` / `sync.ts`: komponen non-React (store,
 * CameraScreen, layar form) memicu UI lewat `CustomEvent`, komponen
 * `SuccessToast` berlangganan dan merender pil mengambang. Satu sumber
 * kebenaran untuk pesan feedback sukses di semua layar.
 */

export interface ToastDetail {
  message: string
  id: number
}

const TARGET = 'trip.successToast.v1'

let nextId = 1

/** Tampilkan toast sukses global. Aman dipanggil dari mana saja. */
export function notifyToast(message: string): void {
  if (typeof window === 'undefined') return
  const detail: ToastDetail = { message, id: nextId++ }
  window.dispatchEvent(new CustomEvent<ToastDetail>(TARGET, { detail }))
}

/** Berlangganan toast sukses. Mengembalikan fungsi unsubscribe. */
export function onToast(cb: (detail: ToastDetail) => void): () => void {
  const handler = (event: Event) => {
    cb((event as CustomEvent<ToastDetail>).detail)
  }
  window.addEventListener(TARGET, handler)
  return () => window.removeEventListener(TARGET, handler)
}
