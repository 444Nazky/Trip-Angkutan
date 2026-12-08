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

type SyncPhase = 'idle' | 'running' | 'done' | 'up-to-date' | 'error'

interface SyncItem {
  key: string
  text: string
  progress: number
}

interface SyncState {
  phase: SyncPhase
  checkProgress: number
  items: SyncItem[]
  finishedAt: string | null
  error: string | null
}

const IDLE_SYNC: SyncState = {
  phase: 'idle',
  checkProgress: 0,
  items: [],
  finishedAt: null,
  error: null,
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

function Percent({ value }: { value: number }) {
  return (
    <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-500">
      {Math.round(Math.max(0, Math.min(100, value)))}%
    </span>
  )
}

function SyncResultCard({ state }: { state: SyncState }) {
  const isDone = state.phase === 'done' || state.phase === 'up-to-date'
  const itemAvg =
    state.items.length > 0
      ? state.items.reduce((sum, item) => sum + item.progress, 0) / state.items.length
      : 0
  const overall = state.items.length > 0
    ? state.checkProgress * 0.25 + itemAvg * 0.75
    : state.checkProgress

  const title =
    state.phase === 'error'
      ? 'Sinkronisasi Gagal'
      : isDone
        ? 'Sinkronisasi Selesai'
        : 'Menyinkronkan Data...'

  const badge =
    state.phase === 'error'
      ? 'Gagal'
      : isDone
        ? state.finishedAt ?? ''
        : `${Math.round(Math.max(0, Math.min(100, overall)))}%`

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
            {state.error ?? 'Sinkronisasi gagal. Periksa koneksi lalu coba lagi.'}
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
          <p className="mt-3 text-sm font-bold text-slate-900">Data Sudah Terbaru</p>
          <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-slate-500">
            Belum ada perubahan baru. Seluruh data rute, dermaga, dan konfigurasi sudah sinkron
            dengan Admin Dashboard.
          </p>
          <p className="mt-2 text-[11px] text-slate-400">Terakhir dicek {state.finishedAt}</p>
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
                  Memeriksa pembaruan data dari server...
                </p>
                <Percent value={state.checkProgress} />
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
                  <Percent value={item.progress} />
                </div>
                <ProgressBar value={item.progress} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function EndpointScreen() {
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
        setStatus('Sesi tidak valid dan tidak dapat diperbarui otomatis. Silakan login ulang dengan PIN.')
        return
      }
      const res = await prefetchAllCriticalData({ force: true })
      const routeCount = res.routes?.length ?? 0
      const pointCount = res.geofencePoints?.length ?? 0
      if (res.success) {
        setFailed(false)
        setStatus(`Sesi diperbarui — ${routeCount} rute, ${pointCount} titik`)
      } else {
        setFailed(true)
        const detail = res.errors.length > 0 ? res.errors[0] : 'Coba lagi atau login ulang.'
        setStatus(`Sesi aktif, tetapi sinkron data gagal: ${detail}`)
      }
    } catch {
      setFailed(true)
      setStatus('Gagal memuat ulang sesi. Coba login ulang.')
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
    })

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
          error: res.errors[0] ?? 'Periksa koneksi lalu coba lagi.',
        }))
        return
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

      let changed = true
      try { changed = before !== masterDataFingerprint() } catch { changed = true }

      if (!changed) {
        await delay(350)
        setSyncState(prev => ({
          ...prev,
          phase: 'up-to-date',
          finishedAt: formatClock(new Date()),
        }))
        return
      }

      const items: SyncItem[] = [
        {
          key: 'routes',
          text: `${routeCount} rute & koordinat berhasil disinkronisasi`,
          progress: 0,
        },
        {
          key: 'dermaga',
          text: `${dockCount} data dermaga baru/diperbarui berhasil disinkronisasi`,
          progress: 0,
        },
        {
          key: 'officers',
          text: `${officerCount} data petugas berhasil disinkronisasi`,
          progress: 0,
        },
        {
          key: 'geofence',
          text: `${geofenceCount} titik geofence & jadwal berhasil disinkronisasi`,
          progress: 0,
        },
        {
          key: 'plates',
          text: `${plateCount} nomor polisi & ${regionCount} wilayah berhasil disinkronisasi`,
          progress: 0,
        },
        {
          key: 'vehicle-types',
          text: `${vehicleTypeCount} jenis kendaraan & ${tariffCount} tarif berhasil disinkronisasi`,
          progress: 0,
        },
      ]

      // Tampilkan satu per satu supaya terlihat bertahap, bukan sekaligus.
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        setSyncState(prev => ({ ...prev, items: [...prev.items, item] }))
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

      setSyncState(prev => ({
        ...prev,
        phase: 'done',
        finishedAt: formatClock(new Date()),
      }))
    } catch {
      setSyncState(prev => ({
        ...prev,
        phase: 'error',
        error: 'Sinkronisasi gagal. Periksa koneksi lalu coba lagi.',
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
          {syncing ? 'Menyinkronkan...' : 'Sinkronisasi'}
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
