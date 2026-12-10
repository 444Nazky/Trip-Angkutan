import { useEffect, useMemo, useState } from 'react'
import { fetchRegions, type Region } from '../../../services/regions'
import { getRegionUnits, saveRegionUnits, getPlateUnits } from '../../../services/regionUnits'

interface RegionUnitsPanelProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

/**
 * Pengaturan unit no. polisi per region.
 *
 * Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
 * region-region milik petugas yang login (difilter di server). Plat tanpa
 * unit (termasuk plat default) selalu ikut supaya form tidak kehilangan opsi.
 */
export function RegionUnitsPanel({ showToast }: RegionUnitsPanelProps) {
  const [regions, setRegions] = useState<Region[]>([])
  const [allUnits, setAllUnits] = useState<string[]>([])
  const [mapping, setMapping] = useState<Record<string, string[]>>({})
  const [selectedId, setSelectedId] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (state !== 'idle') return
    setState('loading')
    Promise.all([fetchRegions(), getPlateUnits(), getRegionUnits()]).then(([rs, units, map]) => {
      const list = Array.isArray(rs) ? rs : []
      if (!Array.isArray(rs)) { setState('offline'); return }
      setRegions(list)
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

  const pickRegion = (id: string) => {
    setSelectedId(id)
    setChecked(mapping[id] ?? [])
  }

  const toggleUnit = (unit: string) => {
    setChecked(prev => (prev.includes(unit) ? prev.filter(u => u !== unit) : [...prev, unit]))
  }

  const filteredUnits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allUnits
    return allUnits.filter(u => u.toLowerCase().includes(q))
  }, [allUnits, query])

  const selectAll = () => {
    setChecked(prev => Array.from(new Set([...prev, ...filteredUnits])))
  }

  const clearAll = () => {
    setChecked([])
  }

  const handleSave = async () => {
    if (!selectedId) return
    setSaving(true)
    try {
      const next = { ...mapping, [selectedId]: checked }
      // Region tanpa unit yang dicentang = tidak membatasi (hapus dari peta).
      if (checked.length === 0) delete next[selectedId]
      const res = await saveRegionUnits(next)
      if (!res.ok) return showToast(res.reason ?? 'Gagal menyimpan unit region', 'error')
      setMapping(next)
      showToast('Simpan Unit Region — mobile berikutnya mengunduh sesuai filter')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900">Unit per Region</h3>
      <p className="mt-0.5 text-[12px] text-slate-500">
        Pilih unit no. polisi yang boleh ditarik tiap region. Mobile hanya mengunduh plat dari unit yang
        diset di sini (plat tanpa unit dan plat default selalu ikut).
      </p>

      {state === 'loading' ? (
        <p className="mt-4 text-center text-sm text-slate-400 animate-pulse">Memuat...</p>
      ) : state === 'offline' ? (
        <p className="mt-4 text-center text-sm text-slate-400">Offline — tidak bisa memuat data.</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Region</label>
            <select
              value={selectedId}
              onChange={e => pickRegion(e.target.value)}
              className="w-full max-w-md border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {regions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}{(mapping[r.id]?.length ?? 0) > 0 ? ` (${mapping[r.id].length} unit)` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Cari kode unit..."
                aria-label="Cari kode unit"
                className="min-w-0 flex-1 border rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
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
            ) : filteredUnits.length === 0 ? (
              <p className="text-[12px] text-slate-400">Tidak ada kode unit yang cocok.</p>
            ) : (
              <div className="grid grid-flow-col grid-rows-7 gap-x-8 gap-y-2 overflow-x-auto pb-1 max-sm:grid-flow-row max-sm:grid-cols-2 max-sm:grid-rows-none">
                {filteredUnits.map(unit => {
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
            {saving ? 'Menyimpan...' : 'Simpan Unit Region'}
          </button>
        </div>
      )}
    </div>
  )
}
