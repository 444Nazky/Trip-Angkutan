import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapPin, Plus, Pencil, Trash2, X, GripVertical, Download } from 'lucide-react'
import { fetchRoutes, fetchDermagas, createRoute, updateRoute, deleteRoute, reorderRoutes } from '../../../services/dermagas'
import { fetchGeofenceRules, createGeofenceRule, updateGeofenceRule, deleteGeofenceRule } from '../../../services/geofences'
import { isShortMapsLink, parseMapsUrl, resolveMapsShortLink, type ParsedGeo } from '../../../services/geo'
import { downloadXlsx, metaRows, tanggalLabel } from '../../../services/xlsx'
import type { RouteRow, RouteDermaga, RouteFormState, GeofencePoint } from '../components/types'
import { emptyRouteForm } from '../components/types'
import { GEOFENCE_ROLE_LABEL, type GeofencePointRole } from '../../../utils/geofenceRole'

/** Samakan format kode rute agar data lama ("SBDZ→SJRE") tetap cocok dengan master. */
function normalizeRouteCode(code: string): string {
  return String(code ?? '')
    .toUpperCase()
    .trim()
    .replace(/→|->|>|–|—/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, '')
}

/** Kode kanonik "FROM-TO" untuk satu baris rute. */
function routeCodeOf(r: Pick<RouteRow, 'route_from' | 'route_to'>): string {
  return normalizeRouteCode(`${r.route_from}-${r.route_to}`)
}

const POINT_TYPE_LABEL: Record<GeofencePointRole, string> = {
  start: GEOFENCE_ROLE_LABEL.start,
  end: GEOFENCE_ROLE_LABEL.end,
  both: 'Titik Awal & Tujuan',
}




interface RoutesTabProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}



