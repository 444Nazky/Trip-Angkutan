/**
 * Tes sinkronisasi & validasi geofence (sisi mobile).
 *
 * Fokus: data di perangkat harus SAMA dengan yang di-set admin:
 *   1. Kontrak respons backend → titik geofence lokal (nama, koordinat, radius
 *      default 100m, allowedRouteCodes, dermagaId).
 *   2. Jalur sync: force (setelah login / tombol manual) mengabaikan cooldown;
 *      siklus otomatis menghormatinya; 401/403 → `unauthorized` (tanpa tendang
 *      ke login — sesi dibuat tidak expired, token dipertahankan).
 *   3. PURGE-FIRST: cache lokal dibersihkan tiap fetch, sisa data lama/fiktif
 *      tidak menumpuk; daftar kosong dari server ikut mengosongkan perangkat.
 *   4. Semua titik aktif dari server disimpan; rute penugasan petugas hanya
 *      menyaring saat dibaca (cache tidak boleh menyusut per penugasan).
 *   5. Server gagal/jaringan mati → data lama tetap dipakai (petugas tidak
 *      "mati lampu" saat offline).
 *   6. Blokir karena konfigurasi kosong ditandai `configMissing` supaya UI
 *      menawarkan tombol Sinkronkan, bukan menyuruh petugas pindah lokasi.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getStoredGeofencePoints,
  saveGeofencePoints,
  purgeGeofenceCache,
  scopedGeofencePoints,
  syncGeofencesFromBackend,
  forceSyncGeofencesFromBackend,
  getActiveGeofenceSnapshot,
  validateRouteForCurrentLocation,
  validateTripEndForCurrentLocation,
  validateTripEditForCurrentLocation,
  getCurrentPosition,
  resetGpsFixCache,
  distanceMeters,
  formatDistance,
  getRouteDestinationPoint,
  GEOFENCE_UPDATED_EVENT,
  pointIsForOtherDermaga,
  getLastGeofenceDiagnosis,
  type GeofencePoint,
} from './geofence'

const h = vi.hoisted(() => ({
  response: { ok: true, data: [] as unknown[] } as { ok: boolean; data?: unknown; error?: { code?: string; message?: string } },
  position: null as null | { lat: number; lon: number; accuracy?: number | null },
  paths: [] as string[],
  /** Jumlah pemanggilan NATIVE ke GPS — ukuran performa (dedup + cache). */
  gpsCalls: 0,
  /** Dermaga aktif yang dipilih petugas (permintaan ke backend). */
  dermaga: null as null | { id: string },
  /** Petugas tersimpan — daftar dermaga akses menentukan request mana yang ditarik. */
  officer: null as null | { id?: string; dermagaAccess?: Array<{ id: string }> },
  /** Rute penugasan petugas dari sesi (untuk scoping lokal). */
  routes: [] as { code: string; dermagaId?: string }[],
  /** Respons khusus per-path (mis. backend lama: filter dermaga kosong, master berisi). */
  byPath: {} as Record<string, { ok: boolean; data?: unknown; error?: { code?: string; message?: string } }>,
}))

vi.mock('./api', () => ({
  api: {
    // api.isAuthenticated diakses syncGeofencesFromBackend (guard 401)
    isAuthenticated: true,
    async get(path: string) {
      h.paths.push(path)
      return h.byPath[path] ?? h.response
    },
  },
}))

vi.mock('./auth', () => ({
  getStoredDermaga: () => h.dermaga,
  getStoredRoutes: () => h.routes,
  getStoredOfficer: () => h.officer,
  renewSessionIfNeeded: async () => true,
}))

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    async getCurrentPosition() {
      h.gpsCalls += 1
      if (!h.position) throw new Error('GPS tidak tersedia')
      return { coords: { latitude: h.position.lat, longitude: h.position.lon, accuracy: h.position.accuracy ?? 8 } }
    },
  },
}))

/** Bentuk baris yang benar-benar dikirim backend (lihat routes/geofences.js). */
function backendRow(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'geo-1',
    locationName: 'Badau Dermaga 1',
    latitude: -6.1891005,
    longitude: 106.8371641,
    radiusMeters: 100,
    allowedRouteCodes: ['SJRE-SBDZ'],
    allowedDirections: [],
    description: '',
    ...over,
  }
}

/** Titik siap pakai (bentuk hasil pemetaan, lengkap dengan flag enabled). */
const POINT: GeofencePoint = {
  id: 'geo-1',
  name: 'Badau Dermaga 1',
  latitude: -6.1891005,
  longitude: 106.8371641,
  radiusMeters: 100,
  allowedRoutes: ['SJRE-SBDZ'],
  enabled: true,
  strictEnforceOutsideArea: true,
}

const SYNC_KEY = 'trip.geofence.lastSync'
const STORAGE_KEY = 'trip.geofence.points'

