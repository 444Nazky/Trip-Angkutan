import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import RecapScreen from './RecapScreen'

/* ═══════════════════════════════════════════════════════════════════════
   KONTRAK GRID SIMETRIS (sudah mendarat di RecapScreen.tsx + index.css)
   - <col> widths: 44/18/20/18 di tabel Per Trip maupun tiap tabel golongan
   - Total bar: `grid-cols-[44%_18%_20%_18%]`
   - Kelas: .recap-table/.recap-head-row/.recap-head-main/.recap-head-num/
     .recap-body/.recap-row/.recap-label/.recap-num/.recap-num-strong/
     .recap-total-row/.recap-total-label/.recap-total-loaded/
     .recap-total-empty/.recap-total-all/.recap-group/.recap-group-head/
     .recap-sub-row/.recap-sub-label/.recap-sub-loaded/.recap-sub-empty/
     .recap-sub-all/.recap-totalbar(+4 span)/.recap-badge;
     dark hanya via atribut html, tanpa kelas `dark:`
   Assertion di bawah mengunci angka & kelas kontrak secara eksak.
   ═══════════════════════════════════════════════════════════════════════ */

/** Template kontrak: 44% label, 18% Ada, 20% Tanpa, 18% Total. */
const CONTRACT_TEMPLATE = [44, 18, 20, 18]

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

/** Ambil daftar trip contoh: 1 trip isi (loaded+empty), 1 trip kosong. */
const seedTrips = () => {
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
}

/** Parse "48%" -> 48. */
const parsePct = (value: string | null | undefined): number | null => {
  if (!value) return null
  const m = /^\s*([\d.]+)\s*%\s*$/.exec(value)
  return m ? Number(m[1]) : null
}

/** Template kolom tabel: dari <col> bila ada, kalau tidak dari lebar <th>. */
const tableTemplate = (table: HTMLTableElement): (number | null)[] => {
  const cols = [...table.querySelectorAll('col')]
  if (cols.length > 0) return cols.map(c => parsePct((c as HTMLElement).style.width))
  return [...table.querySelectorAll('thead th')].map(th => parsePct((th as HTMLElement).style.width))
}

/** Template grid totalbar: dari kelas grid-cols-[A%_B%_C%_D%]. */
const totalbarTemplate = (bar: Element): (number | null)[] => {
  const m = /grid-cols-\[([^\]]+)\]/.exec(bar.className)
  if (!m) return []
  return m[1].split('_').map(parsePct)
}

