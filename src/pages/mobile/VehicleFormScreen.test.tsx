/**
 * Tes formulir kendaraan mobile: auto-kategori + status 'tambahan'.
 *
 * Kontrak dengan agen admin (dashboard):
 * - plat TERDAFTAR di master -> kategori OTOMATIS mengikuti status master
 *   (internal/lokal/eksternal), tanpa perlu dipilih manual;
 * - plat TAK TERDAFTAR -> kategori tetap pilihan manual petugas, simpan
 *   tetap diizinkan dengan `plateStatus: 'tambahan'` agar masuk kartu
 *   "Tambahan" di dashboard;
 * - validasi "internal terdaftar" HANYA berlaku untuk kategori Internal yang
 *   dipilih manual (plat tambahan berkategori Lokal/Eksternal tidak diblokir).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import VehicleFormScreen from './VehicleFormScreen'

// Aktifkan dukungan act() React di jsdom (seperti kebanyakan harness render
// di repo ini, update state harus di-flush eksplisit per interaksi).
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

interface OfflinePlateMock {
  key: string
  plate: string
  status: 'internal' | 'lokal' | 'eksternal'
  originRegionId: string | null
  originRegionCode: string | null
}

const mocks = vi.hoisted(() => ({
  go: vi.fn(),
  draft: null as unknown as Record<string, unknown>,
  offlinePlates: [] as OfflinePlateMock[],
  checkImpl: null as null | ((plate: string) => Promise<unknown>),
  added: [] as Array<Record<string, unknown>>,
}))

const baseDraft = (): Record<string, unknown> => ({
  vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
  editVehicleIndex: null,
  vehicles: [],
  vPhoto: true,
  vPhotoUrl: 'data:image/jpeg;base64,AAA',
  vPhotoCapturedAt: '2026-01-01T00:00:00.000Z',
  vPhotoLatitude: null,
  vPhotoLongitude: null,
  ocrResult: undefined,
  cameraFrom: 'vehicle-form',
  cameraMode: 'photo',
})

vi.mock('../store', () => ({
  useApp: () => ({
    draft: mocks.draft,
    patchDraft: (p: Record<string, unknown>) => {
      Object.assign(mocks.draft, p)
    },
    addVehicle: (v: Record<string, unknown>) => {
      mocks.added.push(v)
    },
    patchDraftVehicle: () => {},
    resetDraft: () => {},
    tariffs: [],
    vehicleTypes: [{ name: 'Mobil' }],
    draftLocked: false,
    draftTtlMinutes: 600,
  }),
  golonganFor: () => 'I',
  unitLabel: () => 'Mobil 1',
  vehicleTariff: () => 10000,
}))

vi.mock('../../services/plates', () => ({
  checkPlate: (plate: string) =>
    mocks.checkImpl ? mocks.checkImpl(plate) : Promise.resolve(null),
}))

vi.mock('../../services/offlineMaster', () => ({
  getOfflineMaster: () =>
    mocks.offlinePlates.length > 0
      ? { pulledAt: Date.now(), regions: [], plates: mocks.offlinePlates, regionTariffs: [] }
      : null,
  pullOfflineMaster: async () => ({ ok: false, plates: 0, regions: 0, tariffs: 0 }),
  normalizePlateKey: (raw: unknown) =>
    String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
  findOfflinePlate: (plate: string) => {
    const key = String(plate ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (!key) return null
    return mocks.offlinePlates.find(p => p.key === key) ?? null
  },
}))

vi.mock('../../services/toast', () => ({
  notifyToast: () => {},
}))

let container: HTMLDivElement
let root: Root

const renderScreen = async () => {
  await act(async () => {
    root.render(<VehicleFormScreen go={mocks.go} />)
    await Promise.resolve()
  })
}

/** Biarkan promise `runCheck` (cek plat async) selesai. */
const flushChecks = async () => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const typePlate = async (value: string) => {
  const input = container.querySelector('#v-plate') as HTMLInputElement
  expect(input, 'input #v-plate tidak ditemukan').toBeTruthy()
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
  })
}

const blurPlate = async () => {
  const input = container.querySelector('#v-plate') as HTMLInputElement
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await Promise.resolve()
  })
}

const categoryValue = (): string =>
  (container.querySelector('#v-category') as HTMLSelectElement)?.value ?? ''

const selectCategory = async (value: string) => {
  const select = container.querySelector('#v-category') as HTMLSelectElement
  expect(select, 'select #v-category tidak ditemukan').toBeTruthy()
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      'value',
    )?.set
    setter?.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await Promise.resolve()
  })
}

const clickButton = async (label: string, scope: ParentNode = document.body) => {
  const button = [...scope.querySelectorAll('button')].find(b =>
    b.textContent?.includes(label),
  )
  expect(button, `tombol "${label}" tidak ditemukan`).toBeTruthy()
  await act(async () => {
    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Promise.resolve()
  })
}