beforeEach(() => {
  localStorage.clear()
  h.paths.length = 0
  h.position = null
  h.gpsCalls = 0
  h.dermaga = null
  h.officer = null
  h.routes = []
  h.response = { ok: true, data: [] }
  h.byPath = {}
  resetGpsFixCache()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('pemetaan kontrak backend → titik geofence lokal', () => {
  it('memetakan locationName/allowedRouteCodes dan memberi radius default 100m', async () => {
    h.response = { ok: true, data: [backendRow({ radiusMeters: undefined, latitude: '-6.1891005', longitude: '106.8371641' })] }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.ok).toBe(true)
    expect(result.reason).toBe('ok')
    expect(result.count).toBe(1)
    const [p] = getStoredGeofencePoints()
    expect(p.name).toBe('Badau Dermaga 1')
    expect(p.latitude).toBeCloseTo(-6.1891005, 6)
    expect(p.longitude).toBeCloseTo(106.8371641, 6)
    expect(p.radiusMeters).toBe(100) // radius tidak dikirim → default 100m
    expect(p.allowedRoutes).toEqual(['SJRE-SBDZ'])
    expect(p.enabled).toBe(true)
    expect(h.paths[0]).toBe('/geofences')
  })

  it('membuang baris dengan koordinat tidak valid (placeholder/NaN)', async () => {
    h.response = {
      ok: true,
      data: [backendRow(), backendRow({ id: 'geo-2', latitude: 'Otomatis dari Link Maps' })],
    }
    const result = await forceSyncGeofencesFromBackend()
    expect(result.count).toBe(1)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-1'])
  })
})

describe('kebijakan sinkronisasi', () => {
  it('payload cache lama tanpa `enabled` dinormalisasi (tidak dianggap nonaktif)', () => {
    // Bentuk baris backend mentah yang mungkin tersimpan dari versi lama.
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{
      id: 'geo-1', locationName: 'Badau', latitude: -6.1891005, longitude: 106.8371641,
    }]))
    const [p] = getStoredGeofencePoints()
    expect(p.enabled).toBe(true)
    expect(p.radiusMeters).toBe(100)
    expect(p.allowedRoutes).toEqual([])
    expect(p.name).toBe('Titik Geofence') // field `name` tidak ada → fallback aman
  })

  it('cooldown hanya berlaku untuk siklus otomatis; force selalu menarik ulang', async () => {
    h.response = { ok: true, data: [backendRow()] }
    await forceSyncGeofencesFromBackend()
    expect(h.paths.length).toBe(1)

    // Otomatis: masih dalam 15 menit → tidak menyentuh jaringan
    const auto = await syncGeofencesFromBackend()
    expect(auto.reason).toBe('cached')
    expect(h.paths.length).toBe(1)

    // Force (setelah login / tombol manual): selalu menarik
    await forceSyncGeofencesFromBackend()
    expect(h.paths.length).toBe(2)
  })

  it('tarikan paksa + server benar-benar kosong → cache dikosongkan (titik admin yang dihapus tidak nyangkut)', async () => {
    saveGeofencePoints([{ id: 'lama', name: 'Titik Lama', latitude: -6.1, longitude: 106.8, radiusMeters: 100, allowedRoutes: ['A-B'], enabled: true }])
    h.response = { ok: true, data: [] }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.ok).toBe(true)
    expect(result.reason).toBe('empty')
    expect(result.count).toBe(0)
    expect(getStoredGeofencePoints()).toEqual([])
  })

  it('respons kosong karena filter dermaga TIDAK menghapus cache bila master masih berisi', async () => {
    saveGeofencePoints([{ id: 'lama', name: 'Titik Lama', latitude: -6.1, longitude: 106.8, radiusMeters: 100, allowedRoutes: ['A-B'], enabled: true }])
    h.dermaga = { id: '33333333-3333-4333-8333-333333333333' }
    h.byPath = {
      '/geofences?dermagaId=33333333-3333-4333-8333-333333333333': { ok: true, data: [] },
      '/geofences': { ok: true, data: [backendRow({ id: 'geo-lain', dermagaId: 'dm-lain' })] },
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.ok).toBe(true)
    expect(result.reason).toBe('empty')
    expect(result.count).toBe(1)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['lama'])
  })
})

