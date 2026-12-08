import { useState, useEffect } from 'react'
import { Pencil, Search } from 'lucide-react'
import { fetchPlates, createPlate, updatePlate, deletePlate, type PlateRecord, type PlateStatus } from '../../../services/plates'
import { fetchRegions, type Region } from '../../../services/regions'
import { formatPlateNumber, sanitizePlateInput, validatePlate } from '../../../utils/plateFormatter'




interface PlatesTabProps {
  plates: PlateRecord[]
  onPlatesChange: (p: PlateRecord[]) => void
  showToast: (msg: string, type?: 'success' | 'error') => void
}



export function PlatesTab({ plates, onPlatesChange, showToast }: PlatesTabProps) {
  const [regions, setRegions] = useState<Region[]>([])
  const [plateForm, setPlateForm] = useState({ plate: '', owner: '', originRegionId: '', status: 'internal' as PlateStatus })
  const [editPlateId, setEditPlateId] = useState<string | null>(null)
  const [plateState, setPlateState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [search, setSearch] = useState('')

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
    setPlateForm({ plate: '', owner: '', originRegionId: '', status: 'internal' })
    setEditPlateId(null)
  }

  const handleSave = async () => {
    const plate = formatPlateNumber(sanitizePlateInput(plateForm.plate))
    const check = validatePlate(plate)
    if (!check.valid) return showToast(check.error ?? 'Format no. polisi tidak valid', 'error')
    const input = {
      plate,
      owner: plateForm.owner.trim() || undefined,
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

  const statusColor = (s: string) =>
    s === 'internal' ? 'bg-slate-800 text-white' : s === 'lokal' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'

  const q = search.trim().toLowerCase()
  const visiblePlates = q
    ? plates.filter(p => `${p.plate} ${p.owner ?? ''} ${p.origin_region_name ?? ''} ${p.status}`.toLowerCase().includes(q))
    : plates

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
        <h3 className="font-bold mb-4">{editPlateId ? 'Edit Nomor Polisi' : 'Daftar Nomor Polisi Baru'}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
          <div><label className="text-[11px] text-slate-500 block mb-1">No. Polisi *</label>
            <input value={plateForm.plate}
              onChange={e => setPlateForm({ ...plateForm, plate: formatPlateNumber(sanitizePlateInput(e.target.value)) })}
              placeholder="B 1234 XY" inputMode="text" maxLength={11}
              className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide uppercase" /></div>
          <div><label className="text-[11px] text-slate-500 block mb-1">Pemilik (opsional)</label>
            <input value={plateForm.owner} onChange={e => setPlateForm({...plateForm, owner: e.target.value})}
              placeholder="Nama pemilik" className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
          <div><label className="text-[11px] text-slate-500 block mb-1">Region Asal</label>
            <select value={plateForm.originRegionId} onChange={e => setPlateForm({...plateForm, originRegionId: e.target.value})}
              className="w-full border rounded-xl px-3 py-2 text-sm">
              <option value="">—</option>
              {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></div>
          <div><label className="text-[11px] text-slate-500 block mb-1">Status</label>
            <select value={plateForm.status} onChange={e => setPlateForm({...plateForm, status: e.target.value as PlateStatus})}
              className="w-full border rounded-xl px-3 py-2 text-sm">
              <option value="internal">internal</option>
              <option value="lokal">lokal</option>
              <option value="eksternal">eksternal</option>
            </select></div>
        </div>
        <div className="flex gap-3">
          {editPlateId && <button onClick={resetForm} className="flex-1 py-3 rounded-xl border text-slate-700 font-semibold">Batal</button>}
          <button onClick={() => void handleSave()}
            className={`${editPlateId ? 'flex-1' : 'w-48'} py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700`}>
            {editPlateId ? 'Update' : 'Daftarkan'}
          </button>
        </div>
      </div>

      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cari nomor polisi, pemilik, region…"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-100 text-slate-500 text-[10px] uppercase tracking-wide">
            <tr><th className="text-left p-4 border-b border-slate-200">No. Polisi</th><th className="text-left p-4 border-b border-slate-200">Pemilik</th><th className="text-left p-4 border-b border-slate-200">Region Asal</th><th className="text-left p-4 border-b border-slate-200">Status</th><th className="text-right p-4 border-b border-slate-200">Aksi</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {plateState === 'loading' ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-400 animate-pulse">Memuat...</td></tr>
            ) : visiblePlates.length === 0 ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-400">Belum ada nomor polisi terdaftar</td></tr>
            ) : visiblePlates.map((p, i) => (
              <tr key={p.id} className={`${i % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50 transition-colors duration-150`}>
                <td className="p-4 font-mono font-bold tracking-wide">{p.plate}</td>
                <td className="p-4">{p.owner || <span className="text-slate-300">—</span>}</td>
                <td className="p-4">{p.origin_region_name || <span className="text-slate-300">—</span>}</td>
                <td className="p-4">
                  <span className={`px-2 py-1 rounded-full text-[10px] font-bold ${statusColor(p.status)}`}>{p.status}</span>
                </td>
                <td className="p-4 text-right">
                  <button onClick={() => { setEditPlateId(p.id); setPlateForm({ plate: formatPlateNumber(p.plate), owner: p.owner || '', originRegionId: p.origin_region_id || '', status: p.status }) }}
                    title={`Edit ${p.plate}`}
                    aria-label={`Edit ${p.plate}`}
                    className="text-blue-600 mr-4 inline-flex items-center"><Pencil size={14} /></button>
                  <button onClick={() => void handleDel(p.id)} className="text-red-500 font-bold text-sm">Hapus</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}
