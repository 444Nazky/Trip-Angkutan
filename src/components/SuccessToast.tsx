import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { onToast, type ToastDetail } from '../services/toast'

/**
 * Toast sukses global (floating pill, kartu terang mengikuti tema).
 *
 * Muncul mengambang di atas bottom navigation bar dengan animasi slide-up +
 * fade-in, lalu otomatis menghilang setelah ~2,75 detik. Pesan terbaru
 * menggantikan yang sedang tampil (timer di-reset).
 */
const AUTO_DISMISS_MS = 2750

export default function SuccessToast() {
  const [toast, setToast] = useState<ToastDetail | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    const off = onToast(detail => {
      setToast(detail)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setToast(null), AUTO_DISMISS_MS)
    })
    return () => {
      off()
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  if (!toast) return null

  return (
    <div className="fixed inset-x-3 bottom-28 z-[96] flex justify-center pointer-events-none">
      <div
        key={toast.id}
        role="status"
        aria-live="polite"
        className="toast-in pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl border border-slate-200 bg-white py-3 pl-3.5 pr-4 shadow-xl shadow-slate-900/10"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
          <Check size={13} strokeWidth={3} />
        </span>
        <p className="min-w-0 flex-1 text-[13px] font-medium text-slate-800">{toast.message}</p>
      </div>
    </div>
  )
}