describe('purge-first, scoping penugasan & jalur sesi habis', () => {
  it('purgeGeofenceCache menghapus titik + penanda sync', () => {
    saveGeofencePoints([POINT])
    localStorage.setItem(SYNC_KEY, String(Date.now()))

    purgeGeofenceCache()

    expect(getStoredGeofencePoints()).toEqual([])
    expect(localStorage.getItem(SYNC_KEY)).toBeNull()
  })

  it('titik hasil testing (id lain) tidak lagi nyangkut setelah tarik data baru', async () => {
    saveGeofencePoints([
      { id: 'seed:badau-d1', name: 'Badau Dermaga 1', latitude: -1.3, longitude: 110.5, radiusMeters: 200, allowedRoutes: ['SJRE-SBDZ'], enabled: true },
      { id: 'seed:entikong-d1', name: 'Entikong Dermaga 1', latitude: 0.8, longitude: 110.1, radiusMeters: 200, allowedRoutes: ['A4A4-B8B8'], enabled: true },
    ])
    h.response = { ok: true, data: [backendRow()] }

    await forceSyncGeofencesFromBackend()

    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-1'])
  })

  it('semua titik AKTIF dermaga disimpan; penyaringan rute dilakukan saat dibaca', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    h.response = {
      ok: true,
      data: [
        backendRow(),
        backendRow({ id: 'geo-wilayah-lain', locationName: 'Entikong Dermaga 1', allowedRouteCodes: ['ENT-SRN'] }),
        backendRow({ id: 'geo-nonaktif', locationName: 'Titik Nonaktif', enabled: false }),
      ],
    }

    const result = await forceSyncGeofencesFromBackend()

    // Data penugasan admin disimpan utuh (kecuali titik nonaktif). Dulu cache
    // ditimpa dengan irisan rute saja sehingga titik untuk dermaga/rute lain
    // hilang dari perangkat — geofence lalu "mati" saat petugas berganti
    // dermaga, walau server sudah mengirim datanya.
    expect(result.count).toBe(2)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-1', 'geo-wilayah-lain'])
    // Saat dibaca, titik yang rutenya cocok didahulukan tetapi titik lain
    // TIDAK dibuang: petugas bisa saja sedang berdiri di titik itu.
    expect(scopedGeofencePoints(getStoredGeofencePoints()).map(p => p.id)).toEqual(['geo-1', 'geo-wilayah-lain'])
  })

  it('titik TANPA kode rute (berlaku umum) tetap tersimpan walau petugas punya penugasan', async () => {
    // Dashboard admin tidak selalu mengisi kode rute; dulu titik begini ikut
    // ter-filter → perangkat berakhir kosong ("Belum ada titik geofence tersimpan")
    // dan petugas tidak bisa input trip sama sekali.
    h.routes = [{ code: 'SJRE-SBDZ' }]
    h.response = {
      ok: true,
      data: [
        backendRow({ id: 'geo-umum', locationName: 'Pos Umum', allowedRouteCodes: [] }),
        backendRow({ id: 'geo-wilayah-lain', locationName: 'Entikong Dermaga 1', allowedRouteCodes: ['ENT-SRN'] }),
      ],
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.count).toBe(2)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-umum', 'geo-wilayah-lain'])
    // Titik umum didahulukan; titik rute lain tetap tersedia untuk deteksi
    // lokasi (tidak dibuang).
    expect(scopedGeofencePoints(getStoredGeofencePoints()).map(p => p.id)).toEqual(['geo-umum', 'geo-wilayah-lain'])
  })

  it('server mengirim 2 titik NONAKTIF → diagnosis jujur (2 diterima, 0 aktif) & cache dikosongkan', async () => {
    // Kasus lapangan: admin menyimpan titik tetapi flag enabled = 0. Dulu
    // diagnosis dibangun setelah filter `enabled`, jadi layar menampilkan
    // "0 titik diterima" dan penyebabnya tidak pernah terlihat.
    saveGeofencePoints([POINT])
    h.routes = [{ code: 'SJRE-SBDZ' }]
    h.response = {
      ok: true,
      data: [
        backendRow({ id: 'geo-off-1', locationName: 'Titik Nonaktif 1', enabled: false }),
        backendRow({ id: 'geo-off-2', locationName: 'Titik Nonaktif 2', enabled: false }),
      ],
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.count).toBe(0)
    expect(result.reason).toBe('empty')
    expect(getLastGeofenceDiagnosis()).toMatchObject({ received: 2, active: 0, scoped: 0 })
    expect(getStoredGeofencePoints()).toEqual([])
  })

  it('server mengirim 2 titik aktif → diagnosis received=2, active=2, scoped=2', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    h.response = {
      ok: true,
      data: [
        backendRow({ id: 'geo-on-1', locationName: 'Titik Aktif 1' }),
        backendRow({ id: 'geo-on-2', locationName: 'Titik Aktif 2' }),
      ],
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.count).toBe(2)
    expect(getLastGeofenceDiagnosis()).toMatchObject({ received: 2, active: 2, scoped: 2 })
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-on-1', 'geo-on-2'])
  })

  it('scopedGeofencePoints tetap longgar sebelum rute penugasan tersimpan', () => {
    const points: GeofencePoint[] = [POINT, { ...POINT, id: 'geo-2', enabled: false }]
    expect(scopedGeofencePoints(points).map(p => p.id)).toEqual(['geo-1'])
  })

  it('dermaga aktif dipakai sebagai filter permintaan ke backend', async () => {
    h.dermaga = { id: '33333333-3333-4333-8333-333333333333' }
    h.response = { ok: true, data: [backendRow()] }

    await forceSyncGeofencesFromBackend()

    expect(h.paths[0]).toBe('/geofences?dermagaId=33333333-3333-4333-8333-333333333333')
  })

  it('titik geofence di-sidebar: satu-dermaga device hanya dapat titik dermaga + umum (bukan semua device)', async () => {
    // Hanya titik yang dermagaId-nya cocok atau NULL yang masuk device ini. Titik
    // milik dermaga lain TIDAK boleh masuk — itu krusial supaya sinkronisasi benar-
    // benar berbeda per device (bukan semua device dapat semua titik).
    h.dermaga = { id: '33333333-3333-4333-8333-333333333333' }
    h.byPath = {
      '/geofences?dermagaId=33333333-3333-4333-8333-333333333333': { ok: true, data: [
        backendRow({ id: 'geo-d1', allowedRouteCodes: ['SJRE-SBDZ'] }),
        backendRow({ id: 'geo-umum', dermagaId: '', allowedRouteCodes: ['SJRE-SBDZ'] }),
        backendRow({ id: 'geo-d2', dermagaId: '44444444-4444-4444-8444-444444444444', allowedRouteCodes: ['ENT-SRN'] }),
      ] },
    }

    const result = await forceSyncGeofencesFromBackend()

    // Hanya satu permintaan: tidak ada fallback master (frontend tidak memaksa
    // /geofences kedua kalinya; filter terjadi di sisi klien).
    expect(h.paths).toEqual(['/geofences?dermagaId=33333333-3333-4333-8333-333333333333'])
    expect(result.ok).toBe(true)
    expect(result.count).toBe(2)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual([
      'geo-d1',
      'geo-umum',
      // geo-d2 TIDAK ikut — milik dermaga lain.
    ])
    expect(getStoredGeofencePoints().filter(p => p.id === 'geo-d2')).toEqual([])
  })

  it("cache rute lama dengan key 'default' tidak mengosongkan titik geofence", () => {
    // Backend lama menyimpan rute tanpa dermaga_id sehingga key-nya 'default'.
    // Nilai itu bukan dermaga dan tidak boleh dipakai untuk membuang titik
    // ber-UUID — dulu semua titik hilang dan petugas melihat "area belum ada".
    const dermaga1 = '11111111-1111-4111-8111-111111111111'
    h.routes = [{ code: 'SJRE-SBDZ', dermagaId: 'default' }]
    const points: GeofencePoint[] = [{ ...POINT, id: 'geo-d1', dermagaId: dermaga1 }]

    expect(scopedGeofencePoints(points).map(point => point.id)).toEqual(['geo-d1'])
  })

  it('route code SJRE-SBDZ pada D1 tidak menampilkan titik geofence milik D2', () => {
    const dermaga1 = '11111111-1111-4111-8111-111111111111'
    const dermaga2 = '22222222-2222-4222-8222-222222222222'
    h.routes = [{ code: 'SJRE-SBDZ', dermagaId: dermaga1 }]
    const points: GeofencePoint[] = [
      { ...POINT, id: 'geo-d1', dermagaId: dermaga1 },
      { ...POINT, id: 'geo-d2', name: 'Badau Dermaga 2', dermagaId: dermaga2 },
      { ...POINT, id: 'geo-shared', dermagaId: undefined },
    ]

    expect(scopedGeofencePoints(points).map(point => point.id)).toEqual(['geo-d1', 'geo-shared'])
  })

  it('filter dermaga kosong & master juga kosong → tetap kosong (admin memang belum menyimpan titik)', async () => {
    h.dermaga = { id: '33333333-3333-4333-8333-333333333333' }
    h.byPath = {
      '/geofences?dermagaId=33333333-3333-4333-8333-333333333333': { ok: true, data: [] },
      '/geofences': { ok: true, data: [] },
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.reason).toBe('empty')
    expect(getStoredGeofencePoints()).toEqual([])
  })

  it('server/jaringan gagal → konfigurasi lama TIDAK dibuang', async () => {
    saveGeofencePoints([POINT])
    h.response = { ok: false, error: { code: 'NETWORK', message: 'Server tidak merespon' } }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('network')
    expect(result.count).toBe(1)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-1'])
  })

  it('401 dilaporkan sebagai unauthorized TANPA menendang ke login', async () => {
    saveGeofencePoints([POINT])
    h.response = { ok: false, error: { code: '401', message: 'Unauthorized' } }

    const result = await forceSyncGeofencesFromBackend()

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('unauthorized')
    // cache dipertahankan, cooldown tidak dikunci
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-1'])
    expect(localStorage.getItem(SYNC_KEY)).toBeNull() // tidak mengunci cooldown
  })

  it('memancarkan GEOFENCE_UPDATED_EVENT saat konfigurasi berubah', async () => {
    const seen: number[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent<{ count: number }>).detail.count)
    window.addEventListener(GEOFENCE_UPDATED_EVENT, listener)

    h.response = { ok: true, data: [backendRow()] }
    await forceSyncGeofencesFromBackend()
    // Sync ulang dengan data identik → tidak ada event baru
    await forceSyncGeofencesFromBackend()

    window.removeEventListener(GEOFENCE_UPDATED_EVENT, listener)
    expect(seen).toEqual([1])
  })
})

