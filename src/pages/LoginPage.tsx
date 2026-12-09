import { useState, useEffect } from 'react'
import { Eye, EyeOff, Settings, User } from 'lucide-react'
import { api } from '../services/api'
import {
  loginOffline,
  SESSION_READY_EVENT,
  verifyPinOffline,
} from '../services/auth'
import { initializeSync } from '../services/sync'
import { getStoredOfficers } from '../services/officers'
import ServerSettingsModal from '../components/ServerSettingsModal'
import { useApp } from './store'
import { applyMobileTheme, applyStoredMobileTheme } from '../services/mobileTheme'
import appPkg from '../../package.json'

// Logo dari aset yang disalin build ke www/assets (lihat angular.json).
const karyamasLogo = './assets/karyamas_clean.png'

interface LoginPageProps {
  onLogin: () => void
  onGuest?: () => void
}

// Pesan sync-first: kredensial HANYA dari roster offline. Singkat saja,
// detail alur ada di hint tombol Server.
export const CREDENTIAL_SYNC_HINT =
  'HOME → Server → Sinkronisasi, lalu login lagi.'

export async function tryOfflineLogin(u: string, p: string): Promise<boolean> {
  if (!u || !p) return false

  try {
    const res = await loginOffline(u, p)
    if (res.success) {
      window.dispatchEvent(new Event(SESSION_READY_EVENT))
      return true
    }
  } catch {
    /* database offline belum siap — lanjut ke roster */
  }

  try {
    const officers = getStoredOfficers()
    const match = officers.find(o => String(o.id) === u || o.name === u || o.username === u)
    if (match) {
      const pinValid = await verifyPinOffline(String(match.id), p)
      if (pinValid) {
        api.setToken(null)
        // Pakai roster tersimpan apa adanya: regionId tetap UUID (kalau ada),
        // kode region tidak dimasukkan ke kolom ID, dan dermagaAccess ikut
        // terbawa supaya geofence/rute tidak dianggap "tanpa akses".
        const session = {
          ...match,
          pin: '',
          offlineMode: true,
        }
        localStorage.setItem('trip.auth.officer.v1', JSON.stringify(session))
        localStorage.setItem('trip.officer', JSON.stringify(session))
        window.dispatchEvent(new Event(SESSION_READY_EVENT))
        return true
      }
    }
  } catch { /* no-op */ }
  return false
}

