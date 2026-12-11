import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CloudDownload,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import EndpointPicker from '../../components/EndpointPicker'
import { getApiBaseUrl, probeServerHealth } from '../../services/api'
import { getStoredOfficer, getStoredRoutes, refreshBackendSession, renewSessionIfNeeded } from '../../services/auth'
import { prefetchAllCriticalData, type PrefetchResult } from '../../services/prefetch'
import { getStoredGeofencePoints } from '../../services/geofence'
import { getStoredOfficers } from '../../services/officers'
import { getStoredVehicleTypes } from '../../services/vehicleTypes'
import { getOfflineMaster } from '../../services/offlineMaster'
import { syncNow, syncOfficerCredentials, getSyncQueue, refreshSyncQueue, onTripSynced, onSyncQueueChange } from '../../services/sync'
import type { SyncItem as QueuedTrip } from '../../services/sync'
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
  summary: string | null
}

const IDLE_SYNC: SyncState = {
  phase: 'idle',
  checkProgress: 0,
  items: [],
  finishedAt: null,
  error: null,
  summary: null,
}

const BLUE = '#2563EA'
const GREEN = '#10B981'

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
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

function SyncResultCard({ state, label, checkLabel = 'cek server...' }: { state: SyncState; label: string; checkLabel?: string }) {
  // Ringkasan "gagal ..." selalu tampil merah; "sukses ..." tetap hijau.
  // Satu baris ini satu-satunya teks status di kartu, dan letaknya paling bawah.
  const summaryFailed = (state.summary ?? '').startsWith('gagal')
  const failed = state.phase === 'error'

  return (
    <div
      data-testid="sync-result-card"
      data-card={label}
      aria-live="polite"
      className="tcard"
      style={{ padding: 16 }}
    >
      {/* Notifikasi kegagalan selalu di atas: sambungan terputus / sesi habis. */}
      {failed && (
        <div
          data-testid="sync-error"
          className="mb-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
          <p className="text-[12px] leading-relaxed text-red-700">
            {state.error ?? 'gagal, sambungan terputus, coba lagi'}
          </p>
        </div>
      )}

      {/* Tanpa item (mis. gagal preflight intranet) cukup notifikasi di atas. */}
      {(state.items.length > 0 || !failed) && (
        <div className="space-y-3">
          <div className="flex items-start gap-2">
            {state.checkProgress >= 100 ? (
              <Check size={14} strokeWidth={3} className="mt-0.5 shrink-0" color={GREEN} />
            ) : (
              <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" color={BLUE} />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] leading-snug text-slate-700">
                  {checkLabel}
                </p>
                <Fraction loaded={progressToLoaded(state.checkProgress, 1)} total={1} />
              </div>
              <ProgressBar value={state.checkProgress} />
            </div>
          </div>

          {state.items.map(item => (
            <div key={item.key} className="flex items-start gap-2">
              {item.progress >= 100 ? (
                <Check size={14} strokeWidth={3} className="mt-0.5 shrink-0" color={GREEN} />
              ) : (
                <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" color={BLUE} />
              )}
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
      )}
    </div>
  )
}

interface EndpointScreenProps {
  /** Navigasi antar layar mobile. Diisi MobileApp; opsional supaya render mandiri tetap jalan. */
  go?: (s: MobileScreen) => void
}

export default function EndpointScreen({ go }: EndpointScreenProps = {}) {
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

  const [busy, setBusy] = useState(false)
  // Satu tombol "Sinkronisasi" menjalankan Download lalu Upload berurutan.
  // Laporan output dipisah 2 kartu ringkas (tanpa rincian item): Download + Upload.
  const [syncing, setSyncing] = useState(false)
  const [downloadState, setDownloadState] = useState<SyncState>(IDLE_SYNC)
  const [uploadState, setUploadState] = useState<SyncState>(IDLE_SYNC)
  const [pendingCount, setPendingCount] = useState(0)
  const [sessionStatus, setSessionStatus] = useState<string | null>(null)
  const [sessionFailed, setSessionFailed] = useState(false)

  const syncingRef = useRef(false)
  const busyRef = useRef(false)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const intervalsRef = useRef<Array<ReturnType<typeof setInterval>>>([])

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout)
      intervalsRef.current.forEach(clearInterval)
      timersRef.current = []
      intervalsRef.current = []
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

  /** Animasi progress 0-100 dengan ease-out, tanpa lompatan instan. */
  function animateProgress(
    from: number,
    to: number,
    duration: number,
    onUpdate: (value: number) => void,
  ): Promise<void> {
    return new Promise(resolve => {
      if (duration <= 0) {
        onUpdate(to)
        resolve()
        return
      }
      const startedAt = Date.now()
      const id = setInterval(() => {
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

  // Jumlah antrean upload live untuk badge kartu Upload.
  useEffect(() => {
    const off = onSyncQueueChange(count => setPendingCount(count))
    return off
  }, [])

  async function handleReloadSession() {
    if (busyRef.current || syncingRef.current) return
    busyRef.current = true
    setDownloadState(IDLE_SYNC)
    setUploadState(IDLE_SYNC)
    setBusy(true)
    setSessionStatus(null)
    setSessionFailed(false)
    try {
      // Refresh = paksa login ulang nyata dari kredensial/PIN tersimpan supaya
      // token basi (401/403) benar-benar ditukar dengan token baru. Dulu hanya
      // `renewSessionIfNeeded()` dipanggil, dan itu langsung `true` selama ada
      // string token — walau tokennya sudah ditolak server.
      let ok = await refreshBackendSession().catch(() => false)
      if (!ok) {
        // Tidak ada PIN/kredensial tersimpan: coba jalur renew biasa, tapi
        // jangan anggap sukses bila sesi tetap tidak terautentikasi.
        ok = await renewSessionIfNeeded().catch(() => false)
      }
      if (!ok) {
        setSessionFailed(true)
        setSessionStatus('sesi habis, login PIN lagi')
        return
      }
      const res = await prefetchAllCriticalData({ force: true })
      const routeCount = res.routes?.length ?? 0
      const pointCount = res.geofencePoints?.length ?? 0
      if (res.success) {
        setSessionFailed(false)
        setSessionStatus(`sesi ok: ${routeCount} rute, ${pointCount} titik`)
      } else {
        setSessionFailed(true)
        const detail = res.errors.length > 0 ? res.errors[0] : 'coba lagi atau login ulang.'
        setSessionStatus(`sesi ok, sinkron gagal: ${detail}`)
      }
    } catch {
      setSessionFailed(true)
      setSessionStatus('gagal muat sesi, login lagi')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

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
    const tariffCount = (res?.tariffs?.length ?? 0) + (res?.regionTariffs ?? offline?.regionTariffs.length ?? 0)
    const row = (key: string, text: string, total: number): SyncItem => ({ key, text, progress: 0, total })
    return [
      row('routes', masterLine('rute'), routeCount),
      row('dermaga', masterLine('dermaga'), dockCount),
      row('officers', masterLine('petugas'), officerCount),
      row('geofence', masterLine('geofence'), geofenceCount),
      row('plates', masterLine('plat'), plateCount),
      row('regions', masterLine('wilayah'), regionCount),
      row('vehicle-types', masterLine('kendaraan'), vehicleTypeCount),
      row('tariffs', masterLine('tarif'), tariffCount),
    ]
  }

  /** Fase UNDUH: tarik data master admin → HP (prefetch force).
      Mengembalikan false untuk mode tamu (upload dilewati). */
  async function runDownload(): Promise<boolean> {
    // Petugas login: pastikan intranet benar-benar terjangkau SEBELUM output
    // sinkronisasi ditampilkan. Tanpa ini, cache lokal membuat sinkron
    // terlihat "sukses" padahal HP sama sekali tidak terhubung ke intranet.
    if (!isGuest) {
      const probe = await probeServerHealth(getApiBaseUrl(), 5000).catch(() => null)
      if (!probe || (!probe.reachable && probe.hostAlive !== true)) {
        setDownloadState({
          ...IDLE_SYNC,
          phase: 'error',
          error: 'gagal, error jaringan: intranet tidak terjangkau, coba lagi',
        })
        return false
      }
    }

    setDownloadState({
      phase: 'running',
      checkProgress: 0,
      // Estimasi dari cache: semua baris langsung tampil sejak detik awal.
      items: buildDownloadItems(null),
      finishedAt: null,
      error: null,
      summary: null,
    })

    // Mode tamu (belum login): HANYA tarik kredensial petugas. Jangan unduh
    // data operasional lain dan jangan upload trip.
    if (isGuest) {
      try {
        const pull = syncOfficerCredentials()
        const checkAnimation = animateProgress(0, 100, 1100, setCheckProgress)
        const minimumVisible = delay(900)
        const [res] = await Promise.all([pull, minimumVisible, checkAnimation])

        if (!res.ok) {
          const reason = res.error ?? 'sambungan terputus, coba lagi'
          setDownloadState(prev => ({
            ...prev,
            phase: 'error',
            error: `gagal, ${reason}`,
          }))
          return false
        }

        const officerTotal = res.count
        const officerItems: SyncItem[] = [{
          key: 'officers',
          text: masterLine('petugas'),
          progress: 100,
          total: officerTotal,
        }]
        const guestAcc = accumulate(officerItems)
        const guestLine = resultLine(guestAcc.done, guestAcc.total, true)
        setDownloadState(prev => ({
          ...prev,
          phase: 'done',
          finishedAt: formatClock(new Date()),
          items: officerItems,
          summary: guestLine,
        }))
        await delay(400)
        go?.('profile')
      } catch {
        setDownloadState(prev => ({
          ...prev,
          phase: 'error',
          error: 'gagal, sambungan terputus, coba lagi',
        }))
        return false
      }
      // Mode tamu selesai di sini — upload dilewati.
      return false
    }

    try {
      // Selalu tarik data terbaru dari server (force) — tidak ada lagi
      // jalur "tidak ada perubahan": setiap unduhan menampilkan loading
      // dan daftar item satu per satu.
      const prefetch = prefetchAllCriticalData({ force: true })
      const checkAnimation = animateProgress(0, 88, 1100, setCheckProgress)
      const minimumVisible = delay(900)
      const [res] = await Promise.all([prefetch, minimumVisible, checkAnimation])

      if (!res.success) {
        // Server terputus di tengah sinkron: proses berhenti, baris yang belum
        // selesai tetap terlihat (0/N) dan notifikasi error ditampilkan.
        const networkError = res.networkError === true
        const reason = networkError
          ? 'sambungan terputus, coba lagi'
          : (res.errors[0] ?? 'sambungan terputus, coba lagi')
        setDownloadState(prev => {
          const acc = accumulate(prev.items)
          return {
            ...prev,
            phase: 'error',
            error: `gagal, ${reason}`,
            summary: prev.items.length > 0
              ? resultLine(acc.done, acc.total, false, networkError)
              : null,
          }
        })
        return false
      }

      await animateProgress(88, 100, 420, setCheckProgress)

      const routes = res.routes ?? getStoredRoutes()
      const geofences = res.geofencePoints ?? getStoredGeofencePoints()
      const officer = getStoredOfficer()
      const offline = getOfflineMaster()
      const routeCount = routes.length
      const routeDockIds = new Set(
        routes.map(r => r.dermagaId).filter((id): id is string => Boolean(id)),
      )
      const dockCount = routeDockIds.size || (officer?.dermagaAccess?.length ?? 0)
      const geofenceCount = geofences.length
      const officerCount = res.officers ?? getStoredOfficers().length
      const plateCount = res.plates ?? offline?.plates.length ?? 0
      const regionCount = res.regions ?? offline?.regions.length ?? 0
      const vehicleTypeCount = res.vehicleTypes ?? getStoredVehicleTypes().length
      const tariffCount = (res.tariffs?.length ?? 0) + (res.regionTariffs ?? offline?.regionTariffs.length ?? 0)

      const items: SyncItem[] = [
        {
          key: 'routes',
          text: masterLine('rute'),
          progress: 0,
          total: routeCount,
        },
        {
          key: 'dermaga',
          text: masterLine('dermaga'),
          progress: 0,
          total: dockCount,
        },
        {
          key: 'officers',
          text: masterLine('petugas'),
          progress: 0,
          total: officerCount,
        },
        {
          key: 'geofence',
          text: masterLine('geofence'),
          progress: 0,
          total: geofenceCount,
        },
        {
          key: 'plates',
          text: masterLine('plat'),
          progress: 0,
          total: plateCount,
        },
        {
          key: 'regions',
          text: masterLine('wilayah'),
          progress: 0,
          total: regionCount,
        },
        {
          key: 'vehicle-types',
          text: masterLine('kendaraan'),
          progress: 0,
          total: vehicleTypeCount,
        },
        {
          key: 'tariffs',
          text: masterLine('tarif'),
          progress: 0,
          total: tariffCount,
        },
      ]

      // Semua baris langsung tampil di awal lengkap dengan estimasi total
      // masing-masing (mis. "0/7 master rute"), lalu progres dianimasikan
      // satu per satu mengikuti antrean sinkronisasi yang berurutan.
      setDownloadState(prev => ({ ...prev, items }))
      for (let i = 0; i < items.length; i++) {
        await animateProgress(0, 100, 520, value => {
          setDownloadState(prev => ({
            ...prev,
            items: prev.items.map((row, index) =>
              index === i ? { ...row, progress: value } : row,
            ),
          }))
        })
        await delay(100)
      }

      const finalItems: SyncItem[] = items.map(row =>
        row.progress >= 100 ? row : { ...row, progress: 100 },
      )
      const finalAcc = accumulate(finalItems)
      const finalLine = resultLine(finalAcc.done, finalAcc.total, true)
      setDownloadState(prev => ({
        ...prev,
        phase: 'done',
        finishedAt: formatClock(new Date()),
        summary: finalLine,
      }))
      return true
    } catch {
      setDownloadState(prev => ({
        ...prev,
        phase: 'error',
        error: 'gagal, sambungan terputus, coba lagi',
      }))
      return false
    }
  }

  /** Label baris antrean upload: rute + tanggal, mundur ke Trip N. */
  function uploadRowLabel(trip: QueuedTrip['trip'], index: number): string {
    const route = trip.routeCode || trip.route || [trip.routeFrom, trip.routeTo].filter(Boolean).join(' → ')
    const when = trip.date || trip.time || ''
    const head = route || `Trip ${index + 1}`
    return when ? `${head} · ${when}` : head
  }

  /** Fase UPLOAD: kirim trip yang belum sinkron ke admin, terpantau per baris. */
  async function runUpload() {
    setUploadState({
      phase: 'running',
      checkProgress: 100,
      items: [],
      finishedAt: null,
      error: null,
      summary: null,
    })

    const finish = (summary: string, mode: 'all-done' | 'keep' | 'all-pending') => {
      setUploadState(prev => ({
        ...prev,
        phase: 'done',
        finishedAt: formatClock(new Date()),
        // 'keep' = biarkan progres yang sudah tercatat; trip yang gagal tetap
        // tampil belum selesai (0/1) saat sambungan terputus di tengah upload.
        items: prev.items.map(row => ({
          ...row,
          progress: mode === 'all-done' ? 100 : mode === 'all-pending' ? 0 : row.progress,
        })),
        summary,
      }))
    }

    try {
      // Muat ulang antrean supaya daftar baris sesuai isi IndexedDB terbaru.
      refreshSyncQueue()
      await delay(300)
      const queue = getSyncQueue()
      const total = queue.length
      const failOf = (failed: number, reachable: boolean) =>
        resultLine(Math.max(0, total - failed), total, failed === 0 && reachable !== false, reachable === false)

      const idByMap = new Map(queue.map(q => [q.syncId, q.trip.id]))
      setUploadState(prev => ({
        ...prev,
        items: queue.map((q, i) => ({ key: q.syncId, text: uploadRowLabel(q.trip, i), progress: 0, total: 1 })),
      }))
      // Antrean kosong: tetap lanjut ke syncNow supaya antre pembatalan
      // ikut terproses dan konektivitas terverifikasi.

      // Tandai baris selesai begitu server mengonfirmasi trip-nya.
      const offSynced = onTripSynced(tripId => {
        const key = [...idByMap.entries()].find(([, tid]) => tid === tripId)?.[0]
        setUploadState(prev => {
          if (prev.phase !== 'running') return prev
          let marked = false
          const items = prev.items.map(row => {
            if (!marked && (row.key === key || (!key && row.progress < 100))) {
              marked = true
              return { ...row, progress: 100 }
            }
            return row
          })
          return { ...prev, items }
        })
      })

      let res: { synced: number; failed: number; reachable?: boolean }
      try {
        res = await syncNow()
      } catch {
        res = { synced: 0, failed: total, reachable: false }
      } finally {
        offSynced()
      }

      if (res.reachable === false && res.synced === 0 && res.failed === 0) {
        finish(resultLine(0, total, false, true), 'all-pending')
        return
      }

      finish(
        failOf(res.failed, res.reachable !== false),
        res.reachable === false || res.failed > 0 ? 'keep' : 'all-done',
      )
    } catch {
      setUploadState(prev => ({
        ...prev,
        phase: 'error',
        error: 'gagal, sambungan terputus, coba lagi',
      }))
    }
  }

  /** Satu tombol Sinkronisasi: Download (admin → HP) lalu Upload (HP → admin).
      Kartu Upload langsung tampil sejak tombol diklik (tidak menunggu
      unduh selesai); isinya antrean saat ini, progres menyusul. */
  async function handleSync() {
    if (syncingRef.current || busyRef.current) return
    syncingRef.current = true
    setSyncing(true)
    setDownloadState(IDLE_SYNC)
    setUploadState(IDLE_SYNC)
    try {
      // Tampilkan kartu Upload sejak awal dengan snapshot antrean terkini.
      // Mode tamu tidak punya antrean upload: kartunya tetap disembunyikan.
      if (!isGuest) {
        refreshSyncQueue()
        const queue = getSyncQueue()
        setUploadState({
          phase: 'running',
          checkProgress: 100,
          items: queue.map((q, i) => ({ key: q.syncId, text: uploadRowLabel(q.trip, i), progress: 0, total: 1 })),
          finishedAt: null,
          error: null,
          summary: null,
        })
      }
      const lanjutUpload = await runDownload()
      if (lanjutUpload) {
        await runUpload()
      } else if (!isGuest) {
        // Unduh gagal (mis. intranet terputus): batalkan seluruh proses dan
        // jangan biarkan kartu Upload berputar tanpa akhir.
        setUploadState(IDLE_SYNC)
      }
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }

  return (
    <div className="flex flex-col px-4 pb-6 pt-3" style={{ gap: 12 }}>
      <div className="tcard p-4">
        <EndpointPicker showExtraActions={false} showManualInput={false} />
      </div>
      <div className="space-y-3">
        <button
          type="button"
          data-testid="refresh-button"
          onClick={() => void handleReloadSession()}
          disabled={busy || syncing}
          className={`tbtn-primary flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed${busy || syncing ? ' tbtn-disabled' : ''}`}
        >
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          {busy ? 'Memproses…' : 'Refresh'}
        </button>
        {sessionStatus && (
          <p className={`mt-2 text-[12px] ${sessionFailed ? 'text-red-600' : 'text-emerald-700'}`}>
            {sessionStatus}
          </p>
        )}

        {/* Satu tombol Sinkronisasi: Download lalu Upload berurutan. */}
        <button
          type="button"
          data-testid="sync-button"
          onClick={() => void handleSync()}
          disabled={busy || syncing}
          className="tbtn-secondary flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed"
        >
          {syncing ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <CloudDownload size={16} />
          )}
          {syncing ? 'Menyinkron...' : 'Sinkronisasi'}
        </button>

        {/* Laporan output: 2 kartu ringkas tanpa rincian item. */}
        {downloadState.phase !== 'idle' && (
          <section aria-label="Laporan download" className="tcard space-y-2 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">Download</h3>
            </div>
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
            <SyncResultCard label="Upload" state={uploadState} checkLabel="menyiapkan antrean..." />
          </section>
        )}
      </div>
    </div>
  )
}
