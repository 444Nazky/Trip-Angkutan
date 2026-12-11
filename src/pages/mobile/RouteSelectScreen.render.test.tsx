import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import RouteSelectScreen from './RouteSelectScreen'

const mocks = vi.hoisted(() => ({
  patch: vi.fn(),
  startTrip: vi.fn(),
  routes: [
    { code: 'SJRE-TJPN', from: 'SJRE', to: 'TJPN', label: 'Rute lain' },
    { code: 'SBDZ-SJRE', from: 'SBDZ', to: 'SJRE', label: 'Rute utama' },
  ] as Array<{ code: string; from: string; to: string; label: string; distance?: string }>,
  destPoint: null as null | { id: string; name: string; latitude: number; longitude: number },
  state: {
    condition: 'muatan' as 'muatan' | 'kosong',
    routeCode: null as string | null,
    inside: true,
    lastFix: null as null | { lat: number; lng: number },
    gpsHangs: false,
    activePoints: [] as Array<{
      id: string
      name: string
      latitude: number
      longitude: number
      radiusMeters: number
      allowedRoutes: string[]
      enabled: boolean
    }>,
  },
}))

vi.mock('../store', () => ({
  useApp: () => ({
    draft: { condition: mocks.state.condition, routeCode: mocks.state.routeCode, vehicles: [] },
    startTrip: mocks.startTrip,
    patchDraft: (p: { routeCode?: string }) => {
      mocks.patch(p)
      if (p.routeCode !== undefined) mocks.state.routeCode = p.routeCode
    },
    officer: {
      id: 'o1',
      name: 'Petugas',
      region: 'Belitung',
      dermagaAccess: [{ id: 'd1', name: 'Dermaga Sungai Jawi' }],
    },
  }),
}))

vi.mock('../../services/auth', () => ({
  getStoredRoutes: () => mocks.routes,
  refreshStoredRoutes: async () => mocks.routes,
  hasDockScopedRoutes: () => true,
}))

