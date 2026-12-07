import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapPin, Plus, Pencil, Trash2, X, GripVertical, Search } from 'lucide-react'
import { fetchRoutes, fetchDermagas, createRoute, updateRoute, deleteRoute, reorderRoutes } from '../../../services/dermagas'
import { fetchGeofenceRules, createGeofenceRule, updateGeofenceRule, deleteGeofenceRule } from '../../../services/geofences'
import { isShortMapsLink, parseMapsUrl, resolveMapsShortLink, type ParsedGeo } from '../../../services/geo'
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

const POINT_TYPE_OPTIONS: { value: GeofencePointRole; label: string }[] = [
  { value: 'start', label: POINT_TYPE_LABEL.start },
  { value: 'end', label: POINT_TYPE_LABEL.end },
  { value: 'both', label: POINT_TYPE_LABEL.both },
]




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
   * Tampilkan SEMUA titik yang berlaku untuk rute ini:
   * - milik dermaga rute (atau titik umum tanpa dermaga), DAN
   * - mengizinkan kode rute ini (atau titik umum tanpa kode rute).
   * Tidak ada lagi `slice(0, 1)` — titik lain tidak boleh tersembunyi.
   */
  const loadGeofencePoints = async (r: RouteRow) => {
    const all = await fetchGeofenceRules()
    if (!all) return
    const routeCode = routeCodeOf(r)
    const points = all.filter(p => {
      if (p.dermagaId && p.dermagaId !== r.dermaga_id) return false
      if (p.allowedRouteCodes.length === 0) return true
      return p.allowedRouteCodes.some(c => normalizeRouteCode(c) === routeCode)
    })
    const mapped: GeofencePoint[] = points
      .map(p => ({
        id: p.id,
        locationName: p.locationName,
        pointType: p.pointType ?? 'both',
        latitude: String(p.latitude),
        longitude: String(p.longitude),
        radiusMeters: String(p.radiusMeters),
        description: p.description || '',
        allowedRouteCodes: (p.allowedRouteCodes ?? []).map(c => normalizeRouteCode(c)),
        dermagaId: p.dermagaId ?? null,
      }))
      .sort((a, b) => a.locationName.localeCompare(b.locationName))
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

  // Boleh ada beberapa titik untuk rute/dermaga yang sama.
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
    // Pertahankan point type & kode rute asli titik, jangan ditimpa 'start'.
    setActiveGeofence({ ...point, allowedRouteCodes: [...point.allowedRouteCodes] })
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
    const { id, locationName, latitude, longitude, radiusMeters, description, pointType, allowedRouteCodes } = activeGeofence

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
    const data = {
      locationName: locationName.trim(),
      pointType,
      latitude: Number(lat),
      longitude: Number(lon),
      radiusMeters: Number(rad),
      description: description.trim(),
      // Titik lama mempertahankan dermaga aslinya. Dulu edit titik umum
      // (dermaga_id NULL) diam-diam mengubahnya menjadi milik satu dermaga.
      dermagaId: id ? (activeGeofence.dermagaId ?? null) : (currentRouteForGeofence.dermaga_id ?? null),
      allowedRouteCodes: [...allowedRouteCodes],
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
  const getRouteCode = () => currentRouteForGeofence
    ? `${currentRouteForGeofence.route_from}-${currentRouteForGeofence.route_to}`
    : ''
  /** Semua rute di dermaga yang sama boleh dipilih untuk satu titik. */
  const selectableRoutes = currentRouteForGeofence
    ? routeRows.filter(r => r.dermaga_id === currentRouteForGeofence.dermaga_id)
    : []
  const activeGeofenceIsGeneral = activeGeofence !== null && activeGeofence.allowedRouteCodes.length === 0
  /** Kode tersimpan yang tidak ada di daftar rute dermaga ini (mis. rute global lain) —
   *  tetap ditampilkan agar tidak ada nilai tersembunyi saat menyimpan. */
  const extraActiveRouteCodes = activeGeofence
    ? activeGeofence.allowedRouteCodes.filter(code => !selectableRoutes.some(r => routeCodeOf(r) === code))
    : []
  const toggleActiveRouteCode = (code: string) => {
    setActiveGeofence(prev => {
      if (!prev) return null
      const has = prev.allowedRouteCodes.includes(code)
      return {
        ...prev,
        allowedRouteCodes: has
          ? prev.allowedRouteCodes.filter(c => c !== code)
          : [...prev.allowedRouteCodes, code],
      }
    })
  }
  const toggleActiveGeneralRoutes = (general: boolean) => {
    setActiveGeofence(prev => {
      if (!prev) return null
      const fallback = currentRouteForGeofence ? routeCodeOf(currentRouteForGeofence) : ''
      return {
        ...prev,
        allowedRouteCodes: general ? [] : (fallback ? [fallback] : []),
      }
    })
  }

  return (
    <div className="space-y-4">

      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-black text-slate-900 text-lg">Master Rute</h3>
          <p className="text-slate-500 text-[12px]">Rute per wilayah dan dermaga.</p>
        </div>
        <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full ${
          routeState === 'ready' ? 'bg-emerald-50 text-emerald-600' : routeState === 'offline' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${routeState === 'ready' ? 'bg-emerald-500' : routeState === 'offline' ? 'bg-amber-500' : 'bg-slate-400 animate-pulse'}`} />
          {routeState === 'ready' ? 'Server: Tersambung' : routeState === 'offline' ? 'Offline' : 'Memuat...'}
        </span>
      </div>

      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm max-w-4xl">
        <h3 className="font-bold mb-4">{editRouteId ? 'Edit Rute' : 'Tambah Rute Baru'}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 mb-4">
          <div className="col-span-2">
            <label className="text-[11px] text-slate-500 block mb-1">Dermaga *</label>
            <select value={routeForm.dermaga_id} onChange={e => setRouteForm({ ...routeForm, dermaga_id: e.target.value })}
              disabled={!!editRouteId} className="w-full border rounded-xl px-3 py-2 text-sm disabled:bg-slate-100">
              <option value="">— Pilih Dermaga —</option>
              {routeDermagas.map(d => (
                <option key={d.id} value={d.id}>{d.region_name || d.region_id} · {d.name}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className="text-[11px] text-slate-500 block mb-1">Nama Rute *</label>
            <input value={routeForm.name} onChange={e => setRouteForm({ ...routeForm, name: e.target.value })}
              placeholder="Sijangkung → Sabadi" className="w-full border rounded-xl px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Asal *</label>
            <input value={routeForm.route_from} onChange={e => setRouteForm({ ...routeForm, route_from: e.target.value.toUpperCase() })}
              placeholder="SJRE" className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide" />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Tujuan *</label>
            <input value={routeForm.route_to} onChange={e => setRouteForm({ ...routeForm, route_to: e.target.value.toUpperCase() })}
              placeholder="SBDZ" className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide" />
          </div>
        </div>
        <div className="flex gap-3">
          {editRouteId && <button onClick={resetForm} className="flex-1 py-3 rounded-xl border text-slate-700 font-semibold">Batal</button>}
          <button onClick={() => void handleSave()}
            className={`${editRouteId ? 'flex-1' : 'w-48'} py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700`}>
            {editRouteId ? 'Update' : 'Tambah Rute'}
          </button>
        </div>
      </div>

      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cari rute, asal, tujuan, dermaga…"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[1020px] border-collapse text-[13px]">
          <thead className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-2 py-2.5 border border-slate-200 text-center w-[44px]" title="Tarik untuk menyusun urutan">
                <GripVertical size={13} className="mx-auto text-slate-400" />
              </th>
              <th className="px-3 py-2.5 border border-slate-200 text-left w-[260px]">Nama Rute</th>
              <th className="px-3 py-2.5 border border-slate-200 text-left w-[120px]">Asal</th>
              <th className="px-3 py-2.5 border border-slate-200 text-left w-[120px]">Tujuan</th>
              <th className="px-3 py-2.5 border border-slate-200 text-right w-[210px]">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {visibleRoutes.length === 0 && (
              <tr><td colSpan={5} className="p-8 text-center text-slate-400">
                {routeState === 'offline' ? 'Offline' : 'Belum ada rute'}
              </td></tr>
            )}
            {/* Kelompokkan berdasarkan Region → Dermaga */}
            {Object.entries(groupRoutesByRegionAndDermaga(visibleRoutes)).map(([regionName, regions]) => (
              <React.Fragment key={regionName}>
                <tr className="bg-slate-800">
                  <td colSpan={5} className="px-3 py-2 border border-slate-700 text-left">
                    <span className="font-bold text-white text-[13px]">{regionName}</span>
                  </td>
                </tr>
                {Object.entries(regions).map(([dermagaName, routes]) => (
                  <React.Fragment key={dermagaName}>
                    <tr className="bg-slate-100">
                      <td colSpan={5} className="px-3 py-2 border border-slate-200 text-left">
                        <span className="font-semibold text-slate-600 text-xs flex items-center gap-2">
                          <span className="w-1 h-1 rounded-full bg-slate-400" />
                          {dermagaName}
                          <span className="text-slate-400 font-normal">({routes.length} rute)</span>
                        </span>
                      </td>
                    </tr>
                    {routes.map((r, rIdx) => (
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
                        className={`admin-table-row ${
                          editRouteId === r.id ? 'bg-blue-50' : `${rIdx % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50/60`
                        } ${
                          dragOverRouteId === r.id ? 'ring-2 ring-inset ring-blue-400' : ''
                        } ${draggingRouteId === r.id ? 'opacity-40' : ''}`}
                      >
                        <td className="px-2 py-2 border border-slate-200 text-center align-middle">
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
                            className="inline-flex h-7 w-7 cursor-grab items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-700 active:cursor-grabbing"
                          >
                            <GripVertical size={15} />
                          </button>
                        </td>
                        <td className="px-3 py-2 border border-slate-200 font-semibold text-slate-800">{r.name}</td>
                        <td className="px-3 py-2 border border-slate-200 font-mono text-slate-600 text-xs whitespace-nowrap">{r.route_from}</td>
                        <td className="px-3 py-2 border border-slate-200 font-mono text-slate-600 text-xs whitespace-nowrap">{r.route_to}</td>
                        <td className="px-3 py-2 border border-slate-200 text-right whitespace-nowrap">
                          <button onClick={() => startEdit(r)} className="text-blue-600 font-semibold text-xs mr-3 hover:underline">Edit</button>
                          <button onClick={() => void openGeofencePanel(r)} className="text-emerald-600 font-semibold text-xs mr-3 hover:underline inline-flex items-center gap-1">
                            <MapPin size={12} /> Geofence
                          </button>
                          <button onClick={() => void handleDel(r.id)} className="text-red-500 font-semibold text-xs hover:underline">Hapus</button>
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        </div>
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

              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-snug text-slate-600">
                Semua titik yang berlaku untuk rute ini ditampilkan di bawah. Satu titik boleh
                dipakai beberapa rute, dan satu rute/dermaga boleh punya lebih dari satu titik.
              </p>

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

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">Jenis Titik</label>
                    <select
                      value={activeGeofence.pointType}
                      onChange={e => setActiveGeofence(prev => prev ? { ...prev, pointType: e.target.value as GeofencePointRole } : null)}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {POINT_TYPE_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-600">Rute yang diizinkan</p>
                      <span className="text-[10px] text-slate-400">
                        {activeGeofence.allowedRouteCodes.length} dipilih
                      </span>
                    </div>

                    <label className="flex items-start gap-2 text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={activeGeofenceIsGeneral}
                        onChange={e => toggleActiveGeneralRoutes(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="font-semibold">Berlaku semua rute di dermaga ini</span>
                        <span className="block text-slate-400">
                          Titik dipakai rute apa pun, tanpa memilih rute di bawah.
                        </span>
                      </span>
                    </label>

                    {!activeGeofenceIsGeneral && (
                      <div className="max-h-44 overflow-y-auto space-y-1 border-t border-slate-100 pt-2">
                        {selectableRoutes.length === 0 && (
                          <p className="text-[10px] text-slate-400">Belum ada rute di dermaga ini.</p>
                        )}
                        {selectableRoutes.map(r => {
                          const code = routeCodeOf(r)
                          const checked = activeGeofence.allowedRouteCodes.includes(code)
                          return (
                            <label key={r.id} className="flex items-center gap-2 text-[11px] text-slate-700">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleActiveRouteCode(code)}
                              />
                              <span className="font-mono font-semibold">{r.route_from} → {r.route_to}</span>
                              <span className="text-slate-400 truncate">({r.name})</span>
                            </label>
                          )
                        })}
                        {extraActiveRouteCodes.map(code => (
                          <label key={`extra-${code}`} className="flex items-center gap-2 text-[11px] text-slate-700">
                            <input
                              type="checkbox"
                              checked
                              onChange={() => toggleActiveRouteCode(code)}
                            />
                            <span className="font-mono font-semibold">{code}</span>
                            <span className="text-amber-600 truncate">(rute luar dermaga ini)</span>
                          </label>
                        ))}
                      </div>
                    )}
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
              {!activeGeofence && (
                <>
                  <button
                    onClick={() => startAddGeofence()}
                    title="Tambah titik geofence"
                    className="w-full py-3 bg-blue-600 text-white font-bold text-sm rounded-xl hover:bg-blue-700 flex items-center justify-center gap-2"
                  >
                    <Plus size={16} /> Tambah Titik Geofence
                  </button>
                  <p className="text-center text-[10px] text-slate-400 mt-2">
                    Satu rute/dermaga boleh punya lebih dari satu titik. Klik pensil untuk mengubah.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  )
}