export default function LoginPage({ onLogin, onGuest }: LoginPageProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [showPw, setShowPw] = useState(false)
  const [showServer, setShowServer] = useState(false)

  // Versi aplikasi WAJIB dari sistem, bukan hardcode: di HP dibaca dari
  // metadata native (@capacitor/app), di web jatuh kembali ke `version`
  // package.json (sumber yang sama dengan sync-version/build release).
  const [appVersion, setAppVersion] = useState<string>(appPkg.version ?? '')
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const { App } = await import('@capacitor/app')
        const info = await App.getInfo()
        if (alive && info?.version) setAppVersion(info.version)
      } catch {
        /* web/admin: tetap pakai version package.json */
      }
    })()
    return () => { alive = false }
  }, [])

  // Halaman login SELALU terang agar logo & desain lingkaran tidak rusak
  // oleh tema gelap. Dikembalikan ke tema tersimpan saat halaman ditutup.
  useEffect(() => {
    applyMobileTheme('light')
    return () => { applyStoredMobileTheme() }
  }, [])

  useEffect(() => {
    const on  = () => setIsOnline(true)
    const off  = () => setIsOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Mode tamu via store.loginGuest() (kontrak agen guest-mode).
  const { loginGuest } = useApp()
  const storeCtx = { loginGuest } as { loginGuest?: unknown }

  // Login SYNC-FIRST: hanya lewat roster offline lokal. Walau perangkat
  // online/intranet, TIDAK ada pemanggilan login online di sini.
  const handleLogin = async () => {
    if (!username.trim() || !password) {
      setError('ID petugas & PIN harus diisi.')
      return
    }
    if (loading) return
    setLoading(true)
    setError(null)
    const u = username.trim()
    const p = password
    try {
      if (await tryOfflineLogin(u, p)) {
        void initializeSync()
        onLogin()
        return
      }

      let rosterEmpty = false
      try {
        rosterEmpty = getStoredOfficers().length === 0
      } catch { /* anggap PIN tak cocok bila roster tak terbaca */ }
      setError(
        rosterEmpty
          ? `Belum ada kredensial di perangkat ini. ${CREDENTIAL_SYNC_HINT}`
          : `ID petugas / PIN tidak cocok. ${CREDENTIAL_SYNC_HINT}`,
      )
    } catch {
      setError('Verifikasi gagal. Coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  // Tombol HOME: masuk mode tamu via store.loginGuest() (bukan login member).
  const goHome = () => {
    setError(null)
    if (onGuest) {
      onGuest()
      return
    }
    const fn = storeCtx?.loginGuest
    if (typeof fn === 'function') {
      (fn as () => void)()
      return
    }
    // Fallback aman bila store.loginGuest belum tersedia (agen store belum
    // merge): tandai tamu lokal lalu lanjut agar alur tidak buntu.
    try { localStorage.setItem('trip.guest.v1', '1') } catch { /* quota */ }
    onLogin()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void handleLogin()
  }

  // Keyboard avoidance: saat input difokuskan, gulir agar tidak tertutup
  // keyboard virtual HP (container utama boleh scroll). Scroll diulang
  // setelah 350ms karena keyboard menganimasi masuk dan viewport berubah.
  const scrollToInput = (e: React.FocusEvent<HTMLElement>) => {
    const el = e.currentTarget
    const go = () => {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      } catch { /* DOM lama: abaikan */ }
    }
    go()
    window.setTimeout(go, 350)
  }

  // Padding bawah dinamis mengikuti tinggi keyboard (visualViewport) agar
  // form tetap bisa digulir leluasa selama keyboard terbuka.
  const [kbPad, setKbPad] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const onResize = () => {
      const gap = window.innerHeight - vv.height - vv.offsetTop
      setKbPad(gap > 120 ? Math.round(gap) : 0)
    }
    vv.addEventListener('resize', onResize)
    onResize()
    return () => vv.removeEventListener('resize', onResize)
  }, [])

  // Ketuk area kosong di luar form: tutup keyboard virtual HP.
  const dismissKeyboard = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null
    if (target && target.closest('input,button,a,textarea,select')) return
    try {
      (document.activeElement as HTMLElement | null)?.blur?.()
    } catch { /* abaikan */ }
  }

  return (
    <div
      className="flex flex-col bg-white overflow-y-auto"
      style={{ minHeight: '100dvh' }}
      onPointerDown={dismissKeyboard}
    >

      {/* ── Header besar: lingkaran navy + aksen kuning ── */}
      <div className="relative shrink-0" style={{ height: 250 }}>
        {/* Lingkaran biru tua menempel ke sisi kiri & atas layar */}
        <div
          className="absolute rounded-full"
          style={{ width: 300, height: 300, left: -85, top: -95, backgroundColor: '#122B56' }}
        />
        {/* Aksen kuning kanan atas, menimpa tepi lingkaran navy */}
        <div
          className="absolute rounded-full"
          style={{ width: 128, height: 128, left: 200, top: 36, backgroundColor: '#FBC02D' }}
        />
        {/* Aksen kuning kiri bawah, menimpa lengkungan navy */}
        <div
          className="absolute rounded-full"
          style={{ width: 98, height: 98, left: -18, top: 180, backgroundColor: '#FBC02D' }}
        />
        {/* Teks sapaan di dalam area navy, rata kiri */}
        <div className="absolute" style={{ left: 30, top: 60 }}>
          <p style={{ color: '#FFFFFF', fontSize: 17, fontWeight: 400 }}>Welcome Back,</p>
          <p className="font-bold" style={{ color: '#FFFFFF', fontSize: 33, lineHeight: 1.15 }}>Log In!</p>
        </div>
        {/* Pengaturan endpoint server */}
        <button
          type="button"
          onClick={() => setShowServer(true)}
          aria-label="Pilih Endpoint"
          className="absolute flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          style={{ right: 14, top: 14 }}
        >
          <Settings size={20} />
        </button>
      </div>

      {/* ── Logo perusahaan: besar, tepat di bawah lengkungan navy ── */}
      <div className="flex justify-center shrink-0" style={{ marginTop: -14 }}>
        <img
          src={karyamasLogo}
          alt="Karyamas Plantation"
          style={{ width: 168, objectFit: 'contain' }}
        />
      </div>

      {/* ── Status & Form: rapat di bawah logo ── */}
      <div className="flex-1 px-6 pb-6" style={{ marginTop: 14 }}>
        <div className="flex items-center gap-2" style={{ marginBottom: 12 }}>
          <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          <span className="text-xs text-slate-400">{isOnline ? 'Online' : 'Offline Mode'}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* ID / Username */}
          <div className="relative">
            <input
              type="text"
              value={username}
              onChange={e => { setError(null); setUsername(e.target.value) }}
              onKeyDown={onKey}
              onFocus={scrollToInput}
              placeholder="Enter Username"
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full bg-white text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
              style={{ height: 47, borderRadius: 12, border: '1px solid #9E9E9E', paddingLeft: 16, paddingRight: 46 }}
            />
            <User
              size={20}
              className="absolute top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ right: 16, color: '#555555' }}
            />
          </div>

          {/* Password / PIN */}
          <div className="relative">
            <input
              type={showPw ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={password}
              onChange={e => { setError(null); setPassword(e.target.value.replace(/\D/g, '')) }}
              onKeyDown={onKey}
              onFocus={scrollToInput}
              placeholder="Enter Password"
              className="w-full bg-white text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
              style={{ height: 47, borderRadius: 12, border: '1px solid #9E9E9E', paddingLeft: 16, paddingRight: 46 }}
            />
            <button
              type="button"
              onClick={() => setShowPw(v => !v)}
              aria-label={showPw ? 'Sembunyikan password' : 'Tampilkan password'}
              className="absolute top-1/2 -translate-y-1/2 transition-colors"
              style={{ right: 12, color: '#555555' }}
            >
              {showPw ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>

          {/* Error */}
          {error && (
            <div className="px-4 py-3 bg-red-50 rounded-xl">
              <p className="text-xs text-red-500">{error}</p>
            </div>
          )}

          {/* Tombol aksi berdampingan 50:50 */}
          <div className="flex" style={{ gap: 14, marginTop: 16 }}>
            <button
              onClick={() => void handleLogin()}
              disabled={loading}
              className="flex-1 font-bold text-sm transition-colors disabled:opacity-50"
              style={{ height: 46, borderRadius: 9999, backgroundColor: '#122B56', color: '#FFFFFF' }}
            >
              {loading ? 'Memproses…' : 'LOG IN'}
            </button>
            <button
              type="button"
              onClick={goHome}
              className="flex-1 font-bold text-sm transition-colors"
              style={{ height: 46, borderRadius: 9999, backgroundColor: '#FBC02D', color: '#111111' }}
            >
              HOME
            </button>
          </div>

          {/* Versi aplikasi dinamis, rata kiri di bawah tombol */}
          <p className="text-left" style={{ color: '#555555', fontSize: 13, marginTop: 12 }}>
            G-TRIP Mobile - v{appVersion || '…'}
          </p>
        </div>
      </div>

      {/* Ruang gulir dinamis setinggi keyboard virtual */}
      {kbPad > 0 && <div aria-hidden="true" style={{ height: kbPad, flexShrink: 0 }} />}

      {showServer && <ServerSettingsModal onClose={() => setShowServer(false)} />}
    </div>
  )
}
