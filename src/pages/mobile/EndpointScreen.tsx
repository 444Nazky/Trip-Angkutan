import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CloudDownload,
  Loader2,
  X,
} from 'lucide-react'
import EndpointPicker from '../../components/EndpointPicker'
import { getApiBaseUrl, probeServerHealth } from '../../services/api'
import { getStoredOfficer, getStoredRoutes } from '../../services/auth'
import { prefetchAllCriticalData, type PrefetchResult } from '../../services/prefetch'
import { getStoredGeofencePoints } from '../../services/geofence'
import { getStoredOfficers } from '../../services/officers'
import { getStoredVehicleTypes } from '../../services/vehicleTypes'
import { getOfflineMaster } from '../../services/offlineMaster'
import { syncNow, syncOfficerCredentials, getSyncQueue, refreshSyncQueue, onTripSynced, onSyncQueueChange } from '../../services/sync'
import { useApp } from '../store'
import type { MobileScreen } from '../types'

/**
 * Teks ringkas satu baris master: "master rute".
 *
 * Jumlahnya sudah tampil di kolom fraksi (mis. 0/7), jadi label tidak perlu
 * mengulang angka: "2 rute dari master rute" -> "master rute".
 */
export function masterLine(master: string): string {
  return `master ${master}`
}

/** Fraksi progres: "1/2". */
export function fraction(done: number, total: number): string {
  return `${done}/${total}`
}

/**
 * Hasil akhir sinkronisasi:
 * - sukses: "sukses 2/2"
 * - terputus di tengah: "gagal 1/2, sambungan terputus, coba lagi"
 * - gagal lain: "gagal 1/2, coba lagi"
 */
export function resultLine(done: number, total: number, ok: boolean, offline = false): string {
  if (ok) return `sukses ${done}/${total}`
  return offline
    ? `gagal ${done}/${total}, sambungan terputus, coba lagi`
    : `gagal ${done}/${total}, coba lagi`
}

type SyncPhase = 'idle' | 'running' | 'done' | 'error'
type ConnState = 'checking' | 'online' | 'offline'
/** Hasil satu tahap sinkron: selesai, terputus karena jaringan, atau gagal lain. */
type SyncOutcome = 'ok' | 'network' | 'failed'

interface SyncItem {
  key: string
  text: string
  progress: number
  total: number
}

/** Akumulasi progres fraksi semua item: done = jumlah loaded, total = jumlah total. */
export function accumulate(items: Array<{ progress: number; total: number }>): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const item of items) {
    const t = Number.isFinite(item.total) && item.total > 0 ? Math.floor(item.total) : 0
    total += t
    if (t <= 0) continue
    const p = Math.max(0, Math.min(100, item.progress))
    done += Math.max(0, Math.min(t, Math.round((p / 100) * t)))
  }
  return { done, total }
}

/** Loaded dari progress 0-100 dan total. total=0 → 0. */
function progressToLoaded(progress: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  const t = Math.floor(total)
  if (t <= 0) return 0
  const p = Math.max(0, Math.min(100, progress))
  return Math.max(0, Math.min(t, Math.round((p / 100) * t)))
}

interface SyncState {
  phase: SyncPhase
  checkProgress: number
  items: SyncItem[]
  finishedAt: string | null
  error: string | null
  /** true = proses berhenti karena sambungan intranet terputus. */
  interrupted: boolean
  summary: string | null
}

const IDLE_SYNC: SyncState = {
  phase: 'idle',
  checkProgress: 0,
  items: [],
  finishedAt: null,
  error: null,
  interrupted: false,
  summary: null,
}

const BLUE = '#2563EA'
const GREEN = '#10B981'
/** Satu sumber teks error koneksi intranet (dipakai preflight & UI). */
const INTRANET_DOWN_ERROR = 'gagal, error jaringan: intranet tidak terjangkau, coba lagi'

const TOAST_LOST = 'Error: Sambungan intranet terputus!'
const TOAST_RECOVERED = 'Koneksi intranet pulih! Melanjutkan sinkronisasi tertunda...'
const TOAST_DONE = 'Sinkronisasi selesai 100%!'
const TOAST_MS = 4000

