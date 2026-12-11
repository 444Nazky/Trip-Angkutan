import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import ProfileScreen from './ProfileScreen'

/* Kontrak layar Profil:
   - Trip & Kendaraan hanya menghitung trip yang tidak dibatalkan.
   - Handle hanya tampil kalau petugas punya username (tidak dikarang).
   - Avatar memakai inisial, bukan foto stok "guest-profile.jpeg". */

const mocks = vi.hoisted(() => ({
  go: vi.fn(),
  logout: vi.fn(),
  requireAuth: vi.fn(() => true),
  officer: {
    id: 'o1',
    name: 'Budi Santoso',
    username: '' as string | undefined,
    initials: '',
    region: 'R1',
    regionName: 'Region Satu',
  },
  trips: [] as Array<Record<string, unknown>>,
}))

vi.mock('../store', () => ({
  useApp: () => ({
    officer: mocks.officer,
    trips: mocks.trips,
    logout: mocks.logout,
    isGuest: false,
    requireAuth: mocks.requireAuth,
  }),
}))

vi.mock('../../services/appUpdate', () => ({
  appUpdate: {
    refreshVersions: async () => {},
    check: async () => ({ status: 'idle' }),
    apply: async () => true,
    currentAppVersion: '1.0.0',
    state: { kind: 'app', status: 'idle', version: null, error: null },
  },
}))

vi.mock('../../components/UpdateNotifier', () => ({
  useAppUpdate: () => ({
    status: 'idle',
    version: null,
    error: null,
    progress: 0,
    kind: 'app',
    state: { kind: 'app', status: 'idle', version: null, error: null },
  }),
}))

vi.mock('../../services/exportDb', () => ({
  exportLocalDatabase: vi.fn(async () => ({ ok: true, mode: 'file', filename: 'x.zip', trips: 0, photos: 0 })),
}))

vi.mock('../../services/storagePermission', () => ({
  checkStorageAccess: async () => ({ granted: true }),
}))

vi.mock('../../components/StoragePermissionPrompt', () => ({
  askStoragePermission: async () => ({ granted: true }),
}))

vi.mock('../../services/adminPull', () => ({
  regionDisplayName: (_code: string, name?: string) => name ?? _code,
}))

vi.mock('../../services/mobileTheme', () => ({
  loadMobileTheme: () => 'light',
  saveMobileTheme: () => {},
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.go.mockReset()
  mocks.logout.mockReset()
  mocks.officer = {
    id: 'o1',
    name: 'Budi Santoso',
    username: '',
    initials: '',
    region: 'R1',
    regionName: 'Region Satu',
  }
  mocks.trips = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async () => {
  await act(async () => { root.render(<ProfileScreen go={mocks.go} />) })
}

/** Nilai stat dari pasangan <p>angka</p><p>label</p>. */
const statValue = (label: string): string | null => {
  const labelEl = [...container.querySelectorAll('p')].find(p => p.textContent === label)
  if (!labelEl) return null
  return labelEl.parentElement?.querySelector('p')?.textContent ?? null
}

const cancelableTrips = () => {
  const now = new Date().toISOString()
  mocks.trips = [
    {
      id: 'TRP-001', officerId: 'o1', officer: 'Budi Santoso', route: 'SJRE-SBDZ',
      vehicle: 'B 1 AA', vehicles: [{ plate: 'B 1 AA' }], load: 'Ada Muatan', completedAt: now,
    },
    {
      id: 'TRP-002', officerId: 'o1', officer: 'Budi Santoso', route: 'SBDZ-SJRE',
      vehicle: 'B 2 BB', vehicles: [{ plate: 'B 2 BB' }], load: 'Kosong', completedAt: now,
    },
    {
      id: 'TRP-003', officerId: 'o1', officer: 'Budi Santoso', route: 'Rute Dibatalkan',
      vehicle: 'B 3 CC', vehicles: [{ plate: 'B 3 CC' }], load: 'Ada Muatan', canceled: true, completedAt: now,
    },
  ]
}

describe('Profil Petugas mobile', () => {
  it('menghitung Trip dan Kendaraan tanpa trip yang dibatalkan', async () => {
    cancelableTrips()
    await render()

    expect(statValue('Trip')).toBe('2')
    expect(statValue('Kendaraan')).toBe('2')
  })

  it('tidak mengarang handle saat username kosong', async () => {
    await render()
    expect(container.textContent).not.toContain('@')
    expect(container.textContent).not.toContain('budisantoso')
    // Region tetap tampil sebagai identitas.
    expect(container.textContent).toContain('Region Satu')
  })

  it('menampilkan handle hanya saat username tersedia', async () => {
    mocks.officer = { ...mocks.officer, username: 'budi.s' }
    await render()
    expect(container.textContent).toContain('@budi.s')
  })

  it('memakai avatar inisial, bukan foto stok, dan tidak mengklaim sebagai foto petugas', async () => {
    await render()

    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toContain('guest-profile')
    const avatar = container.querySelector('[aria-hidden="true"]')
    expect(avatar?.textContent).toBe('BS')
    expect(container.textContent).not.toContain('Foto profil Budi Santoso')
  })

  it('menamai baris koneksi sebagai koneksi internet, bukan intranet', async () => {
    await render()
    expect(container.textContent).toContain('Koneksi internet')
    expect(container.textContent).not.toContain('Jaringan intranet')
  })
})
