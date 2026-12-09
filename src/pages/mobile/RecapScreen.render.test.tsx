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

const clickText = async (text: string) => {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text))
  expect(button, `tombol "${text}" tidak ditemukan`).toBeTruthy()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

const clickBack = async () => {
  const button = container.querySelector('button[aria-label="Kembali"]')
  expect(button).toBeTruthy()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('Rekap Trip mobile', () => {
  it('menampilkan rekap per trip dan per golongan/jenis kendaraan', async () => {
    const now = new Date().toISOString()
    mocks.trips = [
      {
        id: 'TRP-001', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '09:00',
        route: 'SJRE-SBDZ', load: 'Ada Muatan', status: 'Selesai', completedAt: now,
        vehicles: [
          { plate: 'B 1 AA', type: 'Truk 7 Ton', category: 'Internal', golongan: 'V', load: 'loaded', tariff: 0 },
          { plate: 'B 2 BB', type: 'Truk 7 Ton', category: 'Internal', golongan: 'V', load: 'empty', tariff: 0 },
        ],
      },
      {
        id: 'TRP-002', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '10:00',
        route: 'SBDZ-SJRE', load: 'Kosong', status: 'Selesai', completedAt: now,
        vehicles: [],
      },
      {
        id: 'TRP-003', officerId: 'o2', officer: 'Petugas Lain', date: '8 Des 2026', time: '11:00',
        route: 'Rute Petugas Lain', load: 'Ada Muatan', vehicles: [], completedAt: now,
      },
      {
        id: 'TRP-004', officerId: 'o1', officer: 'Petugas', date: '8 Des 2026', time: '12:00',
        route: 'Rute Dibatalkan', load: 'Ada Muatan', canceled: true, vehicles: [], completedAt: now,
      },
    ]

    await render()

    expect(container.textContent).toContain('Rekap per Tanggal')
    // Tampilan normal: ringkasan + Total Trip, detail disembunyikan.
    expect(container.textContent).toContain('Lihat Detail')
    expect(container.textContent).toContain('Total Trip: 2')
    expect(container.textContent).not.toContain('TRP-001')

    await clickText('Lihat Detail')
    expect(container.textContent).toContain('Sembunyikan Detail')
    expect(container.textContent).toContain('Per Trip')
    expect(container.textContent).not.toContain('Total Trip: 2')
    expect(container.textContent).toContain('TRP-001')
    expect(container.textContent).toContain('SJRE-SBDZ')
    expect(container.textContent).toContain('SBDZ-SJRE')
    expect(container.textContent).not.toContain('Rute Petugas Lain')
    expect(container.textContent).not.toContain('Rute Dibatalkan')

    // Tabel Per Trip: table-layout fixed via inline style, tanpa geser horizontal.
    const tripTable = [...container.querySelectorAll('table')]
      .find(table => table.querySelector('thead')?.textContent?.includes('Rute'))
    expect(tripTable?.style.tableLayout).toBe('fixed')
    expect(container.querySelector('.overflow-x-auto')).toBeNull()

    await clickText('Per Golongan')

    expect(container.textContent).toContain('per Golongan & Jenis Kendaraan')
    expect(container.textContent).toContain('Internal')
    expect(container.textContent).toContain('Lokal')
    expect(container.textContent).toContain('Eksternal')
    expect(container.textContent).toContain('Truk 7 Ton')
    expect(container.textContent).toContain('Subtotal Internal')
    expect(container.textContent).toContain('Subtotal Lokal')
    expect(container.textContent).toContain('Subtotal Eksternal')
    expect(container.textContent).not.toContain('Grand Total')

    // Baris subtotal tiap golongan memakai grid kolom yang sama (4 sel, tanpa colSpan).
    const groupTables = [...container.querySelectorAll('table')]
      .filter(table => table.querySelector('thead')?.textContent?.includes('Jenis Kendaraan'))
    expect(groupTables).toHaveLength(3)
    for (const table of groupTables) {
      const footerCells = [...table.querySelectorAll('tfoot td')]
      expect(footerCells).toHaveLength(4)
      footerCells.forEach(cell => expect(cell.hasAttribute('colspan')).toBe(false))
    }

    // Bar biru bawah memakai label "Total" (bukan "Subtotal") dan grid 4 kolom
    // yang sama dengan tabel golongan: 40% label, 20% Ada, 20% Tanpa, 20% Subtotal.
    const bottomBar = [...container.querySelectorAll('div')]
      .find(el => el.children.length === 4
        && el.children[0].textContent === 'Total'
        && (el as HTMLElement).style.backgroundColor === 'rgb(18, 43, 66)')
    expect(bottomBar).toBeTruthy()
    expect(bottomBar?.textContent).toContain('Total')
    expect(bottomBar?.textContent).not.toContain('Subtotal')
    const bottomCells = [...(bottomBar?.children ?? [])]
    expect(bottomCells).toHaveLength(4)
    expect(bottomCells[0].textContent).toBe('Total')
    expect(bottomCells[0].className).toContain('text-left')
    for (const cell of bottomCells.slice(1)) expect(cell.className).toContain('text-center')
  })

  it('toggle Lihat Detail menyembunyikan dan mengembalikan tampilan normal', async () => {
    await render()
    expect(container.textContent).toContain('Lihat Detail')
    expect(container.textContent).toContain('Total Trip: 0')

    await clickText('Lihat Detail')
    expect(container.textContent).toContain('Sembunyikan Detail')
    expect(container.textContent).not.toContain('Total Trip: 0')
    expect(container.textContent).toContain('Belum ada trip pada periode ini')

    await clickText('Sembunyikan Detail')
    expect(container.textContent).toContain('Lihat Detail')
    expect(container.textContent).toContain('Total Trip: 0')
  })

  it('menampilkan keadaan kosong tanpa data', async () => {
    await render()
    expect(container.textContent).toContain('Lihat Detail')
    await clickText('Lihat Detail')
    expect(container.textContent).toContain('Belum ada trip pada periode ini')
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