describe('Rekap Trip mobile', () => {
  it('menampilkan rekap per trip dan per golongan/jenis kendaraan', async () => {
    seedTrips()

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
    expect(tripTable, 'tabel Per Trip tidak ditemukan').toBeTruthy()
    expect(tripTable!.style.tableLayout).toBe('fixed')
    expect(tripTable!.classList.contains('recap-table')).toBe(true)
    expect(container.querySelector('.overflow-x-auto')).toBeNull()

    // Grid simetris Per Trip: <col> eksak kontrak 44/18/20/18.
    const tripTpl = tableTemplate(tripTable as HTMLTableElement)
    expect(tripTpl).toEqual(CONTRACT_TEMPLATE)

    // Header memakai kelas kontrak: 1 label + 3 angka.
    const headCells = [...tripTable!.querySelectorAll('thead tr.recap-head-row > th')]
    expect(headCells).toHaveLength(4)
    expect(headCells[0].className).toContain('recap-head-main')
    for (const th of headCells.slice(1)) expect(th.className).toContain('recap-head-num')

    // Footer Per Trip: 4 sel tanpa colspan, kelas kontrak .recap-total-*.
    const tripFooter = [...tripTable!.querySelectorAll('tfoot td')]
    expect(tripFooter).toHaveLength(4)
    tripFooter.forEach(cell => expect(cell.hasAttribute('colspan')).toBe(false))
    expect(tripTable!.querySelector('tfoot tr.recap-total-row')).toBeTruthy()
    expect(tripTable!.querySelector('tfoot td.recap-total-label')?.textContent).toBe('Total')
    expect(tripTable!.querySelector('tfoot td.recap-total-loaded')).toBeTruthy()
    expect(tripTable!.querySelector('tfoot td.recap-total-empty')).toBeTruthy()
    expect(tripTable!.querySelector('tfoot td.recap-total-all')).toBeTruthy()
    // Label "Total" di tfoot dikecualikan — hanya sel angka yang dicek.
    const numericCells = [
      ...tripTable!.querySelectorAll(
        'tbody td.recap-num, tbody td.recap-num-strong, ' +
        'tfoot td.recap-foot-loaded, tfoot td.recap-foot-empty, tfoot td.recap-foot-total, ' +
        'tfoot td.recap-total-loaded, tfoot td.recap-total-empty, tfoot td.recap-total-all',
      ),
    ]
    expect(numericCells.length).toBeGreaterThan(0)
    for (const cell of numericCells) {
      const el = cell as HTMLElement
      const centered = el.style.textAlign === 'center' || el.className.includes('text-center')
      const middle = el.style.verticalAlign === '' || el.style.verticalAlign === 'middle' || el.className.includes('align-middle')
      expect(centered, `sel angka tidak rata tengah: ${el.textContent}`).toBe(true)
      expect(middle, `sel angka tidak vertical middle: ${el.textContent}`).toBe(true)
    }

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
      expect(table.classList.contains('recap-table')).toBe(true)
      const footerCells = [...table.querySelectorAll('tfoot td')]
      expect(footerCells).toHaveLength(4)
      footerCells.forEach(cell => expect(cell.hasAttribute('colspan')).toBe(false))
      // Grid simetris tiap tabel golongan: <col> eksak kontrak 44/18/20/18.
      const tpl = tableTemplate(table as HTMLTableElement)
      expect(tpl).toEqual(CONTRACT_TEMPLATE)
      // Baris subtotal memakai kelas kontrak.
      const subRow = table.querySelector('tfoot tr.recap-sub-row')
      expect(subRow, 'tr.recap-sub-row tidak ditemukan').toBeTruthy()
      expect(table.querySelector('tfoot td.recap-sub-label')?.textContent).toContain('Subtotal')
      expect(table.querySelector('tfoot td.recap-sub-loaded')).toBeTruthy()
      expect(table.querySelector('tfoot td.recap-sub-empty')).toBeTruthy()
      expect(table.querySelector('tfoot td.recap-sub-all')).toBeTruthy()
    }

    // Bar biru bawah: finder BERBASIS KELAS (finder lama backgroundColor
    // rgb(18,43,66) pasti basi). Label "Total" (bukan "Subtotal"), 4 anak.
    const bottomBar = container.querySelector('.recap-totalbar')
    expect(bottomBar).toBeTruthy()
    expect(bottomBar?.textContent).toContain('Total')
    expect(bottomBar?.textContent).not.toContain('Subtotal')
    const bottomCells = [...(bottomBar?.children ?? [])]
    expect(bottomCells).toHaveLength(4)
    expect(bottomCells[0].textContent).toBe('Total')
    expect(bottomCells[0].className).toContain('text-left')
    for (const cell of bottomCells.slice(1)) expect(cell.className).toContain('text-center')
    // Angka totalbar memakai tabular-nums agar sejajar.
    for (const cell of bottomCells.slice(1)) {
      expect(cell.className).toContain('tabular-nums')
    }

    // Kembali ke tab Per Trip tetap jalan (toggle tab dua arah).
    await clickText('Per Trip')
    expect(container.textContent).toContain('TRP-001')
    expect(container.textContent).not.toContain('Subtotal Internal')
  })

  it('total bar vertikal sejajar dengan tabel golongan (template grid sama)', async () => {
    seedTrips()
    await render()
    await clickText('Lihat Detail')
    await clickText('Per Golongan')

    // Totalbar memakai template grid eksak kontrak 44/18/20/18.
    const bottomBar = container.querySelector('.recap-totalbar')
    expect(bottomBar, '.recap-totalbar tidak ditemukan').toBeTruthy()
    const barTpl = totalbarTemplate(bottomBar!)
    expect(barTpl).toEqual(CONTRACT_TEMPLATE)

    const groupTables = [...container.querySelectorAll('table')]
      .filter(table => table.querySelector('thead')?.textContent?.includes('Jenis Kendaraan'))
    expect(groupTables.length).toBeGreaterThan(0)
    for (const table of groupTables) {
      const tpl = tableTemplate(table as HTMLTableElement)
      // Template tabel golongan == template totalbar: kolom-kolom sejajar vertikal.
      expect(tpl).toEqual(barTpl)
    }
  })

  it('baris tabel memakai struktur tbody.recap-body > tr.recap-row agar zebra CSS menyasar baris genap', async () => {
    seedTrips()
    await render()
    await clickText('Lihat Detail')

    const tripTable = [...container.querySelectorAll('table')]
      .find(table => table.querySelector('thead')?.textContent?.includes('Rute'))
    expect(tripTable).toBeTruthy()
    // Struktur kontrak: tbody.recap-body > tr.recap-row. Warna zebra dicek manual.
    const body = tripTable!.querySelector('tbody.recap-body')
    expect(body, 'tbody.recap-body tidak ditemukan').toBeTruthy()
    const directRows = [...body!.children].filter(el => el.tagName === 'TR')
    expect(directRows.length).toBeGreaterThanOrEqual(2)
    for (const row of directRows) expect(row.className).toContain('recap-row')
    expect(body!.querySelectorAll(':scope > tr.recap-row')).toHaveLength(directRows.length)
    // Selektor zebra CSS menjangkau tepat baris-baris genap.
    const evenRows = [...body!.querySelectorAll(':scope > tr.recap-row:nth-child(even)')]
    expect(evenRows).toHaveLength(Math.floor(directRows.length / 2))
  })

  it('tidak ada inline warna gelap fixed di tabel; dark hanya via atribut html', async () => {
    seedTrips()
    await render()
    await clickText('Lihat Detail')
    await clickText('Per Golongan')

    // Kelas recap-* terpasang pada tabel.
    const tables = [...container.querySelectorAll('.recap-table')]
    expect(tables.length).toBeGreaterThan(0)

    // Tidak ada kelas `dark:` (Tailwind dark-mode) di seluruh markup rekap —
    // mode gelap hanya via atribut html[data-mobile-theme="dark"] di CSS.
    const darkClassed = [...container.querySelectorAll('[class*="dark:"]')]
    expect(darkClassed).toHaveLength(0)

    // Tidak ada inline warna gelap fixed (#0E2539/#143A59/#122B42, #1E293B)
    // pada elemen tabel: warna datang dari kelas .recap-* di index.css.
    const html = container.innerHTML.replace(/\s/g, '')
    for (const hex of ['0E2539', '143A59', '122B42', '1E293B']) {
      expect(html.toLowerCase()).not.toContain(`#${hex.toLowerCase()}`)
    }
    for (const table of tables) {
      const el = table as HTMLElement
      expect(el.style.backgroundColor).toBe('')
      expect(el.style.background).toBe('')
    }
    const totalbar = container.querySelector('.recap-totalbar') as HTMLElement | null
    expect(totalbar).toBeTruthy()
    expect(totalbar!.style.backgroundColor).toBe('')
  })

  it('badge kode trip menyalin kode dan menampilkan toast', async () => {
    seedTrips()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    await render()
    await clickText('Lihat Detail')

    const badge = container.querySelector('button.recap-badge') as HTMLButtonElement | null
    expect(badge, 'tombol .recap-badge tidak ditemukan').toBeTruthy()
    expect(badge!.textContent).toContain('TRP-001')
    await act(async () => { badge!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    expect(writeText).toHaveBeenCalledWith('TRP-001')
    expect(container.textContent).toContain('Kode trip disalin')
  })

  it('menandai satuan tiap kartu ringkasan: Ponton Kosong dalam trip, muatan dalam unit', async () => {
    seedTrips()
    await render()

    const kosong = container.querySelector('.stat-kosong')?.textContent ?? ''
    const muatan = container.querySelector('.stat-muatan')?.textContent ?? ''
    const tanpa = container.querySelector('.stat-tanpa')?.textContent ?? ''

    // Angka tidak berubah: 1 trip kosong, 1 kendaraan bermuatan, 1 tanpa muatan.
    expect(kosong).toContain('1')
    expect(kosong).toContain('trip')
    expect(kosong).not.toContain('unit')
    expect(muatan).toContain('unit')
    expect(muatan).not.toContain('trip')
    expect(tanpa).toContain('unit')
    expect(tanpa).not.toContain('trip')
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
