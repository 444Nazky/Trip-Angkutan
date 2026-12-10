/**
 * Tab "Master Dermaga" — kelola dermaga. Wilayah (region) bersifat tetap
 * (hardcoded lewat migrasi), tidak bisa ditambah/dihapus/diubah dari dashboard.
 *
 * Prinsip tab ini: DASHBOARD HARUS SAMA DENGAN DATABASE.
 *
 *   - Tidak ada data contoh/kosong: baris hanya muncul kalau benar-benar ada
 *     di server (`GET /regions`, `GET /dermagas`). Bila server tidak bisa
 *     dihubungi, tabel menampilkan pesan, bukan baris palsu.
 *   - Setiap tambah/hapus menulis ke server lebih dulu, lalu data dimuat ULANG
 *     dari server (`load()`). State lokal tidak pernah diubah sendiri, jadi
 *     yang tampil selalu apa yang tersimpan di database.
 *   - Dermaga yang wilayahnya sudah tidak ada di database tetap ditampilkan
 *     di bagian "tanpa wilayah" supaya tidak ada data yang tersembunyi.
 *
 * Tampilan tab ini memakai utility slim global (.table-slim, .tsub-head,
 * .tact, .tbadge, .tpanel, .tinput, .tstatbar): tabel kiri (flex-1) + form
 * di panel kanan .tpanel.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Landmark, MapPin, Pencil, Plus, RefreshCw, Trash2, TriangleAlert, Users, Download } from 'lucide-react'
import {
  fetchAdminRegions,
  type AdminRegionRow,
} from '../../../services/tariffs'
import {
  fetchDermagas,
  createDermaga,
  deleteDermaga,
  updateDermaga,
  fetchRoutes,
  type Dermaga,
  type Route,
} from '../../../services/dermagas'
import { api } from '../../../services/api'
import { downloadXlsx, metaRows, tanggalLabel } from '../../../services/xlsx'
import type { BackendOfficerRow } from '../components/types'

interface RegionTabProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

/** Wilayah master (tarif induk) — selalu tampil paling atas. */
const MASTER_REGION_NAME = 'BADAU'

/** Kunci kelompok untuk dermaga yang wilayahnya sudah tidak ada di database. */
const ORPHAN_KEY = '__orphan__'

const labelOf = (row: { name?: string | null; code?: string | null }) =>
  String(row.name ?? '').trim() || String(row.code ?? '').trim() || '(tanpa nama)'

/* Slim: tabel & form memakai utility global (.table-slim, .tsub-head, .tact,
   .tact-edit, .tact-del, .tbadge, .tpanel, .tinput, .tstatbar). */