// Durasi animasi (dipendekkan supaya progres tidak terasa lambat dan tes cepat).
const CHECK_MS = 700
const ROW_MS = 260
const ROW_GAP_MS = 40
const MIN_VISIBLE_MS = 600
const UPLOAD_SETTLE_MS = 150

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** Ringkasan sesi aktif dari cache lokal (rute + titik geofence). */
function readSessionInfo(): { routes: number; points: number } {
  let routes = 0
  let points = 0
  try { routes = getStoredRoutes().length } catch { routes = 0 }
  try { points = getStoredGeofencePoints().length } catch { points = 0 }
  return { routes, points }
}

function ProgressBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        className="h-full rounded-full transition-colors"
        style={{ width: `${pct}%`, backgroundColor: pct >= 100 ? GREEN : BLUE }}
      />
    </div>
  )
}

function Fraction({ loaded, total }: { loaded: number; total: number }) {
  const t = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0
  const l = Number.isFinite(loaded) ? Math.max(0, Math.min(t, Math.round(loaded))) : 0
  return (
    <span data-testid="fraction" className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-500">
      {l}/{t}
    </span>
  )
}

type RowStatus = 'done' | 'running' | 'failed'

/**
 * Ikon status satu baris progres:
 * - 100%        -> centang hijau (animasi berhenti),
 * - gagal/stop  -> silang merah (animasi berhenti),
 * - berjalan    -> spinner biru.
 */
function StatusIcon({ status }: { status: RowStatus }) {
  return (
    <span data-testid="row-status" data-status={status} className="mt-0.5 shrink-0">
      {status === 'done' ? (
        <Check size={14} strokeWidth={3} color={GREEN} />
      ) : status === 'failed' ? (
        <X size={14} strokeWidth={3} className="text-red-500" aria-label="gagal" />
      ) : (
        <Loader2 size={14} className="animate-spin" color={BLUE} />
      )}
    </span>
  )
}

function SyncResultCard({
  state,
  label,
  showCheck = true,
}: {
  state: SyncState
  label: string
  showCheck?: boolean
}) {
  // Ringkasan "gagal ..." selalu tampil merah; "sukses ..." tetap hijau.
  // Satu baris ini satu-satunya teks status di kartu, dan letaknya paling bawah.
  const summaryFailed = (state.summary ?? '').startsWith('gagal')
  const failed = state.phase === 'error' || summaryFailed
  const statusFor = (progress: number): RowStatus =>
    progress >= 100 ? 'done' : failed ? 'failed' : 'running'

  return (
    <div
      data-testid="sync-result-card"
      data-card={label}
      aria-live="polite"
      className="tcard"
      style={{ padding: 16 }}
    >
      {/* Kegagalan non-jaringan (mis. server menolak) tetap tampil di kartu.
          Kegagalan jaringan punya banner sendiri di atas kartu. */}
      {state.phase === 'error' && !state.interrupted && state.error && (
        <div
          data-testid="sync-error"
          className="mb-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
          <p className="text-[12px] leading-relaxed text-red-700">{state.error}</p>
        </div>
      )}

      <div className="space-y-3">
        {showCheck && (
          <div data-testid="sync-row" data-key="check" className="flex items-start gap-2">
            <StatusIcon status={statusFor(state.checkProgress)} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] leading-snug text-slate-700">cek server...</p>
                <Fraction loaded={progressToLoaded(state.checkProgress, 1)} total={1} />
              </div>
              <ProgressBar value={state.checkProgress} />
            </div>
          </div>
        )}

        {state.items.map(item => (
          <div key={item.key} data-testid="sync-row" data-key={item.key} className="flex items-start gap-2">
            <StatusIcon status={statusFor(item.progress)} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] leading-snug text-slate-700">{item.text}</p>
                <Fraction loaded={progressToLoaded(item.progress, item.total)} total={item.total} />
              </div>
              <ProgressBar value={item.total > 0 ? item.progress : 0} />
            </div>
          </div>
        ))}

        {state.summary && (
          <p data-testid="sync-summary" className={`text-[12px] font-semibold ${summaryFailed ? 'text-red-600' : 'text-emerald-700'}`}>
            {state.summary}
          </p>
        )}
      </div>
    </div>
  )
}