export function RoutesTab({ showToast }: RoutesTabProps) {
  const [routeRows, setRouteRows] = useState<RouteRow[]>([])
  const [routeDermagas, setRouteDermagas] = useState<RouteDermaga[]>([])
  const [routeState, setRouteState] = useState<'idle' | 'loading' | 'ready' | 'offline'>('idle')
  const [routeForm, setRouteForm] = useState<RouteFormState>(emptyRouteForm)
  const [editRouteId, setEditRouteId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  /** Baris yang sedang di-drag (drag handle di kolom kiri). */
  const [draggingRouteId, setDraggingRouteId] = useState<string | null>(null)
  /** Baris target saat pointer berada di atasnya. */
  const [dragOverRouteId, setDragOverRouteId] = useState<string | null>(null)
  /** Grup region/dermaga yang dilipat — kunci 'r:<region>' / 'd:<region>›<dermaga>'. */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const [showGeofencePanel, setShowGeofencePanel] = useState(false)
  const [geofencePoints, setGeofencePoints] = useState<GeofencePoint[]>([])
  const [activeGeofence, setActiveGeofence] = useState<GeofencePoint | null>(null)
  const [currentRouteForGeofence, setCurrentRouteForGeofence] = useState<RouteRow | null>(null)
  /** Link Google Maps untuk mengisi lat/lng otomatis (tanpa preview peta). */
  const [mapsLink, setMapsLink] = useState('')
  const [resolvingLink, setResolvingLink] = useState(false)
  const resolveTimer = useRef<number | null>(null)

  const clearResolveTimer = () => {
    if (resolveTimer.current !== null) {
      window.clearTimeout(resolveTimer.current)
      resolveTimer.current = null
    }
  }

  useEffect(() => () => {
    if (resolveTimer.current !== null) window.clearTimeout(resolveTimer.current)
  }, [])

  /**
   * Kelompokkan rute berdasarkan Region → Dermaga
   * Agar admin mudah mengedit data tanpa tercampur berdasarkan kode rute
   */
  function groupRoutesByRegionAndDermaga(rows: RouteRow[]): Record<string, Record<string, RouteRow[]>> {
    const grouped: Record<string, Record<string, RouteRow[]>> = {}
    for (const r of rows) {
      const region = r.region_name || r.region_id || 'Tanpa Wilayah'
      const dermaga = r.dermaga_name || r.dermaga_code || 'Tanpa Dermaga'
      if (!grouped[region]) grouped[region] = {}
      if (!grouped[region][dermaga]) grouped[region][dermaga] = []
      grouped[region][dermaga].push(r)
    }
    // Urutkan region berdasarkan nama
    const sorted: Record<string, Record<string, RouteRow[]>> = {}
    Object.keys(grouped).sort().forEach(key => {
      sorted[key] = grouped[key]
      // Urutkan dermaga dalam setiap region
      const dermagaSorted: Record<string, RouteRow[]> = {}
      Object.keys(sorted[key]).sort().forEach(dKey => {
        dermagaSorted[dKey] = sorted[key][dKey]
      })
      sorted[key] = dermagaSorted
    })
    return sorted
  }

  const loadRoutes = async () => {
    if (routeState !== 'idle') return
    setRouteState('loading')
    const [rts, dms] = await Promise.all([fetchRoutes(), fetchDermagas()])
    if (rts === null) { setRouteState('offline'); return }
    setRouteRows(rts as RouteRow[])
    if (dms) setRouteDermagas(dms as RouteDermaga[])
    setRouteState('ready')
  }

  if (routeState === 'idle') void loadRoutes()

  const resetForm = () => {
    setEditRouteId(null)
    setRouteForm(emptyRouteForm)
  }

  const startEdit = (r: RouteRow) => {
    setEditRouteId(r.id)
    setRouteForm({
      dermaga_id: r.dermaga_id,
      name: r.name,
      route_from: r.route_from,
      route_to: r.route_to,
      distance: '',
      duration: '',
      geofencePoints: [],
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSave = async () => {
    const f = routeForm
    if (!f.name.trim() || !f.route_from.trim() || !f.route_to.trim()) return showToast('Nama, asal, tujuan wajib!', 'error')
    if (!editRouteId && !f.dermaga_id) return showToast('Pilih dermaga!', 'error')
    // Perkiraan jarak & durasi tidak lagi dikelola dari dashboard, tapi nilainya
    // di server tidak boleh hilang saat rute diedit: handler server SELALU
    // menulis `distance: distance || null`, jadi field yang tidak dikirim akan
    // dihapus. Karena itu nilai lama ikut dikirimkan apa adanya.
    const existing = editRouteId ? routeRows.find(r => r.id === editRouteId) : undefined
    const payload = {
      dermaga_id: f.dermaga_id,
      name: f.name.trim(),
      route_from: f.route_from.trim().toUpperCase(),
      route_to: f.route_to.trim().toUpperCase(),
      distance: existing?.distance || undefined,
      duration: existing?.duration || undefined,
    }
    const saved = editRouteId
      ? await updateRoute(editRouteId, payload)
      : await createRoute(payload)
    if (!saved.ok) return showToast(saved.reason ?? 'Rute gagal disimpan karena server menolak permintaan', 'error')
    showToast(editRouteId ? 'Rute diperbarui' : 'Rute ditambahkan')
    resetForm()
    const fresh = await fetchRoutes()
    if (fresh) setRouteRows(fresh as RouteRow[])
  }

  const handleDel = async (id: string) => {
    if (!confirm('Hapus rute ini?')) return
    const res = await deleteRoute(id)
    if (!res.ok) return showToast(res.reason ?? 'Rute gagal dihapus karena server menolak permintaan', 'error')
    if (editRouteId === id) resetForm()
    showToast('Rute dihapus')
    const fresh = await fetchRoutes()
    if (fresh) setRouteRows(fresh as RouteRow[])
  }

  /**
   * Pindahkan rute yang sedang di-drag ke posisi rute target, lalu simpan
   * urutan baru ke server. Hanya boleh di dalam dermaga yang sama — urutan
   * antar dermaga tidak punya arti.
   */
  const handleReorderDrop = async (target: RouteRow) => {
    const sourceId = draggingRouteId
    setDraggingRouteId(null)
    setDragOverRouteId(null)
    if (!sourceId || sourceId === target.id) return

    const source = routeRows.find(r => r.id === sourceId)
    if (!source || source.dermaga_id !== target.dermaga_id) return

    const fromIdx = routeRows.findIndex(r => r.id === sourceId)
    const toIdx = routeRows.findIndex(r => r.id === target.id)
    if (fromIdx < 0 || toIdx < 0) return

    const next = [...routeRows]
    const [moved] = next.splice(fromIdx, 1)
    const insertAt = next.findIndex(r => r.id === target.id)
    next.splice(insertAt, 0, moved)
    setRouteRows(next)

    const ids = next.filter(r => r.dermaga_id === target.dermaga_id).map(r => r.id)
    const res = await reorderRoutes(target.dermaga_id, ids)
    if (!res.ok) {
      showToast(res.reason ?? 'Urutan rute gagal disimpan karena server menolak permintaan', 'error')
      const fresh = await fetchRoutes()
      if (fresh) setRouteRows(fresh as RouteRow[])
      return
    }
    showToast('Urutan rute disimpan')
  }

  /**
   * Tampilkan SATU titik koordinat untuk rute ini: titik asal rute.
   * Rute SJRE–SBDZ memakai koordinat SJRE; rute SBDZ–SJRE memakai SBDZ.
   */
  const loadGeofencePoints = async (r: RouteRow) => {
    const all = await fetchGeofenceRules()
    if (!all) return
    const routeCode = routeCodeOf(r)
    const origin = r.route_from.trim().toUpperCase()
    const scoped = all.filter(p => !p.dermagaId || p.dermagaId === r.dermaga_id)
    const exact = scoped.filter(p =>
      p.allowedRouteCodes.some(c => normalizeRouteCode(c) === routeCode))
    const points = (exact.length ? exact : scoped.filter(p =>
      p.locationName.toUpperCase().includes(origin))).slice(0, 1)
    const mapped: GeofencePoint[] = points
      .map(p => ({
        id: p.id,
        locationName: p.locationName,
        pointType: 'start',
        latitude: String(p.latitude),
        longitude: String(p.longitude),
        radiusMeters: String(p.radiusMeters),
        description: p.description || '',
        allowedRouteCodes: [routeCode],
        dermagaId: p.dermagaId ?? null,
      }))
    setGeofencePoints(mapped)
  }

  const openGeofencePanel = async (r: RouteRow) => {
    clearResolveTimer()
    setShowGeofencePanel(true)
    setActiveGeofence(null)
    setMapsLink('')
    setCurrentRouteForGeofence(r)
    await loadGeofencePoints(r)
  }

  const closeGeofencePanel = () => {
    clearResolveTimer()
    setShowGeofencePanel(false)
    setActiveGeofence(null)
    setGeofencePoints([])
    setMapsLink('')
    setCurrentRouteForGeofence(null)
  }

  // Satu rute hanya punya satu titik koordinat, di asal rute.
  const startAddGeofence = () => {
    const origin = currentRouteForGeofence?.route_from?.trim().toUpperCase() ?? ''
    const currentCode = currentRouteForGeofence ? routeCodeOf(currentRouteForGeofence) : ''
    setActiveGeofence({
      id: undefined,
      locationName: origin ? `TITIK ${origin}` : '',
      pointType: 'start',
      latitude: '',
      longitude: '',
      radiusMeters: '100',
      description: '',
      allowedRouteCodes: currentCode ? [currentCode] : [],
      dermagaId: currentRouteForGeofence?.dermaga_id ?? null,
    })
    clearResolveTimer()
    setMapsLink('')
  }

  const startEditGeofence = (point: GeofencePoint) => {
    clearResolveTimer()
    // Titik selalu titik asal rute.
    setActiveGeofence({ ...point, pointType: 'start', allowedRouteCodes: [...point.allowedRouteCodes] })
    setMapsLink('')
  }

  const cancelGeofenceEdit = () => {
    clearResolveTimer()
    setActiveGeofence(null)
    setMapsLink('')
  }

  /** Ambil koordinat dari link Maps penuh maupun short link. */
  const extractCoordsFromMapsLink = async (raw: string): Promise<ParsedGeo | null> => {
    const trimmed = raw.trim()
    if (!trimmed) return null
    let candidate = trimmed

    if (isShortMapsLink(trimmed)) {
      setResolvingLink(true)
      const resolved = await resolveMapsShortLink(trimmed)
      setResolvingLink(false)
      if (!resolved) {
        showToast('Short link gagal dibuka. Copy URL penuh dari Google Maps.', 'error')
        return null
      }
      candidate = resolved
    }

    return parseMapsUrl(candidate)
  }

  const applyParsedCoords = (parsed: ParsedGeo) => {
    setActiveGeofence(prev => {
      if (!prev) return null
      // Radius yang sudah diisi admin dipertahankan; hanya koordinat yang
      // berubah mengikuti link.
      const radius = prev.radiusMeters.trim() ? prev.radiusMeters : '100'
      return {
        ...prev,
        latitude: String(parsed.latitude),
        longitude: String(parsed.longitude),
        radiusMeters: radius,
      }
    })
    showToast('Latitude & longitude terisi dari link Google Maps')
  }

  const handleMapsLinkChanged = (value: string) => {
    setMapsLink(value)
    clearResolveTimer()
    const raw = value.trim()
    if (!raw || !activeGeofence) return

    if (!isShortMapsLink(raw)) {
      const quick = parseMapsUrl(raw)
      if (quick) {
        applyParsedCoords(quick)
        return
      }
    }

    if (/^https?:\/\//i.test(raw)) {
      resolveTimer.current = window.setTimeout(() => {
        resolveTimer.current = null
        void extractCoordsFromMapsLink(raw).then(parsed => {
          if (parsed) applyParsedCoords(parsed)
        })
      }, 500)
    }
  }

  const handleMapsLinkGeofence = async () => {
    const raw = mapsLink.trim()
    if (!raw || !activeGeofence) return
    const parsed = await extractCoordsFromMapsLink(raw)
    if (!parsed) {
      showToast('Koordinat tidak ditemukan di link. Coba paste URL penuh.', 'error')
      return
    }
    applyParsedCoords(parsed)
  }

  const saveGeofencePoint = async () => {
    if (!activeGeofence || !currentRouteForGeofence) return
    const { id, locationName, latitude, longitude, radiusMeters, description } = activeGeofence

    if (!locationName.trim()) {
      showToast('Nama lokasi wajib diisi', 'error')
      return
    }

    const PLACEHOLDER_RE = /otomatis|link maps|latitude|longitude|^[-—]$/i
    const rawLat = latitude.trim()
    const rawLon = longitude.trim()
    if (!rawLat || !rawLon || PLACEHOLDER_RE.test(rawLat) || PLACEHOLDER_RE.test(rawLon)) {
      showToast('Koordinat belum terisi. Isi Latitude & Longitude.', 'error')
      return
    }

    const lat = Number.parseFloat(rawLat.replace(',', '.'))
    const lon = Number.parseFloat(rawLon.replace(',', '.'))
    const rad = Number.parseFloat(radiusMeters.replace(',', '.'))
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      showToast('Latitude & Longitude harus berupa angka', 'error')
      return
    }
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      showToast('Koordinat di luar rentang valid (lat ±90, lng ±180)', 'error')
      return
    }
    if (!Number.isFinite(rad) || rad <= 0 || rad > 10000) {
      showToast('Radius harus angka valid 1–10000 meter', 'error')
      return
    }

    // Kirim tepat pilihan admin: peran titik + kode rute kanonik yang dipilih.
    // Titik umum (centang "berlaku semua rute") mengirim array kosong.
    // Titik disimpan untuk ASAL rute ini dan dipakai semua rute yang berangkat
    // dari asal yang sama. Rute SJRE–SBDZ dan SBDZ–SJRE tetap punya titik
    // masing-masing (SJRE dan SBDZ), jadi admin tidak mengatur berkali-kali.
    const origin = currentRouteForGeofence.route_from.trim().toUpperCase()
    const originCodes = [...new Set(
      routeRows
        .filter(r => r.route_from.trim().toUpperCase() === origin)
        .map(r => routeCodeOf(r)),
    )]
    if (!originCodes.length) originCodes.push(routeCodeOf(currentRouteForGeofence))
    const data = {
      locationName: locationName.trim(),
      pointType: 'start' as const,
      latitude: Number(lat),
      longitude: Number(lon),
      radiusMeters: Number(rad),
      description: description.trim(),
      // Titik lama mempertahankan dermaga aslinya. Dulu edit titik umum
      // (dermaga_id NULL) diam-diam mengubahnya menjadi milik satu dermaga.
      dermagaId: id ? (activeGeofence.dermagaId ?? null) : (currentRouteForGeofence.dermaga_id ?? null),
      allowedRouteCodes: originCodes,
      allowedDirections: [],
    }

    if (id) {
      // Jangan kirim allowedDirections saat update: UI tidak memuatnya, dan
      // nilai [] akan menghapus data lama di database.
      const updateData: Partial<typeof data> = { ...data }
      delete updateData.allowedDirections
      const res = await updateGeofenceRule(id, updateData)
      if (!res.ok) {
        showToast(res.reason ?? 'Titik koordinat gagal diperbarui karena server menolak permintaan', 'error')
        return
      }
    } else {
      const res = await createGeofenceRule(data)
      if (!res.ok) {
        showToast(res.reason ?? 'Titik koordinat gagal ditambahkan karena server menolak permintaan', 'error')
        return
      }
    }

    showToast(id ? 'Titik koordinat diperbarui' : 'Titik koordinat ditambahkan')
    clearResolveTimer()
    setActiveGeofence(null)
    setMapsLink('')
    await loadGeofencePoints(currentRouteForGeofence)
  }

  const deleteGeofencePoint = async (point: GeofencePoint) => {
    if (!point.id) {
      setGeofencePoints(prev => prev.filter(p => p !== point))
      return
    }
    if (!confirm('Hapus titik koordinat ini?')) return
    const res = await deleteGeofenceRule(point.id)
    if (!res.ok) {
      showToast(res.reason ?? 'Titik koordinat gagal dihapus karena server menolak permintaan', 'error')
      return
    }
    showToast('Titik koordinat dihapus')
    if (currentRouteForGeofence) await loadGeofencePoints(currentRouteForGeofence)
  }

  const q = search.trim().toLowerCase()
  const visibleRoutes = q
    ? routeRows.filter(r => `${r.name ?? ''} ${r.route_from} ${r.route_to} ${r.dermaga_name ?? ''}`.toLowerCase().includes(q))
    : routeRows

  const exportRoutes = () => {
    if (visibleRoutes.length === 0) {
      showToast('Tidak ada rute untuk diekspor', 'error')
      return
    }
    const header = ['Region', 'Dermaga', 'Nama Rute', 'Asal', 'Tujuan']
    const body = visibleRoutes.map(r => [
      r.region_name || r.region_id || '',
      r.dermaga_name || r.dermaga_code || '',
      r.name,
      r.route_from,
      r.route_to,
    ])
    downloadXlsx(
      `master-rute-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [{ name: 'Master Rute', rows: [
        ...metaRows(`Master data rute. Diekspor pada tanggal ${tanggalLabel()}`, [
          ['Filter Pencarian', search.trim() || 'Semua'],
          ['Jumlah Rute', visibleRoutes.length],
        ]),
        header, ...body,
      ] }],
    )
    showToast('Master Rute (.xlsx) diunduh')
  }

  const getRouteCode = () => currentRouteForGeofence
    ? `${currentRouteForGeofence.route_from}-${currentRouteForGeofence.route_to}`
    : ''

  return (
    <div className="space-y-3">

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-black text-slate-900 text-lg">Master Rute</h3>
          <p className="text-slate-500 text-[12px]">Rute per wilayah dan dermaga.</p>
        </div>
        <div className="tstatbar">
          <span className="tbadge">
            <span className={`w-1.5 h-1.5 rounded-full ${routeState === 'ready' ? 'bg-emerald-500' : routeState === 'offline' ? 'bg-amber-500' : 'bg-slate-400 animate-pulse'}`} />
            {routeState === 'ready' ? 'Server: Tersambung' : routeState === 'offline' ? 'Offline' : 'Memuat...'}
          </span>
          <span className="tbadge">{visibleRoutes.length} rute</span>
        </div>
      </div>

      <div className="flex items-start gap-3">
        {/* Tabel kiri */}
        <div className="min-w-0 flex-1 space-y-2">
          {/* Search + .xlsx sebaris tipis */}
          <div className="flex items-center gap-2">
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari rute, asal, tujuan, dermaga…"
              aria-label="Cari rute"
              className="tinput min-w-0 flex-1"
            />
            <button
              type="button"
              onClick={exportRoutes}
              disabled={visibleRoutes.length === 0}
              title="Unduh daftar rute sebagai file Excel"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Download size={13} /> .xlsx
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
            <table className="table-slim w-full min-w-[880px] border-collapse">
              <thead>
                <tr>
                  <th className="text-center w-[44px]" title="Tarik untuk menyusun urutan">
                    <GripVertical size={13} className="mx-auto text-slate-400" />
                  </th>
                  <th className="text-left">Nama Rute</th>
                  <th className="text-left w-[120px]">Asal</th>
                  <th className="text-left w-[120px]">Tujuan</th>
                  <th className="text-right w-[150px]">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {visibleRoutes.length === 0 && (
                  <tr><td colSpan={5} className="text-center">
                    {routeState === 'offline' ? 'Offline' : 'Belum ada rute'}
                  </td></tr>
                )}
                {/* Kelompokkan berdasarkan Region → Dermaga */}
                {Object.entries(groupRoutesByRegionAndDermaga(visibleRoutes)).map(([regionName, regions]) => {
                  const rKey = `r:${regionName}`
                  const rCollapsed = collapsedGroups.has(rKey)
                  const regionRoutes = Object.values(regions).flat()
                  return (
                  <React.Fragment key={regionName}>
                    <tr className="tsub-head">
                      <td colSpan={5}>
                        <span>{regionName}</span>
                        <span className="tbadge">{Object.keys(regions).length} dermaga · {regionRoutes.length} rute</span>
                        <button
                          type="button"
                          onClick={() => toggleGroup(rKey)}
                          aria-expanded={!rCollapsed}
                          className="underline"
                        >
                          {rCollapsed ? 'Tampilkan' : 'Sembunyikan'}
                        </button>
                      </td>
                    </tr>
                    {rCollapsed ? null : Object.entries(regions).map(([dermagaName, routes]) => {
                      const dKey = `d:${regionName}›${dermagaName}`
                      const dCollapsed = collapsedGroups.has(dKey)
                      return (
                      <React.Fragment key={dermagaName}>
                        <tr className="tsub-head">
                          <td colSpan={5}>
                            <span>{dermagaName}</span>
                            <span className="tbadge">{routes.length} rute</span>
                            <button
                              type="button"
                              onClick={() => toggleGroup(dKey)}
                              aria-expanded={!dCollapsed}
                              className="underline"
                            >
                              {dCollapsed ? 'Tampilkan' : 'Sembunyikan'}
                            </button>
                          </td>
                        </tr>
                        {dCollapsed ? null : routes.map((r) => (
                          <tr
                            key={r.id}
                            onDragOver={(e) => {
                              if (!draggingRouteId || draggingRouteId === r.id) return
                              const source = routeRows.find(x => x.id === draggingRouteId)
                              if (!source || source.dermaga_id !== r.dermaga_id) return
                              e.preventDefault()
                              e.dataTransfer.dropEffect = 'move'
                              if (dragOverRouteId !== r.id) setDragOverRouteId(r.id)
                            }}
                            onDragLeave={() => setDragOverRouteId(prev => prev === r.id ? null : prev)}
                            onDrop={(e) => { e.preventDefault(); void handleReorderDrop(r) }}
                            className={`${
                              editRouteId === r.id ? 'bg-blue-50' : ''
                            } ${
                              dragOverRouteId === r.id ? 'ring-2 ring-inset ring-blue-400' : ''
                            } ${draggingRouteId === r.id ? 'opacity-40' : ''}`}
                          >
                            <td className="text-center align-middle">
                              <button
                                type="button"
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.effectAllowed = 'move'
                                  e.dataTransfer.setData('text/plain', r.id)
                                  setDraggingRouteId(r.id)
                                }}
                                onDragEnd={() => { setDraggingRouteId(null); setDragOverRouteId(null) }}
                                title="Tarik untuk menyusun urutan rute"
                                aria-label={`Ubah urutan ${r.name}`}
                                className="tact"
                              >
                                <GripVertical size={15} />
                              </button>
                            </td>
                            <td className="font-mono font-semibold">{r.name}</td>
                            <td className="font-mono whitespace-nowrap">{r.route_from}</td>
                            <td className="font-mono whitespace-nowrap">{r.route_to}</td>
                            <td className="text-right whitespace-nowrap">
                              <button onClick={() => startEdit(r)} title={`Edit ${r.name}`} aria-label={`Edit ${r.name}`} className="tact tact-edit">
                                <Pencil size={13} />
                              </button>
                              <button onClick={() => void openGeofencePanel(r)} title={`Geofence ${r.name}`} aria-label={`Geofence ${r.name}`} className="tact">
                                <MapPin size={13} />
                              </button>
                              <button onClick={() => void handleDel(r.id)} title={`Hapus ${r.name}`} aria-label={`Hapus ${r.name}`} className="tact tact-del">
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </React.Fragment>
                      )
                    })}
                  </React.Fragment>
                  )
                })}
              </tbody>
            </table>
            </div>
          </div>
        </div>

        {/* Form kanan */}
        <aside className="tpanel sticky top-0 w-80 shrink-0">
          <h3 className="mb-3 font-bold text-slate-800">{editRouteId ? 'Edit Rute' : 'Tambah Rute Baru'}</h3>
          <div className="space-y-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Dermaga *</label>
              <select value={routeForm.dermaga_id} onChange={e => setRouteForm({ ...routeForm, dermaga_id: e.target.value })}
                disabled={!!editRouteId} className="tinput w-full">
                <option value="">— Pilih Dermaga —</option>
                {routeDermagas.map(d => (
                  <option key={d.id} value={d.id}>{d.region_name || d.region_id} · {d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Nama Rute *</label>
              <input value={routeForm.name} onChange={e => setRouteForm({ ...routeForm, name: e.target.value })}
                placeholder="Sijangkung → Sabadi" className="tinput w-full" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-500">Asal *</label>
                <input value={routeForm.route_from} onChange={e => setRouteForm({ ...routeForm, route_from: e.target.value.toUpperCase() })}
                  placeholder="SJRE" className="tinput w-full font-mono" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-500">Tujuan *</label>
                <input value={routeForm.route_to} onChange={e => setRouteForm({ ...routeForm, route_to: e.target.value.toUpperCase() })}
                  placeholder="SBDZ" className="tinput w-full font-mono" />
              </div>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            {editRouteId && <button onClick={resetForm} className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700">Batal</button>}
            <button onClick={() => void handleSave()}
              className={`${editRouteId ? 'flex-1' : 'w-full'} rounded-xl bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700`}>
              {editRouteId ? 'Update' : 'Tambah Rute'}
            </button>
          </div>
        </aside>
      </div>

      {showGeofencePanel && createPortal((
        <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">

            <div className="flex items-center justify-between p-6 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center">
                  <MapPin size={20} className="text-emerald-600" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-lg">Titik Geofence</h3>
                  <p className="text-slate-500 text-xs">
                    Rute: <span className="font-mono font-bold text-blue-700">{currentRouteForGeofence?.name || getRouteCode()}</span>
                    {currentRouteForGeofence && (
                      <span className="ml-2 text-emerald-700 font-semibold">({currentRouteForGeofence.route_from} → {currentRouteForGeofence.route_to})</span>
                    )}
                  </p>
                </div>
              </div>
              <button onClick={closeGeofencePanel} className="text-slate-400 hover:text-slate-600">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">

              {geofencePoints.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="text-xs font-semibold text-amber-800">Belum ada titik untuk rute ini.</p>
                  <p className="mt-1 text-[11px] text-amber-700">
                    Tambahkan titik agar petugas bisa memulai / mengakhiri trip.
                  </p>
                </div>
              ) : (
                geofencePoints.map((point, idx) => (
                  <div
                    key={point.id || `point-${idx}`}
                    className="rounded-xl p-4 border bg-slate-50 border-slate-200"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          {POINT_TYPE_LABEL[point.pointType]}
                        </p>
                        <p className="mt-1 font-semibold text-slate-900 truncate">{point.locationName}</p>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <button
                          onClick={() => startEditGeofence(point)}
                          title={`Edit ${point.locationName}`}
                          className="p-2 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-blue-50"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          onClick={() => void deleteGeofencePoint(point)}
                          title={`Hapus ${point.locationName}`}
                          className="p-2 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-500 font-mono mt-1">
                      {point.latitude}, {point.longitude} · {point.radiusMeters}m
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {point.allowedRouteCodes.length === 0 ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                          Semua rute di dermaga ini
                        </span>
                      ) : (
                        point.allowedRouteCodes.map(code => (
                          <span
                            key={code}
                            className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700"
                          >
                            {code}
                          </span>
                        ))
                      )}
                    </div>

                    {point.description && (
                      <p className="text-xs text-slate-400 mt-2">{point.description}</p>
                    )}
                  </div>
                ))
              )}

              {activeGeofence !== null && (
                <div className="bg-blue-50 rounded-xl p-4 border border-blue-200 space-y-4">
                  <h4 className="font-bold text-blue-900 text-sm">
                    {activeGeofence.id ? 'Edit ' : 'Tambah '}Set Titik Kordinat
                  </h4>

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">
                      Link Google Maps <span className="font-normal text-slate-400">(opsional)</span>
                    </label>
                    <input
                      value={mapsLink}
                      onChange={e => handleMapsLinkChanged(e.target.value)}
                      onPaste={e => {
                        const text = e.clipboardData.getData('text')
                        if (text) {
                          e.preventDefault()
                          handleMapsLinkChanged(text)
                        }
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void handleMapsLinkGeofence()
                        }
                      }}
                      onBlur={() => {
                        if (mapsLink.trim()) void handleMapsLinkGeofence()
                      }}
                      placeholder="Isi dengan link maps"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      {resolvingLink ? 'Memproses link...' : 'Latitude & longitude terisi otomatis dari link.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1">Latitude</label>
                      <input
                        value={activeGeofence.latitude}
                        inputMode="decimal"
                        onChange={e => setActiveGeofence(prev => prev ? { ...prev, latitude: e.target.value } : null)}
                        placeholder="cth: 0.123456"
                        className="w-full border border-blue-300 rounded-xl px-3 py-2.5 text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1">Longitude</label>
                      <input
                        value={activeGeofence.longitude}
                        inputMode="decimal"
                        onChange={e => setActiveGeofence(prev => prev ? { ...prev, longitude: e.target.value } : null)}
                        placeholder="cth: 111.123456"
                        className="w-full border border-blue-300 rounded-xl px-3 py-2.5 text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">Nama Lokasi</label>
                    <input
                      value={activeGeofence.locationName}
                      onChange={e => setActiveGeofence(prev => prev ? { ...prev, locationName: e.target.value } : null)}
                      placeholder="cth: Dermaga Badau - Titik A"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>                      <label className="text-xs font-semibold text-slate-600 block mb-1">Radius (meter) <span className="font-normal text-slate-400">— bawaan 100</span></label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      step={1}
                      value={activeGeofence.radiusMeters}
                      onChange={e => setActiveGeofence(prev => prev ? { ...prev, radiusMeters: e.target.value } : null)}
                      placeholder="100"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Radius toleransi titik.
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">Keterangan <span className="font-normal text-slate-400">(opsional)</span></label>
                    <input
                      value={activeGeofence.description}
                      onChange={e => setActiveGeofence(prev => prev ? { ...prev, description: e.target.value } : null)}
                      placeholder="Deskripsi titik geofence..."
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={cancelGeofenceEdit}
                      className="flex-1 py-2.5 text-slate-600 font-semibold text-xs border border-slate-200 rounded-xl hover:bg-slate-100"
                    >
                      Batal
                    </button>
                    <button
                      onClick={() => void saveGeofencePoint()}
                      className="flex-1 py-2.5 bg-blue-600 text-white font-bold text-xs rounded-xl hover:bg-blue-700"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200">
              {!activeGeofence && geofencePoints.length === 0 && (
                <>
                  <button
                    onClick={() => startAddGeofence()}
                    title="Tambah titik geofence"
                    className="w-full py-3 bg-blue-600 text-white font-bold text-sm rounded-xl hover:bg-blue-700 flex items-center justify-center gap-2"
                  >
                    <Plus size={16} /> Tambah Titik Geofence
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  )
}
