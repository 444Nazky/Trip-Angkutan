import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronLeft, ChevronRight, Download, ExternalLink, Image as ImageIcon, MapPin, RefreshCw, Table2, X } from 'lucide-react'
import { ensureAdminSession } from '../../services/auth'
import {
  fetchTripReports,
  fetchReportFilters,
  formatReportDateTime,
  dayKeyWib,
  reportPlace,
  reportAsal,
  reportTujuan,
  reportRentang,
  reportRentangLabel,
  exportTanggalLabel,
  reportGolongan,
  type ReportTrip,
  type ReportVehicle,
  type ReportFilters,
  type ReportFilterOptions,
} from '../../services/trips'
import { downloadXlsx } from '../../services/xlsx'
import { environment } from '../../environments/environment'
import { resolvePhotoUrl } from './components/PhotoViewer'
import { ReportFilterBar } from './components/ReportFilterBar'
import { defaultReportFilters } from '../../services/reportFilters'
import { fetchGeofenceRules, type GeofenceRule } from '../../services/geofences'
import { locationDistanceText, nearestGeofence } from '../../services/locationDistance'



const fmtRp = (n: number) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`

/** Tanggal ringkas dd/mm/yyyy dari timestamp server. */
function dateDdMmYyyy(raw: string | null | undefined): string {
  const key = dayKeyWib(raw ?? '')
  const [y, m, d] = key.split('-')
  return y && m && d ? `${d}/${m}/${y}` : '-'
}
const fotoUrl = (path: string | null | undefined) => {
  if (!path) return null
  return resolvePhotoUrl(path, environment.apiBaseUrl)
}

const fmtCoords = (lat?: number | null, lng?: number | null) => {
  if (!lat || !lng) return null
  return { lat: Number(lat).toFixed(5), lng: Number(lng).toFixed(5), gmaps: `https://www.google.com/maps?q=${lat},${lng}` }
}

type LocCell = { dist: string | null; lat: string; lng: string; gmaps: string; tooltip?: string }