/** Kalimat singkat "berhenti di ..." untuk banner sambungan terputus. */
function interruptedDetail(state: SyncState, kind: 'download' | 'upload'): string {
  if (kind === 'upload') {
    const row = state.items[0]
    if (!row) return 'Sisa trip belum terkirim.'
    const sent = progressToLoaded(row.progress, row.total)
    const remaining = Math.max(0, Math.floor(row.total) - sent)
    return `Berhenti di ${row.text} (${fraction(sent, row.total)}). ${remaining} trip belum terkirim.`
  }
  const row = state.items.find(item => item.progress < 100) ?? state.items[state.items.length - 1]
  if (!row) return 'Sisa data belum tersinkron.'
  const loaded = progressToLoaded(row.progress, row.total)
  return `Berhenti di ${row.text} (${fraction(loaded, row.total)}). Sisa data belum tersinkron.`
}

interface InterruptBannerProps {
  detail: string
  onRetry: () => void
  disabled?: boolean
}

function InterruptBanner({ detail, onRetry, disabled }: InterruptBannerProps) {
  return (
    <div
      data-testid="sync-interrupt"
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-bold text-red-700">Sambungan Terputus</p>
          <p data-testid="sync-interrupt-detail" className="mt-0.5 text-[12px] leading-relaxed text-red-700">
            {detail}
          </p>
        </div>
      </div>
      <button
        type="button"
        data-testid="retry-sync"
        onClick={onRetry}
        disabled={disabled}
        className="mt-2 w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-[12px] font-bold text-red-700 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
      >
        Coba Lagi &amp; Lanjutkan Sink
      </button>
    </div>
  )
}

interface EndpointScreenProps {
  /** Navigasi antar layar mobile. Diisi MobileApp; opsional supaya render mandiri tetap jalan. */
  go?: (s: MobileScreen) => void
}

