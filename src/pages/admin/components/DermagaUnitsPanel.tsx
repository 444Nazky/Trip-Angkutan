import { useEffect, useState } from 'react'
import { fetchDermagas, type Dermaga } from '../../../services/dermagas'
import { getDermagaUnits, saveDermagaUnits, getPlateUnits } from '../../../services/dermagaUnits'

interface DermagaUnitsPanelProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

/**
 * Pengaturan unit no. polisi per dermaga.
 *
 * Mobile petugas hanya mengunduh plat yang unit-nya termasuk gabungan unit
 * dermaga miliknya (difilter di server). Bila admin belum mengatur unit untuk
 * dermaga mana pun, server memakai pengaturan Unit per Region.
 *
 * Menghapus centang lalu menyimpan membuat unit itu tidak lagi diunduh ke HP
 * pada Sinkronisasi berikutnya.
 */
export function DermagaUnitsPanel({ showToast }: DermagaUnitsPanelProps) {
  const [dermagas, setDermagas] = useState<Dermaga[]>([])
  const [allUnits, setAllUnits] = useState<string[]>([])
  const [mapping, setMapping] = useState<Record<string, string[]>>({})
  const [selectedId, setSelectedId] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (state !== 'idle') return
    setState('loading')
    Promise.all([fetchDermagas(), getPlateUnits(), getDermagaUnits()]).then(([ds, units, map]) => {
      const list = Array.isArray(ds) ? ds : []
      if (!Array.isArray(ds)) { setState('offline'); return }
      setDermagas(list)
      setAllUnits(units ?? [])
      const m = map ?? {}
      setMapping(m)
      const first = list[0]
      if (first) {
        setSelectedId(first.id)
        setChecked(m[first.id] ?? [])
      }
      setState('ready')
    })
  }, [state])

  const pickDermaga = (id: string) => {
    setSelectedId(id)
    setChecked(mapping[id] ?? [])
  }

  const toggleUnit = (unit: string) => {
    setChecked(prev => (prev.includes(unit) ? prev.filter(u => u !== unit) : [...prev, unit]))
  }

  const selectAll = () => {
    setChecked(prev => Array.from(new Set([...prev, ...allUnits])))
  }

  const clearAll = () => {
    setChecked([])
  }

  const handleSave = async () => {
    if (!selectedId) return
    setSaving(true)
    try {
      const next = { ...mapping, [selectedId]: checked }
      // Dermaga tanpa unit dicentang = tidak membatasi di tingkat dermaga.
      // Server memakai Unit per Region sebagai cadangan.
      if (checked.length === 0) delete next[selectedId]
      const res = await saveDermagaUnits(next)
      if (!res.ok) return showToast(res.reason ?? 'Gagal menyimpan unit dermaga', 'error')
      setMapping(next)
      showToast('Unit Dermaga tersimpan. HP petugas mengikuti saat Sinkronisasi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900">Unit per Dermaga</h3>
      <p className="mt-0.5 text-[12px] text-slate-500">
        Pilih unit no. polisi yang boleh ditarik tiap dermaga. Mobile hanya mengunduh plat dari unit
        dermaga petugas. Unit yang dicabut hilang dari HP pada Sinkronisasi berikutnya.
      </p>

      {state === 'loading' ? (
        <p className="mt-4 text-center text-sm text-slate-400 animate-pulse">Memuat...</p>
      ) : state === 'offline' ? (
        <p className="mt-4 text-center text-sm text-slate-400">Offline - tidak bisa memuat data.</p>
      ) : dermagas.length === 0 ? (
        <p className="mt-4 text-center text-sm text-slate-400">Belum ada dermaga.</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Dermaga</label>
            <select
              value={selectedId}
              onChange={e => pickDermaga(e.target.value)}
              className="w-full max-w-md border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {dermagas.map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}{d.region_name ? ` - ${d.region_name}` : ''}
                  {(mapping[d.id]?.length ?? 0) > 0 ? ` (${mapping[d.id].length} unit)` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                {checked.length} / {allUnits.length} dipilih
              </span>
              <button
                type="button"
                onClick={selectAll}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Pilih Semua
              </button>
              <button
                type="button"
                onClick={clearAll}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Kosongkan
              </button>
            </div>
            {allUnits.length === 0 ? (
              <p className="text-[12px] text-slate-400">Belum ada UNIT di master no. polisi.</p>
            ) : (
              <div className="grid grid-flow-col grid-rows-7 gap-x-8 gap-y-2 overflow-x-auto pb-1 max-sm:grid-flow-row max-sm:grid-cols-2 max-sm:grid-rows-none">
                {allUnits.map(unit => {
                  const on = checked.includes(unit)
                  return (
                    <label
                      key={unit}
                      className="flex min-w-0 cursor-pointer items-center gap-2.5"
                    >
                      <span className={`min-w-[50px] font-mono text-[13px] font-semibold ${on ? 'text-blue-700' : 'text-slate-700'}`}>
                        {unit}
                      </span>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggleUnit(unit)}
                        aria-label={`Unit ${unit}`}
                        className="h-[18px] w-[18px] shrink-0 cursor-pointer rounded border-slate-300 accent-blue-600"
                      />
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || !selectedId}
            className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Unit Dermaga'}
          </button>
        </div>
      )}
    </div>
  )
}
