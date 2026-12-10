import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Download, Pencil, Search, X } from 'lucide-react'
import { fetchPlates, createPlate, updatePlate, deletePlate, movePlateStatus, type PlateRecord, type PlateStatus } from '../../../services/plates'
import { fetchRegions, type Region } from '../../../services/regions'
import { downloadXlsx, metaRows, tanggalLabel } from '../../../services/xlsx'
import { formatPlateNumber, sanitizePlateInput, validatePlate } from '../../../utils/plateFormatter'

interface PlatesTabProps {
  plates: PlateRecord[]
  onPlatesChange: (p: PlateRecord[]) => void
  showToast: (msg: string, type?: 'success' | 'error') => void
}

type MainGolongan = 'internal' | 'lokal' | 'eksternal'
const GROUP_ORDER: PlateStatus[] = ['internal', 'lokal', 'eksternal', 'tambahan']
const GROUP_LABEL: Record<PlateStatus, string> = {
  internal: 'Internal',
  lokal: 'Lokal',
  eksternal: 'Eksternal',
  tambahan: 'Tambahan',
}

/** Plat default untuk kendaraan tanpa no. polisi — jangan dihapus, selalu di paling atas. */
const DEFAULT_PLATE_KEYS = new Set(['KB9997INT', 'KB9998LKL'])
export function isDefaultPlate(p: { plate: string }): boolean {
  return DEFAULT_PLATE_KEYS.has(String(p.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, ''))
}

