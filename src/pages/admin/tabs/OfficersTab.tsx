import { useState, useEffect, useRef } from 'react'
import { Lock, Plus, Pencil, Trash2, Search, Download } from 'lucide-react'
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




export function OfficersTab({ officers, onSaveOfficers, showToast }: OfficersTabProps) {
  const [localOfficers, setLocalOfficers] = useState<Officer[]>([])
  const [regions, setRegions] = useState<Region[]>([])
  const [routeRows, setRouteRows] = useState<RouteRow[]>([])
  const [routeDermagas, setRouteDermagas] = useState<RouteDermaga[]>([])
  const [backendOfficers, setBackendOfficers] = useState<BackendOfficerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [addOff, setAddOff] = useState(false)
  const [editOffIdx, setEditOffIdx] = useState<number | null>(null)
  const [offForm, setOffForm] = useState({ name: '', username: '', region: '', pin: '', device: '', dermagaIds: [] as string[] })
  const [editOff, setEditOff] = useState<Officer | null>(null)
  const [editRegions, setEditRegions] = useState<string[]>([])
  const [editDermagaIds, setEditDermagaIds] = useState<string[]>([])

  // Fetch ini sengaja hanya sekali saat mount: menambahkan `officers` ke
  // dependency array akan memicu siklus fetch -> onSaveOfficers -> parent
  // berubah -> fetch lagi. Nilai terbaru dibaca lewat ref.
  const officersRef = useRef(officers)
  useEffect(() => { officersRef.current = officers })

  useEffect(() => {
    let alive = true
    setLoading(true)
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
        }
        setLoading(false)
      })
    return () => { alive = false }
  }, [onSaveOfficers])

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

    // ponytail: ambang PIN disamakan dengan create (≥4). Dulu hanya ==6 yang
    // dikirim sehingga PIN 4-5 digit "terupdate" di UI tapi tidak di DB.
    if (editOff.pin && editOff.pin.length >= 4) {
      const pinRes = await api.put(`/officers/${be.id}/pin`, { pin: editOff.pin })
      if (!pinRes.ok) return showToast(failureReason(pinRes, 'PIN gagal disimpan karena server menolak permintaan'), 'error')
    }

    await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    setEditOffIdx(null)
    setEditOff(null)
    setEditDermagaIds([])
    showToast('Petugas diupdate')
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
    if (be) {
      const res = await api.put(`/officers/${be.id}/status`, { isActive: newStatus === 'Aktif' })
      if (!res.ok) return showToast(failureReason(res, 'Status petugas gagal diubah karena server menolak permintaan'), 'error')
      await reloadAndSync(await api.getOk<BackendOfficerRow[]>('/officers'))
    }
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
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1 space-y-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">Master Petugas</h3>
          <p className="text-[11px] text-slate-500">Kelola petugas, wilayah, dermaga, dan status akses.</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-full max-w-sm">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari nama, username, wilayah, dermaga…"
              className="tinput w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            type="button"
            onClick={exportOfficers}
            disabled={visibleOfficers.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            title="Unduh daftar petugas sebagai file Excel"
          >
            <Download size={14} /> .xlsx
          </button>
        </div>

      {visibleOfficers.length === 0 && !loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
          <p className="mb-0.5 text-[12px] font-semibold text-slate-500">Belum ada petugas</p>
          <p className="text-[11px] text-slate-400">Klik "Tambah Petugas" untuk menambahkan petugas pertama</p>
        </div>
      )}

      {officerGroups.map(region => {
        const groupOfficers = visibleOfficers.filter(o => inRegionGroup(o, region))
        if (groupOfficers.length === 0) return null
        return (
          <div key={region} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="tsub-head flex items-center gap-2 bg-slate-800 px-2 py-1.5 font-bold text-white">
              <Lock size={12} className="text-slate-400" />
              <span className="text-[12px]">{region === 'LAINNYA' ? 'Lainnya' : region}</span>
              <span className="text-[11px] font-semibold text-slate-300">({groupOfficers.length} petugas)</span>
            </div>
            <div className="overflow-x-auto">
            <table className="table-slim w-full min-w-[720px] border-collapse text-[12px]">
              <thead className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-500">
                <tr><th className="border border-slate-200 px-2 py-1.5 text-left">Nama</th><th className="border border-slate-200 px-2 py-1.5 text-left">Username</th><th className="border border-slate-200 px-2 py-1.5 text-left">Dermaga</th><th className="border border-slate-200 px-2 py-1.5 text-left">Rute</th><th className="border border-slate-200 px-2 py-1.5 text-left">Status</th><th className="border border-slate-200 px-2 py-1.5 text-left">Aksi</th></tr>
              </thead>
              <tbody>
                {groupOfficers.map((o, oIdx) => {
                  const localIdx = localOfficers.indexOf(o)
                  return (
                    <tr key={o.id} className={`${oIdx % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50`}>
                      <td className="border border-slate-200 px-2 py-1"><p className="text-[12px] font-bold">{o.name}</p></td>
                      <td className="border border-slate-200 px-2 py-1"><span className="font-mono text-[12px] text-slate-500">{o.username ? `@${o.username}` : '—'}</span></td>
                      <td className="border border-slate-200 px-2 py-1">
                        {(o.dermagaAccess ?? []).length === 0 || !o.dermagaAccess?.[0]?.id
                          ? <span className="text-[12px] text-slate-300">—</span>
                          : <span className="flex flex-wrap gap-1">
                            {o.dermagaAccess!.map(d => (
                              <span key={d.id} className="rounded-md border border-slate-200 px-1.5 py-px text-[10px] font-semibold text-slate-500">{d.name}</span>
                            ))}
                          </span>
                        }

                      </td>
                      <td className="max-w-xs border border-slate-200 px-2 py-1 text-[11px] text-slate-600">
                        <span className="line-clamp-2" title={formatOfficerRoutes(o)}>
                          {formatOfficerRoutes(o)}
                        </span>
                      </td>
                      <td className="border border-slate-200 px-2 py-1">
                        <button
                          type="button"
                          onClick={() => toggleOffStatus(localIdx)}
                          title={o.status === 'Aktif' ? 'Nonaktifkan petugas' : 'Aktifkan petugas'}
                          className={`tbadge rounded-full px-2 py-0.5 text-[10px] font-bold ${o.status === 'Aktif' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-500'}`}
                        >
                          {o.status}
                        </button>
                      </td>
                      <td className="border border-slate-200 px-2 py-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => { setEditOffIdx(localIdx); setEditOff(o); setEditRegions(o.regions ?? []); setEditDermagaIds((o.dermagaAccess ?? []).filter(d => d.id).map(d => d.id)) }}
                            title="Edit petugas"
                            className="tact tact-edit rounded p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelOff(localIdx)}
                            title="Hapus petugas"
                            className="tact tact-del rounded p-1 text-slate-500 transition hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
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
      </div>
      <aside className="tpanel sticky top-4 w-80 shrink-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        {editOffIdx !== null && editOff ? (
          <div>
            <h3 className="mb-2 text-[12px] font-bold">Edit Petugas</h3>
            <div className="space-y-2">
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Nama</label>
                <input value={editOff.name} onChange={e => setEditOff({...editOff, name: e.target.value})}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Username</label>
                <input value={editOff.username ?? ''} onChange={e => setEditOff({...editOff, username: e.target.value})}
                  autoCapitalize="none" spellCheck={false}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Wilayah</label>
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {regionNames.map(n => (
                    <label key={n} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                      <input type="checkbox" checked={editRegions.includes(n)}
                        onChange={e => setEditRegions(prev => e.target.checked ? [...prev, n] : prev.filter(x => x !== n))} />
                      {n}
                    </label>
                  ))}
                </div></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Dermaga</label>
                {dermagaOptionsFor(editRegions).length === 0 ? (
                  <p className="text-[11px] text-slate-400">Centang wilayah dulu</p>
                ) : (
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {dermagaOptionsFor(editRegions).map(d => (
                      <label key={d.id} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                        <input type="checkbox" checked={editDermagaIds.includes(d.id)}
                          onChange={() => setEditDermagaIds(prev => toggleId(prev, d.id))} />
                        {regionNameOfDermaga(d)} · {d.name}
                      </label>
                    ))}
                  </div>
                )}</div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">PIN Baru</label>
                <input type="password" maxLength={6} value={editOff.pin ?? ''} onChange={e => setEditOff({...editOff, pin: e.target.value})}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={() => { setEditOffIdx(null); setEditOff(null); setEditDermagaIds([]) }}
                className="flex-1 rounded-lg border py-1.5 text-[12px] font-semibold text-slate-700">Batal</button>
              <button onClick={handleUpdOff} className="flex-1 rounded-lg bg-blue-600 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-700">Update</button>
            </div>
          </div>
        ) : addOff ? (
          <div>
            <h3 className="mb-2 text-[12px] font-bold">Tambah Petugas</h3>
            <div className="space-y-2">
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Nama</label>
                <input value={offForm.name} onChange={e => setOffForm({...offForm, name: e.target.value})}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Username</label>
                <input value={offForm.username} onChange={e => setOffForm({...offForm, username: e.target.value})}
                  placeholder="otomatis dari nama" autoCapitalize="none" spellCheck={false}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Wilayah</label>
                <select value={offForm.region} onChange={e => setOffForm({...offForm, region: e.target.value, dermagaIds: []})}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500">
                  {regionNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select></div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">Dermaga</label>
                {dermagaOptionsFor([offForm.region]).length === 0 ? (
                  <p className="text-[11px] text-slate-400">Belum ada dermaga</p>
                ) : (
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {dermagaOptionsFor([offForm.region]).map(d => (
                      <label key={d.id} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                        <input type="checkbox" checked={offForm.dermagaIds.includes(d.id)}
                          onChange={() => setOffForm({ ...offForm, dermagaIds: toggleId(offForm.dermagaIds, d.id) })} />
                        {d.name}
                      </label>
                    ))}
                  </div>
                )}</div>
              <div><label className="mb-0.5 block text-[10px] text-slate-500">PIN</label>
                <input type="password" maxLength={6} value={offForm.pin} onChange={e => setOffForm({...offForm, pin: e.target.value})}
                  className="tinput w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-blue-500" /></div>
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={() => setAddOff(false)} className="flex-1 rounded-lg border py-1.5 text-[12px] font-semibold text-slate-700">Batal</button>
              <button onClick={handleAddOff} className="flex-1 rounded-lg bg-blue-600 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-700">Simpan</button>
            </div>
          </div>
        ) : (
          <div>
            <h3 className="mb-1 text-[12px] font-bold">Tambah Petugas</h3>
            <p className="mb-2 text-[11px] text-slate-500">Tambah akun petugas baru beserta wilayah dan dermaganya.</p>
            <button onClick={() => setAddOff(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-700">
              <Plus size={14} />Tambah Petugas
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}
