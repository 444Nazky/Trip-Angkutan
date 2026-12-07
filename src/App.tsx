import { useCallback, useEffect, useState } from "react"
import MobileApp from "./pages/mobile/MobileApp"
import LoginPage from "./pages/LoginPage"
import AdminDashboard from "./pages/admin/AdminDashboard"
import { AppProvider, useApp } from "./pages/store"
import { initializeSync } from "./services/sync"
import { initOfflineDb } from "./services/offlineDb"
import { startGpsWatch, stopGpsWatch } from "./services/geofence"
import { checkAndRequestLocationOnStartup } from "./services/permission"
import { api } from "./services/api"
import { ensureAdminSession, setAdminCredentials } from "./services/auth"
import { appUpdate } from "./services/appUpdate"
import {
  prefetchAllCriticalData,
  startMasterDataAutoSync,
  stopMasterDataAutoSync,
} from "./services/prefetch"
import { silentMasterSync } from "./services/adminPull"
import StoragePermissionPrompt from "./components/StoragePermissionPrompt"

function Shell() {
  const { loggedIn, login, logout, userType } = useApp()

  // Admin mode: ?admin=true, atau halaman statistik server di /server.
  const isAdminMode = typeof window !== 'undefined' && (
    window.location.search.includes('admin=true') ||
    /\/server\/?$/.test(window.location.pathname)
  )

  useEffect(() => {
    if (!isAdminMode) {
      initializeSync()
      void initOfflineDb()
      void checkAndRequestLocationOnStartup()
      // GPS watch: fix GPS selalu hangat -> layar "Pilih Rute" tidak nunggu
      // cold start GPS (detik-detik) setiap kali dibuka.
      startGpsWatch()
    }
  }, [isAdminMode])

  // Tarik master data (rute + geofence + tarif + akses dermaga + roster)
  // otomatis begitu sesi petugas aktif, dan saat aplikasi kembali ke depan.
  // Dulu sinkron master hanya terjadi lewat gerbang harian / tombol manual,
  // sehingga perubahan geofence atau rute dari dashboard admin tidak pernah
  // sampai ke HP sampai petugas restart aplikasi — geofence terlihat "stuck".
  // Antrean trip TIDAK ikut disinkron di sini; hanya master data.
  useEffect(() => {
    if (isAdminMode || !loggedIn) return
    void silentMasterSync()
    startMasterDataAutoSync()

    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void prefetchAllCriticalData({ force: true }).catch(() => undefined)
      }
    }
    const onOnline = () => {
      if (navigator.onLine) void prefetchAllCriticalData({ force: true }).catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onVisible)

    return () => {
      stopMasterDataAutoSync()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onVisible)
    }
  }, [isAdminMode, loggedIn])

  // Only use CapacitorApp if available (native mobile context)
  useEffect(() => {
    if (isAdminMode) return // Skip in admin mode

    // Dynamic import to avoid breaking admin dashboard
    import('@capacitor/app').then(({ App: CapacitorApp }) => {
      let sub: { remove?: () => void } | undefined
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          // Saat aplikasi kembali ke depan: segarkan versi, GPS, dan master
          // data (rute/geofence) supaya perubahan admin langsung terpakai.
          void appUpdate.syncInstalledVersion()
          startGpsWatch()
          void prefetchAllCriticalData({ force: true }).catch(() => undefined)
        } else {
          stopGpsWatch()
        }
      }).then(s => { sub = s })
      return () => { sub?.remove?.() }
    }).catch(() => {
      // Capacitor not available (web/admin context) - skip
      console.log('[App] Capacitor not available, skipping app state listener')
    })
  }, [isAdminMode])

  // In admin mode, always show AdminDashboard (skip login page)
  if (isAdminMode) {
    return (
      <div className="app-root bg-slate-50">
        {loggedIn && userType === 'admin' ? (
          <AdminDashboard onLogout={() => {
            api.setToken(null)
            localStorage.removeItem('trip.admin')
            logout()
          }} />
        ) : (
          <AdminAutoLogin onLogin={() => login('admin')} />
        )}
      </div>
    )
  }

  // Mobile officer mode - show login page
  return (
    <div className="app-root bg-slate-50">
      {!loggedIn ? (
        <LoginPage onLogin={() => login('member')} />
      ) : (
        <MobileApp />
      )}
      <StoragePermissionPrompt />
    </div>
  )
}

// Auto-login component for admin mode.
//
// PENTING: dashboard admin HANYA boleh dirender setelah token admin benar-benar
// ada. Dulu dashboard dirender lebih dulu (login('admin') dipanggil tanpa
// token), sehingga tab "Laporan" langsung menembak /reports/trips tanpa
// Authorization -> 403 -> layar "Offline" dan trip yang SUDAH ada di server
// terlihat hilang. Sekarang sesi disiapkan dulu, baru dashboard dirender.
function AdminAutoLogin({ onLogin }: { onLogin: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [showForm, setShowForm] = useState(false)

  const attempt = useCallback(async (cred?: { username: string; password: string }) => {
    setBusy(true)
    setError(null)
    try {
      if (cred) setAdminCredentials(cred)
      const sess = await ensureAdminSession()
      if (sess.ok) {
        onLogin()
        return
      }
      setError(sess.error ?? 'Login admin gagal')
      setShowForm(true)
    } finally {
      setBusy(false)
    }
  }, [onLogin])

  useEffect(() => {
    void attempt()
  }, [attempt])

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-sm border border-slate-200">
        {!showForm ? (
          <div className="text-center">
            <div className="w-8 h-8 border-2 border-slate-300 border-t-blue-500 rounded-full animate-spin mx-auto mb-3"></div>
            <p className="text-slate-500 text-sm">Memuat Admin Dashboard...</p>
            {error && <p className="text-red-600 text-[12px] mt-2">{error}</p>}
          </div>
        ) : (
          <form
            onSubmit={e => {
              e.preventDefault()
              void attempt({ username, password })
            }}
            className="space-y-3"
          >
            <h2 className="text-base font-black text-slate-900">Masuk sebagai Admin</h2>
            <p className="text-[12px] text-red-600">{error ?? 'Kredensial admin ditolak server.'}</p>
            <input
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="Username"
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
            />
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Password"
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !username || !password}
              className="w-full rounded-xl bg-blue-600 text-white py-2.5 text-sm font-bold disabled:opacity-50"
            >
              {busy ? 'Memeriksa...' : 'Masuk'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

export default function App() {
  return <AppProvider><Shell /></AppProvider>
}
