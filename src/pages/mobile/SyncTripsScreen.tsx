import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, CloudOff } from 'lucide-react'
import { useApp } from '../store'
import type { MobileScreen } from '../types'
import {
  classifyTripSync,
  onSyncQueueChange,
  type SyncItem,
} from '../../services/sync'

interface SyncTripsScreenProps {
  go: (s: MobileScreen) => void
  onBack: () => void
}

/**
 * Daftar trip yang belum terkirim.
 *
 * Sinkron otomatis sudah dihapus, jadi layar ini adalah tempat petugas melihat
 * antrean, membaca alasan gagal, dan mengirim ulang secara manual.
 */
export default function SyncTripsScreen({ go, onBack }: SyncTripsScreenProps) {
  const { trips, officer, setDetailTripId } = useApp()
  const [queue, setQueue] = useState<SyncItem[]>([])

  useEffect(() => onSyncQueueChange((_n, q) => setQueue(q)), [])

  const rows = useMemo(() => {
    const byId = new Map<string, { trip: (typeof trips)[number]; status: ReturnType<typeof classifyTripSync> }>()
    for (const t of trips) {
      if (t.canceled || t.synced === true) continue
      byId.set(String(t.id), { trip: t, status: classifyTripSync(t.id, t.synced, queue) })
    }
    // Trip yang masih di antrean tetapi sudah tidak ada di daftar lokal tetap
    // ditampilkan supaya tidak ada data yang "hilang" dari pandangan petugas.
    for (const item of queue) {
      const id = String(item.trip?.id ?? '')
      if (!id || byId.has(id)) continue
      byId.set(id, { trip: item.trip, status: classifyTripSync(id, item.trip?.synced, queue) })
    }
    return [...byId.values()].sort((a, b) => {
      const ta = Date.parse(a.trip.completedAt ?? '') || 0
      const tb = Date.parse(b.trip.completedAt ?? '') || 0
      return tb - ta
    })
  }, [trips, queue])

  const openDetail = (id: string) => {
    setDetailTripId(id)
    go('history-detail')
  }

  return (
    <div className="space-y-4 px-4 pb-4 pt-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            onClick={onBack}
            aria-label="Kembali"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 active:scale-95"
          >
            <ArrowLeft size={17} />
          </button>
          <div className="min-w-0">
            <h2 className="font-black text-slate-900 text-[20px] leading-tight">Trip Belum Tersinkron</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">{rows.length} trip menunggu sinkron.</p>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-500">
        <span>Pengiriman digabung ke tombol Sinkronisasi di halaman Server.</span>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-slate-100 bg-white px-6 py-10 text-center shadow-sm">
          <CheckCircle2 size={30} className="mx-auto text-emerald-500" />
          <p className="mt-3 text-[14px] font-bold text-slate-700">Semua trip sudah tersinkron</p>
          <p className="mt-1 text-[12px] text-slate-400">Tidak ada data yang menunggu.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(({ trip, status }) => (
            <div
              key={trip.id}
              className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <div className="flex items-start gap-3">
                <button
                  onClick={() => openDetail(trip.id)}
                  className="flex min-w-0 flex-1 items-start gap-3 text-left active:opacity-70"
                >
                  <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                    status.state === 'failed'
                      ? 'bg-red-50 text-red-500'
                      : status.state === 'pending'
                        ? 'bg-amber-50 text-amber-500'
                        : 'bg-slate-100 text-slate-400'
                  }`}>
                    {status.state === 'failed' ? <AlertTriangle size={20} /> : <CloudOff size={20} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <p className="truncate text-[14px] font-bold text-slate-900">
                        {trip.routeFrom && trip.routeTo ? `${trip.routeFrom} → ${trip.routeTo}` : trip.route || 'Trip'}
                      </p>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                        status.state === 'failed'
                          ? 'bg-red-50 text-red-600'
                          : status.state === 'pending'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-slate-100 text-slate-500'
                      }`}>
                        {status.state === 'failed' ? 'GAGAL' : status.state === 'pending' ? 'MENUNGGU' : 'BELUM ANTRE'}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-400">{trip.id}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span>{trip.date} · {trip.time}</span>
                      <span>{trip.officer || officer.name}</span>
                      <span>{trip.vehicles?.length ?? 0} unit</span>
                      <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${trip.load === 'Ada Muatan' ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-500'}`}>
                        {trip.load}
                      </span>
                    </div>
                    {status.state === 'failed' && status.error && (
                      <p className="mt-2 line-clamp-2 text-[10px] font-semibold text-red-600">{status.error}</p>
                    )}
                  </div>
                  <ChevronRight size={16} className="mt-3 shrink-0 text-slate-300" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
