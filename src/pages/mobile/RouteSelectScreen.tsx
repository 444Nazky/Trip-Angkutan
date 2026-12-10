import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronDown, ChevronUp, Map, MapPin, Ruler, Lock, RefreshCw, AlertTriangle, MapPinOff } from 'lucide-react'
import { refreshStoredRoutes, getStoredRoutes, type UiRoute } from '../../services/auth'
import {
  getActiveGeofenceSnapshot,
  validateRouteForCurrentLocation,
  forceSyncGeofencesFromBackend,
  getCurrentPosition,
  getLastKnownPosition,
  resetGpsFixCache,
  pointIsForOtherDermaga,
  normalizeRouteCode,
  distanceMeters,
  formatDistance,
  getRouteDestinationPoint,
  GEOFENCE_UPDATED_EVENT,
  GPS_FIX_EVENT,
  type GeofencePoint,
} from '../../services/geofence'
import { pickAutoRouteCode, routeAllowed } from '../../services/routeAvailability'
import { regionDisplayName } from '../../services/adminPull'
import { routeSequenceFor } from '../../services/routeSequence'
import { useApp } from '../store'
import type { MobileScreen } from '../types'




interface RouteSelectScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
  selectedDockId?: string | null
}




export default function RouteSelectScreen({ go, onBack, selectedDockId }: RouteSelectScreenProps) {
  const { draft, patchDraft, officer, draftLocked, startTrip, trips } = useApp()

  const dockId = selectedDockId ?? null
  const accessibleDermagas = officer.dermagaAccess || []
  const dock = dockId ? accessibleDermagas.find(d => d.id === dockId) ?? null : null
  const dockName = dock?.name ?? null

  // ponytail: rute HARUS tampil seketika dari cache localStorage. Dulu list
  // disembunyikan selama `loading` → petugas menunggu satu round-trip server
  // hanya untuk melihat daftar rute. Sekarang: cache tampil dulu, refresh
  // server jalan di background tanpa menutupi list.
  const [routes, setRoutes] = useState<UiRoute[]>(() => getStoredRoutes())
  const [loading, setLoading] = useState(() => getStoredRoutes().length === 0)

  // Draft yang lewat batas 15 menit: rute tidak bisa diubah lagi. Langsung
  // ke Ringkasan supaya petugas bisa mengirim atau membatalkan tripnya.
  useEffect(() => {
    if (draftLocked) go('trip-summary')
  }, [draftLocked, go])

  useEffect(() => {
    let alive = true
    const cached = getStoredRoutes()
    if (cached.length) {
      setRoutes(cached)
      setLoading(false)
      return () => { alive = false }
    }

    setLoading(true)
    void (async () => {
      const fresh = await refreshStoredRoutes({ force: true })
      if (!alive) return
      if (fresh) setRoutes(fresh)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [])

  // ponytail: scope akses dermaga dipakai saat offline. Rute yang dermaganya
  // tidak termasuk akses petugas tidak boleh muncul. Kalau cache akses kosong
  // (petugas lama / belum pernah sync), jangan sembunyikan semua rute —
  // penguncian geofence tetap menjadi pengaman terakhir.
  const accessIds = new Set(accessibleDermagas.map(d => d.id))
  const scopedRoutes = accessIds.size === 0
    ? routes
    : routes.filter(r => !r.dermagaId || accessIds.has(r.dermagaId))
  const dermagaFiltered = dockId
    ? scopedRoutes.filter(r => r.dermagaId === dockId)
    : []

  // Urutan rute: rute berikutnya (arah sebaliknya) hanya sebagai SARAN.
  // Petugas tetap boleh memilih rute lain yang diizinkan geofence; setelah
  // satu trip selesai, `routeSequenceFor` otomatis menyarankan kebalikannya.
  const sequence = routeSequenceFor(trips, String(officer.id), officer.name)
  const [activeGeofence, setActiveGeofence] = useState<GeofencePoint | null>(null)
  // Posisi GPS terakhir yang diketahui — dipakai menghitung jarak dinamis
  // tiap kartu rute ke titik tujuannya. Diperbarui tiap evaluasi lokasi.
  const [gpsPos, setGpsPos] = useState<{ latitude: number; longitude: number } | null>(null)
  const [routeAccess, setRouteAccess] = useState<{ allowedRoutes: string[]; unrestricted: boolean }>({
    allowedRoutes: [],
    unrestricted: false,
  })
  const [geoStatus, setGeoStatus] = useState<'checking' | 'inside' | 'blocked' | 'mismatch'>('checking')
  const [configMissing, setConfigMissing] = useState(false)
  const [syncingGeo, setSyncingGeo] = useState(false)
  const [syncNote, setSyncNote] = useState<string | null>(null)
  const [dockMismatch, setDockMismatch] = useState<{
    selectedDock: string
    actualGeofence: string
    actualGeofenceId: string
  } | null>(null)

  useEffect(() => {
    let alive = true

    const evaluate = async (
      forceGps = false,
      known?: { latitude: number; longitude: number },
    ): Promise<Awaited<ReturnType<typeof getActiveGeofenceSnapshot>> | null> => {
      const position = known ?? await getCurrentPosition({ force: forceGps })
      if (!alive) return null
      if (!position) {
        setGpsPos(null)
        setActiveGeofence(null)
        setRouteAccess({ allowedRoutes: [], unrestricted: false })
        setDockMismatch(null)
        setGeoStatus('blocked')
        setConfigMissing(false)
        setSyncNote('GPS tidak aktif. Nyalakan izin lokasi.')
        return null
      }
      // ponytail: teruskan dermaga terpilih — snapshot dinilai dari titik
      // dermaga tsb (bukan pemenang-tunggal), jadi D1 tidak kalah oleh titik D2
      // yang radiusnya tumpang tindih.
      const coords = 'lat' in position
        ? { latitude: position.lat, longitude: position.lng }
        : { latitude: position.latitude, longitude: position.longitude }
      // GPS hidup (walau di luar area): jarak dinamis kartu tetap bisa dihitung.
      setGpsPos(coords)
      // Fase 'start': input kendaraan hanya boleh di titik AWAL (atau 'both').
      // Titik yang ditandai admin sebagai titik tujuan tidak dipakai di sini.
      const result = await getActiveGeofenceSnapshot(coords, dockId ?? undefined, 'start')
      if (!alive) return null

      if (result.valid && result.activePoint) {
        setActiveGeofence(result.activePoint)
        // Semua rute dari titik yang mencakup posisi ini (bukan hanya titik
        // terdekat). Satu area boleh punya lebih dari satu rute.
        setRouteAccess({
          allowedRoutes: result.allowedRoutes ?? result.activePoint.allowedRoutes,
          unrestricted: result.unrestrictedRoutes === true,
        })
        setConfigMissing(false)
        setSyncNote(null)

        // ponytail: bandingkan hanya UUID asli vs UUID asli. Dulu perbandingan
        // mentah menyalakan "Lokasi Tidak Sesuai Dermaga" untuk titik umum/warisan
        // yang radiusnya tumpang tindih → petugas yang BENAR di dermaga terpilih
        // tetap terkunci (tombol Lanjut mati).
        if (dockId && pointIsForOtherDermaga(result.activePoint, dockId)) {
          setDockMismatch({
            selectedDock: dockId,
            actualGeofence: result.activePoint.name,
            actualGeofenceId: result.activePoint.id,
          })
          setGeoStatus('mismatch')
          return result
        }
        setDockMismatch(null)
        setGeoStatus('inside')
      } else {
        setActiveGeofence(null)
        setRouteAccess({ allowedRoutes: [], unrestricted: false })
        setDockMismatch(null)
        setGeoStatus('blocked')
        setConfigMissing(result.configMissing === true)
      }
      return result
    }

    const evaluateWithSelfHeal = async (
      forceGps = false,
      known?: { latitude: number; longitude: number },
    ): Promise<void> => {
      const first = await evaluate(forceGps, known)
      if (!alive || !first?.configMissing) return

      // Saat offline jangan tunggu timeout jaringan hanya untuk mencoba sync;
      // konfigurasi tersimpan tetap dipakai dan status langsung ditampilkan.
      if (!navigator.onLine) {
        setActiveGeofence(null)
        setRouteAccess({ allowedRoutes: [], unrestricted: false })
        setDockMismatch(null)
        setGeoStatus('blocked')
        setConfigMissing(true)
        setSyncNote('Offline — memakai konfigurasi tersimpan.')
        return
      }

      setSyncingGeo(true)
      const sync = await forceSyncGeofencesFromBackend()
      if (!alive) return
      setSyncingGeo(false)
      if (sync.ok && sync.count > 0) {
        await evaluate(forceGps)
        return
      }
      setActiveGeofence(null)
      setRouteAccess({ allowedRoutes: [], unrestricted: false })
      setDockMismatch(null)
      setGeoStatus('blocked')
      setConfigMissing(true)
      setSyncNote(
        !navigator.onLine
          ? 'Offline — memakai konfigurasi tersimpan.'
          : sync.reason === 'unauthorized'
            ? 'Sesi server belum siap.'
            : sync.reason === 'empty'
              ? 'Titik lokasi resmi belum terdaftar.'
              : 'Server tidak terjangkau. Periksa jaringan.',
      )
    }

    // ponytail: nilai lokasi SEKETIKA dengan fix terakhir (GPS watch), jangan
    // menahan layar di "Memeriksa lokasi GPS..." selama GPS cold start. Fix
    // baru menyusul lewat pemanggilan biasa di bawah dan menimpa hasilnya.
    const lastFix = getLastKnownPosition()
    if (lastFix) {
      void evaluateWithSelfHeal(false, { latitude: lastFix.lat, longitude: lastFix.lng })
    }
    void evaluateWithSelfHeal()
    // ponytail: JANGAN paksa GPS tiap 15 detik. GPS watch (lihat geofence.ts)
    // sudah menjaga cache tetap hangat, jadi evaluate() tanpa force = instan.
    // evaluate(true) dulu memicu request GPS baru (8 detik) tiap 15 detik.
    const timer = window.setInterval(() => { void evaluate() }, 15000)
    const onFocus = () => { void evaluate() }
    const onOnline = () => { void evaluateWithSelfHeal(true) }
    const onGeofenceUpdated = () => { void evaluate() }
    // GPS watch mengirim fix baru kira-kira tiap detik. Evaluasi ulang dengan
    // fix itu (tanpa permintaan GPS baru), dibatasi 1x/detik.
    let gpsTimer: ReturnType<typeof setTimeout> | null = null
    const onGpsFix = () => {
      if (gpsTimer) return
      gpsTimer = setTimeout(() => {
        gpsTimer = null
        if (alive) void evaluate()
      }, 1_000)
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    window.addEventListener(GEOFENCE_UPDATED_EVENT, onGeofenceUpdated)
    window.addEventListener(GPS_FIX_EVENT, onGpsFix)
    return () => {
      alive = false
      window.clearInterval(timer)
      if (gpsTimer) clearTimeout(gpsTimer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
      window.removeEventListener(GEOFENCE_UPDATED_EVENT, onGeofenceUpdated)
      window.removeEventListener(GPS_FIX_EVENT, onGpsFix)
    }
  }, [dockId])

  const handleSyncGeofence = async () => {
    setSyncingGeo(true)
    setSyncNote(null)
    const sync = await forceSyncGeofencesFromBackend()
    const position = await getCurrentPosition({ force: true })
    setGpsPos(position ? { latitude: position.lat, longitude: position.lng } : null)
    const snap = position
      ? await getActiveGeofenceSnapshot(
          { latitude: position.lat, longitude: position.lng },
          dockId ?? undefined,
          'start',
        )
      : { valid: false, activePoint: null, blocked: true, configMissing: false, reason: 'GPS tidak tersedia' }
    setSyncingGeo(false)
    if (snap.valid && snap.activePoint) {
      setActiveGeofence(snap.activePoint)
      setRouteAccess({
        allowedRoutes: snap.allowedRoutes ?? snap.activePoint.allowedRoutes,
        unrestricted: snap.unrestrictedRoutes === true,
      })
      setConfigMissing(false)

      if (dockId && pointIsForOtherDermaga(snap.activePoint, dockId)) {
        setDockMismatch({
          selectedDock: dockId,
          actualGeofence: snap.activePoint.name,
          actualGeofenceId: snap.activePoint.id,
        })
        setGeoStatus('mismatch')
        setSyncNote(`Anda terdeteksi di ${snap.activePoint.name}.`)
        return
      }
      setDockMismatch(null)
      setGeoStatus('inside')
      setSyncNote(`Konfigurasi terbaru diterima (${sync.count} titik)`)
      return
    }
    setActiveGeofence(null)
    setRouteAccess({ allowedRoutes: [], unrestricted: false })
    setDockMismatch(null)
    setGeoStatus('blocked')
    setConfigMissing(snap.configMissing === true)
    setSyncNote(
      !position
        ? 'GPS tidak aktif. Nyalakan izin lokasi.'
        : sync.reason === 'empty'
        ? 'Area bertugas belum terdaftar.'
        : sync.reason === 'unauthorized'
          ? 'Sesi server belum siap.'
          : sync.ok
            ? 'Segera kembali ke posisi.'
            : 'Server tidak terjangkau.',
    )
  }

  // ponytail: SEMUA rute dock ditampilkan; rute yang tidak cocok dengan titik
  // GPS aktif di-lock (bukan disembunyikan). Bila rute untuk dock terpilih
  // belum tersinkron, fallback HANYA ke rute tanpa dermaga (data lama) —
  // jangan menampilkan rute milik dermaga lain.
  const dockRoutes = dockId ? dermagaFiltered : scopedRoutes
  const list = dockRoutes.length
    ? dockRoutes
    : scopedRoutes.filter(route => !route.dermagaId)

  // Normalisasi kode rute memakai aturan yang sama dengan validasi trip
  // (services/geofence.ts): "SBDZ-SJRE" == "SBDZ→SJRE" == "sbdz - sjre" —
  // dulu layar ini punya normalizer sendiri sehingga kunci rute bisa berbeda
  // pendapat dengan validasi saat trip dikirim.
  //
  // `allowedRoutes` = gabungan rute dari SEMUA titik yang mencakup posisi
  // petugas. Jadi kalau satu area mengizinkan lebih dari satu rute, semuanya
  // bisa dipilih. Titik umum (tanpa daftar rute) berarti semua rute dermaga.
  const configuredCodes = routeAccess.unrestricted ? [] : routeAccess.allowedRoutes
  const matchedCodes = configuredCodes.filter(code =>
    list.some(route => normalizeRouteCode(route.code) === normalizeRouteCode(code)),
  )
  // Kode geofence yang sudah tidak ada di master (rute di-rename/dihapus admin)
  // tidak boleh mengunci SEMUA rute. Server sekarang menolak kode palsu saat
  // menyimpan; sisa kode basi diperlakukan sebagai titik tanpa batas rute
  // sambil dicatat agar bisa diperbaiki admin.
  const staleConfig = !routeAccess.unrestricted
    && configuredCodes.length > 0
    && matchedCodes.length === 0
  if (staleConfig) {
    console.warn('[geofence] Kode rute pada titik tidak ada di master rute:', configuredCodes)
  }
  const allowedRoutes = geoStatus === 'inside'
    ? (routeAccess.unrestricted || staleConfig
      ? list.map(route => route.code)
      : matchedCodes)
    : []

  // Rute berikutnya yang disarankan = kebalikan trip terakhir.
  //
  // Aturan: petugas boleh memilih rute APA SAJA yang diizinkan geofence,
  // tetapi tidak boleh mengulang rute yang baru saja dipakai. Setelah trip
  // selesai, `routeSequenceFor` otomatis menghasilkan arah kebalikannya, jadi
  // rute berikutnya selalu kebalikan dari rute yang baru dipilih.
  const sequenceNext = sequence.nextCode ? normalizeRouteCode(sequence.nextCode) : null
  const lastUsed = sequence.lastCode ? normalizeRouteCode(sequence.lastCode) : null
  const recommendedCode = sequenceNext
    ? list.find(route => normalizeRouteCode(route.code) === sequenceNext)?.code ?? null
    : null
  const isLastUsed = (code: string): boolean =>
    !!lastUsed && normalizeRouteCode(code) === lastUsed

  // Rute yang baru dipakai selalu dikunci: trip berikutnya harus arah
  // kebalikannya, bukan rute yang sama dua kali berturut-turut.
  const isRouteLocked = (code: string): boolean => {
    if (!routeAllowed(code, allowedRoutes)) return true
    return isLastUsed(code)
  }

  const validSelected = draft.routeCode && !isRouteLocked(draft.routeCode)
    ? draft.routeCode
    : null

  // Rute yang benar-benar bisa dipilih tampil paling atas; sisanya dilipat.
  // Memakai isRouteLocked (bukan hanya izin geofence) supaya rute yang
  // dikunci aturan arah kebalikan tidak tampil seolah-olah tersedia.
  const available = list.filter(route => !isRouteLocked(route.code))
  const locked = list.filter(route => isRouteLocked(route.code))
  const [showLocked, setShowLocked] = useState(false)

  // Auto-select: begitu GPS memastikan petugas di titik yang benar, pilihan
  // petugas yang masih sah dipertahankan. Kalau belum ada pilihan, utamakan
  // arah kebalikan trip terakhir; kalau tidak tersedia, ambil rute pertama
  // yang diizinkan. Petugas tetap bisa mengganti ke rute lain yang tersedia.
  const allowedKey = allowedRoutes.map(normalizeRouteCode).sort().join('|')
  const listKey = list.map(r => r.code).join('|')
  useEffect(() => {
    if (geoStatus !== 'inside') return
    // Pilihan petugas dipertahankan selama masih sah (dan bukan rute yang
    // baru saja dipakai).
    if (draft.routeCode && !isRouteLocked(draft.routeCode)) return
    const selectable = list.filter(route => !isRouteLocked(route.code))
    const pick = recommendedCode
      && !isRouteLocked(recommendedCode)
      && routeAllowed(recommendedCode, allowedRoutes)
      ? recommendedCode
      : pickAutoRouteCode({ routes: selectable, allowedRoutes, currentCode: null })
    if (pick && pick !== draft.routeCode) patchDraft({ routeCode: pick })
    // `allowedKey`/`listKey` mewakili isi array; array-nya sendiri dibuat ulang
    // tiap render sehingga tidak boleh dipakai sebagai dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoStatus, allowedKey, listKey, draft.routeCode, recommendedCode, lastUsed, patchDraft])

  const handleContinue = async () => {
    if (!draft.condition) { go('trip-condition'); return }
    if (!validSelected || isRouteLocked(validSelected)) return
    // Validasi ulang tepat sebelum lanjut: status layar bisa saja sudah basi
    // (petugas bergerak / GPS berubah) setelah rute dipilih.
    const check = await validateRouteForCurrentLocation(validSelected, undefined, dockId ?? undefined)
    if (!check.valid) {
      setGeoStatus('blocked')
      setSyncNote(check.reason ?? 'Lokasi Anda tidak lagi sesuai titik geofence.')
      return
    }
    // Durasi trip mulai dihitung saat rute dipilih, bukan saat Mulai Trip
    // ditekan atau saat data akhirnya tersinkron ke server.
    startTrip()
    if (draft.condition === 'muatan') {
      patchDraft({ routeCode: validSelected })
      go('vehicle-form')
    } else {
      // Trip kosong: dokumentasi diambil dari Ringkasan, bukan otomatis
      // membuka kamera di sini supaya tidak ada foto ganda.
      patchDraft({ routeCode: validSelected, cameraFrom: undefined, cameraMode: undefined })
      go('trip-summary')
    }
  }

  const renderRouteCard = (r: UiRoute) => {
    const isLocked = isRouteLocked(r.code)
    const isSelected = validSelected === r.code
    // Jarak DINAMIS: posisi GPS petugas saat ini ke titik geofence TUJUAN
    // rute ini (ujung `to`, mis. "TITIK SJRE" untuk "SBDZ-SJRE").
    // GPS mati / titik tujuan tak diketahui → fallback jarak statis master;
    // kalau itu pun tak ada, teks disembunyikan (jangan tampilkan "0m").
    const destPoint = getRouteDestinationPoint(r.code, dockId ?? undefined)
    const liveLabel = gpsPos && destPoint
      ? `${formatDistance(distanceMeters(gpsPos, { latitude: destPoint.latitude, longitude: destPoint.longitude }))} dari ${destPoint.name}`
      : ''
    const distanceLabel = liveLabel || r.distance || ''
    return (
      <button
        key={r.code}
        onClick={() => {
          patchDraft({ routeCode: r.code })
          startTrip()
        }}
        disabled={isLocked}
        title={isLocked ? 'Rute terkunci: titik GPS aktif tidak cocok' : undefined}
        className={`w-full rounded-2xl p-4 text-left border-2 transition-all ${
          isLocked
            ? 'border-slate-100 bg-slate-50 opacity-60 cursor-not-allowed'
            : isSelected
              // Kelas outline lama dipertahankan sebagai basis light mode;
              // `sel-card-selected` = kontrak tema (theme/tokens.css) +
              // marker `condition-selected` memberi outline terang + glow di
              // dark (aturan html[data-mobile-theme="dark"] di index.css),
              // selaras dengan kartu Status Muatan.
              ? 'border-blue-500 bg-blue-50 shadow-sm sel-card-selected condition-selected'
              : 'border-slate-100 bg-white hover:border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isLocked ? 'bg-slate-200' : isSelected ? 'bg-blue-600' : 'bg-slate-100'}`}>
              {isLocked ? <Lock size={15} className="text-slate-500" /> : <Map size={16} className={isSelected ? 'text-white' : 'text-slate-500'} />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <p className={`font-bold text-[13px] ${isLocked ? 'text-slate-400' : 'text-slate-900'}`}>{r.from} → {r.to}</p>
                {!isLocked && recommendedCode === r.code && (
                  <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">
                    Berikutnya
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">{r.label}</p>
            </div>
          </div>
          <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
            isSelected ? 'border-blue-500 bg-blue-500' : 'border-slate-300'
          }`}>
            {/* Titik putih: bg-[#ffffff] (bukan bg-white) supaya tetap putih di
                dark — `.bg-white` dipetakan ke navy oleh index.css. */}
            {isSelected && <div className="w-2 h-2 rounded-full bg-[#ffffff]" />}
          </div>
        </div>
        {distanceLabel ? (
          <div className="flex gap-4 pl-[52px] items-center">
            <span className="text-[11px] text-slate-400 flex items-center gap-1"><Ruler size={10} /> {distanceLabel}</span>
          </div>
        ) : null}
        {isLocked && (
          <p className="mt-2 ml-[52px] text-[10px] font-medium text-slate-500 flex items-center gap-1">
            <AlertTriangle size={10} className="text-slate-400 shrink-0" />
            {geoStatus === 'inside'
              ? isLastUsed(r.code)
                ? 'Baru saja dipakai — pilih arah kebalikannya'
                : 'Tidak diizinkan di area ini'
              : geoStatus === 'checking'
                ? 'Memeriksa lokasi GPS...'
                : 'Di luar area bertugas'}
          </p>
        )}
      </button>
    )
  }

  return (
    <div className="px-4 pt-2 pb-4">
      <button
        onClick={() => (onBack ? onBack() : go(draft.condition ? 'trip-condition' : 'home'))}
        className="flex items-center gap-1.5 text-slate-500 text-[13px] mb-4 hover:text-slate-700 font-medium"
      >
        <ChevronLeft size={16} /> Kembali
      </button>
      <h2 className="font-black text-slate-900 text-[20px] mb-0.5">Pilih Rute</h2>
      <p className="text-slate-500 text-[13px] mb-4">Pilih rute perjalanan</p>

      {/* Banner */}
      <div className="bg-[#0F172A] rounded-2xl p-4 mb-4 flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-emerald-500/20 flex items-center justify-center shrink-0">
          <MapPin size={16} className="text-emerald-400" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-slate-400 text-[10px] font-semibold uppercase tracking-wide">Wilayah Aktif</p>
          {/* Dermaga adalah konteks utama petugas di lapangan, jadi tampil
              sebagai judul besar; region cukup menjadi sub-header. */}
          <div className="flex items-center gap-1.5 mt-0.5">
            <p className="text-white font-bold text-[16px] leading-tight truncate">
              {dockName || regionDisplayName(officer.region, officer.regionName) || ''}
            </p>
          </div>
          {dockName && (
            <p className="text-slate-400 text-[11px] font-medium mt-0.5 truncate">
              {regionDisplayName(officer.region, officer.regionName) || ''}
            </p>
          )}
        </div>
        <Map size={16} className="text-slate-600 shrink-0" />
      </div>

      {/* ── Status geofence real-time ── */}
      {geoStatus === 'checking' && (
        <div className="tcard tinner rounded-2xl bg-slate-50 border border-slate-200 p-3 mb-3 flex items-center gap-2 text-[12px] text-slate-500">
          <span className="w-3.5 h-3.5 border-2 border-slate-300 border-t-blue-500 rounded-full animate-spin shrink-0" />
          Memeriksa lokasi GPS...
        </div>
      )}
      {geoStatus === 'inside' && activeGeofence && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 mb-3 flex items-center gap-2">
          <Lock size={13} className="text-blue-600 shrink-0" />
          <p className="text-[12px] text-blue-700">
            <span className="font-semibold">Sedang bertugas di area {activeGeofence.name}</span>
          </p>
        </div>
      )}
      {/* ── DERMAGA MISMATCH: petugas di dermaga berbeda ── */}
      {geoStatus === 'mismatch' && dockMismatch && (
        <div className="tcard talert-warn rounded-2xl border border-amber-200 bg-amber-50 p-4 mb-3 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
              <MapPinOff size={18} className="text-amber-600" />
            </div>
            <div className="flex-1">
              <p className="font-semibold text-amber-800 text-[13px] mb-0.5">
                Anda sedang berada di luar area bertugas
              </p>
              <p className="text-[11px] text-amber-700 leading-snug">
                Kembali ke <span className="font-semibold">{dock?.name ?? dockMismatch.selectedDock}</span>.
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              resetGpsFixCache()
              void handleSyncGeofence()
            }}
            disabled={syncingGeo}
            className="tbtn-secondary mt-3 w-full py-2.5 rounded-xl bg-white border border-amber-200 text-[12px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60 text-amber-700 active:scale-[0.98] transition-all hover:bg-amber-50"
          >
            <RefreshCw size={14} className={syncingGeo ? 'animate-spin' : ''} />
            {syncingGeo ? 'Memeriksa Lokasi…' : 'Periksa Ulang Lokasi'}
          </button>
          {syncNote && (
            <p className="text-[11px] text-amber-600 mt-2 text-center font-medium">{syncNote}</p>
          )}
        </div>
      )}
      {geoStatus === 'blocked' && (
        <div className="rounded-xl border border-red-200 bg-rose-50 p-3 mb-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center shrink-0">
              <AlertTriangle size={16} className="text-[#DC2626]" />
            </div>
            <div className="flex-1">
              <p className="font-semibold text-red-800 text-[13px]">
                {configMissing ? 'Area bertugas belum tersedia' : 'Anda sedang berada di luar area bertugas'}
              </p>
              <p className="text-[11px] text-red-700 leading-snug mt-0.5">
                {configMissing ? 'Hubungi admin.' : 'Segera kembali ke posisi.'}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              resetGpsFixCache()
              void handleSyncGeofence()
            }}
            disabled={syncingGeo}
            className="tbtn-secondary mt-2.5 w-full py-2 rounded-xl bg-white border border-red-200 text-[12px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60 text-red-700 active:scale-[0.98] transition-all hover:bg-red-50"
          >
            <RefreshCw size={14} className={syncingGeo ? 'animate-spin' : ''} />
            {syncingGeo ? 'Memeriksa lokasi…' : 'Cek lokasi lagi'}
          </button>

          {syncNote && (
            <p className="text-[10px] text-red-600 mt-2 text-center">{syncNote}</p>
          )}

        </div>
      )}

      {/* Loading — hanya tampil kalau benar-benar tidak ada rute di cache */}
      {loading && (
        <div className="tcard tinner rounded-2xl border border-slate-100 bg-white p-4 mb-2 flex items-center gap-3 text-[12px] text-slate-500">
          <span className="w-4 h-4 border-2 border-slate-300 border-t-blue-500 rounded-full animate-spin shrink-0" />
          Memuat rute terbaru...
        </div>
      )}

      <div className="space-y-3 mb-5">
        {!loading && list.length === 0 && (
          <div className="tcard talert-warn rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-[13px] font-semibold text-amber-800">Tidak ada rute untuk dermaga ini</p>
            <p className="mt-1 text-[11px] leading-snug text-amber-700">
              Rute belum tersedia. Sambungkan internet lalu coba lagi.
            </p>
          </div>
        )}
        {/* Rute yang diizinkan geofence selalu di paling atas — tanpa scroll. */}
        {!loading && available.length > 0 && (
          <p className="px-1 pt-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-blue-600">
            Sesuai lokasi Anda
          </p>
        )}
        {!loading && available.map(renderRouteCard)}

        {/* Kalau belum ada satu pun rute yang cocok, JANGAN sembunyikan
            semuanya di balik tombol lipat — petugas harus tetap melihat rute
            yang tersedia di geofence (statusnya terkunci + alasannya). */}
        {!loading && available.length === 0 && locked.length > 0 && (
          <p className="px-1 pt-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
            Rute tersedia (terkunci sementara)
          </p>
        )}
        {!loading && (available.length === 0 ? locked : []).map(renderRouteCard)}

        {!loading && available.length > 0 && locked.length > 0 && (
          <button
            onClick={() => setShowLocked(v => !v)}
            className="tbtn-secondary flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2.5 text-[11px] font-semibold text-slate-500 active:scale-[0.99]"
          >
            {showLocked ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            Rute lainnya ({locked.length})
          </button>
        )}
        {!loading && available.length > 0 && showLocked && locked.map(renderRouteCard)}
      </div>

      <button
        onClick={handleContinue}
        disabled={!validSelected || geoStatus !== 'inside'}
        className={`tbtn-primary btn-dark-primary w-full bg-[#0F172A] text-white font-bold py-4 rounded-xl text-[13px] hover:bg-slate-800 active:scale-[0.98] transition-all disabled:cursor-not-allowed ${!validSelected || geoStatus !== 'inside' ? 'tbtn-disabled' : ''}`}
      >
        {!draft.condition
          ? 'Pilih Rute Ini'
          : draft.condition === 'muatan' ? 'Lanjut Input Kendaraan' : 'Lanjut Ringkasan'}
      </button>
    </div>
  )
}
