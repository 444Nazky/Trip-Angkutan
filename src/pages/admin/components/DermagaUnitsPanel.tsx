import { useEffect, useState } from 'react'
import { fetchDermagas, type Dermaga } from '../../../services/dermagas'
import { getDermagaUnits, saveDermagaUnits, getPlateUnits } from '../../../services/dermagaUnits'

interface DermagaUnitsPanelProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

/**
 * Pengaturan unit no. polisi per dermaga.
 *
 * Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
 * dermaga-dermaga milik petugas yang login (difilter di server). Plat tanpa
 * unit (termasuk plat default) selalu ikut supaya form tidak kehilangan opsi.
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
      const first = ds[0]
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

  const handleSave = async () => {
    if (!selectedId) return
    setSaving(true)
    try {
      const next = { ...mapping, [selectedId]: checked }
      // Dermaga tanpa unit yang dicentang = tidak membatasi (hapus dari peta).
      if (checked.length === 0) delete next[selectedId]
      const res = await saveDermagaUnits(next)
      if (!res.ok) return showToast(res.reason ?? 'Gagal menyimpan unit dermaga', 'error')
      setMapping(next)
      showToast('Unit dermaga disimpan — mobile berikutnya mengunduh sesuai filter')
    } finally {
      setSaving(false)
    }
  }

  const selected = dermagas.find(d => d.id === selectedId)

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <h3 className="font-bold text-slate-900">Unit per Dermaga</h3>
      <p className="mt-0.5 text-[12px] text-slate-500">
        Pilih unit no. polisi yang boleh ditarik tiap dermaga. Mobile hanya mengunduh plat dari unit yang
        diset di sini (plat tanpa unit dan plat default selalu ikut).
      </p>

      {state === 'loading' ? (
        <p className="mt-4 text-center text-sm text-slate-400 animate-pulse">Memuat...</p>
      ) : state === 'offline' ? (
        <p className="mt-4 text-center text-sm text-slate-400">Offline — tidak bisa memuat data.</p>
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
                  {d.name}{(mapping[d.id]?.length ?? 0) > 0 ? ` (${mapping[d.id].length} unit)` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <p className="text-[11px] text-slate-500 mb-2">
              Unit untuk <b>{selected?.name ?? '-'}</b> — kosongkan semua untuk tidak membatasi.
            </p>
            {allUnits.length === 0 ? (
              <p className="text-[12px] text-slate-400">Belum ada UNIT di master no. polisi.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {allUnits.map(unit => {
                  const on = checked.includes(unit)
                  return (
                    <button
                      key={unit}
                      type="button"
                      onClick={() => toggleUnit(unit)}
                      aria-pressed={on}
                      className={`rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                        on
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {unit}
                    </button>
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
