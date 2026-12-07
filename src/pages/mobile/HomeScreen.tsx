import { Truck, ChevronRight, ArrowRight, Lock, CloudOff, AlertTriangle } from 'lucide-react'
import { useApp } from '../store'
import { classifyTripSync, onSyncQueueChange, type SyncItem } from '../../services/sync'
import {
  draftRemainingMs,
  draftResumeTarget,
  hasDraftContent,
} from '../../services/tripDraft'
import DraftLockToast from '../../components/DraftLockToast'
import { routeSequenceFor } from '../../services/routeSequence'
import { getStoredDermaga, getStoredRoutes, type UiRoute } from '../../services/auth'
import {
  getActiveGeofenceSnapshot,
  getLastKnownPosition,
  normalizeRouteCode,
  GEOFENCE_UPDATED_EVENT,
  GPS_FIX_EVENT,
  type GeofencePoint,
} from '../../services/geofence'
import { useState, useEffect, useCallback } from 'react'
import type { MobileScreen } from '../types'




interface HomeScreenProps {
  go: (s: MobileScreen) => void
  onStartTrip: () => void
}





export default function HomeScreen({ go, onStartTrip }: HomeScreenProps) {
  const { officer, trips, draft, draftInfo, draftLocked, draftCounted, resetDraft, setDetailTripId } = useApp()
  const [queue, setQueue] = useState<SyncItem[]>([])
  const [lockToastOpen, setLockToastOpen] = useState(false)

  useEffect(() => onSyncQueueChange((_n, q) => setQueue(q)), [])

  const myTrips = trips.filter(t =>
    t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name,
  )
  const recordedTrips = myTrips.filter(t => !t.canceled)
  // Urutan rute hari ini: setelah trip pertama, petugas hanya bisa memilih
  // arah sebaliknya. Sebelum trip pertama, notifikasi belum muncul.
  const sequence = routeSequenceFor(recordedTrips, String(officer.id), officer.name)

  // Rute yang benar-benar diizinkan geofence di posisi petugas saat ini.
  // Ditampilkan di beranda supaya petugas langsung tahu rute apa yang bisa
  // dipakai begitu aplikasi dibuka — tanpa harus menebak atau menunggu.
  // Sumbernya data master + titik geofence yang sudah tersinkron; kalau GPS
  // belum ada fix, kartu ini tidak ditampilkan (tidak ada data karangan).
  const [areaRoutes, setAreaRoutes] = useState<UiRoute[] | null>(null)
  const [areaPoint, setAreaPoint] = useState<GeofencePoint | null>(null)
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const evaluate = async () => {
      const last = getLastKnownPosition()
      if (!last) {
        if (alive) { setAreaRoutes(null); setAreaPoint(null) }
        return
      }
      const dockId = getStoredDermaga()?.id ?? null
      const snap = await getActiveGeofenceSnapshot(
        { latitude: last.lat, longitude: last.lng },
        dockId,
        'start',
      )
      if (!alive) return
      if (!snap.valid) {
        setAreaRoutes([])
        setAreaPoint(null)
        return
      }
      const allowed = snap.unrestrictedRoutes === true
        ? null
        : (snap.allowedRoutes ?? [])
      const routes = getStoredRoutes().filter(route =>
        !dockId || !route.dermagaId || route.dermagaId === dockId,
      )
      const inArea = allowed === null
        ? routes
        : routes.filter(route =>
            allowed.some(code => normalizeRouteCode(code) === normalizeRouteCode(route.code)),
          )
      setAreaPoint(snap.activePoint)
      setAreaRoutes(inArea)
    }

    const onFix = () => {
      if (timer) return
      timer = setTimeout(() => { timer = null; void evaluate() }, 1_500)
    }

    void evaluate()
    window.addEventListener('focus', evaluate)
    window.addEventListener(GEOFENCE_UPDATED_EVENT, evaluate)
    window.addEventListener(GPS_FIX_EVENT, onFix)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      window.removeEventListener('focus', evaluate)
      window.removeEventListener(GEOFENCE_UPDATED_EVENT, evaluate)
      window.removeEventListener(GPS_FIX_EVENT, onFix)
    }
  }, [officer.id])

  // Status kirim per trip (antrean = sumber kebenaran, bukan `trip.synced`).
  const stateOf = (id: string, synced: boolean | undefined) =>
    classifyTripSync(id, synced, queue).state
  const unsyncedTrips = recordedTrips.filter(t => stateOf(t.id, t.synced) !== 'synced')
  const queuedCount = unsyncedTrips.length
  const failedCount = unsyncedTrips.filter(t => stateOf(t.id, t.synced) === 'failed').length
  const hasDockAccess = (officer.dermagaAccess?.length ?? 0) > 0
  // Draft yang dipulihkan setelah aplikasi ditutup tidak boleh dihapus oleh
  // tombol mulai — petugas harus bisa melanjutkan isian yang sudah ada.
  //
  // ATURAN DRAFT: draft baru "berhitung" kalau petugas sudah menginput
  // minimal 1 kendaraan (untuk trip kosong: minimal foto bukti). Isian
  // sebagian (baru pilih status muatan / rute) BELUM dianggap draft: tidak
  // mengunci tombol Mulai Trip dan tidak mulai menghitung batas 15 menit.
  const hasPartialDraft = hasDraftContent(draft)

  // Lanjutkan isian draft yang sudah ada, dari layar terakhir yang sempat
  // dikerjakan. Draft yang sudah lewat batas umur langsung ke Ringkasan
  // (isiannya dibekukan: hanya kirim atau batalkan).
  const handleContinueDraft = useCallback(() => {
    if (draftLocked) { go('trip-summary'); return }
    const target = draftResumeTarget(draft)
    // Pilih rute butuh dermalaga aktif -> pakai alur mulai trip biasa.
    if (target === 'route-select') { onStartTrip(); return }
    go(target)
  }, [draft, draftLocked, go, onStartTrip])

  // Mulai / lanjutkan trip.
  //
  // - Draft TERHITUNG (sudah ada kendaraan): tombol "Mulai Trip" terkunci.
  //   Petugas diberi tahu lewat notifikasi: lanjutkan atau batalkan draft
  //   dengan alasan di halaman Riwayat.
  // - Isian sebagian: BELUM draft, jadi tombol tidak terkunci. Isian yang
  //   sudah ada tetap dipertahankan (dipakai lagi), bukan dihapus.
  // - Benar-benar kosong: draft dibersihkan lalu trip baru dimulai.
  const handleStart = useCallback(() => {
    if (draftCounted) { setLockToastOpen(true); return }
    if (!hasPartialDraft) resetDraft()
    onStartTrip()
  }, [draftCounted, hasPartialDraft, onStartTrip, resetDraft])

  const units = new Set(
    recordedTrips
      .flatMap(t => (t.vehicles && t.vehicles.length ? t.vehicles.map(v => v.plate) : [t.vehicle]))
      .filter(p => p && p !== '-'),
  )
  return (
    <div className="flex flex-col px-4 pt-2 pb-4" style={{ gap: 16 }}>
      {/* Trip CTA */}
      <div className="bg-gradient-to-br from-blue-600 to-blue-700 rounded-[28px] p-5 relative overflow-hidden">
        <div className="absolute right-4 top-4 w-24 h-24 rounded-full bg-white/10" />
        <div className="absolute right-10 bottom-3 w-14 h-14 rounded-full bg-blue-800/40" />
        <div className="relative">
          <p className="text-blue-100 text-[13px] font-semibold mb-1">
            {draftCounted ? (draftLocked ? 'Draft terkunci' : 'Trip belum tersinkron') : 'Siap bertugas?'}
          </p>
          <h2 className="text-white font-black text-[22px] leading-tight mb-4">
            {draftCounted ? 'Lanjutkan Trip' : <>Mulai Trip<br />Baru Sekarang</>}
          </h2>
          {hasDockAccess ? (
            <div className="space-y-2">
              {draftCounted ? (
                <>
                  <button
                    onClick={handleContinueDraft}
                    className="bg-white text-blue-700 font-bold py-3.5 rounded-2xl text-[14px] hover:bg-blue-50 active:scale-95 transition-all w-full flex items-center justify-center gap-2 shadow-lg"
                  >
                    Lanjutkan Trip <ArrowRight size={16} />
                  </button>
                  {/* Mulai trip baru terkunci selama draft belum dikirim. */}
                  <button
                    onClick={() => setLockToastOpen(true)}
                    className="w-full rounded-2xl border border-white/35 bg-white/10 py-2.5 px-3 text-[12px] font-bold text-blue-100 flex items-center justify-center gap-1.5 hover:bg-white/20 active:scale-[0.99] transition-all"
                  >
                    <Lock size={13} /> Mulai Trip (terkunci)
                  </button>
                </>
              ) : (
                <button
                  onClick={handleStart}
                  className="bg-white text-blue-700 font-bold py-3.5 rounded-2xl text-[14px] hover:bg-blue-50 active:scale-95 transition-all w-full flex items-center justify-center gap-2 shadow-lg"
                >
                  Mulai Trip <ArrowRight size={16} />
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white/15 border border-white/25 px-4 py-3.5 text-center">
              <p className="text-white font-black text-[13px]">Hubungi Admin</p>
              <p className="text-blue-100 text-[11px] leading-snug mt-1">
                Akun belum punya akses dermaga.
              </p>
            </div>
          )}
        </div>
      </div>

      {sequence.hasTrip && sequence.nextCode && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 hover:bg-amber-100 transition-colors">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-amber-700">
            <ArrowRight size={13} /> Trip berikutnya
          </div>
          <p className="mt-1.5 text-[20px] font-black leading-tight text-slate-900">
            {sequence.nextFrom} <span className="text-slate-400">→</span> {sequence.nextTo}
          </p>
        </div>
      )}

      {/* Rute yang tersedia di geofence tempat petugas berada saat ini. */}
      {areaRoutes !== null && areaRoutes.length > 0 && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700">
            <Truck size={13} /> Rute di area Anda
          </div>
          {areaPoint && (
            <p className="mt-1 text-[11px] text-emerald-700">
              Titik: <span className="font-semibold">{areaPoint.name}</span>
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {areaRoutes.map(route => (
              <span
                key={route.code}
                className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800"
              >
                {route.from} <span className="text-emerald-400">→</span> {route.to}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2" style={{ gap: 16 }}>
        {[
          { label: 'Trip', val: String(recordedTrips.length), sub: 'Total Trip tercatat', color: 'blue' },
          { label: 'Kendaraan', val: String(units.size), sub: 'Total Unit Tercatat', color: 'slate' },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-2xl p-5 shadow-sm border border-slate-100">
            <p className={`text-[22px] font-black ${s.color === 'blue' ? 'text-blue-600' : 'text-slate-900'}`}>{s.val}</p>
            <p className="text-[12px] font-semibold text-slate-700 mt-1">{s.label}</p>
            <p className="text-[12px] text-slate-400 mt-0.5">{s.sub}</p>
            {s.label === 'Trip' && failedCount > 0 && (
              <p className="text-[10px] text-red-600 mt-0.5 font-semibold">{failedCount} gagal tersinkron</p>
            )}
            {s.label === 'Trip' && failedCount === 0 && queuedCount > 0 && (
              <p className="text-[10px] text-amber-600 mt-0.5 font-semibold">{queuedCount} belum tersinkron</p>
            )}
          </div>
        ))}
      </div>

      {/* Trip yang belum terkirim */}
      <div>
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-bold text-slate-800 text-[15px]">Trip belum tersinkron</h3>
          <button onClick={() => go('sync-trips')} className="text-blue-600 text-[12px] font-bold flex items-center gap-1">
            Lihat Semua <ChevronRight size={14} />
          </button>
        </div>
        {unsyncedTrips.length === 0 ? (
          <div className="rounded-2xl border border-slate-100 bg-white px-4 py-6 text-center shadow-sm">
            <CloudOff size={22} className="mx-auto text-emerald-500" />
            <p className="mt-2 text-[12px] font-semibold text-slate-600">Semua trip sudah tersinkron</p>
          </div>
        ) : (
          <div className="flex flex-col" style={{ gap: 12 }}>
            {unsyncedTrips.slice(0, 3).map(t => {
              const status = stateOf(t.id, t.synced)
              const failed = status === 'failed'
              return (
                <div
                  key={t.id}
                  className="w-full bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex items-center gap-2 hover:shadow-md transition-all"
                >
                  <button
                    onClick={() => { setDetailTripId(t.id); go('history-detail') }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left active:scale-[0.98] transition-all"
                  >
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${failed ? 'bg-red-50' : 'bg-amber-50'}`}>
                      {failed
                        ? <AlertTriangle size={20} className="text-red-500" />
                        : <Truck size={20} className="text-amber-500" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-bold text-slate-800">{t.route}</p>
                      <p className="text-[12px] text-slate-400 mt-0.5">{t.time} · {t.vehicle !== '-' ? t.vehicle : t.load}</p>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-slate-300" />
                  </button>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[9px] font-bold ${failed ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                    {failed ? 'GAGAL' : status === 'pending' ? 'MENUNGGU' : 'BELUM ANTRE'}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Panduan kalau tombol Mulai Trip terkunci karena masih ada draft */}
      <DraftLockToast
        visible={lockToastOpen}
        onClose={() => setLockToastOpen(false)}
        onGoHistory={() => { setLockToastOpen(false); go('history') }}
        onContinue={() => { setLockToastOpen(false); handleContinueDraft() }}
        remainingMs={draftRemainingMs(draftInfo)}
      />
    </div>
  )
}
