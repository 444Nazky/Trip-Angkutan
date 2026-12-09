import { useEffect, useRef, useState } from 'react'
import { LogIn, X } from 'lucide-react'
import { onGuestBlocked } from '../services/guestGuard'
import { useApp } from '../pages/store'

/**
 * Toast global "Masuk dulu untuk ...".
 *
 * Dirender SEKALI di MobileApp (di semua cabang render, berdampingan dengan
 * SyncFailureToast). Setiap kali aksi tamu diblokir — dari store
 * (`requireAuth`) maupun dari layar lain (`notifyGuestBlocked`) — toast ini
 * muncul otomatis. Tombol "Masuk" mengeluarkan sesi tamu (logout) sehingga
 * aplikasi kembali ke LoginPage.
 */
export default function GuestLoginPrompt() {
  const { isGuest, logout } = useApp()
  const [message, setMessage] = useState<string | null>(null)
  const lastShown = useRef<{ message: string; at: number } | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    const off = onGuestBlocked(detail => {
      // Hanya relevan untuk sesi tamu.
      if (!isGuest) return
      const now = Date.now()
      const prev = lastShown.current
      // Notifikasi yang sama tidak diulang dalam 3 detik (mis. tiap
      // ketikan di formulir memicu guard).
      if (prev && prev.message === detail.message && now - prev.at < 3_000) return
      lastShown.current = { message: detail.message, at: now }
      setMessage(detail.message)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setMessage(null), 5_000)
    })
    return () => {
      off()
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [isGuest])

  if (!message) return null

  return (
    <div className="fixed inset-x-3 bottom-4 z-[95] flex justify-center pointer-events-none">
      <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-amber-200 bg-amber-50 shadow-lg shadow-amber-900/10 p-3.5 flex items-start gap-3">
        <span className="mt-0.5 shrink-0 w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center">
          <LogIn size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-black text-amber-800">Mode tamu (lihat saja)</p>
          <p className="text-[11px] text-amber-700 mt-0.5 break-words">{message}</p>
          <button
            onClick={() => { setMessage(null); logout() }}
            className="mt-2 rounded-xl bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-white active:scale-95"
          >
            Masuk sebagai Petugas
          </button>
        </div>
        <button
          onClick={() => setMessage(null)}
          className="shrink-0 text-amber-400 hover:text-amber-600 p-1"
          aria-label="Tutup notifikasi"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}
