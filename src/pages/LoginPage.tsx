import { useState, useEffect } from 'react'
import { Eye, EyeOff, Settings, User } from 'lucide-react'
import { api } from '../services/api'
import {
  loginOffline,
  memberLogin,
  SESSION_READY_EVENT,
  verifyPinOffline,
} from '../services/auth'
import { initializeSync } from '../services/sync'
import { getStoredOfficers, syncOfficersToLocal } from '../services/officers'
import { prefetchAllCriticalData } from '../services/prefetch'
import ServerSettingsModal from '../components/ServerSettingsModal'
import appPkg from '../../package.json'

// Logo dari aset yang disalin build ke www/assets (lihat angular.json).
const karyamasLogo = './assets/karyamas_clean.png'

interface LoginPageProps {
  onLogin: () => void
}

// WiFi yang tersambung tapi server kantor mati membuat login online menunggu
// timeout penuh. Beri jaringan jendela singkat ini; kalau lewat, PIN lokal yang
// sudah valid dipakai supaya petugas tetap bisa masuk segera.
const OFFLINE_GRACE_MS = 2500

function settleWithin(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms)
    const done = () => { clearTimeout(timer); resolve() }
    void p.then(done, done)
  })
}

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

export default function LoginPage({ onLogin }: LoginPageProps) {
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

  useEffect(() => {
    const on  = () => setIsOnline(true)
    const off  = () => setIsOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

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
      // ponytail: online-first — 401 server = kredensial salah, jangan ditutupi login offline.
      // Offline hanya fallback saat jaringan mati, bukan saat kredensial ditolak.
      if (navigator.onLine) {
        // ponytail: cek PIN lokal berjalan BERBARENGAN dengan login online.
        // Kalau server lambat/tidak menjawab, petugas tidak perlu menunggu
        // timeout — lewat OFFLINE_GRACE_MS langsung masuk mode offline.
        let onlineSettled = false
        const online = memberLogin(u, p).finally(() => { onlineSettled = true })
        const offlineOk = await verifyPinOffline(u, p).catch(() => false)
        if (offlineOk && !onlineSettled) {
          await settleWithin(online, OFFLINE_GRACE_MS)
        }
        if (offlineOk && !onlineSettled) {
          // Request online dibiarkan selesai di latar belakang: kalau ternyata
          // berhasil, token & sesinya tetap terpasang untuk sinkronisasi.
          if (await tryOfflineLogin(u, p)) {
            void initializeSync()
            onLogin()
            void syncOfficersToLocal(true).catch(() => undefined)
            void prefetchAllCriticalData().catch(() => undefined)
            return
          }
        }
        const result = await online
        if (result.success) {
          void initializeSync()
          void syncOfficersToLocal(true).catch(() => undefined)
          // ponytail: setelah login pertama, TARIK SEMUA data sekaligus
          // (rute, geofence, tarif, akses dermaga) supaya langkah berikutnya
          // (pilih rute, form kendaraan) instan — tidak ada spinner jaringan.
          void prefetchAllCriticalData({ force: true }).catch(() => undefined)
          window.dispatchEvent(new Event(SESSION_READY_EVENT))
          onLogin()
          return
        }
        const msg = result.error || ''
        if (/timeout|network|failed|fetch|terjangkau|merespon|unreachable/i.test(msg)) {
          if (await tryOfflineLogin(u, p)) {
            void initializeSync()
            onLogin()
            void syncOfficersToLocal(true).catch(() => undefined)
            void prefetchAllCriticalData().catch(() => undefined)
            return
          }
          setError('Server tidak terjangkau dan PIN lokal tidak cocok. Masuk online lalu sinkronkan data petugas.')
        } else {
          // ponytail: tampilkan pesan spesifik backend (tidak terdaftar/nonaktif/PIN salah)
          // supaya admin tahu apa yang harus dicocokkan di dashboard.
          setError(/tidak terdaftar|nonaktif|PIN salah/i.test(msg) ? msg : 'Username atau password salah.')
        }
      return
      }

      if (await tryOfflineLogin(u, p)) {
        void initializeSync()
        onLogin()
        return
      }

      setError('Akun/PIN belum ada di perangkat. Masuk online dulu.')
    } catch {
      setError('Verifikasi gagal. Coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  // Tombol HOME: kembali ke halaman utama bila sesi petugas masih tersimpan
  // di perangkat (tanpa login ulang). Tanpa sesi, tampilkan petunjuk masuk.
  const goHome = () => {
    try {
      const raw = localStorage.getItem('trip.auth.officer.v1') || localStorage.getItem('trip.officer')
      if (raw) {
        const sess = JSON.parse(raw) as { id?: unknown; name?: unknown; username?: unknown }
        if (sess && (sess.id || sess.name || sess.username)) {
          window.dispatchEvent(new Event(SESSION_READY_EVENT))
          onLogin()
          return
        }
      }
    } catch { /* abaikan, tampilkan petunjuk di bawah */ }
    setError('Belum ada sesi tersimpan. Silakan masuk dulu.')
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void handleLogin()
  }

  return (
    <div className="min-h-screen flex flex-col bg-white overflow-hidden">

      {/* ── Header dekorasi: lingkaran navy + aksen kuning ── */}
      <div className="relative shrink-0" style={{ height: 248 }}>
        {/* Lingkaran biru navy menempel ke sisi kiri & atas layar */}
        <div
          className="absolute rounded-full"
          style={{ width: 302, height: 302, left: -84, top: -92, backgroundColor: '#123166' }}
        />
        {/* Aksen kuning kanan, menimpa tepi lingkaran navy */}
        <div
          className="absolute rounded-full"
          style={{ width: 132, height: 132, left: 196, top: 30, backgroundColor: '#FBC02D' }}
        />
        {/* Aksen kuning bawah, menimpa tepi bawah lingkaran navy */}
        <div
          className="absolute rounded-full"
          style={{ width: 102, height: 102, left: -16, top: 178, backgroundColor: '#FBC02D' }}
        />
        {/* Teks sapaan di dalam area navy, rata kiri */}
        <div className="absolute" style={{ left: 30, top: 56 }}>
          <p style={{ color: '#FFFFFF', fontSize: 17, fontWeight: 400 }}>Welcome Back,</p>
          <p className="font-bold" style={{ color: '#FFFFFF', fontSize: 32, lineHeight: 1.15 }}>Log In!</p>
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

      {/* ── Logo perusahaan, tengah ── */}
      <div className="flex justify-center shrink-0" style={{ marginTop: 20 }}>
        <img
          src={karyamasLogo}
          alt="Karyamas Plantation"
          style={{ width: 160, objectFit: 'contain' }}
        />
      </div>

      {/* ── Status & Form ── */}
      <div className="flex-1 px-6" style={{ marginTop: 26 }}>
        <div className="flex items-center gap-2 mb-5">
          <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          <span className="text-xs text-slate-400">{isOnline ? 'Online' : 'Offline Mode'}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* ID / Username */}
          <div className="relative">
            <input
              type="text"
              value={username}
              onChange={e => { setError(null); setUsername(e.target.value) }}
              onKeyDown={onKey}
              placeholder="Enter Username"
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full bg-white text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
              style={{ height: 52, borderRadius: 12, border: '1px solid #9E9E9E', paddingLeft: 16, paddingRight: 46 }}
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
              placeholder="Enter Password"
              className="w-full bg-white text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
              style={{ height: 52, borderRadius: 12, border: '1px solid #9E9E9E', paddingLeft: 16, paddingRight: 46 }}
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

          {/* Tombol aksi berdampingan */}
          <div className="flex" style={{ gap: 15, marginTop: 4 }}>
            <button
              onClick={() => void handleLogin()}
              disabled={loading}
              className="flex-1 font-bold text-sm transition-colors disabled:opacity-50"
              style={{ height: 52, borderRadius: 9999, backgroundColor: '#122649', color: '#FFFFFF' }}
            >
              {loading ? 'Memproses…' : 'LOG IN'}
            </button>
            <button
              type="button"
              onClick={goHome}
              className="flex-1 font-bold text-sm transition-colors"
              style={{ height: 52, borderRadius: 9999, backgroundColor: '#FBC02D', color: '#111111' }}
            >
              HOME
            </button>
          </div>

          {/* Versi aplikasi dinamis, rata kiri */}
          <p className="text-left" style={{ color: '#555555', fontSize: 14 }}>
            G-TRIP Mobile - v{appVersion || '…'}
          </p>
        </div>
      </div>

      {showServer && <ServerSettingsModal onClose={() => setShowServer(false)} />}
    </div>
  )
}
