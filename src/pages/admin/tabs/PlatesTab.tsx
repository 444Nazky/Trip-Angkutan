import { useState, useEffect, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { Download, Pencil, Search, X } from 'lucide-react'
import { fetchPlates, fetchPlateRegistrations, createPlate, updatePlate, deletePlate, movePlateStatus, type PlateRecord, type PlateStatus, type PlateRegistration } from '../../../services/plates'
import { fetchRegions, type Region } from '../../../services/regions'
import { downloadXlsx, metaRows, tanggalLabel } from '../../../services/xlsx'
import { dayKeyWib, formatReportDateTime } from '../../../services/trips'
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

/**
 * Label golongan sementara plat 'tambahan'.
 *
 * Nilainya berasal dari kategori yang dipilih petugas di form kendaraan
 * mobile. Hanya Lokal/Eksternal; Internal wajib didaftarkan admin.
 */
const PENDING_LABEL: Record<'lokal' | 'eksternal', string> = {
  lokal: 'Lokal',
  eksternal: 'Eksternal',
}

interface PlateFormState {
  plate: string
  sid: string
  unit: string
  application: string
  objectType: string
  originRegionId: string
  status: PlateStatus
}

const EMPTY_PLATE_FORM: PlateFormState = {
  plate: '',
  sid: '',
  unit: '',
  application: '',
  objectType: '',
  originRegionId: '',
  status: 'internal',
}

/** Nomor polisi opsional. Kosong atau tidak sesuai pola memakai label ini. */
export const NO_PLATE_LABEL = 'gada nomerny'

function plateForSave(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return NO_PLATE_LABEL
  const formatted = formatPlateNumber(sanitizePlateInput(trimmed))
  return validatePlate(formatted).valid ? formatted : NO_PLATE_LABEL
}

/**
 * Field master kendaraan. Dipakai form daftar baru dan modal edit supaya
 * aturan serta susunan kolom selalu sama.
 */
function PlateFields({
  form,
  setForm,
  regions,
  mode,
}: {
  form: PlateFormState
  setForm: Dispatch<SetStateAction<PlateFormState>>
  regions: Region[]
  mode: 'create' | 'edit'
}) {
  const update = (patch: Partial<PlateFormState>) => setForm(prev => ({ ...prev, ...patch }))
  const onPlateChange = (value: string) => {
    // Form daftar baru memformat otomatis. Modal edit memakai nilai apa adanya
    // supaya label "gada nomerny" tidak berubah saat dibuka.
    update({ plate: mode === 'create' ? formatPlateNumber(sanitizePlateInput(value)) : value.toUpperCase() })
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div className="sm:col-span-2">
        <label className="text-[11px] text-slate-500 block mb-1">No. Polisi</label>
        <input
          value={form.plate}
          onChange={e => onPlateChange(e.target.value)}
          placeholder="B 1234 XY"
          inputMode="text"
          maxLength={16}
          className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide uppercase"
        />
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">SID</label>
        <input value={form.sid} onChange={e => update({ sid: e.target.value })}
          placeholder="A000000" className="w-full border rounded-xl px-3 py-2 text-sm font-mono" />
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">Unit</label>
        <input value={form.unit} onChange={e => update({ unit: e.target.value })}
          placeholder="SMWE" className="w-full border rounded-xl px-3 py-2 text-sm uppercase" />
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">Application</label>
        <input value={form.application} onChange={e => update({ application: e.target.value })}
          placeholder="DUMP TRUCK 7 TON" className="w-full border rounded-xl px-3 py-2 text-sm" />
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">Object Type</label>
        <input value={form.objectType} onChange={e => update({ objectType: e.target.value })}
          placeholder="DUMP TRUCK" className="w-full border rounded-xl px-3 py-2 text-sm" />
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">Region Asal</label>
        <select value={form.originRegionId} onChange={e => update({ originRegionId: e.target.value })}
          className="w-full border rounded-xl px-3 py-2 text-sm">
          <option value="">Semua Region</option>
          {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      <div>
        <label className="text-[11px] text-slate-500 block mb-1">Status</label>
        <select value={form.status} onChange={e => update({ status: e.target.value as PlateStatus })}
          className="w-full border rounded-xl px-3 py-2 text-sm">
          <option value="internal">internal</option>
          <option value="lokal">lokal</option>
          <option value="eksternal">eksternal</option>
          <option value="tambahan">tambahan</option>
        </select>
      </div>
    </div>
  )
}

export function PlatesTab({ plates, onPlatesChange, showToast }: PlatesTabProps) {
  const [regions, setRegions] = useState<Region[]>([])
  const [plateForm, setPlateForm] = useState<PlateFormState>(EMPTY_PLATE_FORM)
  const [editRow, setEditRow] = useState<PlateRecord | null>(null)
  const [editForm, setEditForm] = useState<PlateFormState>(EMPTY_PLATE_FORM)
  const [plateState, setPlateState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [search, setSearch] = useState('')
  /** Filter golongan memakai kolom `status` (internal/lokal/eksternal/tambahan). */
  const [filterGolongan, setFilterGolongan] = useState<'all' | PlateStatus>('all')
  /** Filter region asal ('' = semua region). */
  const [filterRegion, setFilterRegion] = useState('')
  /** Tujuan "Pindah" per baris kartu Tambahan. */
  const [moveTarget, setMoveTarget] = useState<Record<string, MainGolongan>>({})
  const [movingId, setMovingId] = useState<string | null>(null)
  const [registrations, setRegistrations] = useState<PlateRegistration[]>([])
  /** Riwayat punya status sendiri: gagal dimuat bukan berarti tidak ada data. */
  const [registrationState, setRegistrationState] = useState<'loading' | 'ready' | 'offline'>('loading')

  useEffect(() => {
    if (plateState !== 'idle') return
    setPlateState('loading')
    Promise.all([fetchPlates(), fetchRegions(), fetchPlateRegistrations()]).then(([pls, regs, history]) => {
      setRegistrationState(history === null ? 'offline' : 'ready')
      if (history) setRegistrations(history)
      if (pls === null) { setPlateState('offline'); return }
      onPlatesChange(pls)
      if (regs) setRegions(regs)
      setPlateState('ready')
    })
    // `onPlatesChange` identik dengan setter state parent (stabil), jadi
    // menambahkannya tidak memicu fetch ulang; guard `plateState` tetap penentu.
  }, [plateState, onPlatesChange])

  const formFromPlate = (p: PlateRecord): PlateFormState => ({
    plate: p.plate ?? '',
    sid: p.sid ?? '',
    unit: p.unit ?? '',
    application: p.application ?? '',
    objectType: p.object_type ?? '',
    originRegionId: p.origin_region_id ?? '',
    status: p.status,
  })

  const openEdit = (p: PlateRecord) => {
    setEditRow(p)
    setEditForm(formFromPlate(p))
  }

  const closeEdit = () => {
    setEditRow(null)
    setEditForm(EMPTY_PLATE_FORM)
  }

  const buildInput = (form: PlateFormState, plate: string) => ({
    plate,
    sid: form.sid.trim() || undefined,
    unit: form.unit.trim() || undefined,
    application: form.application.trim() || undefined,
    objectType: form.objectType.trim() || undefined,
    originRegionId: form.originRegionId || null,
    status: form.status,
  })

  const handleCreate = async () => {
    const plate = plateForSave(plateForm.plate)
    const res = await createPlate(buildInput(plateForm, plate))
    if (!res.ok) return showToast(res.reason ?? 'No. polisi gagal didaftarkan karena server menolak permintaan', 'error')
    const fresh = await fetchPlates()
    if (fresh) onPlatesChange(fresh)
    setPlateForm(EMPTY_PLATE_FORM)
    showToast('No. polisi terdaftar')
  }

  const handleUpdate = async () => {
    if (!editRow) return
    const original = String(editRow.plate ?? '').trim()
    const nextPlate = plateForSave(editForm.plate)
    const plateToSend = nextPlate !== original ? nextPlate : undefined
    const input: {
      plate?: string
      sid?: string
      unit?: string
      application?: string
      objectType?: string
      originRegionId?: string | null
      status?: PlateStatus
    } = {
      sid: editForm.sid.trim() || undefined,
      unit: editForm.unit.trim() || undefined,
      application: editForm.application.trim() || undefined,
      objectType: editForm.objectType.trim() || undefined,
      originRegionId: editForm.originRegionId || null,
      status: editForm.status,
    }
    if (plateToSend !== undefined) input.plate = plateToSend
    const res = await updatePlate(editRow.id, input)
    if (!res.ok) return showToast(res.reason ?? 'No. polisi gagal diperbarui karena server menolak permintaan', 'error')
    const fresh = await fetchPlates()
    if (fresh) onPlatesChange(fresh)
    closeEdit()
    showToast('No. polisi diupdate')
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
    if (editRow?.id === id) closeEdit()
    showToast('No. polisi dihapus')
  }

  /** Pindah satu baris kartu Tambahan ke golongan utama (PUT /plates/:id/status). */
  const handleMove = async (id: string) => {
    // Nilai awal dropdown = golongan yang dipilih petugas di mobile, jadi
    // admin boleh langsung menekan Simpan tanpa memilih ulang.
    const target = moveTarget[id] ?? plates.find(p => p.id === id)?.pending_status ?? undefined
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

  /** Format ringkas "11/12 08:41" WIB untuk kolom waktu history. */
  const registrationTime = (iso: string | null) => {
    if (!iso) return '-'
    const day = dayKeyWib(iso)
    const { time } = formatReportDateTime(iso)
    if (day === '-' || !time) return '-'
    return `${day.slice(8, 10)}/${day.slice(5, 7)} ${time}`
  }

  /** Sel tabel master: garis 1px di semua sisi supaya terbaca seperti spreadsheet. */
  const cell = 'py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200 whitespace-nowrap'
  const head = 'py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 whitespace-nowrap'

  const q = search.trim().toLowerCase()
  /** Basis kartu: saring pencarian + region, BELUM saring golongan. */
  const basePlates = plates.filter(p => {
    if (filterRegion && String(p.origin_region_id ?? '') !== filterRegion) return false
    if (!q) return true
    return `${p.plate} ${p.golongan ?? ''} ${p.sid ?? ''} ${p.unit ?? ''} ${p.application ?? ''} ${p.object_type ?? ''} ${p.origin_region_name ?? ''} ${p.status}`
      .toLowerCase()
      .includes(q)
  })
  const countBy: Record<PlateStatus, number> = { internal: 0, lokal: 0, eksternal: 0, tambahan: 0 }
  for (const p of basePlates) {
    if (p.status === 'internal' || p.status === 'lokal' || p.status === 'eksternal' || p.status === 'tambahan') {
      countBy[p.status] += 1
    }
  }

  // Plat default selalu di atas supaya mudah ditemukan, lalu urut nomor polisi
  // dan SID. Banyak aset boleh memakai nomor yang sama, jadi SID jadi pemecah
  // urutan terakhir agar tampilan stabil.
  const DEFAULT_PLATE_KEYS = new Set(['KB9997INT', 'KB9998LKL', 'KB9999EXT'])
  const plateKeyOf = (p: PlateRecord) => String(p.plate ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const plateRank = (p: PlateRecord) =>
    DEFAULT_PLATE_KEYS.has(plateKeyOf(p))
      ? 0
      : String(p.plate ?? '').trim().toLowerCase() === NO_PLATE_LABEL ? 1 : 2
  const isDefaultRow = (p: PlateRecord) => DEFAULT_PLATE_KEYS.has(plateKeyOf(p))
  const orderedPlates = [...basePlates].sort((a, b) => {
    const rankDiff = plateRank(a) - plateRank(b)
    if (rankDiff !== 0) return rankDiff
    if (plateRank(a) !== 1) {
      const byPlate = String(a.plate ?? '').toLowerCase().localeCompare(String(b.plate ?? '').toLowerCase())
      if (byPlate !== 0) return byPlate
    }
    return String(a.sid ?? '').localeCompare(String(b.sid ?? ''))
  })

  const groupsToShow = GROUP_ORDER.filter(g => filterGolongan === 'all' || g === filterGolongan)
  const visiblePlates = orderedPlates.filter(p => filterGolongan === 'all' || p.status === filterGolongan)

  const exportPlates = () => {
    if (visiblePlates.length === 0) {
      showToast('Tidak ada nomor polisi untuk diekspor', 'error')
      return
    }
    const header = ['SID', 'No. Polisi', 'Unit', 'Application', 'Object Type', 'Region Asal', 'Status']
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
    const rows = orderedPlates.filter(p => p.status === group)
    if (rows.length === 0) {
      return (
        <tr>
          <td colSpan={8} className="py-6 px-3.5 text-center text-[13px] text-slate-400 border border-slate-200">
            {plateState === 'offline'
              ? 'Data nomor polisi tidak dapat dimuat dari server'
              : plates.length === 0
                ? 'Belum ada nomor polisi terdaftar'
                : 'Tidak ada nomor polisi di golongan ini'}
          </td>
        </tr>
      )
    }
    return rows.map((p, i) => (
      <tr
        key={p.id}
        className={`${isDefaultRow(p) ? 'bg-blue-50 hover:bg-blue-100' : i % 2 === 1 ? 'bg-slate-50/40 hover:bg-slate-50' : 'hover:bg-slate-50'} transition-colors duration-150`}
      >
        <td className={`${cell} font-mono text-[12px] ${isDefaultRow(p) ? 'border-l-4 border-l-blue-600 font-bold text-blue-700' : 'text-slate-500'}`}>{p.sid || '-'}</td>
        <td className={`${cell} font-mono font-bold tracking-wide ${isDefaultRow(p) ? 'text-blue-700' : ''}`}>
          <span className="flex flex-col" data-plate={p.plate}>
            <span className="inline-flex items-center gap-2">
              <span>{p.plate}</span>
              {isDefaultRow(p) && (
                <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">DEFAULT</span>
              )}
            </span>
            {p.golongan && (
              <span className="text-[10px] font-normal text-slate-500">Gol. {p.golongan}</span>
            )}
          </span>
        </td>
        <td className={`${cell} text-[12px]`}>{p.unit || '-'}</td>
        <td className={`${cell} text-[12px]`}>{p.application || '-'}</td>
        <td className={`${cell} text-[12px]`}>{p.object_type || '-'}</td>
        <td className={cell}>{p.origin_region_name || <span className="text-slate-400">Semua Region</span>}</td>
        <td className={cell}>
          {group === 'tambahan' ? (
            p.pending_status ? (
              <span
                className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full ${statusColor(p.pending_status)}`}
                title="Golongan yang dipilih petugas di form mobile"
              >
                {PENDING_LABEL[p.pending_status]}
              </span>
            ) : (
              <span className="text-[11px] text-slate-400" title="Petugas belum memilih golongan Lokal/Eksternal">
                Belum dipilih
              </span>
            )
          ) : (
            <span className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full ${statusColor(p.status)}`}>{p.status}</span>
          )}
        </td>
        <td className={`${cell} text-right`}>
          {group === 'tambahan' ? (
            <span className="inline-flex items-center justify-end gap-2">
              <select
                value={moveTarget[p.id] ?? p.pending_status ?? ''}
                onChange={e => setMoveTarget(prev => ({ ...prev, [p.id]: e.target.value as MainGolongan }))}
                aria-label={`Pindah ${p.plate} ke golongan`}
                className="rounded-lg border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[11px] text-slate-700 focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="">Pindah ke…</option>
                <option value="internal">Internal</option>
                <option value="lokal">Lokal</option>
                <option value="eksternal">Eksternal</option>
              </select>
              <button
                onClick={() => void handleMove(p.id)}
                disabled={!(moveTarget[p.id] ?? p.pending_status) || movingId === p.id}
                className="rounded-lg bg-purple-600 px-1.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
              >
                {movingId === p.id ? 'Menyimpan…' : 'Simpan'}
              </button>
              <button onClick={() => openEdit(p)}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="text-blue-600 text-xs py-0.5 px-1.5 inline-flex items-center"><Pencil size={14} /></button>
              <button onClick={() => void handleDel(p.id)} className="text-red-500 font-semibold text-xs py-0.5 px-1.5">Hapus</button>
            </span>
          ) : (
            <span className="inline-flex items-center justify-end gap-2">
              <button onClick={() => openEdit(p)}
                title={`Edit ${p.plate}`}
                aria-label={`Edit ${p.plate}`}
                className="text-blue-600 text-xs py-0.5 px-1.5 inline-flex items-center"><Pencil size={14} /></button>
              <button onClick={() => void handleDel(p.id)} className="text-red-500 font-semibold text-xs py-0.5 px-1.5">Hapus</button>
            </span>
          )}
        </td>
      </tr>
    ))
  }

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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-5 flex flex-col bg-white rounded-xl p-6 border border-slate-200 shadow-sm">
          <h3 className="font-bold mb-4">Daftar Nomor Polisi Baru</h3>
          <PlateFields form={plateForm} setForm={setPlateForm} regions={regions} mode="create" />
          <div className="flex gap-3 mt-4">
            <button onClick={() => void handleCreate()}
              className="w-48 py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700">
              Daftarkan
            </button>
          </div>
        </div>

        <div className="xl:col-span-7 flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between gap-2 py-2 px-3.5 text-[13px] font-semibold text-white bg-[#1e293b]">
            <h3 className="text-white">History Pendaftaran dari Mobile</h3>
            <span className="text-[11px] font-medium text-slate-300">
              {registrationState === 'loading'
                ? '(memuat…)'
                : registrationState === 'offline'
                  ? '(gagal dimuat)'
                  : `(${registrations.length} terbaru)`}
            </span>
          </div>
          <div className="max-h-[184px] flex-1 overflow-y-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 border border-slate-200">Waktu</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 border border-slate-200">No. Polisi</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 border border-slate-200">Dermaga</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 border border-slate-200">Petugas</th>
                </tr>
              </thead>
              <tbody>
                {registrationState === 'offline' ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3.5 text-center text-[12px] text-amber-600 border border-slate-200">
                      Riwayat pendaftaran tidak dapat dimuat dari server
                    </td>
                  </tr>
                ) : registrationState === 'loading' ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3.5 text-center text-[12px] text-slate-400 border border-slate-200 animate-pulse">
                      Memuat riwayat...
                    </td>
                  </tr>
                ) : registrations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3.5 text-center text-[12px] text-slate-400 border border-slate-200">
                      Belum ada pendaftaran dari mobile
                    </td>
                  </tr>
                ) : registrations.map(r => (
                  <tr key={r.id} className="hover:bg-slate-50 transition-colors duration-150">
                    <td className="py-1.5 px-3.5 text-[12px] font-mono text-slate-500 border border-slate-200 whitespace-nowrap">{registrationTime(r.created_at)}</td>
                    <td className="py-1.5 px-3.5 text-[12px] font-mono font-bold text-slate-800 border border-slate-200 whitespace-nowrap">{r.plate}</td>
                    <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200">{r.dermaga_name || '-'}</td>
                    <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200">{r.officer_name || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
            title={g === 'tambahan' ? 'Plat baru yang belum digolongkan' : `Tampilkan kartu ${GROUP_LABEL[g]}`}
            className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:shadow ${
              g === 'tambahan' ? 'border-purple-200' : 'border-slate-200'
            } ${filterGolongan === g ? 'ring-2 ring-blue-500' : ''}`}
          >
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              {GROUP_LABEL[g]}
            </div>
            <div className="mt-1 flex items-center justify-center gap-2">
              <span className="text-4xl font-black text-slate-900">
                {plateState === 'offline' ? '-' : countBy[g]}
              </span>
            </div>
            <div className="mt-1 text-center text-[11px] text-slate-500">
              {plateState === 'offline'
                ? 'Jumlah tidak diketahui - server tidak merespons'
                : g === 'tambahan' ? 'Belum digolongkan, pindahkan ke kartu utama' : `${countBy[g]} nomor polisi`}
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
            placeholder="Cari nomor polisi, SID, unit, aplikasi, region…"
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
            className={`bg-white rounded-xl border shadow-sm overflow-hidden ${group === 'tambahan' ? 'border-purple-200' : 'border-slate-200'}`}
          >
            <header className="flex flex-wrap items-center justify-between gap-2 bg-[#1e293b] px-3.5 py-2">
              <h4 className="text-[13px] font-semibold text-white">
                {group === 'tambahan' ? 'Tambahan' : `Golongan ${GROUP_LABEL[group]}`}
              </h4>
              {group === 'tambahan' && (
                <p className="text-[11px] font-normal text-slate-300">
                  Golongan mengikuti pilihan petugas di mobile. Pilih tujuan bila perlu diubah, lalu Simpan.
                </p>
              )}
            </header>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse">
              <thead>
                <tr>
                  <th className={`${head} w-[110px]`}>SID</th>
                  <th className={head}>No. Polisi</th>
                  <th className={head}>Unit</th>
                  <th className={head}>Application</th>
                  <th className={head}>Object Type</th>
                  <th className={head}>Region Asal</th>
                  <th className={head}>{group === 'tambahan' ? 'Golongan' : 'Status'}</th>
                  <th className={`${head} !text-right`}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {renderRows(group)}
              </tbody>
            </table>
            </div>
          </section>
        ))
      )}

      {editRow && createPortal((
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Nomor Polisi"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="font-bold text-slate-900">Edit Nomor Polisi</h3>
                <p className="text-[11px] text-slate-500">Ubah data langsung di sini tanpa scroll ke atas.</p>
              </div>
              <button onClick={closeEdit} aria-label="Tutup" className="text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>
            <div className="overflow-y-auto p-5">
              <PlateFields form={editForm} setForm={setEditForm} regions={regions} mode="edit" />
            </div>
            <div className="flex gap-2 border-t border-slate-200 px-5 py-3">
              <button onClick={closeEdit} className="flex-1 rounded-xl border border-slate-200 py-2.5 font-semibold text-slate-700">
                Batal
              </button>
              <button onClick={() => void handleUpdate()} className="flex-1 rounded-xl bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700">
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  )
}
