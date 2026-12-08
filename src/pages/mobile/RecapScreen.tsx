import { useMemo, useState } from 'react'
import {
  Building2,
  Calendar,
  ChevronDown,
  ChevronLeft,
  Container,
  Globe2,
  Home,
  Info,
  MapPin,
  Package,
  Ship,
} from 'lucide-react'
import { GOLONGAN_ORDER } from '../../services/recap'
import { useApp, type Trip, type VehicleEntry } from '../store'
import type { MobileScreen } from '../types'




interface RecapScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
  /** Tampilkan isi rekap langsung di Beranda tanpa header layar penuh. */
  embedded?: boolean
}




type PeriodKey = 'today' | '7d' | '30d' | 'custom' | 'all'
type RecapTab = 'trip' | 'golongan'

interface PeriodOption {
  key: PeriodKey
  label: string
}

interface TripRecapRow {
  trip: Trip
  loaded: number
  empty: number
  total: number
}

interface TypeRecapRow {
  type: string
  loaded: number
  empty: number
  subtotal: number
}

interface GolonganRecap {
  name: string
  rows: TypeRecapRow[]
  loaded: number
  empty: number
  subtotal: number
}




const PERIODS: PeriodOption[] = [
  { key: 'today', label: 'Hari Ini' },
  { key: '7d', label: '7 Hari Terakhir' },
  { key: '30d', label: '30 Hari Terakhir' },
  { key: 'custom', label: 'Custom Tanggal' },
  { key: 'all', label: 'Semua Periode' },
]

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function startOfDay(date: Date): number {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function endOfDay(date: Date): number {
  const d = new Date(date)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

function tripTimestamp(trip: Trip): number {
  const raw = trip.completedAt ?? trip.startedAt
  const parsed = raw ? Date.parse(raw) : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

function periodRange(period: PeriodKey, now = new Date()): { start: number; end: number } {
  const end = endOfDay(now)
  if (period === 'all') return { start: 0, end }
  if (period === 'today') return { start: startOfDay(now), end }
  const days = period === '30d' ? 29 : 6
  const startDate = new Date(now)
  startDate.setDate(startDate.getDate() - days)
  return { start: startOfDay(startDate), end }
}

function dateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseDateInput(value: string, end = false): number | null {
  if (!value) return null
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return null
  return end ? endOfDay(date) : startOfDay(date)
}

function formatDateRange(start: number, end: number): string {
  if (!start && !end) return 'Semua Periode'
  const startDate = new Date(start || end)
  const endDate = new Date(end || start)
  const sameMonth = startDate.getMonth() === endDate.getMonth()
    && startDate.getFullYear() === endDate.getFullYear()
  if (sameMonth) {
    return `${String(startDate.getDate()).padStart(2, '0')} - ${String(endDate.getDate()).padStart(2, '0')} ${MONTHS[endDate.getMonth()]} ${endDate.getFullYear()}`
  }
  return `${String(startDate.getDate()).padStart(2, '0')} ${MONTHS[startDate.getMonth()]} - ${String(endDate.getDate()).padStart(2, '0')} ${MONTHS[endDate.getMonth()]} ${endDate.getFullYear()}`
}

function formatPeriodRange(period: PeriodKey, now = new Date()): string {
  if (period === 'all') return 'Semua Periode'
  if (period === 'custom') return 'Custom Tanggal'
  const { start, end } = periodRange(period, now)
  return formatDateRange(start, end)
}

function golonganOf(vehicle: VehicleEntry): string {
  const raw = String(vehicle.category ?? vehicle.golongan ?? '').trim()
  if (/^internal/i.test(raw)) return 'Internal'
  if (/^lokal/i.test(raw)) return 'Lokal'
  if (/^eksternal/i.test(raw)) return 'Eksternal'
  return raw || 'Lainnya'
}

function isLoaded(vehicle: VehicleEntry, trip: Trip): boolean {
  return vehicle.load ? vehicle.load === 'loaded' : trip.load === 'Ada Muatan'
}

function golonganRank(name: string): number {
  const index = GOLONGAN_ORDER.indexOf(name)
  return index < 0 ? GOLONGAN_ORDER.length : index
}

function GolonganIcon({ name }: { name: string }) {
  const className = 'h-4 w-4 shrink-0'
  if (name === 'Internal') return <Building2 className={className} />
  if (name === 'Lokal') return <MapPin className={className} />
  if (name === 'Eksternal') return <Globe2 className={className} />
  return <Container className={className} />
}




export default function RecapScreen({ go, onBack, embedded = false }: RecapScreenProps) {
  const { trips, officer } = useApp()
  const initialEnd = new Date()
  const initialStart = new Date()
  initialStart.setDate(initialStart.getDate() - 6)
  const [period, setPeriod] = useState<PeriodKey>('7d')
  const [tab, setTab] = useState<RecapTab>('trip')
  const [customStart, setCustomStart] = useState(() => dateInputValue(initialStart))
  const [customEnd, setCustomEnd] = useState(() => dateInputValue(initialEnd))

  const range = useMemo(() => {
    if (period !== 'custom') return periodRange(period)
    const start = parseDateInput(customStart)
    const end = parseDateInput(customEnd, true)
    if (start == null || end == null) return { start: 0, end: Date.now() }
    return start <= end ? { start, end } : { start: end, end: start }
  }, [period, customStart, customEnd])

  const recap = useMemo(() => {
    const mine = trips
      .filter(t => (t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name))
      .filter(t => !t.canceled)
      .filter(t => {
        if (period === 'all') return true
        const ts = tripTimestamp(t)
        return ts >= range.start && ts <= range.end
      })
      .sort((a, b) => tripTimestamp(a) - tripTimestamp(b))

    const tripRows: TripRecapRow[] = mine.map(trip => {
      const vehicles = trip.vehicles ?? []
      let loaded = 0
      let empty = 0
      for (const vehicle of vehicles) {
        if (isLoaded(vehicle, trip)) loaded++
        else empty++
      }
      return { trip, loaded, empty, total: vehicles.length }
    })

    const groups = new Map<string, Map<string, TypeRecapRow>>()
    for (const trip of mine) {
      for (const vehicle of trip.vehicles ?? []) {
        const golongan = golonganOf(vehicle)
        const type = (vehicle.type ?? '').trim() || 'Lainnya'
        const rows = groups.get(golongan) ?? new Map<string, TypeRecapRow>()
        groups.set(golongan, rows)
        const row = rows.get(type) ?? { type, loaded: 0, empty: 0, subtotal: 0 }
        rows.set(type, row)
        if (isLoaded(vehicle, trip)) row.loaded++
        else row.empty++
        row.subtotal++
      }
    }

    const groupOrder = [...new Set([...GOLONGAN_ORDER, ...groups.keys()])]
      .sort((a, b) => golonganRank(a) - golonganRank(b) || a.localeCompare(b))

    const golongan: GolonganRecap[] = groupOrder.map(name => {
      const rows = [...(groups.get(name)?.values() ?? [])]
        .sort((a, b) => a.type.localeCompare(b.type))
      return {
        name,
        rows,
        loaded: rows.reduce((n, row) => n + row.loaded, 0),
        empty: rows.reduce((n, row) => n + row.empty, 0),
        subtotal: rows.reduce((n, row) => n + row.subtotal, 0),
      }
    })

    return {
      tripRows,
      golongan,
      totalTrip: mine.length,
      pontonKosong: mine.filter(t => t.load === 'Kosong').length,
      totalLoaded: tripRows.reduce((n, row) => n + row.loaded, 0),
      totalEmpty: tripRows.reduce((n, row) => n + row.empty, 0),
      totalUnits: tripRows.reduce((n, row) => n + row.total, 0),
    }
  }, [trips, officer.id, officer.name, period, range])

  const handleBack = () => (onBack ? onBack() : go('home'))
  const periodLabel = period === 'custom'
    ? formatDateRange(range.start, range.end)
    : formatPeriodRange(period)

  const content = (
    <>
        <div className="relative rounded-2xl border border-[#D6E2EC] bg-white px-4 py-3 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EAF2F8] text-[#0B4F7A]">
              <Calendar size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Periode</p>
              <p className="text-[13px] font-bold text-slate-800">{periodLabel}</p>
            </div>
            <ChevronDown size={17} className="shrink-0 text-slate-500" />
          </div>
          <select
            aria-label="Pilih periode rekap"
            value={period}
            onChange={event => setPeriod(event.target.value as PeriodKey)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          >
            {PERIODS.map(option => (
              <option key={option.key} value={option.key}>{option.label}</option>
            ))}
          </select>
        </div>

        {period === 'custom' && (
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-2xl border border-[#D6E2EC] bg-white p-3 shadow-sm">
            <label className="block">
              <span className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-slate-400">Mulai</span>
              <input
                type="date"
                value={customStart}
                onChange={event => setCustomStart(event.target.value)}
                className="w-full rounded-lg border border-[#D6E2EC] bg-[#F7FAFC] px-2 py-1.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#0B4F7A]"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-slate-400">Selesai</span>
              <input
                type="date"
                value={customEnd}
                onChange={event => setCustomEnd(event.target.value)}
                className="w-full rounded-lg border border-[#D6E2EC] bg-[#F7FAFC] px-2 py-1.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#0B4F7A]"
              />
            </label>
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 rounded-full bg-[#DCE8F2] p-1">
          {([['trip', 'Per Trip'], ['golongan', 'Per Golongan']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={`rounded-full py-2 text-[12px] font-bold transition-colors ${
                tab === key ? 'bg-[#0B4F7A] text-white shadow-sm' : 'text-[#0B4F7A]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'trip' ? (
          <div className="mt-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-[#D6EAF8] px-2 py-3 text-center">
                <Ship size={22} className="mx-auto text-[#2E86C1]" />
                <p className="mt-1 text-[10px] font-bold leading-tight text-[#1F618D]">Ponton<br />Kosong</p>
                <p className="mt-0.5 text-[24px] font-black leading-none text-[#1F618D]">{recap.pontonKosong}</p>
              </div>
              <div className="rounded-2xl bg-[#D5F5E3] px-2 py-3 text-center">
                <Container size={22} className="mx-auto text-[#239B56]" />
                <p className="mt-1 text-[10px] font-bold leading-tight text-[#1E8449]">Ada<br />Muatan</p>
                <p className="mt-0.5 text-[24px] font-black leading-none text-[#1E8449]">{recap.totalLoaded}</p>
              </div>
              <div className="rounded-2xl bg-[#FDEBD0] px-2 py-3 text-center">
                <Package size={22} className="mx-auto text-[#D35400]" />
                <p className="mt-1 text-[10px] font-bold leading-tight text-[#A04000]">Tanpa<br />Muatan</p>
                <p className="mt-0.5 text-[24px] font-black leading-none text-[#A04000]">{recap.totalEmpty}</p>
              </div>
            </div>

            <div className="mt-3 rounded-full border border-[#D6E2EC] bg-white px-4 py-2 text-center text-[14px] font-black text-slate-800 shadow-sm">
              Total Trip: {recap.totalTrip}
            </div>

            <div className="mt-3 overflow-hidden rounded-xl border border-[#C9D8E4] bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#0B4F7A] text-white">
                      <th className="border border-[#2F6F96] px-2 py-2 text-left">Trip</th>
                      <th className="border border-[#2F6F96] px-2 py-2 text-left">Rute</th>
                      <th className="border border-[#2F6F96] px-2 py-2 text-center">Ada Muatan</th>
                      <th className="border border-[#2F6F96] px-2 py-2 text-center">Tanpa Muatan</th>
                      <th className="border border-[#2F6F96] px-2 py-2 text-center">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recap.tripRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="border border-[#D6E2EC] px-3 py-8 text-center text-[11px] text-slate-400">
                          Belum ada trip pada periode ini.
                        </td>
                      </tr>
                    ) : recap.tripRows.map((row, index) => (
                      <tr key={row.trip.id} className={index % 2 === 1 ? 'bg-[#F7FAFC]' : 'bg-white'}>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 font-mono text-[10px] font-semibold text-slate-700">{row.trip.id}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 font-semibold text-slate-700">{row.trip.route}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-semibold text-slate-600">{row.loaded}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-semibold text-slate-600">{row.empty}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold text-slate-800">{row.total}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#DCE8F2] font-black text-[#0B3B5C]">
                      <td colSpan={2} className="border border-[#C9D8E4] px-3 py-2 text-right">Total</td>
                      <td className="border border-[#C9D8E4] px-2 py-2 text-center text-[#1E8449]">{recap.totalLoaded}</td>
                      <td className="border border-[#C9D8E4] px-2 py-2 text-center text-[#A04000]">{recap.totalEmpty}</td>
                      <td className="border border-[#C9D8E4] px-2 py-2 text-center">{recap.totalUnits}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#C9D8E4] bg-[#EAF2F8] px-3 py-2.5">
              <Info size={15} className="mt-0.5 shrink-0 text-[#0B4F7A]" />
              <div>
                <p className="text-[11px] font-bold text-[#0B3B5C]">Informasi</p>
                <p className="mt-0.5 text-[10px] leading-snug text-[#486581]">
                  Data rekap diambil berdasarkan periode yang dipilih
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {recap.golongan.map(group => (
              <div key={group.name} className="overflow-hidden rounded-xl border border-[#C9D8E4] bg-white shadow-sm">
                <div className="flex items-center gap-2 bg-[#EAF2F8] px-3 py-2 text-[#0B3B5C]">
                  <GolonganIcon name={group.name} />
                  <span className="text-[14px] font-black">{group.name}</span>
                </div>
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-white text-[#0B3B5C]">
                      <th className="border border-[#D6E2EC] px-2 py-1.5 text-left font-bold">Jenis Kendaraan</th>
                      <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Ada Muatan</th>
                      <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Tanpa Muatan</th>
                      <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="border border-[#D6E2EC] px-3 py-3 text-center text-[10px] text-slate-400">
                          Tidak ada kendaraan
                        </td>
                      </tr>
                    ) : group.rows.map(row => (
                      <tr key={row.type}>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-slate-700">{row.type}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center text-slate-600">{row.loaded}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center text-slate-600">{row.empty}</td>
                        <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold text-slate-800">{row.subtotal}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#0B4F7A] font-black text-white">
                      <td className="border border-[#2F6F96] px-2 py-1.5 text-[10px]">Subtotal {group.name}</td>
                      <td className="border border-[#2F6F96] px-2 py-1.5 text-center text-emerald-300">{group.loaded}</td>
                      <td className="border border-[#2F6F96] px-2 py-1.5 text-center text-amber-300">{group.empty}</td>
                      <td className="border border-[#2F6F96] px-2 py-1.5 text-center">{group.subtotal}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ))}

            <div className="overflow-hidden rounded-xl border border-[#C9D8E4] bg-white shadow-sm">
              <div className="bg-[#0B4F7A] px-3 py-2 text-[13px] font-black text-white">
                Subtotal (Rekap per Golongan)
              </div>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#EAF2F8] text-[#0B3B5C]">
                    <th className="border border-[#D6E2EC] px-2 py-1.5 text-left font-bold">Golongan</th>
                    <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Ada Muatan</th>
                    <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Tanpa Muatan</th>
                    <th className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {recap.golongan.map(group => (
                    <tr key={group.name}>
                      <td className="border border-[#D6E2EC] px-2 py-1.5">
                        <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <GolonganIcon name={group.name} />
                          {group.name}
                        </span>
                      </td>
                      <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-semibold text-[#1E8449]">{group.loaded}</td>
                      <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-semibold text-[#A04000]">{group.empty}</td>
                      <td className="border border-[#D6E2EC] px-2 py-1.5 text-center font-bold text-slate-800">{group.subtotal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[#0B4F7A] px-4 py-3 text-white shadow-sm">
              <span className="text-[15px] font-black">Subtotal</span>
              <div className="flex items-center gap-3 text-[20px] font-black tabular-nums">
                <span className="text-emerald-300">{recap.totalLoaded}</span>
                <span className="text-amber-300">{recap.totalEmpty}</span>
                <span>{recap.totalUnits}</span>
              </div>
            </div>
          </div>
        )}
    </>
  )

  if (embedded) {
    return <div className="space-y-3">{content}</div>
  }

  return (
    <div className="min-h-full bg-[#EAF2F8]">
      <header className="bg-gradient-to-br from-[#0B5C8A] via-[#0A4A73] to-[#083B5C] px-4 pb-8 pt-4 text-white">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Kembali"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 active:scale-95"
          >
            <ChevronLeft size={19} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="text-[20px] font-black leading-tight">Rekap per Tanggal</h1>
            <p className="mt-0.5 text-[11px] font-medium text-blue-100">
              {tab === 'trip' ? 'per Trip' : 'per Golongan & Jenis Kendaraan'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => go('home')}
            aria-label="Beranda"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 active:scale-95"
          >
            <Home size={18} />
          </button>
        </div>
      </header>

      <main className="-mt-4 min-h-[calc(100vh-6rem)] rounded-t-[28px] bg-[#F3F7FB] px-3 pb-8 pt-4">
        {content}
      </main>
    </div>
  )
}