const ThumbnailCell = ({ foto_path, no_trip, label }: { foto_path: string | null | undefined; no_trip: string; label?: string }) => {
  const url = fotoUrl(foto_path)
  const [open, setOpen] = useState(false)
  if (!url) return <span className="text-slate-300 italic text-[11px]">-</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-7 h-7 rounded border border-slate-200 overflow-hidden hover:ring-2 hover:ring-blue-400 transition-all shrink-0 bg-slate-50"
        title="Lihat foto kendaraan"
      >
        <img
          src={url}
          alt="kendaraan"
          width={28}
          height={28}
          className="w-full h-full object-cover"
          loading="lazy"
          decoding="async"
        />
      </button>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-500 hover:text-blue-700 transition-colors"
        title="Buka di tab baru"
      >
        <ExternalLink size={12} />
      </a>
      {/*
        Pratinjau foto HARUS lewat portal ke <body>. Kalau dirender di tempat,
        modal ini berada di dalam <td> pada kartu tabel yang memakai
        overflow-hidden + z-index rendah, sehingga foto bisa terpotong atau
        tertutup kartu di sekitarnya (dan body scroll ikut bergeser).
      */}
      {open && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Dokumentasi ${label ?? 'Kendaraan'} ${no_trip}`}
          className="fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto bg-black/85 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2 bg-slate-800 text-white text-xs font-semibold">
              <span className="flex items-center gap-2">
                <ImageIcon size={13} /> Dokumentasi {label ? ` - ${label}` : 'Kendaraan'}
              </span>
              <button onClick={() => setOpen(false)} className="p-1 hover:bg-white/20 rounded"><X size={14} /></button>
            </div>
            <div className="bg-slate-900 p-2 flex items-center justify-center">
              <img src={url} alt="kendaraan" className="block h-auto max-h-[65vh] w-auto max-w-full object-contain rounded-lg" />
            </div>
            <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-mono">Trip: {no_trip}{label ? ` - ${label}` : ''}</span>
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:underline flex items-center gap-1">
                <ExternalLink size={11} /> Buka Asli
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}
    </span>
  )
}

type LoadState = 'idle' | 'loading' | 'ready' | 'offline'



// Auto-refresh laporan.
// 15 detik terlalu agresif: satu query laporan menarik hingga 1.000 trip +
// kendaraan + tarif, jadi satu tab admin yang terbuka saja bisa menghabiskan
// kuota egress proyek (sudah lewat 131% di siklus ini). 5 menit + refresh
// seketika saat tab kembali kelihatan tetap terasa "live" untuk operasional.
const AUTO_REFRESH_MS = 300_000

// Kolom tabel datar: satu baris untuk satu unit kendaraan, tanpa nomor urut dan
// tanpa kolom Unit (jenis kendaraan dan nomor polisi sudah mewakili unit tersebut).
const COLUMNS = [
  { key: 'noTrip', label: 'No Trip' },
  { key: 'tanggal', label: 'Tanggal' },
  { key: 'jam', label: 'Jam Server (WIB)' },
  { key: 'waktuInput', label: 'Waktu Input (WIB)' },
  { key: 'jamKirim', label: 'Jam Kirim (WIB)' },
  { key: 'durasi', label: 'Durasi' },
  { key: 'tempat', label: 'Tempat / Wilayah' },
  { key: 'asal', label: 'Rute Asal' },
  { key: 'tujuan', label: 'Rute Tujuan' },
  { key: 'petugas', label: 'Petugas' },
  { key: 'polisi', label: 'No. Polisi' },
  { key: 'jenis', label: 'Jenis Kendaraan' },
  { key: 'golongan', label: 'Golongan' },
  { key: 'muatan', label: 'Status Muatan' },
  { key: 'tarif', label: 'Tarif (Rp)' },
  { key: 'foto', label: 'Foto' },
  { key: 'lokasi', label: 'Lokasi' },
] as const


// Durasi operasional: dari rute dipilih sampai petugas menekan Kirim Trip.
// Tidak memakai created_at karena itu waktu server menerima antrean sinkron.
function tripDuration(trip: ReportTrip): string {
  const start = Date.parse(trip.started_at ?? '')
  const end = Date.parse(trip.completed_at ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '-'
  const total = Math.floor((end - start) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}j ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}d`
  return `${s}d`
}

// Baris kendaraan: rincian satu unit di dalam sebuah trip (tampilan datar/itemized).
type VehicleRow = {
  trip: ReportTrip
  vehicle: ReportVehicle
  dateKey: string
  date: string
  time: string
  inputTime: string
  completeTime: string
  duration: string
  category: string
  tarif: number
  loc: LocCell | null
  /** Baris pertama dari trip ini, dipakai untuk menampilkan bukti foto trip. */
  firstOfTrip: boolean
}

// Pengelompokan baris berdasarkan tanggal, bukan per trip.
type DateGroup = {
  key: string
  label: string
  rows: VehicleRow[]
  tripCount: number
  vehicleCount: number
  revenue: number
}

export default function ReportSheet() {
  const [rows, setRows] = useState<ReportTrip[]>([])
  const [filters, setFilters] = useState<ReportFilters>(() => defaultReportFilters())
  /** Draft di bar filter: baru berlaku setelah tombol Terapkan ditekan. */
  const [draftFilters, setDraftFilters] = useState<ReportFilters>(() => defaultReportFilters())
  const [options, setOptions] = useState<ReportFilterOptions>({ golongan: [], vehicleTypes: [] })

  const [geoRules, setGeoRules] = useState<GeofenceRule[]>([])
  const [state, setState] = useState<LoadState>('idle')
  const [applied, setApplied] = useState(true)
  const [lastSync, setLastSync] = useState('')
  const alive = useRef(true)
  const tableScrollRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async (f: ReportFilters) => {
    setState(s => (s === 'ready' ? s : 'loading'))
    const sess = await ensureAdminSession()
    if (!alive.current) return
    // Gagal memuat harus mengosongkan baris lama: kalau tidak, tabel tetap
    // menampilkan data sebelumnya sementara status bilang "Offline".
    if (!sess.ok) { setRows([]); setState('offline'); return }
    const [data, opts] = await Promise.all([fetchTripReports(f), fetchReportFilters()])
    if (!alive.current) return
    if (data === null) { setRows([]); setState('offline'); return }
    setRows(data)
    if (opts) setOptions(opts)
    setState('ready')
    setLastSync(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
  }, [])

  // Alt + scroll = geser tabel ke samping. Scroll biasa tetap vertikal.
  // Setelah filter berubah, mulai dari atas. Tanpa ini tabel bisa mewarisi
  // posisi scroll lama dan tampak "tidak bisa scroll ke bawah" saat isinya
  // lebih pendek.
  useEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0
  }, [filters])

  useEffect(() => {
    const el = tableScrollRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (!event.altKey) return
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (!delta) return
      event.preventDefault()
      el.scrollLeft += delta
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    alive.current = true
    fetchGeofenceRules().then(rules => {
      if (alive.current && rules) setGeoRules(rules)
    }).catch(() => null)
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    alive.current = true
    if (!applied) return
    void load(filters)
    const id = setInterval(() => {
      // Jangan refresh saat tab tidak terlihat: query laporan itu berat (hingga
      // 1.000 trip + kendaraan + tarif) dan membanjiri egress tiap 15 detik.
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void load(filters)
    }, AUTO_REFRESH_MS)
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void load(filters)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive.current = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [filters, load, applied])


  // Seluruh unit kendaraan dijadikan baris datar (itemized row), lalu dikelompokkan per tanggal.
  const dateGroups = useMemo<DateGroup[]>(() => {
    const byDate = new Map<string, VehicleRow[]>()
    const tripsByDate = new Map<string, Set<string>>()

    for (const trip of rows) {
      const vehicles = trip.vehicles ?? []
      if (vehicles.length === 0) continue

      const stamp = formatReportDateTime(trip.created_at)
      // Jangan ganti waktu yang tidak ada dengan created_at (itu waktu sinkron,
      // bukan waktu petugas mengisi/mengirim). Tampilkan "-" bila memang kosong.
      const inputStamp = formatReportDateTime(trip.started_at)
      const completeStamp = formatReportDateTime(trip.completed_at)
      const key = dayKeyWib(trip.created_at)
      const bucket = byDate.get(key) ?? []
      const tripIds = tripsByDate.get(key) ?? new Set<string>()
      tripIds.add(trip.id)
      tripsByDate.set(key, tripIds)

      vehicles.forEach((vehicle, index) => {
        const base = fmtCoords(vehicle.latitude, vehicle.longitude)
        const nearest = nearestGeofence({ latitude: vehicle.latitude, longitude: vehicle.longitude }, geoRules)
        bucket.push({
          trip,
          vehicle,
          dateKey: key,
          date: dateDdMmYyyy(trip.created_at),
          time: stamp.time,
          inputTime: inputStamp.time,
          completeTime: completeStamp.time,
          duration: tripDuration(trip),
          category: reportGolongan(vehicle),
          tarif: Number(vehicle.tariff_amount || 0),
          loc: base && {
            dist: locationDistanceText({ latitude: vehicle.latitude, longitude: vehicle.longitude }, geoRules),
            lat: base.lat,
            lng: base.lng,
            gmaps: base.gmaps,
            tooltip: nearest
              ? `${base.lat}, ${base.lng} - titik: ${nearest.pointName} (${nearest.pointLat}, ${nearest.pointLng})`
              : `${base.lat}, ${base.lng}`,
          },
          firstOfTrip: index === 0,
        })
      })

      byDate.set(key, bucket)
    }

    return [...byDate.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, list]) => {
        list.sort((a, b) => b.trip.created_at.localeCompare(a.trip.created_at)
          || a.vehicle.no_polisi.localeCompare(b.vehicle.no_polisi))
        const parsed = new Date(`${key}T00:00:00`)
        const [year, month, day] = key.split('-')
        return {
          key,
          label: Number.isNaN(parsed.getTime()) || !year || !month || !day
            ? key
            : `${day}/${month}/${year}`,
          rows: list,
          tripCount: tripsByDate.get(key)?.size ?? 0,
          vehicleCount: list.length,
          revenue: list.reduce((sum, row) => sum + row.tarif, 0),
        }
      })
  }, [rows, geoRules])

  const vehicleRows = useMemo(() => dateGroups.flatMap(g => g.rows), [dateGroups])

  const totalTrip = dateGroups.reduce((n, g) => n + g.tripCount, 0)
  const totalUnit = vehicleRows.length
  const totalRevenue = vehicleRows.reduce((s, r) => s + r.tarif, 0)

  const buildSheets = () => {
    const now = new Date()

    const meta: (string | number | null)[][] = [
      [`Laporan data trip tanggal ${reportRentangLabel(filters)}. Diekspor pada tanggal ${exportTanggalLabel(now)}`],
      ['Dicetak', now.toLocaleString('id-ID')],
      ['Rentang Tanggal', reportRentang(filters)],
      ['Filter Dermaga', options.dermagas?.find(d => d.id === filters.dermagaId)?.name || 'Semua'],
      ['Filter Rute', options.routes?.find(r => r.id === filters.routeId)?.name || 'Semua'],
      ['Filter Jenis Kendaraan', filters.vehicleType || 'Semua'],
      ['Filter Golongan', filters.golongan || 'Semua'],
      ['Filter Status Muatan', filters.muatan === 'ada' ? 'Ada Muatan' : filters.muatan === 'tanpa' ? 'Tanpa Muatan' : 'Semua'],
      ['Sinkron Terakhir', lastSync],
      ['Jumlah Trip', totalTrip],
      ['Jumlah Unit', totalUnit],
      [],
    ]

    // Satu baris untuk satu unit kendaraan, urut per tanggal seperti tampilan tabel.
    const body: (string | number | null)[][] = vehicleRows.map(r => [
      r.trip.no_trip,
      r.date,
      r.time,
      r.inputTime,
      r.completeTime,
      r.duration,
      reportPlace(r.trip),
      reportAsal(r.trip),
      reportTujuan(r.trip),
      r.trip.officer_name || '-',
      r.vehicle.no_polisi,
      r.vehicle.vehicle_type || '-',
      r.category,
      Number(r.vehicle.has_load) > 0 ? 'Ada Muatan' : 'Tanpa Muatan',
      r.tarif,
      fotoUrl(r.vehicle.foto_path) || null,
      r.loc ? (r.loc.dist || `${r.loc.lat}, ${r.loc.lng}`) : null,
    ])

    const header = COLUMNS.map(c => c.label)
    return [
      {
        name: 'Laporan Trip dan Kendaraan',
        rows: [
          ...meta,
          header,
          ...body,
          [],
          ['TOTAL', `${totalTrip} trip - ${totalUnit} unit`, '', '', '', '', '', '', '', '', '', '', '', '', totalRevenue, '', ''],
        ],
      },
    ]
  }

  const scrollTable = (direction: -1 | 1) => {
    const el = tableScrollRef.current
    if (!el) return
    el.scrollBy({
      left: direction * Math.max(280, Math.round(el.clientWidth * 0.8)),
      behavior: 'smooth',
    })
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">

      <header className="sticky top-0 z-30 bg-white border border-slate-200 shadow-sm">
        <div className="px-5 py-3 flex items-center gap-3 flex-wrap">
          <span className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Table2 size={17} />
          </span>
          <div className="mr-auto">
            <h1 className="font-extrabold text-slate-900 text-[15px] leading-tight">Laporan Spreadsheet</h1>
            <p className="text-[11px] text-slate-400">
              Satu baris per kendaraan · refresh 5 menit
              {lastSync && <> · {lastSync} WIB</>}
            </p>
          </div>
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
            state === 'ready' ? 'border-slate-200 text-slate-600'
            : state === 'offline' ? 'border-amber-200 text-amber-700' : 'border-slate-200 text-slate-500'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${
              state === 'ready' ? 'bg-emerald-500' : state === 'offline' ? 'bg-amber-500' : 'bg-slate-400 animate-pulse'
            }`} />
            {!applied ? '' : state === 'ready' ? 'Connected' : state === 'offline' ? 'Offline' : 'Connecting...'}
          </span>
          <button onClick={() => void load(filters)} disabled={!applied || state === 'loading'}
            className="border border-slate-200 text-slate-700 px-3 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw size={14} className={state === 'loading' ? 'animate-spin' : ''} /> Refresh
          </button>
          <button onClick={() => { window.location.hash = '#/sheet/rekap' }}
            disabled={state !== 'ready'}
            title="Buka rekap per golongan dan jenis kendaraan"
            className="bg-blue-600 text-white px-3.5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-blue-700 disabled:opacity-50">
            <Table2 size={15} /> Rekap
          </button>
          <button onClick={() => downloadXlsx(`laporan-trip-${new Date().toISOString().slice(0, 10)}.xlsx`, buildSheets())}
            disabled={state !== 'ready' || vehicleRows.length === 0}
            className="border border-slate-200 text-slate-700 px-3 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-slate-50 disabled:opacity-50">
            <Download size={15} /> .xlsx
          </button>
          <button onClick={() => { window.location.hash = '' }}
            className="border border-slate-200 text-slate-500 px-3 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-slate-50"
            title="Kembali ke dashboard (tab ini bisa ditutup)">
            <X size={15} /> Tutup
          </button>
        </div>

        <div className="px-5 pb-3">
          {/* Filter memakai komponen yang sama dengan Laporan Trip & Rekap. */}
          <ReportFilterBar
            value={draftFilters}
            options={options}
            onChange={patch => setDraftFilters(prev => ({ ...prev, ...patch }))}
            onApply={() => { setFilters(draftFilters); setApplied(true) }}
            requireDateRange
            applying={state === 'loading'}
          />
        </div>
      </header>

      <main className="p-5 pb-24">
        <div className="bg-white border border-slate-200 shadow-sm rounded-none overflow-hidden">
          {/* Vertikal memakai scroll halaman (lebih andal di Chrome/Firefox),
              horizontal tetap di container ini. */}
          <div ref={tableScrollRef} className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px] min-w-[1900px]">
              <thead>
                <tr className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-500">
                  {COLUMNS.map(c => (
                    <th key={c.key} className={`px-3 py-2.5 border-2 border-slate-200 bg-slate-100 ${
                      c.key === 'tarif' ? 'text-right'
                      : c.key === 'foto' ? 'text-center w-28'
                      : 'text-left'
                    }`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              {!applied ? (
                <tbody />
              ) : state === 'offline' || (state === 'loading' && rows.length === 0) || dateGroups.length === 0 ? (
                <tbody>
                  {state === 'offline' ? (
                    <tr><td colSpan={COLUMNS.length} className="p-10 text-center text-slate-400">Tidak tersambung ke server</td></tr>
                  ) : state === 'loading' && rows.length === 0 ? (
                    <tr><td colSpan={COLUMNS.length} className="p-10 text-center text-slate-400 animate-pulse">Memuat laporan...</td></tr>
                  ) : (
                    <tr><td colSpan={COLUMNS.length} className="p-10 text-center text-slate-400">Tidak ada data pada filter ini</td></tr>
                  )}
                </tbody>
              ) : dateGroups.map(group => (
                <tbody key={`date-${group.key}`}>
                    <tr className="bg-slate-800 text-white">
                      <td colSpan={10} className="px-3 py-2.5 border-2 border-slate-700">
                        <span className="flex items-center gap-1.5 font-bold text-sm">
                          <Calendar size={13} className="text-slate-400" />
                          {group.label}
                        </span>
                        <span className="ml-3 text-[11px] font-normal text-slate-300">
                          {group.tripCount} trip - {group.vehicleCount} unit
                        </span>
                      </td>
                      <td colSpan={4} className="px-3 py-2.5 border-2 border-slate-700 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-300">
                        Subtotal
                      </td>
                      <td className="px-3 py-2.5 border-2 border-slate-700 text-right font-black tabular-nums">
                        {fmtRp(group.revenue)}
                      </td>
                      <td colSpan={2} className="border-2 border-slate-700" />
                    </tr>
                    {group.rows.map((r, idx) => {
                      const v = r.vehicle
                      const hasLoad = Number(v.has_load) > 0
                      return (
                        <tr key={`veh-${r.trip.id}-${v.id}`} className={idx % 2 === 1 ? 'bg-white' : 'bg-slate-50'}>
                          <td className="px-3 py-2 border-2 border-slate-200 font-mono text-[11px] font-semibold text-slate-700 whitespace-nowrap">{r.trip.no_trip}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-[11px] text-slate-500 whitespace-nowrap">{r.date}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{r.time}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{r.inputTime}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{r.completeTime}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-[11px] font-semibold text-slate-700 tabular-nums whitespace-nowrap">{r.duration}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-slate-700">{reportPlace(r.trip)}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-slate-700">{reportAsal(r.trip)}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-slate-700">{reportTujuan(r.trip)}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-slate-700">{r.trip.officer_name || '-'}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 font-semibold text-slate-800 whitespace-nowrap">{v.no_polisi}</td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-slate-700">{v.vehicle_type || '-'}</td>
                          <td className="px-3 py-2 border-2 border-slate-200">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border border-slate-300 bg-white text-slate-700">
                              {r.category}
                            </span>
                          </td>
                          <td className="px-3 py-2 border-2 border-slate-200">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${
                              hasLoad
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-white text-slate-500'
                            }`}>
                              {hasLoad ? 'Ada Muatan' : 'Tanpa Muatan'}
                            </span>
                          </td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-right">
                            <span className="block font-bold text-slate-900 tabular-nums">{fmtRp(r.tarif)}</span>
                          </td>
                          <td className="px-3 py-2 border-2 border-slate-200 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <ThumbnailCell foto_path={v.foto_path} no_trip={r.trip.no_trip} label={v.no_polisi} />
                            </div>
                          </td>
                          <td className="px-3 py-2 border-2 border-slate-200">
                            {r.loc ? (
                              <a
                                href={r.loc.gmaps}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-blue-500 hover:text-blue-700 hover:underline"
                                title={r.loc.tooltip || `${r.loc.lat}, ${r.loc.lng}`}
                              >
                                <MapPin size={11} />
                                {r.loc.dist || `${r.loc.lat}, ${r.loc.lng}`}
                              </a>
                            ) : (
                              <span className="text-slate-300 italic text-[11px]">-</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              ))}
              {state === 'ready' && vehicleRows.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-100 font-bold text-slate-700">
                    <td colSpan={10} className="px-3 py-3 border-2 border-slate-300 text-[12px]">
                      TOTAL {totalTrip} trip - {totalUnit} unit
                    </td>
                    <td colSpan={4} className="border-2 border-slate-300" />
                    <td className="px-3 py-3 border-2 border-slate-300 text-right font-black text-slate-900 tabular-nums">
                      {fmtRp(totalRevenue)}
                    </td>
                    <td colSpan={2} className="border-2 border-slate-300" />
                  </tr>
                </tfoot>
              )}
            </table>
            {/* Ruang untuk bar tombol geser yang fixed: tanpa ini baris terakhir
                tertutup tombol dan scroll terasa mentok di fullscreen. */}
            <div className="h-16" aria-hidden="true" />
          </div>
        </div>
      </main>

      {/* Tombol geser mengikuti layar (sticky) supaya admin tidak perlu tahu Alt+scroll. */}
      <div className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-2 py-1.5 shadow-lg">
        <button
          type="button"
          onClick={() => scrollTable(-1)}
          aria-label="Geser tabel ke kiri"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200"
        >
          <ChevronLeft size={18} />
        </button>
        <span className="px-1 text-[10px] font-semibold text-slate-500">Alt + scroll</span>
        <button
          type="button"
          onClick={() => scrollTable(1)}
          aria-label="Geser tabel ke kanan"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200"
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  )
}