describe('performa pemindaian lokasi (cache & dedup fix GPS)', () => {
  it('permintaan bersamaan berbagi SATU sesi GPS', async () => {
    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }
    // Meniru pemicu layar: mount + focus + online + interval berbarengan.
    const results = await Promise.all([
      getCurrentPosition(),
      getCurrentPosition(),
      getCurrentPosition(),
      getCurrentPosition(),
      getCurrentPosition(),
    ])
    expect(h.gpsCalls).toBe(1)
    expect(results.every(r => r?.lat === -6.1891005)).toBe(true)
  })

  it('panggilan berikutnya dalam jendela freshness memakai cache — TANPA sesi GPS baru', async () => {
    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }
    await getCurrentPosition()
    await getCurrentPosition()
    await getCurrentPosition()
    expect(h.gpsCalls).toBe(1)
  })

  it('lewat jendela freshness (30 dtk) → GPS diminta ulang (interval 15 dtk tetap mendeteksi gerak)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }
      await getCurrentPosition()
      vi.setSystemTime(Date.now() + 31_000)
      await getCurrentPosition()
      expect(h.gpsCalls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('kegagalan GPS TIDAK di-cache — retry petugas langsung menembak perangkat', async () => {
    h.position = null
    expect(await getCurrentPosition()).toBeNull()
    expect(h.gpsCalls).toBe(1)

    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }
    const retry = await getCurrentPosition()
    expect(h.gpsCalls).toBe(2)
    expect(retry?.lat).toBe(-6.1891005)
  })

  it('snapshot geofence memakai cache yang sama (tanpa pemeriksaan GPS ekstra)', async () => {
    saveGeofencePoints([POINT])
    h.position = { lat: POINT.latitude, lon: POINT.longitude, accuracy: 8 }

    await getCurrentPosition()
    const snap = await getActiveGeofenceSnapshot()
    const route = await validateRouteForCurrentLocation('SJRE-SBDZ')

    expect(snap.valid).toBe(true)
    expect(route.valid).toBe(true)
    expect(h.gpsCalls).toBe(1) // 3 pemeriksaan → 1 sesi GPS
  })
})

