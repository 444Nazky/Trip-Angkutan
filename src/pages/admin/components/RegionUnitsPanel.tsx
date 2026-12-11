import { useEffect, useState } from 'react'
import { fetchRegions, type Region } from '../../../services/regions'
import { getRegionUnits, saveRegionUnits, getPlateUnits } from '../../../services/regionUnits'

interface RegionUnitsPanelProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

/**
 * Pengaturan unit no. polisi per region.
 *
 * Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
 * region-region milik petugas yang login (difilter di server). Bila unit
 * kosong atau belum diset, hanya plat default yang diunduh.
 */
export function RegionUnitsPanel({ showToast }: RegionUnitsPanelProps) {
  const [regions, setRegions] = useState<Region[]>([])
  const [allUnits, setAllUnits] = useState<string[]>([])
  const [mapping, setMapping] = useState<Record<string, string[]>>({})
  const [selectedId, setSelectedId] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (state !== 'idle') return
    let alive = true
    setState('loading')
    Promise.all([fetchRegions(), getPlateUnits(), getRegionUnits()])
      .then(([rs, units, map]) => {
        if (!alive) return
        // Ketiga sumber harus benar-benar termuat. Dulu hanya wilayah yang dicek,
        // jadi unit/ mapping yang gagal menjadi [] / {} lalu "Belum ada UNIT" dan
        // Simpan menimpa mapping asli di server dengan daftar kosong.
        if (!Array.isArray(rs) || !Array.isArray(units) || map === null) {
          setState('offline')
          return
        }
        setRegions(rs)
        setAllUnits(units)
        setMapping(map)
        const first = rs[0]
        if (first) {
          setSelectedId(first.id)
          setChecked(map[first.id] ?? [])
        }
        setState('ready')
      })
      .catch(() => {
        if (alive) setState('offline')
      })
    return () => {
      alive = false
    }
  }, [state])

  const pickRegion = (id: string) => {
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
      // Region tanpa unit dicentang = hanya plat default yang dikirim ke HP.
      if (checked.length === 0) delete next[selectedId]
      const res = await saveRegionUnits(next)
      if (!res.ok) return showToast(res.reason ?? 'Gagal menyimpan unit region', 'error')
      setMapping(next)
      showToast('Unit Region tersimpan. HP petugas mengikuti saat Sinkronisasi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900">Unit per Region</h3>
      <p className="mt-0.5 text-[12px] text-slate-500">
        Pilih unit no. polisi yang boleh ditarik tiap region. Mobile hanya mengunduh plat dari unit yang
        diset di sini. Bila kosong, hanya plat default yang diunduh.
      </p>

      {state === 'idle' || state === 'loading' ? (
        <p className="mt-4 text-center text-sm text-slate-400 animate-pulse">Memuat...</p>
      ) : state === 'offline' ? (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <p className="font-semibold">Gagal memuat unit region.</p>
          <p className="mt-0.5">
            Data unit tidak ditampilkan dan simpan dinonaktifkan supaya mapping yang sudah tersimpan
            di server tidak tertimpa daftar kosong.
          </p>
          <button
            type="button"
            onClick={() => setState('idle')}
            className="mt-2 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-700 transition hover:bg-red-50"
          >
            Coba lagi
          </button>
        </div>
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
            {saving ? 'Menyimpan...' : 'Simpan Unit Region'}
          </button>
        </div>
      )}
    </div>
  )
}
