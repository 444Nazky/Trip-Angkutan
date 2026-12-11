import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapPin, Plus, Pencil, Trash2, X, GripVertical, Search, Download } from 'lucide-react'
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
  const [editRoute, setEditRoute] = useState<RouteRow | null>(null)
  const [editForm, setEditForm] = useState<RouteFormState>(emptyRouteForm)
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

  const resetCreateForm = () => setRouteForm(emptyRouteForm)

  const openEditRoute = (r: RouteRow) => {
    setEditRoute(r)
    setEditForm({
      dermaga_id: r.dermaga_id,
      name: r.name,
      route_from: r.route_from,
      route_to: r.route_to,
      distance: '',
      duration: '',
      geofencePoints: [],
    })
  }

  const closeEditRoute = () => {
    setEditRoute(null)
    setEditForm(emptyRouteForm)
  }

  const routePayload = (f: RouteFormState, existing?: RouteRow) => ({
    dermaga_id: f.dermaga_id,
    name: f.name.trim(),
    route_from: f.route_from.trim().toUpperCase(),
    route_to: f.route_to.trim().toUpperCase(),
    // Jarak & durasi tidak dikelola dari dashboard, tapi server selalu menulis
    // nilai ini. Kirim nilai lama supaya tidak terhapus saat edit.
    distance: existing?.distance || undefined,
    duration: existing?.duration || undefined,
  })

  const handleCreateRoute = async () => {
    const f = routeForm
    if (!f.name.trim() || !f.route_from.trim() || !f.route_to.trim()) return showToast('Nama, asal, tujuan wajib!', 'error')
    if (!f.dermaga_id) return showToast('Pilih dermaga!', 'error')
    const saved = await createRoute(routePayload(f))
    if (!saved.ok) return showToast(saved.reason ?? 'Rute gagal disimpan karena server menolak permintaan', 'error')
    showToast('Rute ditambahkan')
    resetCreateForm()
    const fresh = await fetchRoutes()
    if (fresh) setRouteRows(fresh as RouteRow[])
  }

  const handleUpdateRoute = async () => {
    if (!editRoute) return
    const f = editForm
    if (!f.name.trim() || !f.route_from.trim() || !f.route_to.trim()) return showToast('Nama, asal, tujuan wajib!', 'error')
    const saved = await updateRoute(editRoute.id, routePayload(f, editRoute))
    if (!saved.ok) return showToast(saved.reason ?? 'Rute gagal disimpan karena server menolak permintaan', 'error')
    showToast('Rute diperbarui')
    closeEditRoute()
    const fresh = await fetchRoutes()
    if (fresh) setRouteRows(fresh as RouteRow[])
  }

  const handleDel = async (id: string) => {
    if (!confirm('Hapus rute ini?')) return
    const res = await deleteRoute(id)
    if (!res.ok) return showToast(res.reason ?? 'Rute gagal dihapus karena server menolak permintaan', 'error')
    if (editRoute?.id === id) closeEditRoute()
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
    if (!all) {
      // Gagal memuat: jangan tinggalkan titik rute sebelumnya sebagai milik rute ini.
      setGeofencePoints([])
      return
    }
    const routeCode = routeCodeOf(r)
    const routeName = r.name.trim().toUpperCase()
    const scoped = all.filter(p => !p.dermagaId || p.dermagaId === r.dermaga_id)
    // Utamakan titik yang NAMANYA sama dengan nama rute. Dua rute uji boleh
    // punya kode FROM-TO yang sama; tanpa pencocokan nama, keduanya berbagi
    // satu titik dan titik rute kedua tidak pernah bisa dikelola terpisah.
    const byName = scoped.filter(p => p.locationName.trim().toUpperCase() === routeName)
    const exact = byName.length
      ? byName
      : scoped.filter(p => p.allowedRouteCodes.some(c => normalizeRouteCode(c) === routeCode))
    const points = exact.slice(0, 1)
    const mapped: GeofencePoint[] = points
      .map(p => ({
        id: p.id,
        // Nama lokasi mengikuti nama rute, bukan input terpisah.
        locationName: r.name,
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
    // Kosongkan dulu: titik rute yang dibuka sebelumnya bukan milik rute ini.
    // Tanpa ini, kegagalan GET /geofences menampilkan titik rute lama seolah
    // geofence rute yang sedang dibuka.
    setGeofencePoints([])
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
    const currentCode = currentRouteForGeofence ? routeCodeOf(currentRouteForGeofence) : ''
    setActiveGeofence({
      id: undefined,
      // Nama titik otomatis dari nama rute, tanpa input ganda.
      locationName: currentRouteForGeofence?.name?.trim() ?? '',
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
    // Titik selalu titik asal rute dan namanya mengikuti nama rute.
    setActiveGeofence({
      ...point,
      locationName: currentRouteForGeofence?.name?.trim() || point.locationName,
      pointType: 'start',
      allowedRouteCodes: [...point.allowedRouteCodes],
    })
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
    const { id, latitude, longitude, radiusMeters, description } = activeGeofence
    const locationName = currentRouteForGeofence.name.trim()

    if (!locationName) {
      showToast('Nama rute wajib diisi', 'error')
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
    // Satu titik per RUTE (bukan per asal): rute duplikat untuk pengujian
    // tetap punya titik masing-masing dan tidak saling menimpa.
    const originCodes = [routeCodeOf(currentRouteForGeofence)]
    const data = {
      locationName,
      pointType: 'start' as const,
      latitude: Number(lat),
      longitude: Number(lon),
      radiusMeters: Number(rad),
      description: description.trim(),
      // Layar ini tidak punya kontrol aktif/nonaktif, jadi setiap simpan
      // harus mengaktifkan titik. Dulu `enabled` tidak ikut dikirim sehingga
      // baris yang sudah `enabled = 0` tetap nonaktif setelah diedit admin,
      // lalu disaring oleh aplikasi petugas (dashboard tampak 0 titik).
      enabled: true,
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
    ? currentRouteForGeofence.route_to
    : ''

  return (
    <div className="space-y-4">

      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-black text-slate-900 text-lg">Master Rute</h3>
          <p className="text-slate-500 text-[12px]">Rute per wilayah dan dermaga.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-full ${
            routeState === 'ready' ? 'bg-emerald-50 text-emerald-600' : routeState === 'offline' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${routeState === 'ready' ? 'bg-emerald-500' : routeState === 'offline' ? 'bg-amber-500' : 'bg-slate-400 animate-pulse'}`} />
            {routeState === 'ready' ? 'Server: Tersambung' : routeState === 'offline' ? 'Offline' : 'Memuat...'}
          </span>
          <button
            type="button"
            onClick={exportRoutes}
            disabled={visibleRoutes.length === 0}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            title="Unduh daftar rute sebagai file Excel"
          >
            <Download size={15} /> .xlsx
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm max-w-4xl">
        <h3 className="font-bold mb-4">Tambah Rute Baru</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 mb-4">
          <div className="col-span-2">
            <label className="text-[11px] text-slate-500 block mb-1">Dermaga *</label>
            <select value={routeForm.dermaga_id} onChange={e => setRouteForm({ ...routeForm, dermaga_id: e.target.value })}
              className="w-full border rounded-xl px-3 py-2 text-sm">
              <option value="">— Pilih Dermaga —</option>
              {routeDermagas.map(d => (
                <option key={d.id} value={d.id}>{d.region_name || d.region_id} · {d.name}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className="text-[11px] text-slate-500 block mb-1">Nama Rute *</label>
            <input value={routeForm.name} onChange={e => setRouteForm({ ...routeForm, name: e.target.value })}
              placeholder="isi nama rute" className="w-full border rounded-xl px-3 py-2 text-sm" />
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
          <button onClick={() => void handleCreateRoute()}
            className="w-48 py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700">
            Tambah Rute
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

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[1020px] border-collapse">
          <thead>
            <tr>
              <th className="py-2 px-3.5 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 w-[44px]" title="Tarik untuk menyusun urutan">
                <GripVertical size={13} className="mx-auto text-slate-400" />
              </th>
              <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 w-[260px]">Nama Rute</th>
              <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 w-[120px]">Asal</th>
              <th className="py-2 px-3.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 w-[120px]">Tujuan</th>
              <th className="py-2 px-3.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/90 border border-slate-200 w-[210px]">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {visibleRoutes.length === 0 && (
              <tr><td colSpan={5} className="py-8 px-3.5 text-center text-[13px] text-slate-400 border border-slate-200">
                {routeState === 'offline' ? 'Offline' : 'Belum ada rute'}
              </td></tr>
            )}
            {/* Kelompokkan berdasarkan Region → Dermaga */}
            {Object.entries(groupRoutesByRegionAndDermaga(visibleRoutes)).map(([regionName, regions]) => (
              <React.Fragment key={regionName}>
                <tr className="bg-[#1e293b]">
                  <td colSpan={5} className="px-3.5 py-2 border border-slate-700 text-left">
                    <span className="text-[13px] font-semibold text-white">{regionName}</span>
                  </td>
                </tr>
                {Object.entries(regions).map(([dermagaName, routes]) => (
                  <React.Fragment key={dermagaName}>
                    <tr className="bg-slate-100">
                      <td colSpan={5} className="px-3.5 py-1.5 border border-slate-200 text-left">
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
                          editRoute?.id === r.id ? 'bg-blue-50' : `${rIdx % 2 === 1 ? 'bg-slate-50/40' : ''} hover:bg-slate-50/60`
                        } ${
                          dragOverRouteId === r.id ? 'ring-2 ring-inset ring-blue-400' : ''
                        } ${draggingRouteId === r.id ? 'opacity-40' : ''}`}
                      >
                        <td className="py-1.5 px-3.5 text-center align-middle border border-slate-200">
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
                            className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-700 active:cursor-grabbing"
                          >
                            <GripVertical size={15} />
                          </button>
                        </td>
                        <td className="py-1.5 px-3.5 text-[13px] leading-snug font-semibold text-slate-800 border border-slate-200">{r.name}</td>
                        <td className="py-1.5 px-3.5 font-mono text-slate-600 text-xs whitespace-nowrap border border-slate-200">{r.route_from}</td>
                        <td className="py-1.5 px-3.5 font-mono text-slate-600 text-xs whitespace-nowrap border border-slate-200">{r.route_to}</td>
                        <td className="py-1.5 px-3.5 text-right whitespace-nowrap border border-slate-200">
                          <span className="inline-flex items-center gap-2">
                            <button onClick={() => openEditRoute(r)} title={`Edit ${r.name}`} aria-label={`Edit ${r.name}`} className="text-blue-600 hover:underline inline-flex items-center">
                              <Pencil size={13} />
                            </button>
                            <button onClick={() => void openGeofencePanel(r)} className="text-emerald-600 font-semibold text-xs hover:underline inline-flex items-center gap-1">
                              <MapPin size={12} /> Geofence
                            </button>
                            <button onClick={() => void handleDel(r.id)} className="text-red-500 font-semibold text-xs hover:underline">Hapus</button>
                          </span>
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

      {editRoute && createPortal((
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Rute"
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="font-bold text-slate-900">Edit Rute</h3>
                <p className="text-[11px] text-slate-500">Ubah rute langsung di sini tanpa scroll ke atas.</p>
              </div>
              <button onClick={closeEditRoute} aria-label="Tutup" className="text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto p-5">
              <div>
                <label className="text-[11px] text-slate-500 block mb-1">Dermaga</label>
                <select
                  value={editForm.dermaga_id}
                  disabled
                  className="w-full border rounded-xl px-3 py-2 text-sm disabled:bg-slate-100"
                >
                  {routeDermagas.map(d => (
                    <option key={d.id} value={d.id}>{d.region_name || d.region_id} · {d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-500 block mb-1">Nama Rute *</label>
                <input
                  value={editForm.name}
                  onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                  placeholder="isi nama rute"
                  className="w-full border rounded-xl px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-500 block mb-1">Asal *</label>
                  <input
                    value={editForm.route_from}
                    onChange={e => setEditForm({ ...editForm, route_from: e.target.value.toUpperCase() })}
                    placeholder="SJRE"
                    className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 block mb-1">Tujuan *</label>
                  <input
                    value={editForm.route_to}
                    onChange={e => setEditForm({ ...editForm, route_to: e.target.value.toUpperCase() })}
                    placeholder="SBDZ"
                    className="w-full border rounded-xl px-3 py-2 text-sm font-mono tracking-wide"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2 border-t border-slate-200 px-5 py-3">
              <button onClick={closeEditRoute} className="flex-1 rounded-xl border border-slate-200 py-2.5 font-semibold text-slate-700">
                Batal
              </button>
              <button onClick={() => void handleUpdateRoute()} className="flex-1 rounded-xl bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700">
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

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

                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Nama Lokasi</p>
                    <p className="text-xs font-semibold text-slate-700">{currentRouteForGeofence?.name || '-'}</p>
                    <p className="text-[10px] text-slate-400">Mengikuti nama rute.</p>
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