describe('validasi lokasi terhadap konfigurasi', () => {
  it('konfigurasi kosong → diblokir dengan penanda configMissing', async () => {
    localStorage.removeItem(STORAGE_KEY)

    const snap = await getActiveGeofenceSnapshot()
    expect(snap.valid).toBe(false)
    expect(snap.blocked).toBe(true)
    expect(snap.configMissing).toBe(true)

    const route = await validateRouteForCurrentLocation('SJRE-SBDZ')
    expect(route.blocked).toBe(true)
    expect(route.configMissing).toBe(true)
  })

  it('di dalam radius → valid & titik aktif terbaca; di luar → blokir biasa', async () => {
    saveGeofencePoints([POINT])

    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }
    const inside = await getActiveGeofenceSnapshot()
    expect(inside.valid).toBe(true)
    expect(inside.activePoint?.id).toBe('geo-1')
    expect(inside.configMissing).toBeUndefined()
    expect(await validateRouteForCurrentLocation('SJRE-SBDZ')).toMatchObject({ valid: true })

    // Petugas berpindah jauh → lewati jendela freshness (cache 12 dtk) dan
    // minta fix baru, persis seperti yang dilakukan interval layar tiap 15 dtk.
    h.position = { lat: -6.25, lon: 106.9, accuracy: 8 } // ±7 km dari titik
    resetGpsFixCache()
    const outside = await getActiveGeofenceSnapshot()
    expect(outside.blocked).toBe(true)
    expect(outside.configMissing).toBeUndefined()
  })

  it('rute yang tidak diizinkan di titik aktif → diblokir dengan daftar rute sah', async () => {
    saveGeofencePoints([POINT])
    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }

    const res = await validateRouteForCurrentLocation('LAIN-XYZ')
    expect(res.valid).toBe(false)
    expect(res.blocked).toBe(true)
    expect(res.reason).toContain('SJRE-SBDZ')
  })

  it('rute round-trip arah terbalik → valid (reverse per-segmen, bukan per-karakter)', async () => {
    saveGeofencePoints([{ ...POINT, allowedRoutes: ['SBDZ-SJRE'] }])
    h.position = { lat: -6.1891005, lon: 106.8371641, accuracy: 8 }

    expect(await validateRouteForCurrentLocation('SJRE-SBDZ')).toMatchObject({ valid: true })
    expect(await validateRouteForCurrentLocation('LAIN-XYZ')).toMatchObject({ valid: false })
  })

  it('GPS mati → diblokir (tidak ada fallback koordinat hardcoded)', async () => {
    saveGeofencePoints([POINT])
    h.position = null
    const res = await getActiveGeofenceSnapshot()
    expect(res.blocked).toBe(true)
    expect(res.reason).toMatch(/GPS/i)
  })

  it('petugas di titik SBDZ tetap valid walau cache rute hanya memuat arah SJRE-SBDZ', async () => {
    // Regresi keluhan: "lagi di titik SBDZ tapi rute SBDZ tidak bisa dipakai".
    // Titik SBDZ tidak boleh dibuang hanya karena kode rutenya belum ada di
    // daftar penugasan perangkat.
    const sjre: GeofencePoint = {
      ...POINT,
      id: 'geo-sjre',
      name: 'TITIK SJRE',
      latitude: -6.2,
      longitude: 106.8,
      allowedRoutes: ['SJRE-SBDZ'],
    }
    const sbdz: GeofencePoint = {
      ...POINT,
      id: 'geo-sbdz',
      name: 'TITIK SBDZ',
      latitude: -6.18,
      longitude: 106.83,
      allowedRoutes: ['SBDZ-SJRE'],
    }
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([sjre, sbdz])
    h.position = { lat: sbdz.latitude, lon: sbdz.longitude, accuracy: 8 }

    const snap = await getActiveGeofenceSnapshot(undefined, null, 'start')
    expect(snap.valid).toBe(true)
    expect(snap.activePoint?.id).toBe('geo-sbdz')
    expect(snap.allowedRoutes).toContain('SBDZ-SJRE')

    expect(await validateRouteForCurrentLocation('SBDZ-SJRE')).toMatchObject({ valid: true })
  })

  it('satu area dengan dua titik: semua rute yang diizinkan digabung', async () => {
    const a: GeofencePoint = {
      ...POINT,
      id: 'geo-a',
      name: 'SBDZ A',
      latitude: -6.18,
      longitude: 106.83,
      allowedRoutes: ['SBDZ-SJRE'],
    }
    const b: GeofencePoint = {
      ...POINT,
      id: 'geo-b',
      name: 'SBDZ B',
      latitude: -6.1801,
      longitude: 106.8301,
      allowedRoutes: ['SBDZ-TJPN'],
    }
    h.routes = [{ code: 'SBDZ-SJRE' }, { code: 'SBDZ-TJPN' }]
    saveGeofencePoints([a, b])
    h.position = { lat: a.latitude, lon: a.longitude, accuracy: 8 }

    const snap = await getActiveGeofenceSnapshot(undefined, null, 'start')
    expect(snap.valid).toBe(true)
    // Titik 'both' (data lama) juga mengizinkan arah pulang, jadi keempat
    // arah pasangan rute tersedia.
    expect(new Set(snap.allowedRoutes)).toEqual(
      new Set(['SBDZ-SJRE', 'SBDZ-TJPN', 'SJRE-SBDZ', 'TJPN-SBDZ']),
    )
    expect(snap.unrestrictedRoutes).toBe(false)
  })

  it('titik umum (tanpa daftar rute) mengizinkan semua rute', async () => {
    saveGeofencePoints([{ ...POINT, id: 'geo-umum', allowedRoutes: [] }])
    h.position = { lat: POINT.latitude, lon: POINT.longitude, accuracy: 8 }

    const snap = await getActiveGeofenceSnapshot(undefined, null, 'start')
    expect(snap.valid).toBe(true)
    expect(snap.unrestrictedRoutes).toBe(true)
    expect(await validateRouteForCurrentLocation('RUTE-APA-SAJAH')).toMatchObject({ valid: true })
  })
})