export function RegionTab({ showToast }: RegionTabProps) {
  const [regions, setRegions] = useState<AdminRegionRow[]>([])
  const [dermagas, setDermagas] = useState<Dermaga[]>([])
  /** Rute seluruh wilayah — hanya untuk menghitung dampak hapus dermaga. */
  const [routes, setRoutes] = useState<Route[] | null>(null)
  /** Petugas — dipakai sebagai penjaga agar wilayah yang masih dipakai tidak dihapus. */
  const [officers, setOfficers] = useState<BackendOfficerRow[] | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'offline'>('loading')
  const [saving, setSaving] = useState(false)
  const [dermagaForm, setDermagaForm] = useState({ regionId: '', name: '' })
  /** Pesan error yang tampil di dalam kartu form (toast tetap muncul). */
  const [formError, setFormError] = useState('')
  /** Pencarian di tabel (hanya tampilan, bukan query server). */
  const [query, setQuery] = useState('')
  /** Dermaga yang sedang diedit (ubah nama) — null = tidak ada. */
  const [editingDermagaId, setEditingDermagaId] = useState<string | null>(null)
  /** Nama baru yang diketik untuk dermaga yang sedang diedit. */
  const [editingName, setEditingName] = useState('')
  /** Grup wilayah yang dilipat di tabel — berisi region id (atau '__orphan__'). */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const toggleGroup = (key: string) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  /**
   * Muat ulang seluruh data dari server. Dipanggil saat tab dibuka dan setiap
   * selesai tambah/hapus, supaya tampilan selalu cerminan database.
   */
  const load = useCallback(async (): Promise<boolean> => {
    setState('loading')
    const [regionsRes, dermagasRes, routesRes, officersRes] = await Promise.all([
      fetchAdminRegions(),
      fetchDermagas(),
      fetchRoutes(),
      api.getOk<BackendOfficerRow[]>('/officers'),
    ])

    // Wilayah & dermaga adalah isi utama tab ini. Kalau salah satunya gagal,
    // tampilan tidak boleh menampilkan data lama seolah masih sinkron.
    if (!regionsRes || !dermagasRes) {
      setState('offline')
      return false
    }

    setRegions(regionsRes)
    setDermagas(dermagasRes)
    setRoutes(routesRes)
    setOfficers(officersRes)
    setState('ready')
    return true
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** Petugas yang memakai wilayah ini (kolom region_id atau relasi officer_regions). */
  const officersOfRegion = useCallback(
    (regionId: string) =>
      (officers ?? []).filter(
        (o) =>
          String(o.region_id ?? '') === regionId ||
          (o.regions ?? []).some((r) => String(r.id) === regionId),
      ),
    [officers],
  )

  const routeCountOfDermaga = useCallback(
    (dermagaId: string) => (routes === null ? null : routes.filter((r) => r.dermaga_id === dermagaId).length),
    [routes],
  )

  /** Petugas yang punya akses ke sebuah dermaga. */
  const officersOfDermaga = useCallback(
    (dermagaId: string) =>
      (officers ?? []).filter((o) => (o.dermagas ?? []).some((x) => String(x.id) === dermagaId)),
    [officers],
  )

  /** Wilayah terurut: BADAU (master) di atas, sisanya urut nama. */
  const orderedRegions = useMemo(
    () =>
      [...regions].sort(
        (a, b) =>
          Number(labelOf(b).toUpperCase() === MASTER_REGION_NAME) -
            Number(labelOf(a).toUpperCase() === MASTER_REGION_NAME) ||
          labelOf(a).localeCompare(labelOf(b)),
      ),
    [regions],
  )

  /** Kelompokkan dermaga per wilayah; yang wilayahnya sudah hilang masuk "tanpa wilayah". */
  const { byRegion, orphans } = useMemo(() => {
    const regionIds = new Set(regions.map((r) => String(r.id)))
    const grouped = new Map<string, Dermaga[]>()
    for (const d of dermagas) {
      const key = d.region_id && regionIds.has(String(d.region_id)) ? String(d.region_id) : ORPHAN_KEY
      const list = grouped.get(key) ?? []
      list.push(d)
      grouped.set(key, list)
    }
    return { byRegion: grouped, orphans: grouped.get(ORPHAN_KEY) ?? [] }
  }, [regions, dermagas])

  /**
   * Wilayah yang ditampilkan di daftar dermaga: hanya yang sudah punya
   * minimal satu dermaga. Wilayah kosong disembunyikan supaya tabel rapi —
   * wilayah tetap bisa dipilih lewat form "Tambah Dermaga" di atas.
   */
  const regionsWithDermaga = useMemo(
    () => orderedRegions.filter((r) => (byRegion.get(String(r.id)) ?? []).length > 0),
    [orderedRegions, byRegion],
  )

  /** Pencarian: cocok bila nama dermaga atau nama wilayah mengandung kata kunci. */
  const matches = useCallback(
    (d: Dermaga, regionName?: string) => {
      const q = query.trim().toLowerCase()
      if (!q) return true
      return (
        String(d.name ?? '').toLowerCase().includes(q) ||
        String(regionName ?? '').toLowerCase().includes(q)
      )
    },
    [query],
  )

  /** Dermaga yang cocok dengan pencarian, dikelompokkan per wilayah. */
  const visibleByRegion = useMemo(() => {
    const map = new Map<string, Dermaga[]>()
    for (const [regionId, list] of byRegion) {
      const regionName = regionId === ORPHAN_KEY ? '' : labelOf(regions.find((r) => String(r.id) === regionId) ?? {})
      map.set(regionId, list.filter((d) => matches(d, regionName)))
    }
    return map
  }, [byRegion, matches, regions])

  const visibleOrphans = useMemo(
    () => (visibleByRegion.get(ORPHAN_KEY) ?? []),
    [visibleByRegion],
  )

  const visibleCount = useMemo(
    () =>
      [...visibleByRegion.values()].reduce((sum, list) => sum + list.length, 0),
    [visibleByRegion],
  )

  const exportDermagas = () => {
    if (visibleCount === 0) {
      showToast('Tidak ada dermaga untuk diekspor', 'error')
      return
    }
    const header = ['Wilayah', 'Dermaga', 'Rute', 'Petugas']
    const rows: (string | number | null)[][] = []
    for (const region of regionsWithDermaga) {
      const shown = visibleByRegion.get(String(region.id)) ?? []
      for (const d of shown) {
        const routeCount = routeCountOfDermaga(d.id)
        const users = officersOfDermaga(d.id)
        rows.push([
          labelOf(region),
          labelOf(d),
          routeCount === null ? 'tidak termuat' : routeCount,
          officers === null ? 'tidak termuat' : users.length,
        ])
      }
    }
    for (const d of visibleOrphans) {
      const routeCount = routeCountOfDermaga(d.id)
      const users = officersOfDermaga(d.id)
      rows.push([
        'Tanpa wilayah',
        labelOf(d),
        routeCount === null ? 'tidak termuat' : routeCount,
        officers === null ? 'tidak termuat' : users.length,
      ])
    }
    downloadXlsx(
      `master-dermaga-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [{ name: 'Master Dermaga', rows: [
        ...metaRows(`Master data dermaga. Diekspor pada tanggal ${tanggalLabel()}`, [
          ['Filter Pencarian', query.trim() || 'Semua'],
          ['Jumlah Baris', rows.length],
        ]),
        header, ...rows,
      ] }],
    )
    showToast('Master Dermaga (.xlsx) diunduh')
  }

  const resetForm = () => {
    setDermagaForm({ regionId: '', name: '' })
    setFormError('')
  }

  /**
   * Kode dermaga tidak lagi diisi admin (kode D1/SJRE membingungkan dan
   * dobel antar wilayah). Kode internal diturunkan dari nama dan tetap unik
   * di dalam satu wilayah, karena kolom `code` masih dipakai database.
   */
  const buildDermagaCode = (name: string, regionId: string) => {
    const base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'DERMAGA'
    let code = base
    let n = 2
    while (dermagas.some(d => String(d.region_id ?? '') === regionId && String(d.code ?? '').toUpperCase() === code)) {
      code = `${base.slice(0, 14)}${n++}`
    }
    return code
  }

  const handleCreateDermaga = async () => {
    const name = dermagaForm.name.trim()
    setFormError('')
    if (!dermagaForm.regionId) {
      const msg = 'Pilih wilayah untuk dermaga ini'
      setFormError(msg)
      return showToast(msg, 'error')
    }
    if (!name) {
      const msg = 'Nama dermaga wajib diisi'
      setFormError(msg)
      return showToast(msg, 'error')
    }
    const code = buildDermagaCode(name, dermagaForm.regionId)

    setSaving(true)
    try {
      const res = await createDermaga({ region_id: dermagaForm.regionId, name, code })
      if (!res.ok) {
        const msg = res.reason ?? 'Dermaga gagal ditambahkan karena server menolak permintaan'
        setFormError(msg)
        return showToast(msg, 'error')
      }
      const fresh = await load()
      if (!fresh) {
        const msg = 'Dermaga tersimpan, tetapi gagal memuat ulang dari server'
        setFormError(msg)
        return showToast(msg, 'error')
      }
      resetForm()
      showToast('Dermaga ditambahkan ke database')
    } finally {
      setSaving(false)
    }
  }

  /** Mulai mengubah nama dermaga (kode & wilayah tidak disentuh). */
  const startEditDermaga = (d: Dermaga) => {
    setEditingDermagaId(d.id)
    setEditingName(String(d.name ?? ''))
    setFormError('')
  }

  const cancelEditDermaga = () => {
    setEditingDermagaId(null)
    setEditingName('')
  }

  /**
   * Simpan nama baru ke server, lalu muat ulang tabel. Tampilan tidak pernah
   * diubah sendiri: yang tampil setelah simpan adalah hasil baca server.
   */
  const handleSaveDermagaName = async (d: Dermaga) => {
    const name = editingName.trim()
    if (!name) {
      const msg = 'Nama dermaga wajib diisi'
      setFormError(msg)
      return showToast(msg, 'error')
    }
    if (name === String(d.name ?? '').trim()) {
      cancelEditDermaga()
      return
    }
    setSaving(true)
    try {
      const res = await updateDermaga(d.id, { name })
      if (!res.ok) {
        const msg = res.reason ?? 'Dermaga gagal diperbarui karena server menolak permintaan'
        return showToast(msg, 'error')
      }
      const fresh = await load()
      if (!fresh) {
        const msg = 'Nama tersimpan, tetapi gagal memuat ulang dari server'
        return showToast(msg, 'error')
      }
      cancelEditDermaga()
      showToast(`Nama dermaga diubah menjadi ${name}`)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteDermaga = async (dermaga: Dermaga) => {
    const routeCount = routeCountOfDermaga(dermaga.id)
    const users = officersOfDermaga(dermaga.id)

    // Server MENOLAK hapus dermaga yang masih punya rute atau masih dipakai
    // petugas (FK cascade). Jadi dialog konfirmasi harus jujur soal itu —
    // bukan menjanjikan "rute ikut terhapus".
    const lines = [`Hapus dermaga ${labelOf(dermaga)} dari database?`, '']
    lines.push(
      routeCount === null
        ? '• Jumlah rute dermaga ini tidak bisa dipastikan (data rute tidak termuat).'
        : routeCount > 0
          ? `• Dermaga masih punya ${routeCount} rute — hapus rutenya dulu, dermaga baru bisa dihapus.`
          : '• Dermaga tidak punya rute.',
    )
    if (officers === null) {
      lines.push('• Akses petugas ke dermaga ini belum bisa dipastikan — kalau masih ada, dermaga tidak bisa dihapus.')
    } else if (users.length > 0) {
      lines.push(`• Masih dipakai ${users.length} petugas: ${users.map((o) => o.name).join(', ')} — cabut aksesnya dulu.`)
    } else {
      lines.push('• Tidak ada petugas yang memakai dermaga ini.')
    }
    lines.push('• Riwayat trip lama tidak dihapus.')
    if (!confirm(lines.join('\n'))) return

    setSaving(true)
    try {
      const res = await deleteDermaga(dermaga.id)
      if (!res.ok) return showToast(res.reason ?? 'Dermaga gagal dihapus karena server menolak permintaan', 'error')
      const fresh = await load()
      if (!fresh) return showToast('Dermaga terhapus, tetapi gagal memuat ulang dari server', 'error')
      showToast('Dermaga dihapus dari database')
    } finally {
      setSaving(false)
    }
  }

  /** Baris tabel untuk satu dermaga. */
  const dermagaRow = (d: Dermaga, alt = false) => {
    const routeCount = routeCountOfDermaga(d.id)
    const users = officersOfDermaga(d.id)
    const isEditing = editingDermagaId === d.id
    return (
      <tr
        key={d.id}
        className={alt ? 'bg-slate-50/40' : ''}
      >
        <td>
          {isEditing ? (
            <input
              value={editingName}
              onChange={(e) => setEditingName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveDermagaName(d)
                if (e.key === 'Escape') cancelEditDermaga()
              }}
              aria-label={`Nama baru untuk ${labelOf(d)}`}
              autoFocus
              className="tinput w-full"
            />
          ) : (
            <span className="font-mono font-semibold">{labelOf(d)}</span>
          )}
        </td>
        <td>
          {routeCount === null ? (
            <span className="tbadge">rute: tidak termuat</span>
          ) : routeCount > 0 ? (
            <span className="tbadge">
              <MapPin size={11} /> {routeCount} rute
            </span>
          ) : (
            <span className="tbadge">0 rute</span>
          )}
        </td>
        <td>
          {officers === null ? (
            <span className="tbadge">petugas: tidak termuat</span>
          ) : users.length > 0 ? (
            <span className="tbadge" title={users.map((o) => o.name).join(', ')}>
              <Users size={11} /> {users.length} petugas
            </span>
          ) : (
            <span className="tbadge">0 petugas</span>
          )}
        </td>
        <td className="text-right whitespace-nowrap">
          {isEditing ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveDermagaName(d)}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-blue-700 disabled:opacity-40"
              >
                Simpan
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={cancelEditDermaga}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition hover:text-slate-700 hover:underline disabled:opacity-40"
              >
                Batal
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => startEditDermaga(d)}
                title={`Ubah Nama ${labelOf(d)}`}
                aria-label={`Ubah Nama ${labelOf(d)}`}
                className="tact tact-edit"
              >
                <Pencil size={13} /><span className="sr-only">Ubah Nama</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDeleteDermaga(d)}
                title={`Hapus Dermaga ${labelOf(d)}`}
                aria-label={`Hapus Dermaga ${labelOf(d)}`}
                className="tact tact-del"
              >
                <Trash2 size={13} /><span className="sr-only">Hapus Dermaga</span>
              </button>
            </div>
          )}
        </td>
      </tr>
    )
  }

  const serverDot =
    state === 'ready'
      ? 'bg-emerald-500'
      : state === 'offline'
        ? 'bg-amber-500'
        : 'bg-slate-400 animate-pulse'

  const formDirty = !!(dermagaForm.regionId || dermagaForm.name)

  return (
    <div className="space-y-3">
      {/* Header halaman */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-black text-slate-900">Master Dermaga</h3>
          <p className="mt-0.5 max-w-2xl text-[12px] text-slate-500">
            Tambah, ubah, atau hapus dermaga per wilayah.
          </p>
        </div>
        <div className="tstatbar">
          <span className="tbadge">
            {regions.length} wilayah · {dermagas.length} dermaga
          </span>
          <span className="tbadge">
            <span className={`h-1.5 w-1.5 rounded-full ${serverDot}`} />
            {state === 'ready' ? 'Server: Tersambung' : state === 'offline' ? 'Server tidak merespons' : 'Memuat...'}
          </span>
        </div>
      </div>

      {officers === null && state === 'ready' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
          Daftar petugas gagal dimuat. Tekan <span className="font-bold">Muat ulang</span> untuk mencoba lagi.
        </div>
      )}

      <div className="flex items-start gap-3">
        {/* Tabel kiri */}
        <div className="min-w-0 flex-1 space-y-2">
          {/* Search + aksi sebaris tipis */}
          <div className="flex items-center gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama dermaga / wilayah…"
              aria-label="Cari dermaga"
              className="tinput min-w-0 flex-1"
            />
            <button
              type="button"
              onClick={() => void load()}
              disabled={state === 'loading' || saving}
              title="Muat ulang dari server"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
            >
              <RefreshCw size={12} /> Muat ulang
            </button>
            <button
              type="button"
              onClick={exportDermagas}
              disabled={state !== 'ready' || visibleCount === 0}
              title="Unduh daftar dermaga sebagai file Excel"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
            >
              <Download size={12} /> .xlsx
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="table-slim w-full min-w-[700px] border-collapse">
                <thead>
                  <tr>
                    <th className="text-left">Dermaga</th>
                    <th className="text-left w-[150px]">Rute</th>
                    <th className="text-left w-[150px]">Petugas</th>
                    <th className="text-right w-[120px]">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {state === 'offline' && (
                    <tr>
                      <td colSpan={4} className="text-center">
                        Server tidak bisa dihubungi. Tekan
                        <span className="font-bold"> Muat ulang</span> setelah server hidup.
                      </td>
                    </tr>
                  )}

                  {state === 'loading' && (
                    <tr>
                      <td colSpan={4} className="text-center">
                        <span className="inline-block animate-pulse">Memuat data wilayah…</span>
                      </td>
                    </tr>
                  )}

                  {state === 'ready' && regionsWithDermaga.length === 0 && orphans.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-center">
                        {orderedRegions.length === 0
                          ? 'Belum ada wilayah di database.'
                          : 'Belum ada dermaga di database. Tambahkan lewat form di samping.'}
                      </td>
                    </tr>
                  )}

                  {state === 'ready' &&
                    regionsWithDermaga.map((region) => {
                      const own = byRegion.get(String(region.id)) ?? []
                      const shown = visibleByRegion.get(String(region.id)) ?? []
                      const users = officersOfRegion(String(region.id))
                      const key = String(region.id)
                      const isCollapsed = collapsed.has(key)
                      return (
                        <Fragment key={region.id}>
                          <tr className="tsub-head">
                            <td colSpan={4}>
                              <span className="inline-flex items-center gap-2">
                                <Landmark size={13} /> {labelOf(region)}
                              </span>
                              <span className="tbadge">
                                {own.length} dermaga
                                {officers === null ? '' : ` · ${users.length} petugas di wilayah ini`}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleGroup(key)}
                                aria-expanded={!isCollapsed}
                                className="underline"
                              >
                                {isCollapsed ? 'Tampilkan' : 'Sembunyikan'}
                              </button>
                            </td>
                          </tr>

                          {isCollapsed ? null : shown.length === 0 ? (
                            <tr>
                              <td colSpan={4}>
                                Tidak ada dermaga yang cocok dengan pencarian
                              </td>
                            </tr>
                          ) : (
                            shown.map((d, dIdx) => dermagaRow(d, dIdx % 2 === 1))
                          )}
                        </Fragment>
                      )
                    })}

                  {state === 'ready' && orphans.length > 0 && (
                    <Fragment>
                      <tr className="tsub-head">
                        <td colSpan={4}>
                          <span className="inline-flex items-center gap-2">
                            <TriangleAlert size={13} /> Dermaga tanpa wilayah ({orphans.length}) — wilayahnya sudah tidak
                            ada di database
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleGroup(ORPHAN_KEY)}
                            aria-expanded={!collapsed.has(ORPHAN_KEY)}
                            className="underline"
                          >
                            {collapsed.has(ORPHAN_KEY) ? 'Tampilkan' : 'Sembunyikan'}
                          </button>
                        </td>
                      </tr>
                      {collapsed.has(ORPHAN_KEY) ? null : visibleOrphans.length === 0 ? (
                        <tr>
                          <td colSpan={4}>
                            Tidak ada dermaga yatim yang cocok dengan pencarian
                          </td>
                        </tr>
                      ) : (
                        visibleOrphans.map((d, dIdx) => dermagaRow(d, dIdx % 2 === 1))
                      )}
                    </Fragment>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Form kanan */}
        <aside className="tpanel sticky top-0 w-80 shrink-0">
          <div className="mb-3 flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Plus size={15} />
            </span>
            <div>
              <h3 className="font-bold text-slate-800">Tambah Dermaga</h3>
              <p className="text-[11px] text-slate-500">
                Langsung tersimpan ke database.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Wilayah *</label>
              <select
                value={dermagaForm.regionId}
                onChange={(e) => {
                  setDermagaForm({ ...dermagaForm, regionId: e.target.value })
                  setFormError('')
                }}
                className="tinput w-full"
              >
                <option value="">— Pilih Wilayah —</option>
                {orderedRegions.map((r) => (
                  <option key={r.id} value={r.id}>{labelOf(r)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Nama Dermaga *</label>
              <input
                value={dermagaForm.name}
                onChange={(e) => {
                  setDermagaForm({ ...dermagaForm, name: e.target.value })
                  setFormError('')
                }}
                placeholder="cth: Dermaga Badau"
                className="tinput w-full"
              />
            </div>
          </div>

          {formError && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-600">
              <TriangleAlert size={13} /> {formError}
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateDermaga()}
              className="inline-flex min-w-[160px] flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-40"
            >
              <Plus size={15} /> Tambah Dermaga
            </button>
            {formDirty && (
              <button type="button" onClick={resetForm} className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">
                Bersihkan
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