export function PlatesTab({ plates, onPlatesChange, showToast }: PlatesTabProps) {
  const [regions, setRegions] = useState<Region[]>([])
  const [plateForm, setPlateForm] = useState({ plate: '', sid: '', unit: '', application: '', objectType: '', originRegionId: '', status: 'internal' as PlateStatus })
  const [editPlateId, setEditPlateId] = useState<string | null>(null)
  /** Popup edit di tempat — supaya tidak perlu scroll ke form atas. */
  const [editOpen, setEditOpen] = useState(false)
  const [plateState, setPlateState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [search, setSearch] = useState('')
  /** Filter golongan memakai kolom `status` (internal/lokal/eksternal/tambahan). */
  const [filterGolongan, setFilterGolongan] = useState<'all' | PlateStatus>('all')
  /** Filter region asal ('' = semua region). */
  const [filterRegion, setFilterRegion] = useState('')
  /** Tujuan "Pindah" per baris kartu Tambahan. */
  const [moveTarget, setMoveTarget] = useState<Record<string, MainGolongan>>({})
  const [movingId, setMovingId] = useState<string | null>(null)

  useEffect(() => {
    if (plateState !== 'idle') return
    setPlateState('loading')
    Promise.all([fetchPlates(), fetchRegions()]).then(([pls, regs]) => {
      if (pls === null) { setPlateState('offline'); return }
      onPlatesChange(pls)
      if (regs) setRegions(regs)
      setPlateState('ready')
    })
    // `onPlatesChange` identik dengan setter state parent (stabil), jadi
    // menambahkannya tidak memicu fetch ulang; guard `plateState` tetap penentu.
  }, [plateState, onPlatesChange])

  const resetForm = () => {
    setPlateForm({ plate: '', sid: '', unit: '', application: '', objectType: '', originRegionId: '', status: 'internal' })
    setEditPlateId(null)
    setEditOpen(false)
  }

  const handleSave = async () => {
    const plate = formatPlateNumber(sanitizePlateInput(plateForm.plate))
    const check = validatePlate(plate)
    if (!check.valid) return showToast(check.error ?? 'Format no. polisi tidak valid', 'error')
    const input = {
      plate,
      sid: plateForm.sid.trim() || undefined,
      unit: plateForm.unit.trim() || undefined,
      application: plateForm.application.trim() || undefined,
      objectType: plateForm.objectType.trim() || undefined,
      originRegionId: plateForm.originRegionId || null,
      status: plateForm.status,
    }
    if (editPlateId) {
      const res = await updatePlate(editPlateId, input)
      if (!res.ok) return showToast(res.reason ?? 'No. polisi gagal diperbarui karena server menolak permintaan', 'error')
    } else {
      const res = await createPlate(input)
      if (!res.ok) return showToast(res.reason ?? 'No. polisi gagal didaftarkan karena server menolak permintaan', 'error')
    }
    const fresh = await fetchPlates()
    if (fresh) onPlatesChange(fresh)
    resetForm()
    showToast(editPlateId ? 'No. polisi diupdate' : 'No. polisi terdaftar')
  }

  const handleDel = async (id: string) => {
    if (plates.find(p => p.id === id && isDefaultPlate(p))) {
      return showToast('Plat default tidak boleh dihapus', 'error')
    }
    if (!confirm('Hapus no. polisi ini?')) return
    const res = await deletePlate(id)
    if (!res.ok) return showToast(res.reason ?? 'No. polisi gagal dihapus karena server menolak permintaan', 'error')
    // Muat ulang dari server, jangan cuma memfilter state lokal - kalau
    // server menolak/memfilter baris lain (mis. constraint), tabel harus
    // menampilkan isi database yang sebenarnya.
    const fresh = await fetchPlates()
    if (fresh) onPlatesChange(fresh)
    else onPlatesChange(plates.filter(p => p.id !== id))
    if (editPlateId === id) resetForm()
    showToast('No. polisi dihapus')
  }

  /** Pindah satu baris kartu Tambahan ke golongan utama (PUT /plates/:id/status). */
  const handleMove = async (id: string) => {
    const target = moveTarget[id]
    if (!target) return showToast('Pilih golongan tujuan dulu (Internal/Lokal/Eksternal)', 'error')
    setMovingId(id)
    try {
      const res = await movePlateStatus(id, target)
      if (!res.ok) return showToast(res.reason ?? 'Status plat gagal dipindahkan karena server menolak permintaan', 'error')
      const fresh = await fetchPlates()
      if (fresh) onPlatesChange(fresh)
      setMoveTarget(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      showToast(`No. polisi dipindah ke ${target}`)
    } finally {
      setMovingId(null)
    }
  }

  const statusColor = (s: string) =>
    s === 'internal' ? 'bg-slate-800 text-white'
      : s === 'lokal' ? 'bg-blue-100 text-blue-700'
      : s === 'eksternal' ? 'bg-amber-100 text-amber-700'
      : 'bg-purple-100 text-purple-700'

  const q = search.trim().toLowerCase()
  /** Basis kartu: saring pencarian + region, BELUM saring golongan. */
  const basePlates = plates.filter(p => {
    if (filterRegion && String(p.origin_region_id ?? '') !== filterRegion) return false
    if (!q) return true
    return `${p.plate} ${p.sid ?? ''} ${p.unit ?? ''} ${p.application ?? ''} ${p.object_type ?? ''} ${p.origin_region_name ?? ''} ${p.status}`.toLowerCase().includes(q)
  })
  const countBy: Record<PlateStatus, number> = { internal: 0, lokal: 0, eksternal: 0, tambahan: 0 }
  for (const p of basePlates) {
    if (p.status === 'internal' || p.status === 'lokal' || p.status === 'eksternal' || p.status === 'tambahan') {
      countBy[p.status] += 1
    }
  }
  const groupsToShow = GROUP_ORDER.filter(g => filterGolongan === 'all' || g === filterGolongan)
  const visiblePlates = basePlates.filter(p => filterGolongan === 'all' || p.status === filterGolongan)

  const exportPlates = () => {
    if (visiblePlates.length === 0) {
      showToast('Tidak ada nomor polisi untuk diekspor', 'error')
      return
    }
    const header = ['SID', 'No. Polisi', 'UNIT', 'APPLICATION', 'OBJECT TYPE', 'Region Asal', 'Status']
    const body = visiblePlates.map(p => [
      p.sid ?? '',
      p.plate,
      p.unit ?? '',
      p.application ?? '',
      p.object_type ?? '',
      p.origin_region_name || 'Semua Region',
      p.status,
    ])
    downloadXlsx(
      `master-kendaraan-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [{ name: 'Master Kendaraan', rows: [
        ...metaRows(`Master data kendaraan. Diekspor pada tanggal ${tanggalLabel()}`, [
          ['Filter Pencarian', search.trim() || 'Semua'],
          ['Filter Region', filterRegion ? (regions.find(r => String(r.id) === filterRegion)?.name ?? filterRegion) : 'Semua'],
          ['Filter Golongan', filterGolongan === 'all' ? 'Semua' : GROUP_LABEL[filterGolongan]],
          ['Jumlah No. Polisi', visiblePlates.length],
        ]),
        header, ...body,
      ] }],
    )
    showToast('Master Kendaraan (.xlsx) diunduh')
  }

  const renderRows = (group: PlateStatus) => {
    const rows = basePlates.filter(p => p.status === group)
    // Plat default selalu di paling atas dengan deskripsi Default.
    rows.sort((a, b) => Number(isDefaultPlate(b)) - Number(isDefaultPlate(a)))
    if (rows.length === 0) {
      return (
        <tr>
          <td colSpan={8} className="p-6 text-center text-slate-400 border-2 border-slate-200">
            {plates.length === 0 ? 'Belum ada nomor polisi terdaftar' : 'Tidak ada nomor polisi di golongan ini'}
          </td>
        </tr>
      )
    }
    return rows.map((p, i) => (
      <tr key={p.id} className={`${i % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50 transition-colors duration-150`}>
        <td className="p-4 border-2 border-slate-200 font-mono font-bold tracking-wide">{p.sid || <span className="text-slate-400">-</span>}</td>
        <td className="p-4 border-2 border-slate-200 font-mono font-bold tracking-wide">{p.plate}</td>
        <td className="p-4 border-2 border-slate-200">{p.unit || ''}</td>
        <td className="p-4 border-2 border-slate-200">{p.application || ''}</td>
        <td className="p-4 border-2 border-slate-200">{p.object_type || ''}</td>
        <td className="p-4 border-2 border-slate-200">{p.origin_region_name || <span className="text-slate-400">Semua Region</span>}</td>
        <td className="p-4 border-2 border-slate-200">
          <span className={`px-2 py-1 rounded-full text-[10px] font-bold ${statusColor(p.status)}`}>{p.status}</span>
          {isDefaultPlate(p) && (
            <span className="ml-1 px-2 py-1 rounded-full text-[10px] font-bold bg-slate-800 text-white" title="Plat default untuk kendaraan tanpa no. polisi">Default</span>
          )}
        </td>
        <td className="p-4 border-2 border-slate-200 text-right">
          {group === 'tambahan' ? (
            <span className="inline-flex flex-wrap items-center justify-end gap-2">
              <select
                value={moveTarget[p.id] ?? ''}
                onChange={e => setMoveTarget(prev => ({ ...prev, [p.id]: e.target.value as MainGolongan }))}
                aria-label={`Pindah ${p.plate} ke golongan`}
                className="rounded-lg border border-purple-200 bg-purple-50 px-2 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="">Pindah ke…</option>
                <option value="internal">Internal</option>
                <option value="lokal">Lokal</option>
                <option value="eksternal">Eksternal</option>
              </select>
              <button
                onClick={() => void handleMove(p.id)}
                disabled={!moveTarget[p.id] || movingId === p.id}
                className="rounded-lg bg-purple-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
              >
                {movingId === p.id ? 'Menyimpan…' : 'Simpan'}
              </button>
              <button onClick={() => { setEditPlateId(p.id); setPlateForm({ plate: formatPlateNumber(p.plate), sid: p.sid || '', unit: p.unit || '', application: p.application || '', objectType: p.object_type || '', originRegionId: p.origin_region_id || '', status: p.status }); setEditOpen(true) }}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="text-blue-600 inline-flex items-center"><Pencil size={14} /></button>
              <button onClick={() => void handleDel(p.id)} className="text-red-500 font-bold text-sm">Hapus</button>
            </span>
          ) : (
            <>
              <button onClick={() => { setEditPlateId(p.id); setPlateForm({ plate: formatPlateNumber(p.plate), sid: p.sid || '', unit: p.unit || '', application: p.application || '', objectType: p.object_type || '', originRegionId: p.origin_region_id || '', status: p.status }); setEditOpen(true) }}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="text-blue-600 mr-4 inline-flex items-center"><Pencil size={14} /></button>
              <button onClick={() => void handleDel(p.id)} className="text-red-500 font-bold text-sm">Hapus</button>
            </>
          )}
        </td>
      </tr>
    ))
  }

  /** Field form plat — dipakai ulang di form tambah (atas) dan popup edit. */
  const renderPlateFields = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
      <div><label className="text-[11px] text-slate-500 block mb-1">No. Polisi *</label>
        <input value={plateForm.plate}
          onChange={e => setPlateForm({ ...plateForm, plate: formatPlateNumber(sanitizePlateInput(e.target.value)) })}
          placeholder="B 1234 XY" inputMode="text" maxLength={11}
          className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide uppercase" /></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">SID</label>
        <input value={plateForm.sid} onChange={e => setPlateForm({...plateForm, sid: e.target.value})}
          placeholder="SID" className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide" /></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">UNIT</label>
        <input value={plateForm.unit} onChange={e => setPlateForm({...plateForm, unit: e.target.value})}
          placeholder="Unit" className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">APPLICATION</label>
        <input value={plateForm.application} onChange={e => setPlateForm({...plateForm, application: e.target.value})}
          placeholder="Application" className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">OBJECT TYPE</label>
        <input value={plateForm.objectType} onChange={e => setPlateForm({...plateForm, objectType: e.target.value})}
          placeholder="Object type" className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">Region Asal</label>
        <select value={plateForm.originRegionId} onChange={e => setPlateForm({...plateForm, originRegionId: e.target.value})}
          className="w-full border rounded-xl px-3 py-2 text-sm">
          <option value="">Semua Region</option>
          {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></div>
      <div><label className="text-[11px] text-slate-500 block mb-1">Status</label>
        <select value={plateForm.status} onChange={e => setPlateForm({...plateForm, status: e.target.value as PlateStatus})}
          className="w-full border rounded-xl px-3 py-2 text-sm">
          <option value="internal">internal</option>
          <option value="lokal">lokal</option>
          <option value="eksternal">eksternal</option>
          <option value="tambahan">tambahan</option>
        </select></div>
    </div>
  )

  return (
    <div className="space-y-4">

      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-black text-slate-900 text-lg">Master Kendaraan</h3>
          <p className="text-slate-500 text-[12px]">Nomor polisi <b>internal</b> tidak dikenakan tarif saat discan</p>
        </div>
        <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full ${
          plateState === 'ready' ? 'bg-emerald-50 text-emerald-600' : plateState === 'offline' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${plateState === 'ready' ? 'bg-emerald-500' : plateState === 'offline' ? 'bg-amber-500' : 'bg-slate-400 animate-pulse'}`} />
          {plateState === 'ready' ? 'Server: Tersambung' : plateState === 'offline' ? 'Offline' : 'Memuat...'}
        </span>
      </div>

      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm max-w-3xl">
        <h3 className="font-bold mb-4">Daftar Nomor Polisi Baru</h3>
        {renderPlateFields()}
        <div className="flex gap-3">
          <button onClick={() => void handleSave()}
            className="w-48 py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700">
            Daftarkan
          </button>
        </div>
      </div>

      {/* Kartu ringkasan per golongan + Tambahan */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {GROUP_ORDER.map(g => (
          <button
            key={g}
            type="button"
            onClick={() => setFilterGolongan(prev => (prev === g ? 'all' : g))}
            aria-pressed={filterGolongan === g}
            title={g === 'tambahan' ? 'Plat baru dari mobile yang belum digolongkan' : `Tampilkan kartu ${GROUP_LABEL[g]}`}
            className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:shadow ${
              g === 'tambahan' ? 'border-purple-200' : 'border-slate-200'
            } ${filterGolongan === g ? 'ring-2 ring-blue-500' : ''}`}
          >
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              {g === 'tambahan' ? 'Tambahan (dari mobile)' : GROUP_LABEL[g]}
            </div>
            <div className="mt-1 flex items-center justify-center">
              <span className="text-4xl font-black text-slate-900">{countBy[g]}</span>
            </div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari SID, nomor polisi, unit, region…"
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <select
          value={filterGolongan}
          onChange={e => setFilterGolongan(e.target.value as 'all' | PlateStatus)}
          aria-label="Filter golongan"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="all">Semua Golongan</option>
          <option value="internal">Internal</option>
          <option value="lokal">Lokal</option>
          <option value="eksternal">Eksternal</option>
          <option value="tambahan">Tambahan</option>
        </select>
        <select
          value={filterRegion}
          onChange={e => setFilterRegion(e.target.value)}
          aria-label="Filter region"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">Semua Region</option>
          {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button
          type="button"
          onClick={exportPlates}
          disabled={visiblePlates.length === 0}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          title="Unduh daftar nomor polisi sebagai file Excel"
        >
          <Download size={15} /> .xlsx
        </button>
      </div>

      {plateState === 'loading' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 text-center text-slate-400 animate-pulse">
          Memuat...
        </div>
      ) : (
        groupsToShow.map(group => (
          <section
            key={group}
            aria-label={`Kartu ${GROUP_LABEL[group]}`}
            className={`bg-white rounded-none border shadow-sm overflow-hidden ${group === 'tambahan' ? 'border-purple-200' : 'border-slate-200'}`}
          >
            <header className="flex flex-wrap items-center justify-between gap-2 bg-slate-800 px-5 py-3">
              <h4 className="font-bold text-white">
                {group === 'tambahan' ? 'Tambahan' : `Golongan ${GROUP_LABEL[group]}`}
              </h4>
              {group === 'tambahan' && (
                <p className="text-[11px] text-purple-300">
                  Pilih tujuan di tiap baris lalu Simpan untuk memindah ke kartu utama.
                </p>
              )}
            </header>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead className="bg-slate-100 text-slate-500 text-[10px] uppercase tracking-wide">
                <tr><th className="text-left p-4 border-2 border-slate-200">SID</th><th className="text-left p-4 border-2 border-slate-200">No. Polisi</th><th className="text-left p-4 border-2 border-slate-200">UNIT</th><th className="text-left p-4 border-2 border-slate-200">APPLICATION</th><th className="text-left p-4 border-2 border-slate-200">OBJECT TYPE</th><th className="text-left p-4 border-2 border-slate-200">Region Asal</th><th className="text-left p-4 border-2 border-slate-200">Status</th><th className="text-right p-4 border-2 border-slate-200">Aksi</th></tr>
              </thead>
              <tbody>
                {renderRows(group)}
              </tbody>
            </table>
            </div>
          </section>
        ))
      )}

      {/* Popup edit di tempat — edit tanpa scroll ke form atas. */}
      {editOpen && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4" onClick={() => resetForm()}>
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900">Edit Nomor Polisi</h3>
                <p className="text-[12px] text-slate-500">Ubah data langsung di sini tanpa scroll ke atas.</p>
              </div>
              <button
                type="button"
                onClick={() => resetForm()}
                aria-label="Tutup popup edit"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>
            {renderPlateFields()}
            <div className="flex gap-3">
              <button onClick={() => resetForm()} className="flex-1 py-3 rounded-xl border text-slate-700 font-semibold">Batal</button>
              <button onClick={() => void handleSave()}
                className="flex-1 py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700">
                Update
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