describe('stabilitas daftar titik (regresi keluhan lapangan)', () => {
  it('penyaringan rute TIDAK boleh mengosongkan perangkat', () => {
    // Petugas punya penugasan, tapi TIDAK ADA satu pun titik yang kode rutenya
    // cocok (mis. admin menulis arah terbalik). Dulu → daftar kosong → "Belum ada
    // titik geofence tersimpan" + input trip terkunci.
    h.routes = [{ code: 'SJRE-SBDZ' }]
    const points: GeofencePoint[] = [
      { ...POINT, id: 'geo-1', allowedRoutes: ['SBDZ-SJRE'] },
      { ...POINT, id: 'geo-2', allowedRoutes: ['LAIN-XYZ'] },
    ]
    expect(scopedGeofencePoints(points).map(p => p.id)).toEqual(['geo-1', 'geo-2'])
  })

  it('titik yang rutenya cocok didahulukan, titik lain tetap ada untuk deteksi lokasi', () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    const points: GeofencePoint[] = [POINT, { ...POINT, id: 'geo-2', allowedRoutes: ['SBDZ-SJRE'] }]
    expect(scopedGeofencePoints(points).map(p => p.id)).toEqual(['geo-1', 'geo-2'])
  })

  it('petugas 2 dermaga menarik titik KEDUA dermaganya sekaligus (bukan cuma yang dipilih)', async () => {
    const D1 = '11111111-1111-4111-8111-111111111111'
    const D2 = '22222222-2222-4222-8222-222222222222'
    h.officer = { id: 'o-1', dermagaAccess: [{ id: D1 }, { id: D2 }] }
    h.dermaga = { id: D1 }
    h.byPath = {
      [`/geofences?dermagaId=${D1}`]: { ok: true, data: [backendRow({ id: 'geo-d1', dermagaId: D1 })] },
      [`/geofences?dermagaId=${D2}`]: { ok: true, data: [backendRow({ id: 'geo-d2', dermagaId: D2 })] },
    }

    const result = await forceSyncGeofencesFromBackend()

    expect(h.paths.sort()).toEqual([`/geofences?dermagaId=${D1}`, `/geofences?dermagaId=${D2}`].sort())
    expect(result.count).toBe(2)
    expect(getStoredGeofencePoints().map(p => p.id).sort()).toEqual(['geo-d1', 'geo-d2'])
  })

  it('titik umum yang muncul di dua respons dermaga tidak terduplikasi', async () => {
    const D1 = '11111111-1111-4111-8111-111111111111'
    const D2 = '22222222-2222-4222-8222-222222222222'
    h.officer = { id: 'o-1', dermagaAccess: [{ id: D1 }, { id: D2 }] }
    h.byPath = {
      [`/geofences?dermagaId=${D1}`]: { ok: true, data: [backendRow({ id: 'geo-umum', dermagaId: null })] },
      [`/geofences?dermagaId=${D2}`]: { ok: true, data: [backendRow({ id: 'geo-umum', dermagaId: null })] },
    }

    const result = await forceSyncGeofencesFromBackend()
    expect(result.count).toBe(1)
  })

  it('titik dermaga LAIN (UUID asli) disaring walau backend mengirimnya', async () => {
    const D1 = '11111111-1111-4111-8111-111111111111'
    const D_OTHER = '33333333-3333-4333-8333-333333333333'
    h.officer = { id: 'o-1', dermagaAccess: [{ id: D1 }] }
    h.byPath = {
      [`/geofences?dermagaId=${D1}`]: { ok: true, data: [
        backendRow({ id: 'geo-d1', dermagaId: D1 }),
        backendRow({ id: 'geo-asing', dermagaId: D_OTHER }),
      ] },
    }

    const result = await forceSyncGeofencesFromBackend()
    expect(result.count).toBe(1)
    expect(getStoredGeofencePoints().map(p => p.id)).toEqual(['geo-d1'])
  })

  it('pointIsForOtherDermaga hanya menyalakan bila dua-duanya UUID asli & berbeda', () => {
    const D1 = '11111111-1111-4111-8111-111111111111'
    const D2 = '22222222-2222-4222-8222-222222222222'
    expect(pointIsForOtherDermaga({ dermagaId: D2 }, D1)).toBe(true)
    expect(pointIsForOtherDermaga({ dermagaId: D1 }, D1)).toBe(false)
    // titik umum & id warisan tidak boleh dianggap "dermaga lain"
    expect(pointIsForOtherDermaga({ dermagaId: null }, D1)).toBe(false)
    expect(pointIsForOtherDermaga({ dermagaId: 'BADAU-D2' }, D1)).toBe(false)
    expect(pointIsForOtherDermaga({ dermagaId: 'BADAU-D2' }, 'BADAU-D1')).toBe(false)
  })
})

