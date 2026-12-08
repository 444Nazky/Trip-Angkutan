import { useMemo } from 'react'
import { CalendarDays, ChevronLeft, Layers, Truck } from 'lucide-react'
import { GOLONGAN_ORDER } from '../../services/recap'
import { useApp, type Trip } from '../store'
import type { MobileScreen } from '../types'




interface RecapScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
}




interface VehicleTypeRow {
  type: string
  loaded: number
  empty: number
  total: number
}

interface GolonganGroup {
  golongan: string
  rows: VehicleTypeRow[]
  loaded: number
  empty: number
  total: number
}

interface DateRecap {
  date: string
  sortTs: number
  trips: Trip[]
  loadedTrips: number
  emptyTrips: number
  units: number
  withoutVehicleDetail: number
  golongan: GolonganGroup[]
}




function tripTimestamp(trip: Trip): number {
  const raw = trip.completedAt ?? trip.startedAt
  const ts = raw ? Date.parse(raw) : NaN
  return Number.isFinite(ts) ? ts : 0
}

function golonganRank(golongan: string): number {
  const index = GOLONGAN_ORDER.indexOf(golongan)
  return index < 0 ? GOLONGAN_ORDER.length : index
}




export default function RecapScreen({ go, onBack }: RecapScreenProps) {
  const { trips, officer } = useApp()

  // Rekap memakai data lokal yang sudah tercatat untuk petugas yang sedang
  // aktif. Trip yang dibatalkan tidak dihitung, sama seperti Beranda.
  const dates = useMemo<DateRecap[]>(() => {
    const mine = trips.filter(t =>
      (t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name)
      && !t.canceled,
    )

    const byDate = new Map<string, Trip[]>()
    for (const trip of mine) {
      const key = (trip.date ?? '').trim() || 'Tanpa tanggal'
      const list = byDate.get(key)
      if (list) list.push(trip)
      else byDate.set(key, [trip])
    }

    return [...byDate.entries()]
      .map(([date, rawTrips]) => {
        const sortedTrips = [...rawTrips].sort((a, b) => {
          const byTime = tripTimestamp(b) - tripTimestamp(a)
          if (byTime !== 0) return byTime
          return b.time.localeCompare(a.time)
        })

        const golonganMap = new Map<string, Map<string, VehicleTypeRow>>()
        let units = 0
        let withoutVehicleDetail = 0

        for (const trip of sortedTrips) {
          const vehicles = trip.vehicles ?? []
          if (vehicles.length === 0) withoutVehicleDetail++
          units += vehicles.length

          for (const vehicle of vehicles) {
            const golongan = (vehicle.category ?? '').trim()
              || (vehicle.golongan ?? '').trim()
              || 'Lainnya'
            const type = (vehicle.type ?? '').trim() || 'Lainnya'
            const rows = golonganMap.get(golongan) ?? new Map<string, VehicleTypeRow>()
            golonganMap.set(golongan, rows)
            const row = rows.get(type) ?? { type, loaded: 0, empty: 0, total: 0 }
            rows.set(type, row)
            // Muatan per unit: `load` kendaraan adalah sumber utama; untuk data
            // lama yang belum mengisinya, ikuti status muatan trip.
            const loaded = vehicle.load
              ? vehicle.load === 'loaded'
              : trip.load === 'Ada Muatan'
            if (loaded) row.loaded++
            else row.empty++
            row.total++
          }
        }

        const golongan: GolonganGroup[] = [...golonganMap.entries()]
          .map(([name, rows]) => {
            const rowList = [...rows.values()].sort((a, b) => a.type.localeCompare(b.type))
            return {
              golongan: name,
              rows: rowList,
              loaded: rowList.reduce((n, r) => n + r.loaded, 0),
              empty: rowList.reduce((n, r) => n + r.empty, 0),
              total: rowList.reduce((n, r) => n + r.total, 0),
            }
          })
          .sort((a, b) => golonganRank(a.golongan) - golonganRank(b.golongan)
            || a.golongan.localeCompare(b.golongan))

        const loadedTrips = sortedTrips.filter(t => t.load === 'Ada Muatan').length
        return {
          date,
          sortTs: sortedTrips.reduce((max, t) => Math.max(max, tripTimestamp(t)), 0),
          trips: sortedTrips,
          loadedTrips,
          emptyTrips: sortedTrips.length - loadedTrips,
          units,
          withoutVehicleDetail,
          golongan,
        }
      })
      .sort((a, b) => b.sortTs - a.sortTs || b.date.localeCompare(a.date))
  }, [trips, officer.id, officer.name])

  const handleBack = () => (onBack ? onBack() : go('home'))

  return (
    <div className="px-4 pt-2 pb-4">
      <div className="mb-4 flex items-center gap-3">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Kembali"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition-colors hover:bg-slate-50 active:scale-95"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-slate-400">Trip</p>
          <h2 className="truncate text-[20px] font-black leading-tight text-slate-900">Rekap Trip</h2>
        </div>
      </div>

      {dates.length === 0 ? (
        <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100">
            <Truck size={22} className="text-slate-400" />
          </div>
          <p className="text-[13px] font-semibold text-slate-600">Belum ada trip tercatat</p>
          <p className="mt-1 text-[11px] text-slate-400">Rekap akan muncul setelah trip pertama dicatat.</p>
        </div>
      ) : (
        <div className="space-y-5">
          <section>
            <div className="mb-3 flex items-center gap-2">
              <CalendarDays size={15} className="text-blue-600" />
              <h3 className="text-[15px] font-bold text-slate-800">Per Tanggal per Trip</h3>
            </div>
            <div className="space-y-3">
              {dates.map(day => (
                <div key={day.date} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="text-[13px] font-bold text-slate-900">{day.date}</p>
                    <span className="text-[10px] font-semibold text-slate-400">{day.trips.length} trip</span>
                  </div>

                  <div className="mb-3 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded-full bg-blue-50 px-2 py-1 text-blue-600">
                      {day.loadedTrips} Ada Muatan
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-500">
                      {day.emptyTrips} Tanpa Muatan
                    </span>
                    <span className="rounded-full bg-slate-50 px-2 py-1 text-slate-500 ring-1 ring-slate-100">
                      {day.units} unit
                    </span>
                  </div>

                  <div className="space-y-2">
                    {day.trips.map(trip => {
                      const vehicleCount = trip.vehicles?.length ?? 0
                      const loaded = trip.load === 'Ada Muatan'
                      return (
                        <div key={trip.id} className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-100">
                          <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 flex-1 truncate text-[12px] font-bold text-slate-800">
                              {trip.route}
                            </p>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold ${
                              loaded ? 'bg-blue-100 text-blue-600' : 'bg-slate-200 text-slate-500'
                            }`}>
                              {loaded ? 'Ada Muatan' : 'Tanpa Muatan'}
                            </span>
                          </div>
                          <p className="mt-1 text-[10px] text-slate-500">
                            {trip.time} · {trip.officer}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            {vehicleCount > 0 ? `${vehicleCount} unit` : 'Tanpa rincian kendaraan'}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-3 flex items-center gap-2">
              <Layers size={15} className="text-blue-600" />
              <h3 className="text-[15px] font-bold text-slate-800">Per Tanggal per Golongan - per Jenis Kendaraan</h3>
            </div>
            <div className="space-y-3">
              {dates.map(day => (
                <div key={day.date} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="text-[13px] font-bold text-slate-900">{day.date}</p>
                    <span className="text-[10px] font-semibold text-slate-400">{day.units} unit</span>
                  </div>

                  {day.golongan.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[11px] text-slate-500 ring-1 ring-slate-100">
                      Tidak ada rincian kendaraan.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {day.golongan.map(group => (
                        <div key={group.golongan} className="overflow-hidden rounded-xl ring-1 ring-slate-100">
                          <div className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2">
                            <span className="text-[11px] font-bold text-slate-700">{group.golongan}</span>
                            <span className="text-[10px] font-semibold text-slate-500">
                              {group.loaded} ada · {group.empty} tanpa · {group.total} unit
                            </span>
                          </div>
                          <div className="px-3 pb-1.5">
                            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-slate-400">
                              <span>Jenis</span>
                              <span className="w-9 text-right">Ada</span>
                              <span className="w-10 text-right">Tanpa</span>
                              <span className="w-8 text-right">Total</span>
                            </div>
                            {group.rows.map(row => (
                              <div
                                key={row.type}
                                className="grid grid-cols-[1fr_auto_auto_auto] gap-2 border-t border-slate-100 py-1.5 text-[11px]"
                              >
                                <span className="truncate font-medium text-slate-700">{row.type}</span>
                                <span className="w-9 text-right font-semibold tabular-nums text-blue-600">{row.loaded}</span>
                                <span className="w-10 text-right tabular-nums text-slate-500">{row.empty}</span>
                                <span className="w-8 text-right font-bold tabular-nums text-slate-800">{row.total}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {day.withoutVehicleDetail > 0 && (
                    <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[10px] text-slate-500">
                      {day.withoutVehicleDetail} trip tanpa rincian kendaraan, tidak dirinci per jenis.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
