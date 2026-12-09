import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import EndpointPicker from '../../components/EndpointPicker'
import { getStoredOfficer, getStoredRoutes, refreshBackendSession, renewSessionIfNeeded } from '../../services/auth'
import { prefetchAllCriticalData, getStoredTariffs } from '../../services/prefetch'
import { getStoredGeofencePoints } from '../../services/geofence'
import { getStoredOfficers } from '../../services/officers'
import { getStoredVehicleTypes } from '../../services/vehicleTypes'
import { getOfflineMaster } from '../../services/offlineMaster'
import { syncNow, syncOfficerCredentials } from '../../services/sync'
import { useApp } from '../store'
import type { MobileScreen } from '../types'

/**
 * Teks ringkas satu baris master: "5 petugas dari master petugas".
 *
 * Format: "<N> <unit> dari master <sumber>".
 */
export function masterLine(count: number, unit: string, master: string): string {
  return `${count} ${unit} dari master ${master}`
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

type SyncPhase = 'idle' | 'running' | 'done' | 'up-to-date' | 'error'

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

const BLUE = '#2563EB'
const GREEN = '#10B981'

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * Sidik jari data master yang tersimpan di perangkat. Dipakai untuk
 * membedakan "tidak ada perubahan dari Admin Dashboard" dari "ada data baru".
 * Hanya field yang tampil / dipakai di mobile yang diambil supaya format
 * hasilnya stabil.
 */
function masterDataFingerprint(): string {
  const officer = getStoredOfficer()
  const offline = getOfflineMaster()
  return JSON.stringify({
    routes: getStoredRoutes().map(r => [
      r.code,
      r.from,
      r.to,
      r.label,
      r.distance ?? '',
      r.duration ?? '',
      r.dermagaId ?? '',
    ]),
    geofences: getStoredGeofencePoints().map(p => [
      p.id,
      p.name,
      p.latitude,
      p.longitude,
      p.radiusMeters,
      p.dermagaId ?? '',
      p.pointType ?? '',
      p.enabled,
      p.allowedRoutes,
    ]),
    tariffs: getStoredTariffs(),
    vehicleTypes: getStoredVehicleTypes().map(t => [t.id, t.name, t.key, t.sortOrder, t.isActive]),
    officers: getStoredOfficers().map(o => [
      o.id,
      o.name,
      o.username ?? '',
      o.status,
      o.regions ?? [],
      (o.dermagaAccess ?? []).map(d => d.id).sort(),
    ]),
    offline: offline
      ? {
          plates: offline.plates.map(p => [p.key, p.plate, p.status, p.originRegionId ?? '']),
          regions: offline.regions.map(r => [r.id, r.name, r.code]),
          regionTariffs: offline.regionTariffs.map(t => [
            t.regionId, t.regionCode ?? '', t.tariffType, t.nominalTariff, t.isActive,
          ]),
        }
      : null,
    dermagaAccess: (officer?.dermagaAccess ?? [])
      .map(d => [d.id, d.name ?? '', d.code ?? ''])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  })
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

function SyncResultCard({ state }: { state: SyncState }) {
  const isDone = state.phase === 'done' || state.phase === 'up-to-date'
  const acc = accumulate(state.items)

  const title =
    state.phase === 'error'
      ? 'gagal'
      : isDone
        ? 'sukses'
        : 'sinkron...'

  const badge =
    state.phase === 'error'
      ? 'Gagal'
      : isDone
        ? state.finishedAt ?? ''
        : `sukses ${acc.done}/${acc.total}`

  const badgeClass =
    state.phase === 'error'
      ? 'bg-red-50 text-red-600'
      : isDone
        ? 'bg-emerald-50 text-emerald-700'
        : 'bg-blue-50 text-blue-700'

  return (
    <div
      data-testid="sync-result-card"
      aria-live="polite"
      className="rounded-2xl border border-slate-200 bg-white"
      style={{ padding: 16 }}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-bold text-slate-900">{title}</p>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}>
          {badge}
        </span>
      </div>

      {state.phase === 'error' ? (
        <div className="flex flex-col items-center py-5 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-50">
            <AlertTriangle size={22} className="text-red-500" />
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-slate-600">
            {state.error ?? 'gagal, sambungan terputus, coba lagi'}
          </p>
        </div>
      ) : state.phase === 'up-to-date' ? (
        <div className="flex flex-col items-center py-5 text-center">
          <div className="relative flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50">
            <Cloud size={24} className="text-emerald-500" />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white">
              <CheckCircle2 size={16} className="text-emerald-500" />
            </span>
          </div>
          <p className="mt-3 text-sm font-bold text-slate-900">terbaru</p>
          <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-slate-500">
            tidak ada perubahan
          </p>
          <p className="mt-2 text-[11px] text-slate-400">cek {state.finishedAt}</p>
          {state.summary && (
            <p data-testid="sync-summary" className="mt-2 text-[12px] font-semibold text-emerald-700">
              {state.summary}
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex items-start gap-2">
            {state.checkProgress >= 100 ? (
              <Check size={14} strokeWidth={3} className="mt-0.5 shrink-0" color={GREEN} />
            ) : (
              <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" color={BLUE} />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] leading-snug text-slate-700">
                  cek server...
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
            <p data-testid="sync-summary" className="text-[12px] font-semibold text-emerald-700">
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
  const [syncing, setSyncing] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [syncState, setSyncState] = useState<SyncState>(IDLE_SYNC)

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
    setSyncState(prev => (prev.phase === 'running' ? { ...prev, checkProgress: value } : prev))
  }

  async function handleReloadSession() {
    if (busyRef.current || syncingRef.current) return
    busyRef.current = true
    setSyncState(IDLE_SYNC)
    setBusy(true)
    setStatus(null)
    setFailed(false)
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
        setFailed(true)
        setStatus('sesi habis, login PIN lagi')
        return
      }
      const res = await prefetchAllCriticalData({ force: true })
      const routeCount = res.routes?.length ?? 0
      const pointCount = res.geofencePoints?.length ?? 0
      if (res.success) {
        setFailed(false)
        setStatus(`sesi ok: ${routeCount} rute, ${pointCount} titik`)
      } else {
        setFailed(true)
        const detail = res.errors.length > 0 ? res.errors[0] : 'coba lagi atau login ulang.'
        setStatus(`sesi ok, sinkron gagal: ${detail}`)
      }
    } catch {
      setFailed(true)
      setStatus('gagal muat sesi, login lagi')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function handleSyncFromAdmin() {
    if (syncingRef.current || busyRef.current) return
    syncingRef.current = true
    setSyncing(true)
    setStatus(null)
    setFailed(false)
    setSyncState({
      phase: 'running',
      checkProgress: 0,
      items: [],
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
          setSyncState(prev => ({
            ...prev,
            phase: 'error',
            error: reason,
          }))
          setFailed(true)
          setStatus(`gagal, ${reason}`)
          return
        }

        const officerTotal = res.count
        const officerItems: SyncItem[] = [{
          key: 'officers',
          text: masterLine(officerTotal, 'petugas', 'petugas'),
          progress: 100,
          total: officerTotal,
        }]
        const guestAcc = accumulate(officerItems)
        const guestLine = resultLine(guestAcc.done, guestAcc.total, true)
        setSyncState(prev => ({
          ...prev,
          phase: 'done',
          finishedAt: formatClock(new Date()),
          items: officerItems,
          summary: guestLine,
        }))
        setFailed(false)
        setStatus(guestLine)
        await delay(400)
        go?.('profile')
      } catch {
        setSyncState(prev => ({
          ...prev,
          phase: 'error',
          error: 'gagal, sambungan terputus, coba lagi',
        }))
        setFailed(true)
        setStatus('gagal, sambungan terputus, coba lagi')
      } finally {
        syncingRef.current = false
        setSyncing(false)
      }
      return
    }

    let before = ''
    try { before = masterDataFingerprint() } catch { /* abaikan: bandingkan setelahnya */ }

    try {
      // Jalankan prefetch sambil progress berjalan — hasil tetap ditunggu
      // sebelum item rute/dermaga/geofence ditampilkan.
      const prefetch = prefetchAllCriticalData({ force: true })
      const checkAnimation = animateProgress(0, 88, 1100, setCheckProgress)
      const minimumVisible = delay(900)
      const [res] = await Promise.all([prefetch, minimumVisible, checkAnimation])

      if (!res.success) {
        setSyncState(prev => ({
          ...prev,
          phase: 'error',
          error: res.errors[0] ?? 'sambungan terputus, coba lagi',
        }))
        return
      }

      await animateProgress(88, 100, 420, setCheckProgress)

      // Sudah login: unduh data operasional + upload trip pending.
      const upload = await syncNow().catch(() => ({ synced: 0, failed: 0, reachable: false }))
      const tripTotal = upload.synced + upload.failed
      const tripText = resultLine(upload.synced, tripTotal, upload.failed === 0, upload.reachable === false)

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

      let changed = true
      try { changed = before !== masterDataFingerprint() } catch { changed = true }

      if (!changed) {
        await delay(350)
        setSyncState(prev => ({
          ...prev,
          phase: 'up-to-date',
          finishedAt: formatClock(new Date()),
          summary: tripText,
        }))
        setStatus(tripText)
        return
      }

      const items: SyncItem[] = [
        {
          key: 'routes',
          text: masterLine(routeCount, 'rute', 'rute'),
          progress: 0,
          total: routeCount,
        },
        {
          key: 'dermaga',
          text: masterLine(dockCount, 'dermaga', 'dermaga'),
          progress: 0,
          total: dockCount,
        },
        {
          key: 'officers',
          text: masterLine(officerCount, 'petugas', 'petugas'),
          progress: 0,
          total: officerCount,
        },
        {
          key: 'geofence',
          text: masterLine(geofenceCount, 'titik', 'geofence'),
          progress: 0,
          total: geofenceCount,
        },
        {
          key: 'plates',
          text: masterLine(plateCount, 'plat', 'plat'),
          progress: 0,
          total: plateCount,
        },
        {
          key: 'regions',
          text: masterLine(regionCount, 'wilayah', 'wilayah'),
          progress: 0,
          total: regionCount,
        },
        {
          key: 'vehicle-types',
          text: masterLine(vehicleTypeCount, 'kendaraan', 'kendaraan'),
          progress: 0,
          total: vehicleTypeCount,
        },
        {
          key: 'tariffs',
          text: masterLine(tariffCount, 'tarif', 'tarif'),
          progress: 0,
          total: tariffCount,
        },
        {
          key: 'trips',
          text: tripText,
          progress: 100,
          total: tripTotal,
        },
      ]

      // Tampilkan satu per satu supaya terlihat bertahap, bukan sekaligus.
      // Item trip sudah final (progress 100), sisanya dianimasikan.
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        setSyncState(prev => ({ ...prev, items: [...prev.items, item] }))
        if (item.progress >= 100) {
          await delay(100)
          continue
        }
        await animateProgress(0, 100, 520, value => {
          setSyncState(prev => ({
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
      const finalLine = resultLine(finalAcc.done, finalAcc.total, upload.failed === 0, upload.reachable === false)
      setSyncState(prev => ({
        ...prev,
        phase: 'done',
        finishedAt: formatClock(new Date()),
        summary: finalLine,
      }))
      setStatus(finalLine)
    } catch {
      setSyncState(prev => ({
        ...prev,
        phase: 'error',
        error: 'gagal, sambungan terputus, coba lagi',
      }))
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }

  return (
    <div className="flex flex-col px-4 pb-6 pt-3" style={{ gap: 16 }}>
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <EndpointPicker showExtraActions={false} showManualInput={false} />
      </div>
      <div className="space-y-2">
        <button
          type="button"
          data-testid="refresh-button"
          onClick={() => void handleReloadSession()}
          disabled={busy || syncing}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
        >
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          {busy ? 'Memproses…' : 'Refresh'}
        </button>
        <button
          type="button"
          data-testid="sync-button"
          onClick={() => void handleSyncFromAdmin()}
          disabled={busy || syncing}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0F172A] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
        >
          {syncing ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <CloudDownload size={16} />
          )}
          {syncing ? 'sinkron...' : 'Sinkronisasi'}
        </button>
        {status && (
          <p className={`mt-2 text-[12px] ${failed ? 'text-red-600' : 'text-emerald-700'}`}>
            {status}
          </p>
        )}
        {syncState.phase !== 'idle' && <SyncResultCard state={syncState} />}
      </div>
    </div>
  )
}