describe('radius tumpang tindih antar-dermaga (kasus Dewi: pilih D1 di lokasi D1)', () => {
  const D1_UUID = '11111111-1111-4111-8111-111111111111'
  const D2_UUID = '22222222-2222-4222-8222-222222222222'
  const LAT = -0.8506
  const LON = 108.8338
  // Titik D2 tersimpan DULUAN + radius raksasa menutupi D1 (input admin) —
  // dulu pemenang-tunggal selalu D2 → mismatch + tombol mati walau posisi di D1.
  const D2_FIRST: GeofencePoint[] = [
    { id: 'geo-d2', name: 'Badau Dermaga 2', dermagaId: D2_UUID, latitude: LAT, longitude: LON, radiusMeters: 5000, allowedRoutes: ['SBDZ-SJRE'], enabled: true },
    { id: 'geo-d1', name: 'Badau Dermaga 1', dermagaId: D1_UUID, latitude: LAT, longitude: LON, radiusMeters: 100, allowedRoutes: ['SJRE-SBDZ'], enabled: true },
  ]

  it('snapshot scoped D1 memilih titik D1 (bukan urutan storage)', async () => {
    saveGeofencePoints(D2_FIRST)
    h.position = { lat: LAT, lon: LON, accuracy: 8 }

    const scoped = await getActiveGeofenceSnapshot(undefined, D1_UUID)
    expect(scoped.valid).toBe(true)
    expect(scoped.activePoint?.id).toBe('geo-d1')

    // tanpa scope: perilaku lama dipertahankan (pemenang = urutan storage)
    resetGpsFixCache()
    const unscoped = await getActiveGeofenceSnapshot()
    expect(unscoped.activePoint?.id).toBe('geo-d2')
  })

  it('dermagaId warisan (BUKAN UUID) dianggap titik umum', async () => {
    saveGeofencePoints([
      { id: 'geo-d1', name: 'Badau Dermaga 1', dermagaId: 'BADAU-D1', latitude: LAT, longitude: LON, radiusMeters: 100, allowedRoutes: ['SJRE-SBDZ'], enabled: true },
    ])
    h.position = { lat: LAT, lon: LON, accuracy: 8 }

    const scoped = await getActiveGeofenceSnapshot(undefined, D1_UUID)
    expect(scoped.valid).toBe(true)
    expect(scoped.activePoint?.id).toBe('geo-d1')
  })

  it('validasi rute scoped D1 meloloskan rute D1 walau titik D2 duluan', async () => {
    saveGeofencePoints(D2_FIRST)
    h.position = { lat: LAT, lon: LON, accuracy: 8 }

    const ok = await validateRouteForCurrentLocation('SJRE-SBDZ', undefined, D1_UUID)
    expect(ok).toMatchObject({ valid: true })

    const wrong = await validateRouteForCurrentLocation('AAAA-BBBB', undefined, D1_UUID)
    expect(wrong.valid).toBe(false)
  })
})

describe('validasi end trip terhadap titik tujuan', () => {
  const START: GeofencePoint = {
    id: 'geo-start',
    name: 'SJRE Titik Awal',
    latitude: -0.85,
    longitude: 108.83,
    radiusMeters: 100,
    allowedRoutes: ['SJRE-SBDZ'],
    pointType: 'start',
    enabled: true,
  }
  const END: GeofencePoint = {
    id: 'geo-end',
    name: 'SBDZ Titik Tujuan',
    latitude: -0.9,
    longitude: 108.9,
    radiusMeters: 100,
    allowedRoutes: ['SJRE-SBDZ'],
    pointType: 'end',
    enabled: true,
  }

  it('submit valid di titik awal maupun titik tujuan', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([START, END])

    const atStart = await validateTripEndForCurrentLocation('SJRE-SBDZ', {
      latitude: START.latitude,
      longitude: START.longitude,
    })
    expect(atStart.valid).toBe(true)
    expect(atStart.activePoint?.id).toBe('geo-start')

    const atEnd = await validateTripEndForCurrentLocation('SJRE-SBDZ', {
      latitude: END.latitude,
      longitude: END.longitude,
    })
    expect(atEnd.valid).toBe(true)
    expect(atEnd.activePoint?.id).toBe('geo-end')
  })

  it('peran titik tertukar (data lama) tetap mengenali titik awal dari nama', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    // Kasus data live: titik SJRE berperan end, SBDZ berperan start.
    saveGeofencePoints([
      { ...START, id: 'geo-sjre', name: 'TITIK SJRE', pointType: 'end' },
      { ...END, id: 'geo-sbdz', name: 'TITIK SBDZ', pointType: 'start' },
    ])

    const res = await validateRouteForCurrentLocation('SJRE-SBDZ', {
      latitude: START.latitude,
      longitude: START.longitude,
    })
    expect(res.valid).toBe(true)
    expect(res.activePoint?.id).toBe('geo-sjre')
  })

  it('input kendaraan tidak memakai titik tujuan untuk rute yang sama', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }, { code: 'SBDZ-SJRE' }]
    saveGeofencePoints([END])

    const res = await validateRouteForCurrentLocation('SJRE-SBDZ', {
      latitude: END.latitude,
      longitude: END.longitude,
    })
    expect(res.blocked).toBe(true)
  })

  it('titik tujuan boleh memulai rute PULANG (arah kebalikannya)', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }, { code: 'SBDZ-SJRE' }]
    saveGeofencePoints([END])

    const res = await validateRouteForCurrentLocation('SBDZ-SJRE', {
      latitude: END.latitude,
      longitude: END.longitude,
    })
    expect(res.valid).toBe(true)
    expect(res.activePoint?.id).toBe('geo-end')
  })

  it('titik lama tanpa peran (both) tetap bisa dipakai submit', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([{ ...POINT, id: 'geo-legacy' }])

    const res = await validateTripEndForCurrentLocation('SJRE-SBDZ', {
      latitude: POINT.latitude,
      longitude: POINT.longitude,
    })
    expect(res.valid).toBe(true)
    expect(res.activePoint?.id).toBe('geo-legacy')
  })

  it('titik tujuan untuk rute lain tidak meloloskan submit', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([{ ...END, allowedRoutes: ['LAIN-XYZ'] }])

    const res = await validateTripEndForCurrentLocation('SJRE-SBDZ', {
      latitude: END.latitude,
      longitude: END.longitude,
    })
    expect(res.blocked).toBe(true)
  })

  it('hanya titik awal → tetap boleh kirim dari titik awal', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([START])

    const res = await validateTripEndForCurrentLocation('SJRE-SBDZ', {
      latitude: START.latitude,
      longitude: START.longitude,
    })
    expect(res.valid).toBe(true)
    expect(res.activePoint?.id).toBe('geo-start')
  })

  it('titik awal & tujuan pada koordinat sama tetap presisi per peran', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    const LAT = -0.85
    const LON = 108.83
    const sameSpotStart: GeofencePoint = {
      ...START,
      id: 'geo-same-start',
      latitude: LAT,
      longitude: LON,
      radiusMeters: 100,
    }
    const sameSpotEnd: GeofencePoint = {
      ...END,
      id: 'geo-same-end',
      latitude: LAT,
      longitude: LON,
      radiusMeters: 100,
    }
    saveGeofencePoints([sameSpotStart, sameSpotEnd])

    const pos = { latitude: LAT, longitude: LON }

    // Fase awal hanya memakai titik awal, meski titik tujuan ada di koordinat sama.
    const startSnap = await getActiveGeofenceSnapshot(pos, undefined, 'start')
    expect(startSnap.valid).toBe(true)
    expect(startSnap.activePoint?.id).toBe('geo-same-start')
    expect(await validateRouteForCurrentLocation('SJRE-SBDZ', pos)).toMatchObject({
      valid: true,
      activePoint: { id: 'geo-same-start' },
    })

    // Fase tujuan/submit hanya memakai titik tujuan, tetap di koordinat sama.
    const endSnap = await getActiveGeofenceSnapshot(pos, undefined, 'end')
    expect(endSnap.valid).toBe(true)
    expect(endSnap.activePoint?.id).toBe('geo-same-end')
    expect(await validateTripEndForCurrentLocation('SJRE-SBDZ', pos)).toMatchObject({
      valid: true,
    })
  })

  it('edit trip hanya boleh di titik awal, tidak di titik tujuan', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }]
    saveGeofencePoints([START, END])

    const atStart = await validateTripEditForCurrentLocation('SJRE-SBDZ', {
      latitude: START.latitude,
      longitude: START.longitude,
    })
    expect(atStart.valid).toBe(true)
    expect(atStart.activePoint?.id).toBe('geo-start')

    const atEnd = await validateTripEditForCurrentLocation('SJRE-SBDZ', {
      latitude: END.latitude,
      longitude: END.longitude,
    })
    expect(atEnd.valid).toBe(false)
    expect(atEnd.reason).toMatch(/titik awal/i)
  })

  it('dua titik awal rute berbeda pada koordinat sama tetap memilih rute yang diminta', async () => {
    h.routes = [{ code: 'SJRE-SBDZ' }, { code: 'AAAA-BBBB' }]
    const LAT = -0.85
    const LON = 108.83
    saveGeofencePoints([
      { ...START, id: 'geo-same-a', allowedRoutes: ['SJRE-SBDZ'], latitude: LAT, longitude: LON },
      { ...START, id: 'geo-same-b', allowedRoutes: ['AAAA-BBBB'], latitude: LAT, longitude: LON },
    ])

    const pos = { latitude: LAT, longitude: LON }
    expect(await validateRouteForCurrentLocation('SJRE-SBDZ', pos)).toMatchObject({
      valid: true,
      activePoint: { id: 'geo-same-a' },
    })
    expect(await validateRouteForCurrentLocation('AAAA-BBBB', pos)).toMatchObject({
      valid: true,
      activePoint: { id: 'geo-same-b' },
    })
  })
})

