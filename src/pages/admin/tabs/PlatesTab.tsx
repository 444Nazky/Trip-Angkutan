import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Download, Pencil, Search, Trash2, X } from 'lucide-react'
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
  /** Golongan yang tabelnya disembunyikan via toggle di header tiap grup. */
  const [collapsed, setCollapsed] = useState<Record<PlateStatus, boolean>>({ internal: false, lokal: false, eksternal: false, tambahan: false })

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

  const openEdit = (p: PlateRecord) => {
    setEditPlateId(p.id)
    setPlateForm({
      plate: formatPlateNumber(p.plate),
      sid: p.sid || '',
      unit: p.unit || '',
      application: p.application || '',
      objectType: p.object_type || '',
      originRegionId: p.origin_region_id || '',
      status: p.status,
    })
    setEditOpen(true)
  }

  const renderRows = (group: PlateStatus) => {
    const rows = basePlates.filter(p => p.status === group)
    // Plat default selalu di paling atas dengan deskripsi Default.
    rows.sort((a, b) => Number(isDefaultPlate(b)) - Number(isDefaultPlate(a)))
    if (rows.length === 0) {
      return (
        <tr>
          <td colSpan={8} className="text-center text-slate-400">
            {plates.length === 0 ? 'Belum ada nomor polisi terdaftar' : 'Tidak ada nomor polisi di golongan ini'}
          </td>
        </tr>
      )
    }
    return rows.map((p) => (
      <tr key={p.id}>
        <td className="font-mono">{p.sid || <span className="text-slate-400">-</span>}</td>
        <td className="font-mono font-bold tracking-wide">{p.plate}</td>
        <td>{p.unit || ''}</td>
        <td>{p.application || ''}</td>
        <td>{p.object_type || ''}</td>
        <td>{p.origin_region_name || <span className="text-slate-400">Semua Region</span>}</td>
        <td>
          <span className="tbadge">{p.status}</span>
          {isDefaultPlate(p) && (
            <span className="tbadge" title="Plat default untuk kendaraan tanpa no. polisi">Default</span>
          )}
        </td>
        <td className="text-right">
          {group === 'tambahan' ? (
            <span className="inline-flex flex-wrap items-center justify-end gap-1">
              <select
                value={moveTarget[p.id] ?? ''}
                onChange={e => setMoveTarget(prev => ({ ...prev, [p.id]: e.target.value as MainGolongan }))}
                aria-label={`Pindah ${p.plate} ke golongan`}
                className="h-6 rounded border border-purple-200 bg-purple-50 px-1 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="">Pindah ke…</option>
                <option value="internal">Internal</option>
                <option value="lokal">Lokal</option>
                <option value="eksternal">Eksternal</option>
              </select>
              <button
                onClick={() => void handleMove(p.id)}
                disabled={!moveTarget[p.id] || movingId === p.id}
                className="h-6 rounded bg-purple-600 px-2 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
              >
                {movingId === p.id ? 'Menyimpan…' : 'Simpan'}
              </button>
              <button onClick={() => openEdit(p)}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="tact tact-edit h-6 w-6 inline-flex items-center justify-center"><Pencil size={12} /></button>
              <button onClick={() => void handleDel(p.id)}
                title={`Hapus ${p.plate}`}
                aria-label={`Hapus ${p.plate}`}
                className="tact tact-del h-6 w-6 inline-flex items-center justify-center"><Trash2 size={12} /></button>
            </span>
          ) : (
            <span className="inline-flex items-center justify-end gap-1">
              <button onClick={() => openEdit(p)}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="tact tact-edit h-6 w-6 inline-flex items-center justify-center"><Pencil size={12} /></button>
              <button onClick={() => void handleDel(p.id)}
                title={`Hapus ${p.plate}`}
                aria-label={`Hapus ${p.plate}`}
                className="tact tact-del h-6 w-6 inline-flex items-center justify-center"><Trash2 size={12} /></button>
            </span>
          )}
        </td>
      </tr>
    ))
  }

  /** Field form plat — dipakai ulang di panel samping dan popup edit. */
  const renderPlateFields = () => (
    <div className="grid grid-cols-1 gap-2">
      <div><label className="mb-0.5 block text-[11px] text-slate-500">No. Polisi *</label>
        <input value={plateForm.plate}
          onChange={e => setPlateForm({ ...plateForm, plate: formatPlateNumber(sanitizePlateInput(e.target.value)) })}
          placeholder="B 1234 XY" inputMode="text" maxLength={11}
          className="tinput font-mono uppercase" /></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">SID</label>
        <input value={plateForm.sid} onChange={e => setPlateForm({...plateForm, sid: e.target.value})}
          placeholder="SID" className="tinput font-mono" /></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">UNIT</label>
        <input value={plateForm.unit} onChange={e => setPlateForm({...plateForm, unit: e.target.value})}
          placeholder="Unit" className="tinput" /></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">APPLICATION</label>
        <input value={plateForm.application} onChange={e => setPlateForm({...plateForm, application: e.target.value})}
          placeholder="Application" className="tinput" /></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">OBJECT TYPE</label>
        <input value={plateForm.objectType} onChange={e => setPlateForm({...plateForm, objectType: e.target.value})}
          placeholder="Object type" className="tinput" /></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">Region Asal</label>
        <select value={plateForm.originRegionId} onChange={e => setPlateForm({...plateForm, originRegionId: e.target.value})}
          className="tinput">
          <option value="">Semua Region</option>
          {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></div>
      <div><label className="mb-0.5 block text-[11px] text-slate-500">Status</label>
        <select value={plateForm.status} onChange={e => setPlateForm({...plateForm, status: e.target.value as PlateStatus})}
          className="tinput">
          <option value="internal">internal</option>
          <option value="lokal">lokal</option>
          <option value="eksternal">eksternal</option>
          <option value="tambahan">tambahan</option>
        </select></div>
    </div>
  )

  return (
    <div className="space-y-3">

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

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-3">
          {/* Ringkasan per golongan — satu bar horizontal kompak */}
          <div className="tstatbar" role="group" aria-label="Ringkasan golongan nomor polisi">
            {GROUP_ORDER.map(g => (
              <button
                key={g}
                type="button"
                onClick={() => setFilterGolongan(prev => (prev === g ? 'all' : g))}
                aria-pressed={filterGolongan === g}
                title={g === 'tambahan' ? 'Plat baru dari mobile yang belum digolongkan' : `Tampilkan golongan ${GROUP_LABEL[g]}`}
              >
                <span>{g === 'tambahan' ? 'Tambahan' : GROUP_LABEL[g]}</span>
                <strong>{countBy[g]}</strong>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Cari SID, nomor polisi, unit, region…"
                className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <select
              value={filterGolongan}
              onChange={e => setFilterGolongan(e.target.value as 'all' | PlateStatus)}
              aria-label="Filter golongan"
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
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
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Semua Region</option>
              {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <button
              type="button"
              onClick={exportPlates}
              disabled={visiblePlates.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              title="Unduh daftar nomor polisi sebagai file Excel"
            >
              <Download size={14} /> .xlsx
            </button>
          </div>

          {plateState === 'loading' ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-slate-400 shadow-sm animate-pulse">
              Memuat...
            </div>
          ) : (
            groupsToShow.map(group => (
              <section
                key={group}
                aria-label={`Kartu ${GROUP_LABEL[group]}`}
                className={`overflow-hidden rounded-xl border bg-white shadow-sm ${group === 'tambahan' ? 'border-purple-200' : 'border-slate-200'}`}
              >
                <header className="tsub-head">
                  <h4>
                    {group === 'tambahan' ? 'Tambahan' : `Golongan ${GROUP_LABEL[group]}`}
                    <span>({countBy[group]})</span>
                  </h4>
                  {group === 'tambahan' && (
                    <p>
                      Pilih tujuan di tiap baris lalu Simpan untuk memindah ke kartu utama.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setCollapsed(prev => ({ ...prev, [group]: !prev[group] }))}
                    aria-expanded={!collapsed[group]}
                    aria-label={`${collapsed[group] ? 'Tampilkan' : 'Sembunyikan'} tabel ${GROUP_LABEL[group]}`}
                  >
                    {collapsed[group] ? 'Tampilkan' : 'Sembunyikan'}
                  </button>
                </header>
                {!collapsed[group] && (
                  <div className="overflow-x-auto">
                    <table className="table-slim w-full min-w-[640px] border-collapse text-[12px]">
                      <thead className="text-[10px] uppercase tracking-wide">
                        <tr><th className="text-left">SID</th><th className="text-left">No. Polisi</th><th className="text-left">UNIT</th><th className="text-left">APPLICATION</th><th className="text-left">OBJECT TYPE</th><th className="text-left">Region Asal</th><th className="text-left">Status</th><th className="text-right">Aksi</th></tr>
                      </thead>
                      <tbody className="text-[12px]">
                        {renderRows(group)}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))
          )}
        </div>

        <aside className="tpanel sticky top-4 w-full shrink-0 lg:w-80" aria-label="Form daftar nomor polisi baru">
          <h3 className="font-bold text-slate-900">Daftar Nomor Polisi Baru</h3>
          {renderPlateFields()}
          <button onClick={() => void handleSave()}
            className="mt-2 w-full bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            Daftarkan
          </button>
        </aside>
      </div>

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
            <div className="mt-3 flex gap-3">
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
