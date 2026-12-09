import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Building2,
  Calendar,
  ChevronLeft,
  Container,
  Copy,
  Globe2,
  Home,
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




type RecapTab = 'trip' | 'golongan'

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

function tripClockFromCode(code: string, fallback: string): string {
  // Kode trip: TRP + YYYYMMDD + HHMMSS (+ opsional -NNN).
  const match = /^TRP\d{8}(\d{2})(\d{2})/.exec(String(code ?? '').trim())
  return match ? `${match[1]}:${match[2]}` : fallback
}

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    return
  } catch {
    const el = document.createElement('textarea')
    el.value = value
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    try { document.execCommand('copy') } finally { document.body.removeChild(el) }
  }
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
  initialStart.setDate(initialStart.getDate() - 4)
  const [tab, setTab] = useState<RecapTab>('trip')
  const [showDetail, setShowDetail] = useState(false)
  const [customStart, setCustomStart] = useState(() => dateInputValue(initialStart))
  const [customEnd, setCustomEnd] = useState(() => dateInputValue(initialEnd))
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
  }, [])

  const handleCopyCode = (code: string) => {
    void copyText(code)
    setCopiedCode(code)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedCode(null), 1600)
  }

  const range = useMemo(() => {
    const start = parseDateInput(customStart)
    const end = parseDateInput(customEnd, true)
    if (start == null || end == null) return { start: 0, end: Date.now() }
    return start <= end ? { start, end } : { start: end, end: start }
  }, [customStart, customEnd])

  const recap = useMemo(() => {
    const mine = trips
      .filter(t => (t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name))
      .filter(t => !t.canceled)
      .filter(t => {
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
  }, [trips, officer.id, officer.name, range])

  const handleBack = () => (onBack ? onBack() : go('home'))

  const content = (
    <>
        <div className="rounded-2xl border border-[#D6E2EC] bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-center gap-2 text-[#0B4F7A]">
            <Calendar size={16} />
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Periode</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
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
        </div>

        {!showDetail ? (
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

            <div className="mt-2 text-right">
              <button
                type="button"
                onClick={() => setShowDetail(true)}
                className="text-[12px] font-bold text-[#0B4F7A]"
              >
                Lihat Detail
              </button>
            </div>

            <div className="mt-2 rounded-full border border-[#D6E2EC] bg-white px-4 py-2 text-center text-[14px] font-black text-slate-800 shadow-sm">
              Total Trip: {recap.totalTrip}
            </div>
          </div>
        ) : (
          <div className="mt-3">
            <div className="text-right">
              <button
                type="button"
                onClick={() => setShowDetail(false)}
                className="text-[12px] font-bold text-[#0B4F7A]"
              >
                Sembunyikan Detail
              </button>
            </div>

            <div className="mt-2 grid grid-cols-2 rounded-full bg-[#DCE8F2] p-1">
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
            <div className="mt-3 overflow-hidden" style={{ borderRadius: 12, border: '1px solid #1E293B', backgroundColor: '#0E2539' }}>
              <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
                <colgroup>
                  <col style={{ width: '48%' }} />
                  <col style={{ width: '17%' }} />
                  <col style={{ width: '17%' }} />
                  <col style={{ width: '18%' }} />
                </colgroup>
                <thead>
                  <tr style={{ backgroundColor: '#143A59' }}>
                    <th style={{ border: '1px solid #1E293B', padding: '10px 8px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: '#FFFFFF', lineHeight: 1.25 }}>Trip &amp; Rute</th>
                    <th style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#FFFFFF', lineHeight: 1.25 }}>Ada Muatan</th>
                    <th style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#FFFFFF', lineHeight: 1.25 }}>Tanpa Muatan</th>
                    <th style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#FFFFFF', lineHeight: 1.25 }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {recap.tripRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ border: '1px solid #1E293B', padding: '24px 8px', textAlign: 'center', fontSize: 11, color: '#94A3B8' }}>
                        Belum ada trip pada periode ini.
                      </td>
                    </tr>
                  ) : recap.tripRows.map(row => (
                    <tr key={row.trip.id} style={{ backgroundColor: '#0E2539' }}>
                      <td style={{ border: '1px solid #1E293B', padding: '10px 8px', verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                          <span style={{ minWidth: 0, overflowWrap: 'break-word', fontSize: 12, fontWeight: 700, lineHeight: 1.3, color: '#F1F5F9' }}>{row.trip.route}</span>
                          <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 500, color: '#94A3B8' }}>
                            {tripClockFromCode(row.trip.id, row.trip.time)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyCode(row.trip.id)}
                          title="Salin kode trip"
                          aria-label={`Salin kode trip ${row.trip.id}`}
                          style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', whiteSpace: 'nowrap', borderRadius: 6, border: '1px solid #243B53', backgroundColor: '#0B1622', padding: '3px 6px', fontFamily: 'ui-monospace, monospace', fontSize: 10, fontWeight: 600, color: '#E2E8F0' }}
                        >
                          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.trip.id}</span>
                          <Copy size={11} style={{ flexShrink: 0, color: copiedCode === row.trip.id ? '#34D399' : '#94A3B8' }} />
                        </button>
                      </td>
                      <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 600, color: '#CBD5E1' }}>{row.loaded}</td>
                      <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 600, color: '#CBD5E1' }}>{row.empty}</td>
                      <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 700, color: '#FFFFFF' }}>{row.total}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ backgroundColor: '#122B42' }}>
                    <td style={{ border: '1px solid #1E293B', padding: '10px 8px', textAlign: 'left', fontSize: 13, fontWeight: 700, color: '#60A5FA' }}>Total</td>
                    <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#34D399' }}>{recap.totalLoaded}</td>
                    <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#FBBF24' }}>{recap.totalEmpty}</td>
                    <td style={{ border: '1px solid #1E293B', padding: '10px 4px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#F8FAFC' }}>{recap.totalUnits}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            ) : (
            <div className="mt-3 space-y-3">
            {recap.golongan.map(group => (
              <div key={group.name} className="overflow-hidden" style={{ borderRadius: 12, border: '1px solid #1E293B', backgroundColor: '#0E2539' }}>
                <div className="flex items-center gap-2 px-3 py-2" style={{ backgroundColor: '#143A59', color: '#FFFFFF' }}>
                  <GolonganIcon name={group.name} />
                  <span className="text-[14px] font-black">{group.name}</span>
                </div>
                <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#143A59' }}>
                      <th style={{ width: '40%', border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'left', fontWeight: 700, color: '#FFFFFF' }}>Jenis Kendaraan</th>
                      <th style={{ width: '20%', border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontWeight: 700, color: '#FFFFFF' }}>Ada Muatan</th>
                      <th style={{ width: '20%', border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontWeight: 700, color: '#FFFFFF' }}>Tanpa Muatan</th>
                      <th style={{ width: '20%', border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontWeight: 700, color: '#FFFFFF' }}>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ border: '1px solid #1E293B', padding: '12px', textAlign: 'center', fontSize: 10, color: '#94A3B8' }}>
                          Tidak ada kendaraan
                        </td>
                      </tr>
                    ) : group.rows.map(row => (
                      <tr key={row.type} style={{ backgroundColor: '#0E2539' }}>
                        <td style={{ border: '1px solid #1E293B', padding: '8px 6px', overflowWrap: 'break-word', color: '#CBD5E1' }}>{row.type}</td>
                        <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 600, color: '#CBD5E1' }}>{row.loaded}</td>
                        <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 600, color: '#CBD5E1' }}>{row.empty}</td>
                        <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', verticalAlign: 'middle', fontSize: 14, fontWeight: 700, color: '#FFFFFF' }}>{row.subtotal}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ backgroundColor: '#122B42' }}>
                      <td style={{ border: '1px solid #1E293B', padding: '8px 6px', fontSize: 10, fontWeight: 800, color: '#60A5FA' }}>Subtotal {group.name}</td>
                      <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#34D399' }}>{group.loaded}</td>
                      <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#FBBF24' }}>{group.empty}</td>
                      <td style={{ border: '1px solid #1E293B', padding: '8px 6px', textAlign: 'center', fontSize: 19, fontWeight: 800, color: '#F8FAFC' }}>{group.subtotal}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ))}

            <div className="grid grid-cols-[40%_20%_20%_20%] items-center px-1.5 py-3 shadow-sm" style={{ borderRadius: 12, border: '1px solid #1E293B', backgroundColor: '#122B42' }}>
              <span className="px-1.5 text-left text-[15px] font-black" style={{ color: '#60A5FA' }}>Total</span>
              <span className="px-1.5 text-center text-[20px] font-black tabular-nums" style={{ color: '#34D399' }}>{recap.totalLoaded}</span>
              <span className="px-1.5 text-center text-[20px] font-black tabular-nums" style={{ color: '#FBBF24' }}>{recap.totalEmpty}</span>
              <span className="px-1.5 text-center text-[20px] font-black tabular-nums" style={{ color: '#F8FAFC' }}>{recap.totalUnits}</span>
            </div>
            </div>
            )}
          </div>
        )}

        {copiedCode && (
          <div className="fixed bottom-24 left-1/2 z-[80] -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white shadow-lg">
            Kode trip disalin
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