describe('jarak dinamis kartu rute (tujuan + format jarak)', () => {
  const DEST: GeofencePoint = {
    id: 'geo-end',
    name: 'TITIK SJRE',
    latitude: 0.001,
    longitude: 0,
    radiusMeters: 100,
    allowedRoutes: ['SBDZ-SJRE'],
    enabled: true,
  }
  const ORIGIN: GeofencePoint = {
    id: 'geo-start',
    name: 'TITIK SBDZ',
    latitude: 0,
    longitude: 0,
    radiusMeters: 100,
    allowedRoutes: ['SBDZ-SJRE'],
    enabled: true,
  }

  it('distanceMeters menghitung haversine dalam dua bentuk koordinat', () => {
    // 0.001° lintang ≈ 111.2m.
    expect(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 }))
      .toBeCloseTo(111.19, 0)
    expect(distanceMeters({ lat: 0, lng: 0 }, { lat: 0.001, lng: 0 }))
      .toBeCloseTo(111.19, 0)
    expect(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0 })).toBe(0)
  })

  it('formatDistance: <1000 dibulatkan ke meter, >=1000 satu desimal km', () => {
    expect(formatDistance(50.4)).toBe('50m')
    expect(formatDistance(0)).toBe('0m')
    expect(formatDistance(1200)).toBe('1.2km')
    expect(formatDistance(1000)).toBe('1km')
    expect(formatDistance(NaN)).toBe('')
    expect(formatDistance(-5)).toBe('')
  })

  it('titik tujuan = titik yang namanya memuat kode ujung rute', () => {
    h.routes = [{ code: 'SBDZ-SJRE' }]
    saveGeofencePoints([ORIGIN, DEST])
    expect(getRouteDestinationPoint('SBDZ-SJRE')?.id).toBe('geo-end')
    expect(getRouteDestinationPoint('SBDZ-SJRE')?.name).toBe('TITIK SJRE')
  })

  it('titik arah pulang tetap dikenali sebagai ujung rute', () => {
    // Titik SJRE yang hanya mengizinkan "SJRE-SBDZ" adalah ujung rute
    // "SBDZ-SJRE" juga (aturan arah terbalik yang sama dengan validasi).
    h.routes = [{ code: 'SBDZ-SJRE' }]
    saveGeofencePoints([{ ...DEST, allowedRoutes: ['SJRE-SBDZ'] }])
    expect(getRouteDestinationPoint('SBDZ-SJRE')?.id).toBe('geo-end')
  })

  it('null bila tak ada titik yang cocok (pemanggil pakai fallback/sembunyi)', () => {
    h.routes = [{ code: 'SBDZ-SJRE' }]
    saveGeofencePoints([])
    expect(getRouteDestinationPoint('SBDZ-SJRE')).toBeNull()

    saveGeofencePoints([ORIGIN])
    expect(getRouteDestinationPoint('XXXX-YYYY')).toBeNull()
  })
})
