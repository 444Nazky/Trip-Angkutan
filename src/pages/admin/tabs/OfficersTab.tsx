import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Lock, Plus, MoreVertical, Pencil, UserX, Trash2, Search, Download, Eye, EyeOff, X } from 'lucide-react'
import { fetchRegions, type Region } from '../../../services/regions'
import { fetchRoutes, fetchDermagas } from '../../../services/dermagas'
import { api, failureReason } from '../../../services/api'
import { downloadXlsx, metaRows, tanggalLabel } from '../../../services/xlsx'
import type { Officer, BackendOfficerRow, RouteRow, RouteDermaga } from '../components/types'
import { mergeBackendOfficers } from '../components/officerMerge'




interface OfficersTabProps {
  officers: Officer[]
  onSaveOfficers: (o: Officer[]) => void
  showToast: (msg: string, type?: 'success' | 'error') => void
}




/**
 * Menu aksi petugas.
 *
 * Menu dirender lewat portal ke `document.body` dengan posisi fixed: kalau
 * dirender di dalam sel tabel, container grup wilayah memakai
 * `overflow-hidden` sehingga menu ikut terpotong.
 */
const MENU_WIDTH = 160
const MENU_HEIGHT = 132

/**
 * Ukuran viewport dalam ruang koordinat layout.
 *
 * `html[data-admin]` memakai `zoom` dari tema ukuran tampilan. Dengan zoom itu
 * `getBoundingClientRect()` dan `window.innerWidth` mengembalikan piksel visual,
 * sedangkan `left`/`top` elemen fixed dikalikan zoom sekali lagi saat digambar.
 * Karena itu posisi tombol dibagi zoom dan viewport dihitung dengan pembagi yang
 * sama, supaya menu tidak terpotong di tepi kanan saat tampilan diperbesar.
 */
function layoutViewport() {
  const root = document.documentElement
  const zoom = Number.parseFloat(getComputedStyle(root).zoom) || 1
  return { width: window.innerWidth / zoom, height: window.innerHeight / zoom, zoom }
}

