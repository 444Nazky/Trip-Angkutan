import { useState } from 'react'
import { ChevronLeft, Lock, Delete } from 'lucide-react'
import { api } from '../../services/api'
import { loginOffline, loginWithPin, refreshBackendSession, SESSION_READY_EVENT } from '../../services/auth'
import { prefetchAllCriticalData } from '../../services/prefetch'
import { useApp } from '../store'
import type { MobileScreen } from '../types'




interface PinVerifyScreenProps {
  go: (s: MobileScreen) => void
}




export default function PinVerifyScreen({ go }: PinVerifyScreenProps) {
  const { officer, officers, pendingOfficerId, verifyIntent, setOfficerId, clearVerify } = useApp()

  const target = pendingOfficerId != null
    ? (officers.find(o => String(o.id) === String(pendingOfficerId)) ?? officer)
    : officer
  const targetId = String(target?.id ?? '')
  const targetName = target?.name ?? officer?.name ?? '…'

  const [digits, setDigits] = useState<string[]>([])
  const [error, setError] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [loading, setLoading] = useState(false)

  const pressedPin = digits.join('')

  const press = (d: string) => {
    setError(false)
    setErrorMsg('')
    if (d === 'del') { setDigits(p => p.slice(0, -1)); return }
    if (digits.length < 6) setDigits(p => [...p, d])
  }

  // Simpan alasan asli dari pemanggil. Hanya kegagalan PIN (invalid/401) yang
  // diterjemahkan menjadi "PIN salah"; alasan lain (offline, server, petugas
  // tidak ditemukan) ditampilkan apa adanya supaya petugas tahu penyebabnya.
  const rejectPin = (reason?: string) => {
    const raw = String(reason ?? '').trim()
    const message = /401|invalid|pin salah/i.test(raw)
      ? 'PIN salah, coba lagi'
      : raw || 'Verifikasi gagal, coba lagi'
    setErrorMsg(message)
    setError(true)
    setTimeout(() => { setDigits([]); setError(false) }, 700)
    if (reason) console.warn('[pin-verify] verifikasi gagal:', reason)
  }

  const finishAuth = () => {
    if (verifyIntent === 'switch') setOfficerId(targetId)
    clearVerify()
    go('profile')
    // Prefetch data kritis di background setelah login
    prefetchAllCriticalData().catch(() => {})
  }

  const confirm = async () => {
    if (pressedPin.length < 6 || loading) return
    if (!targetId) {
      rejectPin('Petugas tujuan tidak ditemukan')
      return
    }
    setLoading(true)
    setError(false)
    setErrorMsg('')

    try {
      // Verify the entered PIN for the *target* officer. The no-argument
      // loginOffline() shortcut only checks for a stored session and must
      // never be used as a PIN gate (it would accept any six digits).
      const local = await loginOffline(targetId, pressedPin)
      if (local.success) {
        if (navigator.onLine) {
          // PIN benar: tukar sesi lama dengan token baru SEBELUM layar
          // ditutup, supaya prefetch/sync berikutnya memakai token segar
          // (tombol Refresh di halaman Server sudah tidak ada).
          await refreshSessionAfterPin(targetId, pressedPin)
        } else {
          // Offline mode - prefetch dari cache
          prefetchAllCriticalData().catch(() => {})
        }
        finishAuth()
        return
      }

      if (navigator.onLine) {
        const result = await loginWithPin(targetId, pressedPin)
        if (result.success) {
          finishAuth()
          return
        }

        const msg = result.error || 'PIN tidak valid'
        if (String(msg).toLowerCase().includes('invalid') || String(msg).toLowerCase().includes('401')) {
          rejectPin('PIN salah')
        } else {
          rejectPin(String(msg))
        }
        return
      }

      rejectPin('Offline: hash PIN petugas belum tersimpan di perangkat ini')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('timeout')) {
        rejectPin('Server tidak merespon, coba lagi')
      } else {
        rejectPin('Verifikasi gagal, coba lagi')
      }
    } finally {
      setLoading(false)
    }
  }

  const refreshSessionAfterPin = async (id: string, pin: string): Promise<boolean> => {
    try {
      // loginWithPin = login penuh: token lama dibuang, token baru + officer
      // + rute disimpan. Berhasil hanya bila token baru benar-benar ada.
      const fresh = await loginWithPin(id, pin)
      if (fresh.success && api.isAuthenticated) {
        window.dispatchEvent(new Event(SESSION_READY_EVENT))
        return true
      }
    } catch { /* tetap mode offline - sinkron menyusul */ }
    // Cadangan untuk akun non-PIN (login member username/password).
    return refreshBackendSession(id).catch(() => false)
  }

  return (
    <div className="px-4 pt-2 pb-4 flex flex-col items-center">
      <button
        onClick={() => go(verifyIntent === 'switch' ? 'officer-switch' : 'profile')}
        className="self-start flex items-center gap-1.5 text-slate-500 text-[13px] mb-8 hover:text-slate-700 font-medium"
      >
        <ChevronLeft size={16} /> Kembali
      </button>

      {/* Icon + judul */}
      <div className="w-16 h-16 rounded-3xl bg-[#0F172A] flex items-center justify-center mb-4 shadow-lg">
        <Lock size={28} className="text-amber-400" />
      </div>
      <h2 className="font-black text-slate-900 text-[22px] mb-1">Verifikasi PIN</h2>
      <p className="text-slate-500 text-[13px] text-center mb-1">
        {verifyIntent === 'switch'
          ? `Login Sebagai ${targetName}`
          : `Petugas: ${targetName}`}
      </p>
      {!navigator.onLine && (
        <p className="text-amber-600 text-[11px] font-semibold mb-1">
          Offline - verifikasi lokal aktif
        </p>
      )}

      {/* Dot indicators */}
      <div className="flex gap-3 mb-7">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className={`w-11 h-11 rounded-2xl border-2 flex items-center justify-center transition-all ${
              error ? 'border-red-400'
                : i < digits.length ? 'border-blue-500'
                : 'border-slate-200'
            }`}
          >
            {i < digits.length && (
              <div className={`w-3 h-3 rounded-full ${error ? 'bg-red-400' : 'bg-blue-500'}`} />
            )}
          </div>
        ))}
      </div>

      {errorMsg && (
        <p className="text-red-500 text-[12px] font-semibold mb-3">
          {errorMsg}
        </p>
      )}

      {/* Numpad */}
      <div className="grid grid-cols-3 gap-3 w-full max-w-[260px]">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map(k => (
          k === '' ? <div key="empty" />
            : (
              <button
                key={k}
                onClick={() => press(k)}
                disabled={loading}
                className={`tbtn-secondary h-14 rounded-2xl text-lg font-bold flex items-center justify-center transition-all active:scale-95${loading ? ' tbtn-disabled' : ''}`}
              >
                {k === 'del' ? <Delete size={18} /> : k}
              </button>
            )
        ))}
      </div>

      {/* Konfirmasi */}
      <button
        onClick={() => void confirm()}
        disabled={pressedPin.length < 6 || loading}
        className={`mt-6 w-full max-w-[260px] font-bold py-4 rounded-2xl text-[13px] active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${pressedPin.length < 6 || loading ? 'tbtn-disabled cursor-not-allowed' : 'tbtn-primary'}`}
      >
        {loading
          ? <><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />Memverifikasi…</>
          : 'Konfirmasi PIN'}
      </button>

      {!navigator.onLine && (
        <p className="text-slate-400 text-[11px] mt-2 text-center">
          Offline - hash PIN tersimpan di perangkat ini
        </p>
      )}
    </div>
  )
}
