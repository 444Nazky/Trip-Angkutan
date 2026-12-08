import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import RecapScreen from './RecapScreen'

const mocks = vi.hoisted(() => ({
  go: vi.fn(),
  onBack: vi.fn(),
  trips: [] as Array<Record<string, unknown>>,
}))

vi.mock('../store', () => ({
  useApp: () => ({
    trips: mocks.trips,
    officer: { id: 'o1', name: 'Petugas' },
  }),
}))

vi.mock('../../services/recap', () => ({
  GOLONGAN_ORDER: ['Internal', 'Lokal', 'Eksternal'],
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.go.mockReset()
  mocks.onBack.mockReset()
  mocks.trips = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (withBack = true) => {
  await act(async () => {
    root.render(withBack
      ? <RecapScreen go={mocks.go} onBack={mocks.onBack} />
      : <RecapScreen go={mocks.go} />)
  })
}

const clickBack = async () => {
  const button = container.querySelector('button[aria-label="Kembali"]')
  expect(button).toBeTruthy()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('Rekap Trip mobile', () => {
  it('mengelompokkan trip per tanggal dan per golongan/jenis kendaraan', async () => {
    mocks.trips = [
      {
        id: 't1', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '09:00',
        route: 'Dermaga A → Dermaga B', load: 'Ada Muatan', status: 'Selesai',
        completedAt: '2026-12-08T02:00:00.000Z',
        vehicles: [
          { plate: 'B 1 AA', type: 'Truk Sedang', category: 'Eksternal', golongan: 'Eksternal', load: 'loaded', tariff: 0 },
          { plate: 'B 2 BB', type: 'Motor', category: 'Eksternal', load: 'empty', tariff: 0 },
        ],
      },
      {
        id: 't2', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '10:00',
        route: 'Dermaga A → Dermaga C', load: 'Kosong', status: 'Selesai',
        completedAt: '2026-12-08T03:00:00.000Z',
        vehicles: [],
      },
      {
        id: 't3', officerId: 'o2', officer: 'Petugas Lain', date: '8 Des 2026', time: '11:00',
        route: 'Rute Petugas Lain', load: 'Ada Muatan', vehicles: [],
        completedAt: '2026-12-08T04:00:00.000Z',
      },
      {
        id: 't4', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '12:00',
        route: 'Rute Dibatalkan', load: 'Ada Muatan', canceled: true, vehicles: [],
        completedAt: '2026-12-08T05:00:00.000Z',
      },
    ]

    await render()

    expect(container.textContent).toContain('Per Tanggal per Trip')
    expect(container.textContent).toContain('Per Tanggal per Golongan - per Jenis Kendaraan')
    expect(container.textContent).toContain('Dermaga A → Dermaga B')
    expect(container.textContent).toContain('Dermaga A → Dermaga C')
    // Petugas lain dan trip yang dibatalkan tidak boleh masuk rekap.
    expect(container.textContent).not.toContain('Rute Petugas Lain')
    expect(container.textContent).not.toContain('Rute Dibatalkan')

    // Per tanggal: 1 Ada Muatan, 1 Tanpa Muatan.
    expect(container.textContent).toContain('1 Ada Muatan')
    expect(container.textContent).toContain('1 Tanpa Muatan')
    // Per jenis: satu unit termuat Eksternal, satu unit kosong.
    expect(container.textContent).toContain('Truk Sedang')
    expect(container.textContent).toContain('Motor')
    expect(container.textContent).toContain('1 ada · 1 tanpa · 2 unit')
    // Trip tanpa kendaraan tetap muncul dan dijelaskan tanpa baris palsu.
    expect(container.textContent).toContain('Tanpa rincian kendaraan')
    expect(container.textContent).toContain('1 trip tanpa rincian kendaraan')
  })

  it('menampilkan keadaan kosong tanpa data', async () => {
    await render()
    expect(container.textContent).toContain('Belum ada trip tercatat')
  })

  it('tombol kembali memakai onBack, dengan fallback ke Beranda', async () => {
    await render(true)
    await clickBack()
    expect(mocks.onBack).toHaveBeenCalledTimes(1)
    expect(mocks.go).not.toHaveBeenCalled()

    await render(false)
    await clickBack()
    expect(mocks.go).toHaveBeenCalledWith('home')
  })
})