// `go` masih diterima demi kompatibilitas pemanggil MobileApp, tetapi halaman
// ini tidak lagi mengalihkan layar (alur tamu ke Profil sudah dihapus bersama
// tombol Refresh; login ulang ditangani services/auth.ts).
export default function EndpointScreen(_props: EndpointScreenProps = {}) {
  // Mode tamu dibaca dari store bila tersedia (agen lain yang menyediakan
  // `isGuest`); fallback ke sesi tersimpan supaya render tanpa provider
  // (mis. pengujian) tetap menentukan mode dengan benar.
  let storeGuest: boolean | undefined
  try {
    const app = useApp() as unknown as { isGuest?: unknown }
    storeGuest = typeof app?.isGuest === 'boolean' ? app.isGuest : undefined
  } catch {
    storeGuest = undefined
  }
  let isGuest = storeGuest
  if (isGuest === undefined) {
    try {
      isGuest = !getStoredOfficer()
    } catch {
      isGuest = true
    }
  }

  // Satu tombol "Sinkronisasi" menjalankan Download lalu Upload berurutan.
  // Laporan output dipisah 2 kartu ringkas: Download + Upload.
  const [conn, setConn] = useState<ConnState>('checking')
  const [syncing, setSyncing] = useState(false)
  const [downloadState, setDownloadState] = useState<SyncState>(IDLE_SYNC)
  const [uploadState, setUploadState] = useState<SyncState>(IDLE_SYNC)
  const [pendingCount, setPendingCount] = useState(0)
  const [session, setSession] = useState(readSessionInfo)
  const [toast, setToast] = useState<{ id: number; message: string; tone: 'error' | 'success' } | null>(null)

  const syncingRef = useRef(false)
  const mountedRef = useRef(true)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const intervalsRef = useRef<Array<ReturnType<typeof setInterval>>>([])
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toastIdRef = useRef(0)

  useEffect(() => {
    // StrictMode memasang effect dua kali (mount -> cleanup -> mount); kunci
    // harus hidup lagi di pemasangan berikutnya agar probe & toast tetap jalan.
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      timersRef.current.forEach(clearTimeout)
      intervalsRef.current.forEach(clearInterval)
      timersRef.current = []
      intervalsRef.current = []
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  function delay(ms: number): Promise<void> {
    return new Promise(resolve => {
      const id = setTimeout(() => {
        timersRef.current = timersRef.current.filter(t => t !== id)
        resolve()
      }, ms)
      timersRef.current.push(id)
    })
  }

  /** Animasi progress 0-100 dengan ease-out. `shouldStop` membekukan nilai terakhir. */
  function animateProgress(
    from: number,
    to: number,
    duration: number,
    onUpdate: (value: number) => void,
    shouldStop?: () => boolean,
  ): Promise<void> {
    return new Promise(resolve => {
      if (duration <= 0) {
        onUpdate(to)
        resolve()
        return
      }
      const startedAt = Date.now()
      const id = setInterval(() => {
        if (shouldStop?.()) {
          clearInterval(id)
          intervalsRef.current = intervalsRef.current.filter(x => x !== id)
          resolve()
          return
        }
        const t = Math.min(1, (Date.now() - startedAt) / duration)
        const eased = 1 - Math.pow(1 - t, 3)
        onUpdate(from + (to - from) * eased)
        if (t >= 1) {
          clearInterval(id)
          intervalsRef.current = intervalsRef.current.filter(x => x !== id)
          resolve()
        }
      }, 40)
      intervalsRef.current.push(id)
    })
  }

  function setCheckProgress(value: number) {
    setDownloadState(prev => (prev.phase === 'running' ? { ...prev, checkProgress: value } : prev))
  }

  /** Pil toast bawah, auto-hilang setelah ~4 detik. */
  function showToast(message: string, tone: 'error' | 'success') {
    if (!mountedRef.current) return
    toastIdRef.current += 1
    setToast({ id: toastIdRef.current, message, tone })
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setToast(null)
    }, TOAST_MS)
  }

  /** Probe intranet (bukan sekadar navigator.onLine) + perbarui status koneksi. */
  async function probeConnection(): Promise<boolean> {
    if (mountedRef.current) setConn('checking')
    let ok = false
    try {
      const res = await probeServerHealth(getApiBaseUrl(), 5000)
      ok = res.reachable === true
    } catch {
      ok = false
    }
    if (mountedRef.current) setConn(ok ? 'online' : 'offline')
    return ok
  }

  // Cek koneksi saat halaman dibuka (dan setiap "Coba Lagi").
  useEffect(() => {
    void probeConnection()
  }, [])

  // Jumlah antrean upload live untuk badge kartu Upload.
  useEffect(() => {
    const off = onSyncQueueChange(count => setPendingCount(count))
    return off
  }, [])

  /** Baris-baris unduhan dengan estimasi total. Tanpa argumen = pakai cache
      lokal supaya langsung tampil; dengan hasil prefetch = angka terbaru. */
  function buildDownloadItems(res?: PrefetchResult | null): SyncItem[] {
    const routes = res?.routes ?? getStoredRoutes()
    const geofences = res?.geofencePoints ?? getStoredGeofencePoints()
    const officer = getStoredOfficer()
    const offline = getOfflineMaster()
    const routeCount = routes.length
    const routeDockIds = new Set(
      routes.map(r => r.dermagaId).filter((id): id is string => Boolean(id)),
    )
    const dockCount = routeDockIds.size || (officer?.dermagaAccess?.length ?? 0)
    const geofenceCount = geofences.length
    const officerCount = res?.officers ?? getStoredOfficers().length
    const plateCount = res?.plates ?? offline?.plates.length ?? 0
    const regionCount = res?.regions ?? offline?.regions.length ?? 0
    const vehicleTypeCount = res?.vehicleTypes ?? getStoredVehicleTypes().length
    const row = (key: string, text: string, total: number): SyncItem => ({ key, text, progress: 0, total })
    return [
      row('routes', masterLine('rute'), routeCount),
      row('dermaga', masterLine('dermaga'), dockCount),
      row('officers', masterLine('petugas'), officerCount),
      row('geofence', masterLine('geofence'), geofenceCount),
      row('plates', masterLine('plat'), plateCount),
      row('regions', masterLine('wilayah'), regionCount),
      row('vehicle-types', masterLine('kendaraan'), vehicleTypeCount),
    ]
  }

  /** Animasi baris master berurutan; berhenti di tengah bila `stop` di-set. */
  function scanRows(count: number, stop: { value: boolean }): Promise<void> {
    return (async () => {
      for (let i = 0; i < count; i++) {
        if (stop.value) return
        await animateProgress(0, 100, ROW_MS, value => {
          setDownloadState(prev => prev.phase === 'running'
            ? {
                ...prev,
                items: prev.items.map((row, index) => index === i ? { ...row, progress: value } : row),
              }
            : prev)
        }, () => stop.value)
        if (stop.value) return
        await delay(ROW_GAP_MS)
      }
    })()
  }

  /** Fase UNDUH: tarik data master admin ke HP (prefetch force). */
  async function runDownload(): Promise<SyncOutcome> {
    const items = buildDownloadItems(null)
    const stop = { value: false }

    setDownloadState({
      phase: 'running',
      checkProgress: 0,
      // Estimasi dari cache: semua baris langsung tampil sejak detik awal.
      items,
      finishedAt: null,
      error: null,
      interrupted: false,
      summary: null,
    })

    try {
      const prefetch = prefetchAllCriticalData({ force: true })
      const checkAnimation = animateProgress(0, 88, CHECK_MS, setCheckProgress, () => stop.value)
      const rowsAnimation = scanRows(items.length, stop)
      const minimumVisible = delay(MIN_VISIBLE_MS)

      const [res] = await Promise.all([prefetch, minimumVisible])
      // Sambungan putus (atau proses selesai): bekukan progres di titik terakhir.
      stop.value = true
      await Promise.all([checkAnimation, rowsAnimation])

      if (!res.success) {
        const network = res.networkError === true
        setDownloadState(prev => {
          const acc = accumulate(prev.items)
          return {
            ...prev,
            phase: 'error',
            interrupted: network,
            error: network ? INTRANET_DOWN_ERROR : (res.errors[0] ?? 'gagal, coba lagi'),
            summary: prev.items.length > 0
              ? resultLine(acc.done, acc.total, false, network)
              : null,
          }
        })
        return network ? 'network' : 'failed'
      }

      await animateProgress(88, 100, 300, setCheckProgress)
      // Satu sumber daftar baris: buildDownloadItems (angka terbaru dari server).
      const finalItems: SyncItem[] = buildDownloadItems(res).map(row => ({ ...row, progress: 100 }))
      const finalAcc = accumulate(finalItems)
      setDownloadState({
        phase: 'done',
        checkProgress: 100,
        items: finalItems,
        finishedAt: formatClock(new Date()),
        error: null,
        interrupted: false,
        summary: resultLine(finalAcc.done, finalAcc.total, true),
      })
      if (mountedRef.current) setSession(readSessionInfo())
      return 'ok'
    } catch {
      setDownloadState(prev => ({
        ...prev,
        phase: 'error',
        interrupted: true,
        error: INTRANET_DOWN_ERROR,
      }))
      return 'network'
    }
  }

  /**
   * Fase UPLOAD: kirim trip yang belum sinkron ke admin.
   * Satu baris "data trip" berfraksi terkirim/total, bukan satu baris per trip.
   */
  async function runUpload(): Promise<SyncOutcome> {
    // Muat ulang antrean supaya total sesuai isi IndexedDB terbaru.
    refreshSyncQueue()
    await delay(UPLOAD_SETTLE_MS)
    const queue = getSyncQueue()
    const total = queue.length

    const rowOf = (progress: number): SyncItem => ({ key: 'trip', text: 'data trip', progress, total })
    setUploadState({
      phase: 'running',
      checkProgress: 100,
      items: [rowOf(total > 0 ? 0 : 100)],
      finishedAt: null,
      error: null,
      interrupted: false,
      summary: null,
    })

    let sent = 0
    const bumpSent = (value: number) => {
      sent = Math.max(sent, Math.min(total, value))
      setUploadState(prev => prev.phase === 'running'
        ? { ...prev, items: [rowOf(total > 0 ? (sent / total) * 100 : 100)] }
        : prev)
    }

    // Tandai progres begitu server mengonfirmasi sebuah trip.
    const offSynced = onTripSynced(() => bumpSent(sent + 1))

    let res: { synced: number; failed: number; reachable?: boolean }
    try {
      res = await syncNow()
    } catch {
      res = { synced: 0, failed: total, reachable: false }
    } finally {
      offSynced()
    }

    const sentCount = Math.min(total, Math.max(sent, res.synced ?? 0))
    const pct = total > 0 ? (sentCount / total) * 100 : 100
    const reachable = res.reachable !== false

    if (!reachable) {
      setUploadState({
        phase: 'error',
        checkProgress: 100,
        items: [rowOf(pct)],
        finishedAt: formatClock(new Date()),
        error: INTRANET_DOWN_ERROR,
        interrupted: true,
        summary: resultLine(sentCount, total, false, true),
      })
      return 'network'
    }

    const ok = sentCount >= total
    setUploadState({
      phase: 'done',
      checkProgress: 100,
      items: [rowOf(pct)],
      finishedAt: formatClock(new Date()),
      error: ok ? null : 'sebagian trip belum terkirim',
      interrupted: false,
      summary: resultLine(sentCount, total, ok),
    })
    return ok ? 'ok' : 'failed'
  }

  /** Jalankan satu tahap sinkron; probe intranet lebih dulu. */
  async function performSync(mode: 'full' | 'upload', alreadyOnline = false): Promise<boolean> {
    if (syncingRef.current) return false
    syncingRef.current = true
    setSyncing(true)
    try {
      if (!alreadyOnline && !(await probeConnection())) return false

      if (mode === 'full') {
        setDownloadState(IDLE_SYNC)
        setUploadState(IDLE_SYNC)
        const download = await runDownload()
        if (download === 'network') {
          if (mountedRef.current) setConn('offline')
          showToast(TOAST_LOST, 'error')
          return true
        }
        if (download !== 'ok') return true
      }

      const upload = await runUpload()
      if (upload === 'network') {
        if (mountedRef.current) setConn('offline')
        showToast(TOAST_LOST, 'error')
      } else if (upload === 'ok') {
        showToast(TOAST_DONE, 'success')
      }
      return true
    } finally {
      syncingRef.current = false
      if (mountedRef.current) setSyncing(false)
    }
  }

  /** Satu tombol Sinkronisasi: Download (admin -> HP) lalu Upload (HP -> admin). */
  async function handleSync() {
    await performSync('full')
  }

  /** "Coba Lagi" pada banner koneksi: probe ulang saja. */
  async function handleRetryConnection() {
    if (syncingRef.current) return
    await probeConnection()
  }

  /**
   * Mode tamu: tarik roster petugas + hash PIN dari server supaya petugas
   * bisa login di perangkat baru. Ini BUKAN tombol Sinkronisasi (khusus
   * petugas yang sudah login), melainkan jalur onboarding kredensial.
   */
  async function handleGuestCredentials() {
    if (syncingRef.current) return
    syncingRef.current = true
    if (mountedRef.current) setSyncing(true)
    try {
      const res = await syncOfficerCredentials()
      if (res.ok) {
        showToast(`Kredensial ${res.count} petugas ditarik. Silakan login.`, 'success')
      } else {
        showToast(res.error ?? 'Gagal menarik kredensial petugas.', 'error')
      }
    } finally {
      syncingRef.current = false
      if (mountedRef.current) setSyncing(false)
    }
  }

  /**
   * "Coba Lagi & Lanjutkan Sink": probe dulu, lalu lanjutkan alur yang tadi
   * berhenti. Upload melanjutkan sisa antrean otomatis lewat syncNow.
   */
  async function handleRetrySync() {
    if (syncingRef.current) return
    const online = await probeConnection()
    if (!online) return
    showToast(TOAST_RECOVERED, 'success')
    const mode = downloadState.phase === 'error' ? 'full' : 'upload'
    await performSync(mode, true)
  }

  const sessionOk = !isGuest

  return (
    <div className="flex flex-col px-4 pb-6 pt-3" style={{ gap: 12 }}>
      {/* Indikator sesi aktif: ringkas, hijau saat login, netral untuk tamu. */}
      <p
        data-testid="session-indicator"
        className={`text-[12px] font-semibold ${sessionOk ? 'text-emerald-600' : 'text-slate-500'}`}
      >
        {sessionOk ? `sesi ok: ${session.routes} rute, ${session.points} titik` : 'sesi tamu'}
      </p>

      <div className="tcard p-4">
        <EndpointPicker showExtraActions={false} showManualInput={false} />
      </div>

      <div className="space-y-3">
        {/* Konektivitas intranet: tombol sinkron hanya ada saat online. */}
        {conn === 'checking' && (
          <div data-testid="conn-checking" className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5">
            <Loader2 size={14} className="animate-spin text-slate-400" />
            <p className="text-[12px] text-slate-500">Memeriksa koneksi intranet...</p>
          </div>
        )}

        {conn === 'offline' && (
          <div data-testid="intranet-banner" role="alert" className="talert-warn rounded-xl px-3 py-2.5">
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-bold">Error Jaringan Intranet</p>
                <p className="mt-0.5 text-[12px] leading-relaxed">Server intranet tidak terjangkau.</p>
              </div>
            </div>
            <button
              type="button"
              data-testid="retry-connection"
              onClick={() => void handleRetryConnection()}
              className="tbtn-secondary mt-2 w-full rounded-xl px-3 py-2 text-[12px] font-bold transition-colors"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {conn === 'online' && !isGuest && (
          <button
            type="button"
            data-testid="sync-button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="tbtn-secondary flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed"
          >
            {syncing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <CloudDownload size={16} />
            )}
            {syncing ? 'Menyinkron...' : 'Sinkronisasi'}
          </button>
        )}

        {/* Tamu belum punya sesi: tombol ini hanya menarik roster + PIN hash
            supaya bisa login. Bukan Sinkronisasi data operasional. */}
        {conn === 'online' && isGuest && (
          <button
            type="button"
            data-testid="guest-credentials-button"
            onClick={() => void handleGuestCredentials()}
            disabled={syncing}
            className="tbtn-secondary flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed"
          >
            {syncing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <CloudDownload size={16} />
            )}
            {syncing ? 'Menarik...' : 'Tarik Kredensial Petugas'}
          </button>
        )}

        {/* Laporan output: 2 kartu ringkas. */}
        {downloadState.phase !== 'idle' && (
          <section aria-label="Laporan download" className="tcard space-y-2 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">Download</h3>
            </div>
            {downloadState.interrupted && downloadState.phase === 'error' && (
              <InterruptBanner
                detail={interruptedDetail(downloadState, 'download')}
                onRetry={() => void handleRetrySync()}
                disabled={syncing}
              />
            )}
            <SyncResultCard label="Download" state={downloadState} />
          </section>
        )}

        {uploadState.phase !== 'idle' && (
          <section aria-label="Laporan upload" className="tcard space-y-2 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">Upload</h3>
              {pendingCount > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                  {pendingCount} menunggu
                </span>
              )}
            </div>
            {uploadState.interrupted && uploadState.phase === 'error' && (
              <InterruptBanner
                detail={interruptedDetail(uploadState, 'upload')}
                onRetry={() => void handleRetrySync()}
                disabled={syncing}
              />
            )}
            <SyncResultCard label="Upload" state={uploadState} showCheck={false} />
          </section>
        )}
      </div>

      {/* Toast mengambang tepat di atas navigasi bawah (di bawah modal, di atas konten). */}
      {toast && (
        <div
          data-testid="sync-toast"
          className="pointer-events-none fixed inset-x-3 bottom-28 z-[90] flex justify-center"
        >
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className="pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl border border-white/10 bg-[#0F172A] py-3 pl-3.5 pr-4 text-white shadow-xl shadow-slate-900/25"
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white ${
                toast.tone === 'error' ? 'bg-red-500' : 'bg-[#10B981]'
              }`}
            >
              {toast.tone === 'error' ? (
                <AlertTriangle size={13} strokeWidth={3} />
              ) : (
                <Check size={13} strokeWidth={3} />
              )}
            </span>
            <p className="min-w-0 flex-1 text-[13px] font-medium">{toast.message}</p>
          </div>
        </div>
      )}
    </div>
  )
}
