import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Download, RefreshCw, Table2 } from 'lucide-react'
import { ensureAdminSession } from '../../services/auth'
import {
  fetchReportFilters,
  fetchTripReports,
  reportRentangLabel,
  exportTanggalLabel,
  type ReportFilterOptions,
  type ReportFilters,
  type ReportTrip,
} from '../../services/trips'
import { fetchVehicleTypes, getStoredVehicleTypes } from '../../services/vehicleTypes'
import { buildRecap } from '../../services/recap'
import { downloadXlsx } from '../../services/xlsx'
import { ReportFilterBar } from './components/ReportFilterBar'
import { defaultReportFilters } from '../../services/reportFilters'

/** Nominal kolom pendapatan: 20000 -> 20.000 (pemisah ribuan Indonesia). */
const formatRevenue = (amount: number) => Number(amount || 0).toLocaleString('id-ID')

type LoadState = 'idle' | 'loading' | 'ready' | 'offline'

export default function RecapSheet() {
  const [rows, setRows] = useState<ReportTrip[]>([])
  // Filter yang sudah diterapkan + draft di bar filter (baru berlaku setelah
  // tombol Terapkan ditekan), persis seperti tab Laporan Trip.
  const [filters, setFilters] = useState<ReportFilters>(() => defaultReportFilters())
  const [draftFilters, setDraftFilters] = useState<ReportFilters>(() => defaultReportFilters())
  const [options, setOptions] = useState<ReportFilterOptions>({ golongan: [], vehicleTypes: [] })
  const [vehicleTypes, setVehicleTypes] = useState<string[]>([])
  const [state, setState] = useState<LoadState>('idle')
  const [applied, setApplied] = useState(true)
  const [lastSync, setLastSync] = useState('')
  const alive = useRef(true)

  const load = useCallback(async () => {
    setState(s => (s === 'ready' ? s : 'loading'))
    const sess = await ensureAdminSession()
    if (!alive.current) return
    if (!sess.ok) { setRows([]); setState('offline'); return }

    const [data, masterTypes, opts] = await Promise.all([
      fetchTripReports(filters),
      fetchVehicleTypes().catch(() => null),
      fetchReportFilters().catch(() => null),
    ])
    if (!alive.current) return
    if (data === null) { setRows([]); setState('offline'); return }
    setRows(data)
    if (opts) setOptions(opts)
    // Daftar master dipakai supaya rekap menampilkan SEMUA jenis kendaraan,
    // termasuk yang 0 trip pada periode ini. Kalau server tidak menjawab,
    // pakai cache perangkat; kalau cache kosong, pertahankan daftar lama.
    const names = (masterTypes ?? getStoredVehicleTypes())
      .filter(t => t.isActive !== false)
      .map(t => t.name)
    if (names.length > 0) setVehicleTypes(names)
    setState('ready')
    setLastSync(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }))
  }, [filters])

  useEffect(() => {
    alive.current = true
    if (!applied) return
    void load()
    return () => { alive.current = false }
  }, [load, applied])

  // Dermaga/rute/jenis/golongan sudah disaring server (sama seperti tab
  // Laporan Trip), jadi rekap cukup merangkum baris yang diterima.
  const groups = useMemo(() => buildRecap(rows, vehicleTypes), [rows, vehicleTypes])


  const total = groups.reduce(
    (acc, g) => ({
      loaded: acc.loaded + g.loaded,
      empty: acc.empty + g.empty,
      total: acc.total + g.total,
      revenue: acc.revenue + g.revenue,
    }),
    { loaded: 0, empty: 0, total: 0, revenue: 0 },
  )

  const exportRecap = () => {
    const header = ['Golongan', 'Jenis Kendaraan', 'Tanpa Muatan', 'Dengan Muatan', 'Total Kendaraan', 'Total Pendapatan (Rp)']
    // Subtotal per golongan ikut diekspor supaya file Excel sama bentuknya
    // dengan tabel di layar.
    const body = groups.flatMap(g => [
      ...g.rows.map(r => [g.golongan, r.jenis, r.empty, r.loaded, r.total, r.revenue]),
      ['', `Total golongan ${g.golongan.toLowerCase()}`, g.empty, g.loaded, g.total, g.revenue],
    ])
    downloadXlsx(
      `rekap-trip-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [{ name: 'Rekap Trip', rows: [
        [`Laporan rekap trip tanggal ${reportRentangLabel(filters)}. Diekspor pada tanggal ${exportTanggalLabel()}`],
        ['Dicetak', new Date().toLocaleString('id-ID')],
        ['Rentang Tanggal', reportRentangLabel(filters)],
        ['Filter Golongan', filters.golongan || 'Semua'],
        [],
        header, ...body, ['', 'Total All Golongan', total.empty, total.loaded, total.total, total.revenue],
      ] }],
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="px-5 py-3.5 flex items-center gap-3 flex-wrap">
          <span className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Table2 size={17} />
          </span>
          <div className="mr-auto">
            <h1 className="font-bold text-slate-900 text-[16px] leading-tight">Rekap Trip</h1>
            <p className="text-[11px] text-slate-500">
              Kendaraan & pendapatan per golongan dan jenis
              {lastSync && <> - terakhir {lastSync} WIB</>}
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
          <button onClick={exportRecap} disabled={groups.length === 0}
            className="border border-emerald-300 text-emerald-700 px-3.5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-emerald-50 disabled:opacity-50"
            title="Unduh rekap sebagai file Excel">
            <Download size={15} /> .xlsx
          </button>
          <button onClick={() => void load()} disabled={!applied || state === 'loading'}
            className="border border-slate-300 text-slate-700 px-3.5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw size={14} className={state === 'loading' ? 'animate-spin' : ''} /> Refresh
          </button>
          <button onClick={() => { window.location.hash = '#/sheet' }}
            className="border border-slate-300 text-slate-600 px-3.5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-slate-50"
            title="Kembali ke laporan spreadsheet">
            <ArrowLeft size={15} /> Kembali
          </button>
        </div>
      </header>

      <main className="p-5">
        <section className="mb-4">
          {/* Bar filter yang sama persis dengan Laporan Trip & Rekap. */}
          <ReportFilterBar
            value={draftFilters}
            options={options}
            jenisOptions={vehicleTypes}
            onChange={patch => setDraftFilters(prev => ({ ...prev, ...patch }))}
            onApply={() => { setFilters(draftFilters); setApplied(true) }}
            requireDateRange
            applying={state === 'loading'}
          />
        </section>

        {rows.length >= 1000 && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
            1000 trip terbaru saja. Persempit rentang tanggal agar total akurat.
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-none overflow-hidden">
          <div className="overflow-auto max-h-[calc(100vh-250px)]">
            <table className="w-full border-collapse text-[13px] min-w-[860px]">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-800 text-white text-[11px] font-bold">
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-left w-[120px]">Golongan</th>
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-left">Jenis Kendaraan</th>
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-right w-[150px]">Tanpa Muatan</th>
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-right w-[150px]">Dengan Muatan</th>
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-right w-[140px]">Total Kendaraan</th>
                  <th className="px-3 py-2.5 border-2 border-slate-600 text-right w-[180px]">Total Pendapatan (Rp)</th>
                </tr>
              </thead>

              {!applied ? (
                <tbody />
              ) : state !== 'ready' ? (
                <tbody>
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-400">
                      {state === 'offline' ? 'Tidak tersambung ke server' : 'Memuat rekap...'}
                    </td>
                  </tr>
                </tbody>
              ) : total.total === 0 ? (
                <tbody>
                  <tr><td colSpan={6} className="p-10 text-center text-slate-400">Tidak ada data pada filter ini</td></tr>
                </tbody>
              ) : groups.map((group, gi) => (
                <tbody key={`gol-${group.golongan}`}>
                  {gi > 0 && (
                    <tr aria-hidden="true"><td colSpan={6} className="h-[10px] p-0 border-0 bg-white" /></tr>
                  )}
                  {group.rows.map((row, idx) => (
                    <tr key={`${group.golongan}-${row.jenis}`} className="hover:bg-slate-50/60 transition-colors duration-150">
                      {idx === 0 && (
                        <td rowSpan={group.rows.length}
                          className="px-3 py-2 border border-slate-300 bg-white align-middle text-left font-bold text-slate-900">
                          {group.golongan}
                        </td>
                      )}
                      <td className="px-3 py-2 border-2 border-slate-300 text-slate-700">{row.jenis}</td>
                      <td className="px-3 py-2 border-2 border-slate-300 text-right tabular-nums">{row.empty}</td>
                      <td className="px-3 py-2 border-2 border-slate-300 text-right tabular-nums">{row.loaded}</td>
                      <td className="px-3 py-2 border-2 border-slate-300 text-right tabular-nums">{row.total}</td>
                      <td className="px-3 py-2 border-2 border-slate-300 text-right tabular-nums">{formatRevenue(row.revenue)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-800 text-white font-bold">
                    <td colSpan={2} className="px-3 py-2 border-2 border-slate-600 text-left">
                      Total golongan {group.golongan.toLowerCase()}
                    </td>
                    <td className="px-3 py-2 border-2 border-slate-600 text-right tabular-nums">{group.empty}</td>
                    <td className="px-3 py-2 border-2 border-slate-600 text-right tabular-nums">{group.loaded}</td>
                    <td className="px-3 py-2 border-2 border-slate-600 text-right tabular-nums">{group.total}</td>
                    <td className="px-3 py-2 border-2 border-slate-600 text-right tabular-nums">{formatRevenue(group.revenue)}</td>
                  </tr>
                </tbody>
              ))}

              {state === 'ready' && total.total > 0 && (
                <tfoot>
                  <tr className="bg-slate-800 text-white font-bold">
                    <td colSpan={2} className="px-3 py-3 border-2 border-slate-600 text-left">
                      {filters.golongan ? `Total ${filters.golongan}` : 'Total All Golongan'}
                    </td>
                    <td className="px-3 py-3 border-2 border-slate-600 text-right tabular-nums">{total.empty}</td>
                    <td className="px-3 py-3 border-2 border-slate-600 text-right tabular-nums">{total.loaded}</td>
                    <td className="px-3 py-3 border-2 border-slate-600 text-right tabular-nums">{total.total}</td>
                    <td className="px-3 py-3 border-2 border-slate-600 text-right tabular-nums">{formatRevenue(total.revenue)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      </main>
    </div>
  )
}
