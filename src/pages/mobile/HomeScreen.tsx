import { Truck, ChevronRight, ArrowRight, RefreshCw, Lock, CloudOff, AlertTriangle, Loader2, Send } from 'lucide-react'
import { useApp } from '../store'
import { classifyTripSync, getPendingCount, onSyncQueueChange, syncNow, syncTripNow, type SyncItem } from '../../services/sync'
import { prefetchAllCriticalData } from '../../services/prefetch'
import { markSyncedToday } from '../../services/syncPolicy'
import {
  draftRemainingMs,
  draftResumeTarget,
  hasDraftContent,
} from '../../services/tripDraft'
import DraftLockToast from '../../components/DraftLockToast'
import { useState, useEffect, useCallback } from 'react'
import type { MobileScreen } from '../types'




interface HomeScreenProps {
  go: (s: MobileScreen) => void
  onStartTrip: () => void
}




type SyncState = { synced: number; failed: number; busy?: boolean; reachable?: boolean } | null




export default function HomeScreen({ go, onStartTrip }: HomeScreenProps) {
  const { officer, trips, draft, draftInfo, draftLocked, draftCounted, resetDraft, setDetailTripId } = useApp()
  const [pendingCount, setPendingCount] = useState(getPendingCount)
  const [queue, setQueue] = useState<SyncItem[]>([])
  const [syncState, setSyncState] = useState<SyncState>(null)
  const [busy, setBusy] = useState(false)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [lockToastOpen, setLockToastOpen] = useState(false)

  useEffect(() => {
    const h = () => setPendingCount(getPendingCount())
    window.addEventListener('focus', h)
    const unsub = onSyncQueueChange((n, q) => { setPendingCount(n); setQueue(q) })
    setPendingCount(getPendingCount())
    return () => { window.removeEventListener('focus', h); unsub() }
  }, [])

  const handleSync = async () => {
    if (busy) return
    setBusy(true)
    setSyncState(null)
    try {
      let r = await syncNow()
      // Agresif: kalau online tapi masih ada yg gagal (token basi/foto gagal
      // di pasangan request pertama), coba sekali lagi sebelum menyerah.
      if (r.reachable && r.failed > 0) {
        r = await syncNow()
      }
      setSyncState(r)
      setPendingCount(getPendingCount())
      // Prefetch data kritis setelah sinkronisasi (manual, bukan otomatis).
      void prefetchAllCriticalData({ force: true }).catch(() => undefined)
      if (r.reachable !== false && r.failed === 0) {
        markSyncedToday()
      }
      if (r.failed === 0) {
        setTimeout(() => { setSyncState(null); setPendingCount(getPendingCount()) }, 3500)
      }
    } catch (err) {
      // Jangan telan penyebabnya: tanpa log, error non-jaringan (bug) tampil
      // identik dengan "offline" di UI.
      console.warn('[sync] gagal menyinkronkan:', err)
      setSyncState({ synced: 0, failed: getPendingCount(), reachable: false })
    } finally {
      setBusy(false)
      setPendingCount(getPendingCount())
    }
  }


  const sendTrip = async (trip: (typeof trips)[number]) => {
    if (busy || sendingId) return
    setSendingId(String(trip.id))
    setSyncState(null)
    try {
      const result = await syncTripNow(trip)
      if (result.ok) {
        setSyncState({ synced: 1, failed: 0, reachable: true })
        setTimeout(() => setSyncState(null), 3500)
      } else {
        setSyncState({ synced: 0, failed: Math.max(1, getPendingCount()), reachable: true })
      }
    } catch {
      setSyncState({ synced: 0, failed: Math.max(1, getPendingCount()), reachable: false })
    } finally {
      setSendingId(null)
      setPendingCount(getPendingCount())
    }
  }

  const myTrips = trips.filter(t =>
    t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name,
  )
  const recordedTrips = myTrips.filter(t => !t.canceled)
  // Status kirim per trip (antrean = sumber kebenaran, bukan `trip.synced`).
  const stateOf = (id: string, synced: boolean | undefined) =>
    classifyTripSync(id, synced, queue).state
  const unsyncedTrips = recordedTrips.filter(t => stateOf(t.id, t.synced) !== 'synced')
  const queuedCount = unsyncedTrips.length
  const failedCount = unsyncedTrips.filter(t => stateOf(t.id, t.synced) === 'failed').length
  const syncLabel = (() => {
    if (busy) return 'Menyinkronkan…'
    if (syncState && syncState.reachable === false) return 'Offline — server belum terjangkau'
    if (failedCount > 0) return `${failedCount} trip GAGAL tersinkron — ketuk untuk ulangi`
    if (syncState && syncState.failed === 0) return `${syncState.synced} trip tersinkron`
    if (syncState && syncState.failed > 0) return `${syncState.failed} belum tersinkron — ketuk untuk ulangi`
    if (pendingCount > 0) return `${pendingCount} trip menunggu sinkronisasi`
    return 'Semua data sudah tersinkron'
  })()

  const syncTone = (() => {
    if (syncState && syncState.reachable === false) return 'amber'
    if (failedCount > 0) return 'red'
    if (syncState && syncState.failed === 0) return 'green'
    if (syncState && syncState.failed > 0) return 'red'
    if (busy || pendingCount > 0) return 'amber'
    return 'slate'
  })()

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

      {(busy || pendingCount > 0 || !!syncState) && (
        <button
          onClick={() => { void handleSync() }}
          disabled={busy}
          className={`w-full border rounded-2xl p-4 flex items-center gap-3 transition-colors ${
            syncTone === 'green'
              ? 'bg-green-50 border-green-200 hover:bg-green-100'
              : syncTone === 'red'
                ? 'bg-red-50 border-red-200 hover:bg-red-100'
                : syncTone === 'slate'
                  ? 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  : 'bg-amber-50 border-amber-200 hover:bg-amber-100'
          } disabled:cursor-default`}
        >
          <RefreshCw
            size={18}
            className={`${busy || pendingCount > 0 ? 'animate-spin ' : ''}${
              syncTone === 'green' ? 'text-emerald-500'
                : syncTone === 'red' ? 'text-red-500'
                : syncTone === 'slate' ? 'text-slate-400'
                : 'text-amber-500'
            }`}
          />
          <span className={`text-[13px] font-semibold flex-1 text-left ${
            syncTone === 'green' ? 'text-green-700'
              : syncTone === 'red' ? 'text-red-600'
              : syncTone === 'slate' ? 'text-slate-500'
              : 'text-amber-700'
          }`}>
            {syncLabel}
          </span>
          <span className={`text-[11px] font-black px-2.5 py-1 rounded-full bg-white/80 border ${
            syncTone === 'slate'
              ? 'text-slate-500 border-slate-200'
              : syncTone === 'green'
                ? 'text-green-700 border-green-200'
                : syncTone === 'red'
                  ? 'text-red-600 border-red-200'
                  : 'text-amber-700 border-amber-200'
          }`}>
            {busy ? 'Menyinkronkan…' : 'Sinkron'}
          </span>
        </button>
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
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${failed ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                      {failed ? 'GAGAL' : status === 'pending' ? 'MENUNGGU' : 'BELUM ANTRE'}
                    </span>
                    <button
                      onClick={() => { void sendTrip(t) }}
                      disabled={busy || !!sendingId}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[10px] font-bold text-white disabled:opacity-40"
                      title="Sinkronkan trip ini ke server"
                    >
                      {sendingId === String(t.id)
                        ? <Loader2 size={11} className="animate-spin" />
                        : <Send size={11} />}
                      {sendingId === String(t.id) ? 'Sinkron…' : 'Sinkron'}
                    </button>
                  </div>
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