function ActionMenu({ onEdit, onToggle, onDelete, isActive }: { onEdit: () => void; onToggle: () => void; onDelete: () => void; isActive: boolean }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return
      setOpen(false)
    }
    const close = () => setOpen(false)
    document.addEventListener('mousedown', handleClick)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (open) return setOpen(false)
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const viewport = layoutViewport()
    const right = r.right / viewport.zoom
    const bottom = r.bottom / viewport.zoom
    const topEdge = r.top / viewport.zoom
    const left = Math.min(Math.max(8, right - MENU_WIDTH), viewport.width - MENU_WIDTH - 8)
    const top = bottom + MENU_HEIGHT + 8 > viewport.height
      ? Math.max(8, topEdge - MENU_HEIGHT - 4)
      : Math.min(bottom + 4, viewport.height - MENU_HEIGHT - 8)
    setPos({ top, left })
    setOpen(true)
  }

  return (
    <>
      <button ref={btnRef} onClick={toggle}
        className="p-1 rounded-lg hover:bg-slate-200 text-slate-500">
        <MoreVertical size={16} />
      </button>
      {open && createPortal(
        <div ref={menuRef} style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
          className="fixed z-[1000] bg-white rounded-xl shadow-lg border border-slate-200 py-1 min-w-[140px]">
          <button onClick={() => { onEdit(); setOpen(false) }}
            className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-slate-50 text-slate-700">
            <Pencil size={14} /> Edit
          </button>
          <button onClick={() => { onToggle(); setOpen(false) }}
            className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-slate-50 text-amber-600">
            <UserX size={14} /> {isActive ? 'Nonaktifkan' : 'Aktifkan'}
          </button>
          <button onClick={() => { onDelete(); setOpen(false) }}
            className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-red-50 text-red-500">
            <Trash2 size={14} /> Hapus
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}



export function OfficersTab({ officers, onSaveOfficers, showToast }: OfficersTabProps) {
  const [localOfficers, setLocalOfficers] = useState<Officer[]>([])
  const [regions, setRegions] = useState<Region[]>([])
  const [routeRows, setRouteRows] = useState<RouteRow[]>([])
  const [routeDermagas, setRouteDermagas] = useState<RouteDermaga[]>([])
  const [backendOfficers, setBackendOfficers] = useState<BackendOfficerRow[]>([])
  const [loading, setLoading] = useState(true)
  /** GET /officers gagal: jangan tampilkan onboarding "petugas pertama". */
  const [loadError, setLoadError] = useState(false)
  /** Naikkan untuk memicu muat ulang setelah gagal. */
  const [reloadTick, setReloadTick] = useState(0)
  const [search, setSearch] = useState('')
  const [addOff, setAddOff] = useState(false)
  const [editOffIdx, setEditOffIdx] = useState<number | null>(null)
  const [offForm, setOffForm] = useState({ name: '', username: '', region: '', pin: '', device: '', dermagaIds: [] as string[] })
  const [editOff, setEditOff] = useState<Officer | null>(null)
  const [editRegions, setEditRegions] = useState<string[]>([])
  const [editDermagaIds, setEditDermagaIds] = useState<string[]>([])
  /** PIN baru + ulangi PIN (dua kolom) dan toggle tampil/sembunyi. */
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [showCurrentPin, setShowCurrentPin] = useState(false)
  const [showNewPin, setShowNewPin] = useState(false)
  const [showConfirmPin, setShowConfirmPin] = useState(false)

  // Fetch ini sengaja hanya sekali saat mount: menambahkan `officers` ke
  // dependency array akan memicu siklus fetch -> onSaveOfficers -> parent
  // berubah -> fetch lagi. Nilai terbaru dibaca lewat ref.
  const officersRef = useRef(officers)
  useEffect(() => { officersRef.current = officers })

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError(false)
    Promise.all([
        fetchRegions(),
        fetchRoutes(),
        fetchDermagas(),
        api.getOk<BackendOfficerRow[]>('/officers'),
      ]).then(([regs, rts, dms, offs]) => {
        if (!alive) return
        if (regs) setRegions(regs)
        if (rts) setRouteRows(rts as RouteRow[])
        if (dms) setRouteDermagas(dms as RouteDermaga[])
        if (offs) {
          setBackendOfficers(offs)
          const merged = mergeBackendOfficers(offs, officersRef.current)
          setLocalOfficers(merged)
          onSaveOfficers(merged)
        } else {
          // Daftar petugas tidak termuat: jangan tampilkan seolah database kosong.
          setLoadError(true)
        }
        setLoading(false)
      }).catch(() => {
        if (!alive) return
        setLoadError(true)
        setLoading(false)
      })
    return () => { alive = false }
  }, [onSaveOfficers, reloadTick])

  // Seluruh wilayah dari database ditampilkan apa adanya. Dulu ada daftar
  // kode wilayah yang dikecualikan secara hardcode ('SBDZ', 'SJRE') - daftar
  // itu bukan data database, dan membuat admin tidak bisa memberi akses
  // wilayah yang memang ada.
  const regionNames = [...new Set(regions.map(r => r.name))]
  const officerRegions = (o: Officer) => o.regions ?? []
  const regionNameByCode = new Map(
    regions.map(r => [String(r.code ?? '').toUpperCase(), r.name] as const).filter(([code]) => !!code),
  )
  /** Nama wilayah dari setiap dermaga yang masih diakses petugas. */
  const dermagaRegionNames = (o: Officer) =>
    (o.dermagaAccess ?? [])
      .map(d =>
        routeDermagas.find(x => x.id === d.id)?.region_name ||
        regions.find(r => r.id === d.region_id)?.name ||
        '',
      )
      .filter(Boolean)
  /**
   * Kelompok petugas = wilayah akses region + wilayah dari dermaga aksesnya.
   * Kalau keduanya kosong, petugas masuk grup "Lainnya".
   */
  const officerGroupNames = (o: Officer) => [
    ...new Set([
      ...officerRegions(o).filter(n => regionNames.includes(n)),
      ...dermagaRegionNames(o).filter(n => regionNames.includes(n)),
    ]),
  ]
  const hasAnyAccess = (o: Officer) => officerGroupNames(o).length > 0
  const inRegionGroup = (o: Officer, group: string) =>
    group === 'LAINNYA' ? !hasAnyAccess(o) : officerGroupNames(o).includes(group)

  const officerGroups = [
    ...regionNames,
    ...(localOfficers.some(o => !hasAnyAccess(o)) ? ['LAINNYA'] : []),
  ]

  const regionNameOfDermaga = (d: RouteDermaga) => d.region_name || regions.find(r => r.id === d.region_id)?.name || ''
  const dermagaOptionsFor = (names: string[]) => routeDermagas.filter(d => names.includes(regionNameOfDermaga(d)))
  const routesForOfficer = (o: Officer) => {
    const ids = new Set((o.dermagaAccess ?? []).map(d => d.id))
    return ids.size > 0 ? routeRows.filter(r => ids.has(r.dermaga_id)) : []
  }

  /**
   * Format routes for display - shows route_from -> route_to for each route
   * Groups by dermaga for officers with dual access (2 dermagas)
   */
  const formatOfficerRoutes = (o: Officer): string => {
    const routes = routesForOfficer(o)
    if (routes.length === 0) return '—'

    // Group routes by dermaga
    const byDermaga = new Map<string, typeof routes>()
    for (const r of routes) {
      const dermagaId = r.dermaga_id
      if (!byDermaga.has(dermagaId)) byDermaga.set(dermagaId, [])
      byDermaga.get(dermagaId)!.push(r)
    }

    // Format: DERMAGA · ROUTE: ASAL -> TUJUAN | ASAL -> TUJUAN
    const parts: string[] = []
    for (const [dermagaId, dermagaRoutes] of byDermaga) {
      const dermaga = routeDermagas.find(d => d.id === dermagaId)
      const dermagaLabel = dermaga?.name || ''
      // Kode wilayah (SJRE, SBDZ, ...) tidak lagi ditampilkan di dashboard;
      // tampilkan nama wilayahnya kalau kodenya bisa dipetakan.
      const routeEndpoint = (value: string) =>
        regionNameByCode.get(String(value ?? '').toUpperCase()) || value
      const routeLabels = dermagaRoutes
        .map(r => `${routeEndpoint(r.route_from)} → ${routeEndpoint(r.route_to)}`)
        .join(' | ')
      parts.push(`${dermagaLabel ? dermagaLabel + ' · ' : ''}RUTE = ${routeLabels}`)
    }
    return parts.join(' | ')
  }

  const toggleId = (list: string[], id: string) => list.includes(id) ? list.filter(x => x !== id) : [...list, id]
  const findBackendOfficer = (o: { id?: string; name: string }) =>
    backendOfficers.find(b => String(b.id) === String(o.id)) ?? backendOfficers.find(b => b.name === o.name)

  const reloadAndSync = (offs: BackendOfficerRow[] | null) => {
    if (offs) {
      const merged = mergeBackendOfficers(offs, officers)
      setBackendOfficers(offs)
      setLocalOfficers(merged)
      onSaveOfficers(merged)
    }
  }

  const handleAddOff = async () => {
    if (!offForm.name || !offForm.pin) return showToast('Lengkapi form!', 'error')
    if (offForm.pin.length < 4) return showToast('PIN minimal 4 digit!', 'error')
    const region = regions.find(r => r.name === offForm.region)
    if (!region) return showToast('Pilih wilayah', 'error')
    // Username boleh diisi admin. Kalau dibiarkan kosong, server menurunkan
    // dari nama (lowercase tanpa spasi) seperti sebelumnya.
    const username = offForm.username.trim().toLowerCase().replace(/\s+/g, '')
    const res = await api.post<{ id: string }>('/officers', {
      name: offForm.name.trim(), username: username || undefined, pin: offForm.pin, regionId: region?.id,
      regionIds: region ? [region.id] : undefined,
      dermagaIds: offForm.dermagaIds.length > 0 ? offForm.dermagaIds : undefined,
    })
    if (!res.ok || !res.data) {
      return showToast(
        res.ok
          ? 'Petugas gagal ditambahkan karena server tidak mengembalikan data petugas'
          : failureReason(res, 'Petugas gagal ditambahkan karena server menolak permintaan'),
        'error',
      )
    }
    await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    setOffForm({ name: '', username: '', region: '', pin: '', device: '', dermagaIds: [] })
    setAddOff(false)
    showToast('Petugas ditambahkan')
  }

  const handleUpdOff = async () => {
    if (!editOff) return
    const chosen = editRegions
    const ids = chosen.map(n => regions.find(r => r.name === n)?.id).filter(Boolean) as string[]
    const be = findBackendOfficer(editOff)
    if (!be) {
      showToast('Petugas ini belum ada di server — tidak bisa diperbarui', 'error')
      return
    }

    // Validasi PIN sebelum request apa pun supaya tidak ada update setengah jadi.
    // Dua kolom: PIN baru dan ulangi PIN baru harus sama.
    const pinChanged = newPin.length > 0 || confirmPin.length > 0
    if (pinChanged) {
      if (newPin.length < 4) return showToast('PIN minimal 4 digit', 'error')
      if (newPin !== confirmPin) return showToast('PIN dan ulangi PIN tidak sama', 'error')
    }

    // SEMUA panggilan harus dicek. Versi lama mengabaikan hasilnya lalu
    // selalu menampilkan "Petugas diupdate" - padahal server bisa saja
    // menolak (403/500) dan akses dermaga tidak berubah sama sekali.
    //
    // Nama ikut dikirim. Dulu kolom "Nama" bisa diedit tapi TIDAK pernah
    // dikirim ke server, jadi UI menampilkan "diupdate" padahal di database
    // masih nama lama (dan kembali lagi setelah reload).
    const newName = String(editOff.name ?? '').trim()
    const newUsername = String(editOff.username ?? '').trim().toLowerCase().replace(/\s+/g, '')
    const profilePatch: { name?: string; username?: string } = {}
    if (newName && newName !== String(be.name ?? '').trim()) profilePatch.name = newName
    if (newUsername && newUsername !== String(be.username ?? '').trim().toLowerCase()) {
      profilePatch.username = newUsername
    }
    if (Object.keys(profilePatch).length > 0) {
      const profileRes = await api.put(`/officers/${be.id}`, profilePatch)
      if (!profileRes.ok) return showToast(failureReason(profileRes, 'Data petugas gagal disimpan karena server menolak permintaan'), 'error')
    }

    // Array kosong = cabut semua wilayah. Dulu kondisi ini dilewati sehingga
    // wilayah lama tetap tersimpan dan petugas tidak pernah pindah ke grup
    // "Lainnya" walaupun semua centangnya sudah dihapus.
    {
      const res = await api.put(`/officers/${be.id}/regions`, { regionIds: ids })
      if (!res.ok) return showToast(failureReason(res, 'Wilayah petugas gagal disimpan karena server menolak permintaan'), 'error')
    }
    const validDm = new Set(dermagaOptionsFor(chosen).map(d => d.id))
    const dmIds = editDermagaIds.filter(id => validDm.has(id))
    const dmRes = await api.put(`/officers/${be.id}/dermagas`, { dermagaIds: dmIds })
    if (!dmRes.ok) return showToast(failureReason(dmRes, 'Akses dermaga gagal disimpan karena server menolak permintaan'), 'error')

    // PIN hanya dikirim bila kedua kolom diisi dan sudah lolos validasi di atas.
    if (pinChanged) {
      const pinRes = await api.put(`/officers/${be.id}/pin`, { pin: newPin })
      if (!pinRes.ok) return showToast(failureReason(pinRes, 'PIN gagal disimpan karena server menolak permintaan'), 'error')
    }

    await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    setEditOffIdx(null)
    setEditOff(null)
    setEditDermagaIds([])
    setNewPin('')
    setConfirmPin('')
    setShowCurrentPin(false)
    setShowNewPin(false)
    setShowConfirmPin(false)
    showToast('Petugas diupdate')
  }

  /** Tutup modal edit dan bersihkan seluruh state form. */
  const closeEdit = () => {
    setEditOffIdx(null)
    setEditOff(null)
    setEditRegions([])
    setEditDermagaIds([])
    setNewPin('')
    setConfirmPin('')
    setShowCurrentPin(false)
    setShowNewPin(false)
    setShowConfirmPin(false)
  }

  const handleDelOff = async (localIdx: number) => {
    if (!confirm('Hapus petugas ini?')) return
    const officer = localOfficers[localIdx]
    const be = findBackendOfficer(officer)
    if (!be) {
      // Dulu di sini tetap muncul "Petugas dihapus" padahal tidak ada
      // request yang dikirim - jadi UI mengklaim sukses palsu. Sekarang
      // jelas-Jelas gagal.
      return showToast('Petugas ini belum ada di server — tidak bisa dihapus', 'error')
    }
    const res = await api.delete(`/officers/${be.id}`)
    if (!res.ok) return showToast(failureReason(res, 'Petugas gagal dihapus karena server menolak permintaan'), 'error')
    await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    showToast('Petugas dihapus')
  }

  const toggleOffStatus = async (localIdx: number) => {
    const officer = localOfficers[localIdx]
    const newStatus = officer.status === 'Aktif' ? 'Nonaktif' : 'Aktif'
    const be = findBackendOfficer(officer)
    if (!be) {
      // Tanpa baris server tidak ada request yang dikirim: jangan klaim sukses.
      showToast('Petugas ini belum ada di server — status tidak bisa diubah', 'error')
      return
    }
    const res = await api.put(`/officers/${be.id}/status`, { isActive: newStatus === 'Aktif' })
    if (!res.ok) return showToast(failureReason(res, 'Status petugas gagal diubah karena server menolak permintaan'), 'error')
    await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    showToast(`Status diubah ke ${newStatus}`)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <p className="text-slate-400 text-sm">Memuat data petugas...</p>
        </div>
      </div>
    )
  }

  const q = search.trim().toLowerCase()
  const visibleOfficers = q
    ? localOfficers.filter(o => [
        o.name, o.username ?? '', ...(o.regions ?? []),
        ...(o.dermagaAccess ?? []).map(d => d.name),
      ].join(' ').toLowerCase().includes(q))
    : localOfficers

  // PIN terbaca dari server (hasil dekripsi admin-only). PIN lama yang dibuat
  // sebelum fitur ini tidak bisa dipulihkan dari hash bcrypt.
  const currentPin = editOff ? findBackendOfficer(editOff)?.pin_plain ?? null : null

  const exportOfficers = () => {
    if (visibleOfficers.length === 0) {
      showToast('Tidak ada petugas untuk diekspor', 'error')
      return
    }
    const header = ['Nama', 'Username', 'Dermaga', 'Rute', 'Status']
    const body = visibleOfficers.map(o => {
      const routes = formatOfficerRoutes(o)
      return [
        o.name,
        o.username ? `@${o.username}` : '',
        (o.dermagaAccess ?? []).map(d => d.name).join(', '),
        routes === '—' ? '' : routes,
        o.status,
      ]
    })
    downloadXlsx(
      `master-petugas-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [{ name: 'Master Petugas', rows: [
        ...metaRows(`Master data petugas. Diekspor pada tanggal ${tanggalLabel()}`, [
          ['Filter Pencarian', search.trim() || 'Semua'],
          ['Jumlah Petugas', visibleOfficers.length],
        ]),
        header, ...body,
      ] }],
    )
    showToast('Master Petugas (.xlsx) diunduh')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-black text-slate-900">Master Petugas</h3>
          <p className="text-slate-500 text-[12px]">Kelola petugas, wilayah, dermaga, dan status akses.</p>
        </div>
        <button onClick={() => setAddOff(true)}
          className="bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 hover:bg-blue-700">
          <Plus size={14} />Tambah Petugas
        </button>
      </div>

      {addOff && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm max-w-lg">
          <h3 className="font-bold mb-4">Tambah Petugas</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div><label className="text-[11px] text-slate-500 block mb-1">Nama</label>
              <input value={offForm.name} onChange={e => setOffForm({...offForm, name: e.target.value})}
                className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
            <div><label className="text-[11px] text-slate-500 block mb-1">Username</label>
              <input value={offForm.username} onChange={e => setOffForm({...offForm, username: e.target.value})}
                placeholder="otomatis dari nama" autoCapitalize="none" spellCheck={false}
                className="w-full border rounded-xl px-3 py-2 text-sm font-mono" /></div>
            <div><label className="text-[11px] text-slate-500 block mb-1">Wilayah</label>
              <select value={offForm.region} onChange={e => setOffForm({...offForm, region: e.target.value, dermagaIds: []})}
                className="w-full border rounded-xl px-3 py-2 text-sm">
                {regionNames.map(n => <option key={n} value={n}>{n}</option>)}
              </select></div>
          </div>

          <div className="mb-4">
            <label className="text-[11px] text-slate-500 block mb-1.5">Dermaga</label>
            {dermagaOptionsFor([offForm.region]).length === 0 ? (
              <p className="text-[11px] text-slate-400">Belum ada dermaga</p>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {dermagaOptionsFor([offForm.region]).map(d => (
                  <label key={d.id} className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-600">
                    <input type="checkbox" checked={offForm.dermagaIds.includes(d.id)}
                      onChange={() => setOffForm({ ...offForm, dermagaIds: toggleId(offForm.dermagaIds, d.id) })} />
                    {d.name}
                  </label>
                ))}
              </div>
            )}

          </div>
          <div className="mb-4"><label className="text-[11px] text-slate-500 block mb-1">PIN</label>
            <input type="password" maxLength={6} value={offForm.pin} onChange={e => setOffForm({...offForm, pin: e.target.value})}
              className="w-full border rounded-xl px-3 py-2 text-sm" /></div>
          <div className="flex gap-3">
            <button onClick={() => setAddOff(false)} className="flex-1 py-3 rounded-xl border text-slate-700 font-semibold">Batal</button>
            <button onClick={handleAddOff} className="flex-1 py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700">Simpan</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari nama, username, wilayah, dermaga…"
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          type="button"
          onClick={exportOfficers}
          disabled={visibleOfficers.length === 0}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          title="Unduh daftar petugas sebagai file Excel"
        >
          <Download size={15} /> .xlsx
        </button>
      </div>

      {loadError && (
        <div className="bg-white rounded-2xl p-8 text-center border border-red-200 shadow-sm">
          <p className="text-red-600 font-semibold mb-1">Daftar petugas gagal dimuat</p>
          <p className="text-slate-400 text-sm">
            Data petugas tidak ditampilkan supaya tidak dianggap kosong. Periksa koneksi server lalu coba lagi.
          </p>
          <button
            type="button"
            onClick={() => setReloadTick(t => t + 1)}
            className="mt-3 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50"
          >
            Coba lagi
          </button>
        </div>
      )}

      {!loadError && visibleOfficers.length === 0 && !loading && (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 shadow-sm">
          <p className="text-slate-500 font-semibold mb-1">Belum ada petugas</p>
          <p className="text-slate-400 text-sm">Klik "Tambah Petugas" untuk menambahkan petugas pertama</p>
        </div>
      )}

      {!loadError && officerGroups.map(region => {
        const groupOfficers = visibleOfficers.filter(o => inRegionGroup(o, region))
        if (groupOfficers.length === 0) return null
        return (
          <div key={region} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-3.5 py-2 bg-[#1e293b] text-white text-[13px] font-semibold flex items-center gap-2">
              <Lock size={14} className="text-slate-400" />
              {region === 'LAINNYA' ? 'Lainnya' : region} ({groupOfficers.length} petugas)
            </div>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Nama</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Username</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Dermaga</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Rute</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Status</th>
                  <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {groupOfficers.map((o, oIdx) => {
                  const localIdx = localOfficers.indexOf(o)
                  return (
                    <tr key={o.id} className={`${oIdx % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50`}>
                      <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200"><p className="font-bold text-[13px]">{o.name}</p></td>
                      <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200"><span className="font-mono text-[12px] text-slate-500">{o.username ? `@${o.username}` : '—'}</span></td>
                      <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200">
                        {(o.dermagaAccess ?? []).length === 0 || !o.dermagaAccess?.[0]?.id
                          ? <span className="text-slate-300 text-xs">—</span>
                          : <span className="flex flex-wrap gap-1">
                            {o.dermagaAccess!.map(d => (
                              <span key={d.id} className="px-2 py-0.5 rounded-full border border-slate-200 text-slate-500 text-[11px] font-medium">{d.name}</span>
                            ))}
                          </span>
                        }

                      </td>
                      <td className="py-1.5 px-3.5 text-xs text-slate-600 border border-slate-200 max-w-xs">
                        <span className="line-clamp-2" title={formatOfficerRoutes(o)}>
                          {formatOfficerRoutes(o)}
                        </span>
                      </td>
                      <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200">
                        <span className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full ${o.status === 'Aktif' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-500'}`}>{o.status}</span>
                      </td>
                      <td className="py-1.5 px-3.5 text-[13px] leading-snug text-slate-700 border border-slate-200">
                        <ActionMenu
                          onEdit={() => { setEditOffIdx(localIdx); setEditOff(o); setEditRegions(o.regions ?? []); setEditDermagaIds((o.dermagaAccess ?? []).filter(d => d.id).map(d => d.id)); setNewPin(''); setConfirmPin(''); setShowCurrentPin(false); setShowNewPin(false); setShowConfirmPin(false) }}
                          onToggle={() => toggleOffStatus(localIdx)}
                          isActive={o.status === 'Aktif'}
                          onDelete={() => handleDelOff(localIdx)}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
          </div>
        )
      })}

      {editOffIdx !== null && editOff && createPortal((
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Petugas"
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="font-bold text-slate-900">Edit Petugas</h3>
                <p className="text-[11px] text-slate-500">Ubah data petugas tanpa scroll ke atas.</p>
              </div>
              <button onClick={closeEdit} aria-label="Tutup" className="text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-[11px] text-slate-500 block mb-1">Nama</label>
                  <input
                    value={editOff.name}
                    onChange={e => setEditOff({ ...editOff, name: e.target.value })}
                    className="w-full border rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 block mb-1">Username</label>
                  <input
                    value={editOff.username ?? ''}
                    onChange={e => setEditOff({ ...editOff, username: e.target.value })}
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full border rounded-xl px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500">PIN Saat Ini</p>
                    <p className="truncate font-mono text-sm font-semibold text-slate-800">
                      {currentPin ? (showCurrentPin ? currentPin : '••••••') : 'Tidak tersedia'}
                    </p>
                  </div>
                  {currentPin && (
                    <button
                      type="button"
                      onClick={() => setShowCurrentPin(v => !v)}
                      aria-label={showCurrentPin ? 'Sembunyikan PIN saat ini' : 'Tampilkan PIN saat ini'}
                      title={showCurrentPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                    >
                      {showCurrentPin ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  )}
                </div>
                {!currentPin && (
                  <p className="mt-1 text-[11px] text-amber-600">
                    PIN ini dibuat sebelum fitur lihat PIN. Set PIN baru di bawah untuk menampilkannya.
                  </p>
                )}
              </div>

              <div>
                <p className="mb-1.5 text-[11px] text-slate-500">Ganti PIN (opsional, isi kedua kolom)</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">PIN Baru</label>
                    <div className="relative">
                      <input
                        type={showNewPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={newPin}
                        onChange={e => setNewPin(e.target.value)}
                        placeholder="PIN baru"
                        className="w-full rounded-xl border px-3 py-2 pr-10 text-sm font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPin(v => !v)}
                        aria-label={showNewPin ? 'Sembunyikan PIN baru' : 'Tampilkan PIN baru'}
                        title={showNewPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        {showNewPin ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">Ulangi PIN Baru</label>
                    <div className="relative">
                      <input
                        type={showConfirmPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={confirmPin}
                        onChange={e => setConfirmPin(e.target.value)}
                        placeholder="Ulangi PIN baru"
                        className="w-full rounded-xl border px-3 py-2 pr-10 text-sm font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPin(v => !v)}
                        aria-label={showConfirmPin ? 'Sembunyikan ulangi PIN' : 'Tampilkan ulangi PIN'}
                        title={showConfirmPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        {showConfirmPin ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                </div>
                {confirmPin.length > 0 && newPin !== confirmPin && (
                  <p className="mt-1 text-[11px] text-red-600">PIN dan ulangi PIN tidak sama.</p>
                )}
              </div>

              <div>
                <label className="text-[11px] text-slate-500 block mb-1.5">Wilayah</label>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {regionNames.map(n => (
                    <label key={n} className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-600">
                      <input
                        type="checkbox"
                        checked={editRegions.includes(n)}
                        onChange={e => setEditRegions(prev => e.target.checked ? [...prev, n] : prev.filter(x => x !== n))}
                      />
                      {n}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[11px] text-slate-500 block mb-1.5">Dermaga</label>
                {dermagaOptionsFor(editRegions).length === 0 ? (
                  <p className="text-[11px] text-slate-400">Centang wilayah dulu</p>
                ) : (
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {dermagaOptionsFor(editRegions).map(d => (
                      <label key={d.id} className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-600">
                        <input
                          type="checkbox"
                          checked={editDermagaIds.includes(d.id)}
                          onChange={() => setEditDermagaIds(prev => toggleId(prev, d.id))}
                        />
                        {regionNameOfDermaga(d)} · {d.name}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2 border-t border-slate-200 px-5 py-3">
              <button onClick={closeEdit} className="flex-1 rounded-xl border border-slate-200 py-2.5 font-semibold text-slate-700">
                Batal
              </button>
              <button onClick={() => void handleUpdOff()} className="flex-1 rounded-xl bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700">
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  )
}