beforeEach(() => {
  mocks.go.mockReset()
  mocks.draft = baseDraft()
  mocks.offlinePlates = []
  mocks.checkImpl = null
  mocks.added = []
  document.body.style.overflow = ''
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('VehicleFormScreen: auto-kategori + status tambahan', () => {
  it('plat internal terdaftar OTOMATIS memilih kategori Internal', async () => {
    mocks.offlinePlates = [
      { key: 'B1234XY', plate: 'B 1234 XY', status: 'internal', originRegionId: null, originRegionCode: null },
    ]
    mocks.checkImpl = async (plate: string) => ({
      found: true,
      plate,
      owner: null,
      status: 'internal',
      jenisTarif: null,
      originRegionId: null,
      originRegionCode: null,
      checkpointRegionId: null,
      checkpointRegionCode: null,
      tariffAmount: 0,
      isNew: false,
    })
    await renderScreen()
    expect(categoryValue()).toBe('')

    await typePlate('B 1234 XY')
    // patchDraft mock hanya mengubah state (tanpa setState) -> render ulang
    // eksplisit agar closure `plate` pada onBlur berisi nilai terbaru.
    await renderScreen()
    await blurPlate()
    await flushChecks()
    await renderScreen()

    expect(categoryValue()).toBe('Internal')
  })

  it('mengubah no. polisi me-reset kategori ke kosong untuk auto-check ulang', async () => {
    mocks.draft = {
      ...baseDraft(),
      vehicleForm: { plate: 'B 1234 XY', type: '', category: 'Internal', load: 'loaded' },
    }
    await renderScreen()
    expect(categoryValue()).toBe('Internal')

    // Petugas mengetik ulang no. polisi → kategori lama tidak boleh menempel.
    await typePlate('B 1234 XYZ')
    await renderScreen()

    expect(categoryValue()).toBe('')
  })

  it('jawaban server eksternal OTOMATIS memilih kategori Eksternal', async () => {
    mocks.checkImpl = async (plate: string) => ({
      found: true,
      plate,
      owner: null,
      status: 'eksternal',
      jenisTarif: 'eksternal',
      originRegionId: null,
      originRegionCode: null,
      checkpointRegionId: null,
      checkpointRegionCode: null,
      tariffAmount: 40000,
      isNew: false,
    })
    await renderScreen()

    await typePlate('D 1111 ZZ')
    await renderScreen()
    await blurPlate()
    await flushChecks()
    await renderScreen()

    expect(categoryValue()).toBe('Eksternal')
  })

  it('plat tak terdaftar mempertahankan kategori manual + simpan memakai status tambahan', async () => {
    mocks.draft = {
      ...baseDraft(),
      vehicleForm: { plate: 'D 9999 ZZ', type: 'Mobil', category: 'Eksternal', load: 'loaded' },
    }
    mocks.checkImpl = async (plate: string) => ({
      found: false,
      plate,
      owner: null,
      status: 'lokal',
      jenisTarif: 'lokal',
      originRegionId: null,
      originRegionCode: null,
      checkpointRegionId: null,
      checkpointRegionCode: null,
      tariffAmount: 0,
      isNew: true,
    })
    await renderScreen()

    await clickButton('Simpan & Lanjutkan', container)
    // Modal konfirmasi dirender via portal ke document.body.
    await clickButton('Tambah Lagi', document.body)

    expect(mocks.added).toHaveLength(1)
    expect(mocks.added[0].plate).toBe('D 9999 ZZ')
    // Kategori manual petugas tidak diubah; yang menandai "baru" hanya status.
    expect(mocks.added[0].category).toBe('Eksternal')
    expect(mocks.added[0].plateStatus).toBe('tambahan')
  })

  it('plat baru menampilkan golongan sementara sesuai kategori yang dipilih', async () => {
    mocks.checkImpl = async (plate: string) => ({
      found: false,
      plate,
      owner: null,
      status: 'lokal',
      jenisTarif: 'lokal',
      originRegionId: null,
      originRegionCode: null,
      checkpointRegionId: null,
      checkpointRegionCode: null,
      tariffAmount: 0,
      isNew: true,
    })
    await renderScreen()
    await typePlate('D 8888 NEW')
    await renderScreen()
    await blurPlate()
    await flushChecks()
    await renderScreen()

    // Kategori dipilih SETELAH cek plat: status "plat baru" harus tetap
    // dikenali supaya petugas melihat golongan yang akan dikirim.
    await selectCategory('Eksternal')
    await renderScreen()

    expect(container.textContent).toContain('golongan Eksternal')
  })

  it('kategori Internal manual untuk plat tak terdaftar tetap diblokir', async () => {
    // Master berisi SATU plat internal lain, sehingga alur guard "internal
    // terdaftar" aktif (bukan cabang "master kosong").
    mocks.offlinePlates = [
      { key: 'B1234XY', plate: 'B 1234 XY', status: 'internal', originRegionId: null, originRegionCode: null },
    ]
    mocks.draft = {
      ...baseDraft(),
      vehicleForm: { plate: 'D 9999 ZZ', type: 'Mobil', category: 'Internal', load: 'loaded' },
    }
    await renderScreen()
    await blurPlate()
    await flushChecks()
    await renderScreen()

    expect(container.textContent).toContain('bukan kendaraan internal')
    expect(mocks.added).toHaveLength(0)
    const simpan = [...container.querySelectorAll('button')].find(b =>
      b.textContent?.includes('Simpan') || b.textContent?.includes('Verifikasi'),
    )
    expect(simpan?.disabled).toBe(true)
  })
})