vi.mock('../../services/geofence', () => ({
  normalizeRouteCode: (code: string) => code.toUpperCase().trim().replace(/→|->|>/g, '-'),
  GEOFENCE_UPDATED_EVENT: 'trip:geofence-updated',
  GPS_FIX_EVENT: 'trip:gps-fix',
  resetGpsFixCache: () => {},
  pointIsForOtherDermaga: () => false,
  distanceMeters: (
    a: { lat?: number; lng?: number; latitude?: number; longitude?: number },
    b: { lat?: number; lng?: number; latitude?: number; longitude?: number },
  ) => {
    // Haversine sederhana — cukup untuk memverifikasi teks dinamis kartu.
    const alat = a.lat ?? a.latitude ?? 0
    const alng = a.lng ?? a.longitude ?? 0
    const blat = b.lat ?? b.latitude ?? 0
    const blng = b.lng ?? b.longitude ?? 0
    const R = 6371000
    const dLat = ((blat - alat) * Math.PI) / 180
    const dLon = ((blng - alng) * Math.PI) / 180
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((alat * Math.PI) / 180) * Math.cos((blat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(h))
  },
  formatDistance: (m: number) => (m < 1000 ? `${Math.round(m)}m` : `${parseFloat((m / 1000).toFixed(1))}km`),
  getRouteDestinationPoint: () => mocks.destPoint,
  getCurrentPosition: () =>
    mocks.state.gpsHangs ? new Promise(() => {}) : Promise.resolve({ lat: 0, lng: 0 }),
  getLastKnownPosition: () => mocks.state.lastFix,
  getActiveGeofenceSnapshot: async () =>
    mocks.state.inside
      ? {
          valid: true,
          activePoint: {
            id: 'g1',
            name: 'Dermaga A',
            latitude: 0,
            longitude: 0,
            radiusMeters: 100,
            allowedRoutes: ['SBDZ-SJRE'],
            enabled: true,
          },
          activePoints: mocks.state.activePoints,
        }
      : { valid: false, activePoint: null, activePoints: [], blocked: true },
  forceSyncGeofencesFromBackend: async () => ({ ok: true, count: 1 }),
  validateRouteForCurrentLocation: async () => ({
    valid: true,
    activePoint: {
      id: 'g1',
      name: 'Dermaga A',
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
      allowedRoutes: ['SBDZ-SJRE'],
      enabled: true,
    },
  }),
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.patch.mockClear()
  mocks.startTrip.mockClear()
  mocks.state.condition = 'muatan'
  mocks.state.routeCode = null
  mocks.state.inside = true
  mocks.state.lastFix = null
  mocks.state.gpsHangs = false
  mocks.state.activePoints = []
  mocks.destPoint = null
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (go: (screen: string) => void = () => {}, dockId?: string) => {
  await act(async () => { root.render(<RouteSelectScreen go={go} selectedDockId={dockId} />) })
  await act(async () => {})
}

describe('layar pilih rute', () => {
  it('menaruh rute yang diizinkan geofence paling atas', async () => {
    await render()
    const text = container.textContent ?? ''
    expect(text).toContain('Sesuai lokasi Anda')
    // Judul kartu memakai satu nama titik tujuan, bukan "asal → tujuan".
    expect(text.indexOf('SJRE')).toBeGreaterThan(text.indexOf('Sesuai lokasi Anda'))
    expect(text).not.toContain('SBDZ → SJRE')
  })

  it('memilih otomatis rute yang tersedia tanpa diketuk', async () => {
    await render()
    expect(mocks.patch).toHaveBeenCalledWith({ routeCode: 'SBDZ-SJRE' })
  })

  it('tidak merender rute di luar geofence maupun tombol lipat', async () => {
    await render()
    expect(container.textContent).not.toContain('Rute lainnya')
    expect(container.textContent).not.toContain('Rute tersedia (terkunci sementara)')
    // Rute SJRE-TJPN tidak diizinkan geofence, jadi kartunya tidak ada.
    expect(container.textContent).not.toContain('TJPN')
  })

  it('menyebut satu titik sebagai area saat hanya satu radius aktif', async () => {
    mocks.state.activePoints = [{
      id: 'g1',
      name: 'TITIK SBDZ',
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
      allowedRoutes: ['SBDZ-SJRE'],
      enabled: true,
    }]
    await render()
    expect(container.textContent).toContain('Sedang bertugas di area TITIK SBDZ')
  })

  it('menyebut dua titik terdekat saat radiusnya tumpang tindih', async () => {
    mocks.state.activePoints = [
      {
        id: 'g1',
        name: 'TITIK SBDZ',
        latitude: 0,
        longitude: 0,
        radiusMeters: 100,
        allowedRoutes: ['SBDZ-SJRE'],
        enabled: true,
      },
      {
        id: 'g2',
        name: 'TITIK SJRE',
        latitude: 0.00001,
        longitude: 0,
        radiusMeters: 100,
        allowedRoutes: ['SJRE-SBDZ'],
        enabled: true,
      },
    ]
    await render()
    expect(container.textContent).toContain('Sedang bertugas di TITIK SBDZ dan TITIK SJRE')
  })

  it('menilai lokasi seketika dari fix GPS terakhir, tanpa menunggu GPS baru', async () => {
    // GPS cold start bisa puluhan detik; fix terakhir harus langsung dipakai
    // supaya layar tidak tertahan di "Memeriksa lokasi GPS...".
    mocks.state.lastFix = { lat: 0, lng: 0 }
    mocks.state.gpsHangs = true
    await render()
    expect(container.textContent).toContain('Sesuai lokasi Anda')
  })

  it('memakai pesan pendek saat di luar area bertugas', async () => {
    mocks.state.inside = false
    await render()
    expect(container.textContent).toContain('Anda sedang berada di luar area bertugas')
    expect(container.textContent).toContain('Segera kembali ke posisi.')
    expect(mocks.patch).not.toHaveBeenCalled()
  })

  it('menampilkan dermaga sebagai judul besar dan region sebagai sub-header', async () => {
    await render(undefined, 'd1')
    const paragraphs = [...container.querySelectorAll('p')]
    const dock = paragraphs.find(el => el.textContent?.trim() === 'Dermaga Sungai Jawi')
    const region = paragraphs.find(el => el.textContent?.trim() === 'Belitung')
    expect(dock).toBeTruthy()
    expect(region).toBeTruthy()
    // Dermaga adalah judul (16px), region hanya keterangan kecil (11px).
    expect(dock!.className).toContain('text-[16px]')
    expect(region!.className).toContain('text-[11px]')
    // Urutan tampil: dermaga dulu, region di bawahnya.
    expect(dock!.compareDocumentPosition(region!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('trip kosong lanjut ke Ringkasan tanpa membuka kamera', async () => {    mocks.state.condition = 'kosong'
    mocks.state.routeCode = 'SBDZ-SJRE'
    const go = vi.fn()
    await render(go)
    const button = [...container.querySelectorAll('button')]
      .find(el => (el.textContent ?? '').includes('Lanjut Ringkasan'))
    expect(button).toBeTruthy()
    await act(async () => { button!.click() })
    expect(mocks.startTrip).toHaveBeenCalled()
    expect(go).toHaveBeenCalledWith('trip-summary')
    expect(go).not.toHaveBeenCalledWith('camera')
    expect(mocks.patch).toHaveBeenLastCalledWith({
      routeCode: 'SBDZ-SJRE',
      cameraFrom: undefined,
      cameraMode: undefined,
    })
  })

  it('menampilkan jarak dinamis ke titik tujuan, tanpa baris jam/durasi', async () => {
    // GPS di (0,0); titik tujuan ~50m di utara.
    mocks.destPoint = { id: 'g2', name: 'TITIK SJRE', latitude: 0.00045, longitude: 0 }
    await render()
    // Nama titik tujuan sudah jadi judul kartu, jadi jarak tidak diulang.
    expect(container.textContent).toContain('50m')
    expect(container.textContent).not.toContain('dari TITIK')
  })

  it('jarak dinamis hanya tampil sekali pada kartu yang tersedia', async () => {
    mocks.destPoint = { id: 'g2', name: 'TITIK SJRE', latitude: 0.00045, longitude: 0 }
    await render()
    const hits = container.textContent!.match(/50m/g) ?? []
    expect(hits.length).toBe(1)
    expect(container.textContent).not.toContain('Rute lainnya')
  })

  it('memakai jarak statis sebagai fallback bila titik tujuan tak diketahui', async () => {
    const original = mocks.routes[1]
    mocks.routes[1] = { ...original, distance: '12 km' }
    try {
      await render()
      expect(container.textContent).toContain('12 km')
      expect(container.textContent).not.toContain('dari TITIK')
    } finally {
      mocks.routes[1] = original
    }
  })

  it('menyembunyikan teks jarak bila GPS mati dan tak ada jarak statis', async () => {
    // Titik tujuan ada, tetapi GPS menggantung dan tak ada fix terakhir.
    mocks.destPoint = { id: 'g2', name: 'TITIK SJRE', latitude: 0.00045, longitude: 0 }
    mocks.state.gpsHangs = true
    await render()
    expect(container.textContent).not.toContain('dari TITIK SJRE')
    // Jangan tampilkan "0m" palsu saat posisi tak diketahui.
    expect(container.textContent).not.toContain('0m')
  })
})
