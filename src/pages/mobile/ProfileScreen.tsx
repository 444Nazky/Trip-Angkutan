 import { useEffect, useState } from 'react'
import { AlertCircle, ArrowLeftRight, CheckCircle, Database, Download, Lock, LogOut, Moon, RefreshCw, Sun, Wifi, WifiOff } from 'lucide-react'
import { appUpdate } from '../../services/appUpdate'
import { useAppUpdate } from '../../components/UpdateNotifier'
import { exportLocalDatabase } from '../../services/exportDb'
import { checkStorageAccess } from '../../services/storagePermission'
import { askStoragePermission } from '../../components/StoragePermissionPrompt'
import { regionDisplayName } from '../../services/adminPull'
import { loadMobileTheme, saveMobileTheme } from '../../services/mobileTheme'
import { useApp } from '../store'
import type { MobileScreen } from '../types'





interface ProfileScreenProps {
  go: (s: MobileScreen) => void
}

/**
 * Inisial nama untuk avatar. Server mengirim `initials`, tetapi roster lokal
 * atau data lama bisa belum punya nilainya, jadi dihitung ulang dari nama.
 */
function initialsOf(name: string, stored?: string): string {
  const fromName = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(part => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
  return (stored || fromName || '?').toUpperCase()
}





export default function ProfileScreen({ go }: ProfileScreenProps) {
  const { officer, trips, logout, isGuest, requireAuth } = useApp()
  const update = useAppUpdate()
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState('')
  const [exportFailed, setExportFailed] = useState(false)
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : false)
  const [darkMode, setDarkMode] = useState(() => loadMobileTheme() === 'dark')
  useEffect(() => {
    void appUpdate.refreshVersions()
    // Tanpa prefetch otomatis: sinkron master hanya lewat tombol Sinkronisasi.
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])





  const checkNow = async () => {
    setBusy(true)
    try {
      console.debug('[Profile] Memulai cek update...')
      const result = await appUpdate.check()
      console.debug('[Profile] Hasil cek update:', result)
    } finally {
      setBusy(false)
      await appUpdate.refreshVersions()
    }
  }





  const applyNow = async () => {
    setBusy(true)
    try {
      console.debug('[Profile] Memulai apply update, kind:', appUpdate.state.kind)
      const success = await appUpdate.apply()
      console.debug('[Profile] Apply update selesai:', success, 'state:', appUpdate.state)
    } finally {
      setBusy(false)
    }
  }

  const exportDatabase = async () => {
    if (!requireAuth('mengekspor data trip')) return
    setExporting(true)
    setExportMessage('')
    setExportFailed(false)
    try {
      // Izin folder diminta tepat saat ekspor; kalau ditolak, ekspor tetap
      // dicoba lewat MediaStore (Android 10+).
      if (!(await checkStorageAccess()).granted) {
        await askStoragePermission()
      }
      const result = await exportLocalDatabase({ id: String(officer.id ?? ''), name: officer.name })
      setExportFailed(!result.ok)
      if (result.ok) {
        const summary = `${result.trips ?? 0} trip · ${result.photos ?? 0} foto`
        setExportMessage(
          result.mode === 'file'
            ? `${summary} tersimpan di Documents/Trip-Angkutan: ${result.filename}`
            : `${summary} diunduh: ${result.filename}`,
        )
      } else {
        setExportMessage(result.message ?? 'Gagal mengekspor data trip')
      }
    } finally {
      setExporting(false)
    }
  }

  const updateReady = update.status === 'ready'
  const appVersion = appUpdate.currentAppVersion
  const versionLine = `Versi APK ${appVersion ?? '—'}`
 // Status check untuk menentukan state tombol
  const isChecking = update.status === 'checking'
  const isDownloading = update.status === 'downloading'
  const isInstalling = update.status === 'installing'
  const isUpToDate = update.status === 'up-to-date'
  const hasError = update.status === 'error'
  const isIdleOrOffline = update.status === 'idle' || update.status === 'offline'


  const updateNote = (() => {
    if (busy || isChecking) return 'Memeriksa pembaruan…'
    if (isDownloading) return 'Mengunduh pembaruan…'
    if (isInstalling) return 'Menunggu pemasangan APK…'
    if (updateReady) {
      return `APK ${update.version} siap dipasang.`
    }
    if (isUpToDate) return 'Sudah versi terbaru'
    if (hasError) return update.error ?? 'Pemeriksaan pembaruan gagal'
    if (update.status === 'offline') return 'Tidak ada koneksi — coba lagi saat online'
    return versionLine
  })()




  // Tentukan state tombol
  const buttonState = (() => {
    if (busy || isChecking) return { label: 'Memeriksa…', disabled: true, action: 'check' }
    if (isDownloading) return { label: 'Mengunduh…', disabled: true, action: 'check' }
    if (isInstalling) return { label: 'Memasang…', disabled: true, action: 'check' }
    if (updateReady) return { label: 'Update Sekarang', disabled: false, action: 'update' }
    if (hasError) return { label: 'Coba Lagi', disabled: false, action: 'check' }
    // Tetap bisa ditekan: petugas yang menekan tombol saat sudah terbaru
    // mendapat pesan "Sudah versi terbaru" (bukan error/tombol mati).
    if (isUpToDate) return { label: 'Cek Update', disabled: false, action: 'check' }
    if (isIdleOrOffline) return { label: 'Cek Update', disabled: false, action: 'check' }
    return { label: 'Cek & Perbarui', disabled: false, action: 'check' }
  })()





  const regionLabel = regionDisplayName(officer.region, officer.regionName) || '—'
  // Trip batal tidak dihitung, sama seperti layar Riwayat dan Rekap.
  const myTrips = trips
    .filter(t => t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name)
    .filter(t => !t.canceled)

  const units = new Set(
    myTrips
      .flatMap(t => (t.vehicles && t.vehicles.length ? t.vehicles.map(v => v.plate) : [t.vehicle]))
      .filter(p => p && p !== '-'),
  )




  return (
    <div className="min-h-full px-4 pb-8 pt-4 space-y-3">
      <div>
        <h2 className="mt-1 text-xl font-bold text-slate-900">Profil Petugas</h2>
      </div>

      <section className="bg-[#0F172A] rounded-2xl p-5 mb-4">
        <div className="flex items-center gap-4 mb-4">
          <div
            aria-hidden="true"
            className="flex w-16 h-16 shrink-0 items-center justify-center rounded-2xl bg-blue-500/20 text-blue-300 text-[22px] font-black tracking-wide"
          >
            {initialsOf(officer.name, officer.initials)}
          </div>
          <div className="min-w-0">
            <p className="text-white font-bold text-[16px] leading-tight">{officer.name}</p>
            {officer.username ? (
              <p className="text-blue-400 text-[12px] mt-0.5">@{officer.username}</p>
            ) : null}
            <div className="flex items-center gap-1.5 mt-2">
              <div className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="text-emerald-400 text-[11px] font-bold">REGION : {regionLabel}</span>
            </div>
          </div>
        </div>




        <div className="grid grid-cols-2 gap-4 pt-4 border-t border-white/10">
          {[{ v: String(myTrips.length), l: 'Trip' }, { v: String(units.size), l: 'Kendaraan' }].map((stat, index) => (
            <div key={stat.l} className={`text-center ${index > 0 ? 'border-l border-white/10 pl-4' : ''}`}>
              <p className="text-white font-black text-[18px] leading-tight">{stat.v}</p>
              <p className="text-slate-400 text-[11px] mt-1">{stat.l}</p>
            </div>
          ))}
        </div>




        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-white/10">
          <Lock size={12} className="text-slate-500" />
          <span className="text-[11px] text-slate-500">Region Locked</span>
          <span className="ml-auto text-[11px] font-black text-emerald-400 tracking-widest">{regionLabel}</span>
        </div>
      </section>




      <section className="tcard overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${darkMode ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-600'}`}>
            {darkMode ? <Moon size={16} /> : <Sun size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-800">Mode Gelap</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{darkMode ? 'Aktif' : 'Nonaktif'}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={darkMode}
            aria-label="Mode Gelap"
            onClick={() => {
              const next = darkMode ? 'light' : 'dark'
              setDarkMode(next === 'dark')
              saveMobileTheme(next)
            }}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${darkMode ? 'bg-blue-600' : 'bg-slate-300'}`}
          >
            {/* bg-[#ffffff] (bukan bg-white) supaya knob tetap putih di mode
                gelap — aturan `.bg-white` di index.css memetakannya ke navy. */}
            <span
              className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-[#ffffff] shadow-sm transition-transform duration-200 ${darkMode ? 'translate-x-[22px]' : 'translate-x-[2px]'}`}
            />
          </button>
        </div>
      </section>

      <section className="tcard overflow-hidden">
        <div className="px-4 pb-2 pt-3">
          <h3 className="text-xs font-semibold text-slate-800">Koneksi</h3>
          <p className="mt-0.5 text-[10px] text-slate-400">Status jaringan perangkat</p>
        </div>
        <div className="divide-y divide-slate-100">
          <div className="flex items-center gap-3 px-4 py-3">
            <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${isOnline ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'}`}>
              {isOnline ? <Wifi size={16} /> : <WifiOff size={16} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-800">Koneksi internet</p>
              <p className="text-[10px] text-slate-400">{isOnline ? 'Perangkat terhubung ke internet' : 'Perangkat tanpa koneksi internet'}</p>
            </div>
            <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
          </div>
        </div>
      </section>




      <section className="tcard overflow-hidden">
        <div className="px-4 pb-2 pt-3">
          <h3 className="text-xs font-semibold text-slate-800">Data Lokal</h3>
          <p className="mt-0.5 text-[10px] text-slate-400">Data trip yang sudah tersinkron</p>
        </div>
        <div className="divide-y divide-slate-100">
          <button
            onClick={() => void exportDatabase()}
            disabled={exporting}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 active:bg-slate-100 disabled:opacity-60"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><Database size={16} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-800">Ekspor Data Trip</p>
              <p className="mt-0.5 text-[10px] text-slate-400">ZIP terenkripsi: data trip + foto.</p>
            </div>
            {exporting
              ? <RefreshCw size={15} className="animate-spin text-slate-400" />
              : <Download size={15} className="text-slate-400" />}
          </button>
        </div>
        {exportMessage && (
          <div className={`flex items-start gap-2 border-t px-4 py-2.5 text-[10px] ${
            exportFailed ? 'border-red-100 bg-red-50 text-red-700' : 'border-emerald-100 bg-emerald-50 text-emerald-800'
          }`}>
            {exportFailed ? <AlertCircle size={13} className="mt-0.5 shrink-0" /> : <CheckCircle size={13} className="mt-0.5 shrink-0" />}
            <span className="break-all">{exportMessage}</span>
          </div>
        )}
      </section>

      <section className="tcard overflow-hidden">
        <div className="flex items-center gap-3 p-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><CheckCircle size={16} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-800">Pembaruan Aplikasi</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{updateNote}</p>
          </div>
          <button
            onClick={() => void (buttonState.action === 'update' ? applyNow() : checkNow())}
            disabled={buttonState.disabled}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed ${
              buttonState.disabled
                ? 'tbtn-disabled'
                : buttonState.action === 'update'
                  ? 'tbtn-primary'
                  : 'tbtn-secondary'
            }`}
          >



            {busy || isChecking ? <RefreshCw size={12} className="animate-spin" /> : null}
            {buttonState.label}
          </button>
        </div>
        {updateReady && !busy && (
          <div className="flex items-center gap-2 border-t border-emerald-100 bg-emerald-50 px-4 py-2.5 text-[10px] text-emerald-800">
            <AlertCircle size={13} /> APK {update.version} siap dipasang.
          </div>
        )}
        {update.status === 'error' && !busy && (
          <div className="flex items-center gap-2 border-t border-rose-100 bg-rose-50 px-4 py-2.5 text-[10px] text-rose-800">
            <AlertCircle size={13} /> {update.error}
          </div>
        )}
      </section>




      <button
        onClick={() => {
          if (isGuest) {
            // Mode tamu: keluar kembali ke halaman login.
            logout()
            return
          }
          go('officer-switch')
        }}
        className="w-full flex items-center justify-center gap-2 py-3.5 text-red-500 font-bold text-[13px] rounded-2xl border border-red-200 hover:bg-red-50 active:bg-red-100 transition-colors"
      >
        {isGuest ? (
          <><LogOut size={15} /> Logout</>
        ) : (
          <><ArrowLeftRight size={15} /> Ganti Petugas</>
        )}
      </button>

    </div>
  )
}
