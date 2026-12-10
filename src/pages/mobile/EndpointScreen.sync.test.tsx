/**
 * Alur hasil Sinkronisasi di halaman server (mobile) — format fraksi.
 *
 * Prefetch + sync di-mock: tidak ada panggilan jaringan sungguhan.
 * Setiap sinkron SELALU menarik data (force) dan menampilkan daftar item
 * dengan animasi loading — tidak ada lagi jalur "terbaru / tidak ada
 * perubahan".
 *
 * Kartu dipisah dua: "Unduh" (admin → HP) dan "Upload" (trip → admin).
 *
 * Kontrak fraksi (lihat EndpointScreen.tsx):
 * - tiap baris item + baris "cek server..." menampilkan fraksi lewat komponen
 *   Fraction (`data-testid="fraction"`), bukan persen (`%`).
 * - badge saat berjalan menampilkan akumulasi real-time `sukses done/total`
 *   dari helper `accumulate(items)`.
 * - ringkasan (`sync-summary`) dan status di bawah tombol selalu sama-sama
 *   memakai baris hasil fraksi (`sukses X/Y` / `gagal X/Y, ...`).
 * - ringkasan "gagal ..." berwarna merah (`text-red-600`), "sukses ..." hijau.
 * - total=0 dirender `0/0`, tanpa NaN.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen, { accumulate, fraction, masterLine, resultLine } from './EndpointScreen'
import type { MobileScreen } from '../types'

const { prefetchMock } = vi.hoisted(() => ({ prefetchMock: vi.fn() }))
const h = vi.hoisted(() => ({ isGuest: false }))
const s = vi.hoisted(() => ({
  now: vi.fn(),
  creds: vi.fn(),
}))

vi.mock('../../services/prefetch', () => ({
  prefetchAllCriticalData: prefetchMock,
  getStoredTariffs: () => [],
}))

vi.mock('../store', () => ({
  useApp: () => ({ isGuest: h.isGuest }),
}))

vi.mock('../../services/sync', () => ({
  syncNow: s.now,
  syncOfficerCredentials: s.creds,
  getSyncQueue: () => [],
  refreshSyncQueue: () => {},
  onTripSynced: () => () => {},
  onSyncQueueChange: (cb: (count: number, queue: unknown[]) => void) => {
    cb(0, [])
    return () => {}
  },
}))

let container: HTMLDivElement
let root: Root
let goMock: (s: MobileScreen) => void

beforeEach(() => {
  localStorage.clear()
  h.isGuest = false
  goMock = vi.fn()
  prefetchMock.mockReset().mockResolvedValue({
    success: true,
    routes: [],
    geofencePoints: [],
    tariffs: [],
    errors: [],
  })
  s.now.mockReset().mockResolvedValue({ synced: 0, failed: 0, reachable: true })
  s.creds.mockReset().mockResolvedValue({ ok: true, count: 0 })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

async function renderScreen() {
  await act(async () => {
    root.render(<EndpointScreen go={goMock} />)
  })
  await act(async () => {
    await new Promise(r => setTimeout(r, 0))
  })
}

/** Kartu hasil berdasarkan label ("Unduh" / "Upload"). */
function cardEl(label: 'Unduh' | 'Upload'): Element | null {
  return container.querySelector(`[data-testid="sync-result-card"][data-card="${label}"]`)
}

/** Semua teks fraksi yang tampil di kartu, berurutan dari atas. */
function fractionsInCard(label: 'Unduh' | 'Upload'): string[] {
  const card = cardEl(label)
  if (!card) return []
  return Array.from(card.querySelectorAll('[data-testid="fraction"]')).map(
    el => el.textContent ?? '',
  )
}

/** Badge di kepala kartu (akumulasi real-time saat berjalan, jam selesai bila done). */
function cardBadge(label: 'Unduh' | 'Upload'): string | null {
  const card = cardEl(label)
  return card?.querySelector('span.rounded-full')?.textContent ?? null
}

/** Ringkasan di dalam kartu. */
function summaryText(label: 'Unduh' | 'Upload'): string | null {
  return cardEl(label)?.querySelector('[data-testid="sync-summary"]')?.textContent ?? null
}

/** Kelas warna ringkasan di dalam kartu. */
function summaryClass(label: 'Unduh' | 'Upload'): string {
  return cardEl(label)?.querySelector('[data-testid="sync-summary"]')?.className ?? ''
}

/** Fraksi pada baris yang memuat label tertentu (mis. "2 petugas dari master petugas" → "2/2"). */
function fractionForRowWith(label: 'Unduh' | 'Upload', rowLabel: string): string | null {
  const card = cardEl(label)
  if (!card) return null
  const labelEl = Array.from(card.querySelectorAll('p')).find(p =>
    (p.textContent ?? '').includes(rowLabel),
  )
  const box = labelEl?.closest('div.min-w-0')
  return box?.querySelector('[data-testid="fraction"]')?.textContent ?? null
}

function cardText(label: 'Unduh' | 'Upload'): string {
  return cardEl(label)?.textContent ?? ''
}

describe('helper fraksi (unit)', () => {
  it('fraction: "done/total", total=0 menjadi "0/0" tanpa NaN', () => {
    expect(fraction(2, 2)).toBe('2/2')
    expect(fraction(1, 2)).toBe('1/2')
    expect(fraction(0, 0)).toBe('0/0')
    expect(fraction(0, 0)).not.toContain('NaN')
  })

  it('resultLine: sukses/gagal selalu membawa fraksi', () => {
    expect(resultLine(2, 2, true)).toBe('sukses 2/2')
    expect(resultLine(0, 0, true)).toBe('sukses 0/0')
    expect(resultLine(1, 2, false, true)).toBe('gagal 1/2, sambungan terputus, coba lagi')
    expect(resultLine(1, 2, false, false)).toBe('gagal 1/2, coba lagi')
  })

  it('masterLine: "<N> <unit> dari master <sumber>"', () => {
    expect(masterLine(2, 'petugas', 'petugas')).toBe('2 petugas dari master petugas')
    expect(masterLine(2, 'rute', 'rute')).toBe('2 rute dari master rute')
  })

  it('accumulate: kosong → 0/0', () => {
    expect(accumulate([])).toEqual({ done: 0, total: 0 })
  })

  it('accumulate: menjumlahkan loaded dari progress tiap item', () => {
    expect(accumulate([
      { progress: 100, total: 2 },
      { progress: 50, total: 4 },
    ])).toEqual({ done: 4, total: 6 })
  })

  it('accumulate: total=0 dilewati sehingga tidak ada NaN', () => {
    const acc = accumulate([
      { progress: 100, total: 0 },
      { progress: 100, total: 2 },
    ])
    expect(acc).toEqual({ done: 2, total: 2 })
    expect(`${acc.done}/${acc.total}`).toBe('2/2')
    expect(`${acc.done}/${acc.total}`).not.toContain('NaN')
  })

  it('accumulate: progress dijepit 0-100 dan total non-finit/negatif diabaikan', () => {
    expect(accumulate([{ progress: 150, total: 2 }])).toEqual({ done: 2, total: 2 })
    expect(accumulate([{ progress: -20, total: 2 }])).toEqual({ done: 0, total: 2 })
    expect(accumulate([{ progress: 100, total: NaN }])).toEqual({ done: 0, total: 0 })
    expect(accumulate([{ progress: 100, total: -3 }])).toEqual({ done: 0, total: 0 })
  })
})

describe('kartu Unduh (admin → HP)', () => {
  it('menonaktifkan tombol dan menampilkan kartu progres saat berjalan', async () => {
    await renderScreen()

    const downloadButton = container.querySelector<HTMLButtonElement>('[data-testid="download-button"]')
    expect(downloadButton).not.toBeNull()

    await act(async () => {
      downloadButton!.click()
    })

    expect(container.textContent).toContain('Unduh: sinkron...')
    expect(container.textContent).toContain('cek server...')

    // Badge berjalan memakai fraksi akumulasi, bukan persen.
    expect(cardBadge('Unduh')).toMatch(/^sukses \d+\/\d+$/)
    expect(cardText('Unduh')).not.toContain('%')

    const uploadButton = container.querySelector<HTMLButtonElement>('[data-testid="upload-button"]')
    expect(downloadButton!.disabled).toBe(true)
    expect(uploadButton!.disabled).toBe(true)
    expect(downloadButton!.textContent).toContain('Mengunduh...')
  })

  it('selalu menarik data dan menampilkan daftar item meski tidak ada perubahan', async () => {
    await renderScreen()

    const downloadButton = container.querySelector<HTMLButtonElement>('[data-testid="download-button"]')
    await act(async () => {
      downloadButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 9500))
    })

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(s.now).not.toHaveBeenCalled()
    // Tidak ada lagi output "terbaru / tidak ada perubahan".
    expect(container.textContent).not.toContain('terbaru')
    expect(container.textContent).not.toContain('tidak ada perubahan')
    // Daftar item tetap ditampilkan meski semua total 0.
    expect(container.textContent).toContain('0 rute dari master rute')
    expect(container.textContent).toContain('0 petugas dari master petugas')
    // total=0 → "0/0", bukan NaN dan bukan persen.
    expect(summaryText('Unduh')).toBe('sukses 0/0')
    expect(container.querySelector('[data-testid="download-status"]')?.textContent).toBe('sukses 0/0')
    expect(summaryClass('Unduh')).toContain('text-emerald-700')
    expect(cardText('Unduh')).not.toContain('%')
    expect(cardText('Unduh')).not.toContain('NaN')

    expect(downloadButton!.disabled).toBe(false)
    expect(downloadButton!.textContent).toContain('Unduh Data')
  }, 15000)

  it('mode tamu: hanya tarik kredensial petugas lalu ke Profil', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: true, count: 2 })
    await renderScreen()

    const downloadButton = container.querySelector<HTMLButtonElement>('[data-testid="download-button"]')
    await act(async () => {
      downloadButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2500))
    })

    expect(s.creds).toHaveBeenCalledTimes(1)
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(container.textContent).toContain('2 petugas dari master petugas')
    // Tiap baris memakai fraksi: cek server 1/1, master petugas 2/2.
    expect(fractionsInCard('Unduh')).toEqual(['1/1', '2/2'])
    expect(fractionForRowWith('Unduh', '2 petugas dari master petugas')).toBe('2/2')
    // Ringkasan di kartu konsisten dengan status di bawah tombol.
    expect(summaryText('Unduh')).toBe('sukses 2/2')
    expect(container.querySelector('[data-testid="download-status"]')?.textContent).toBe('sukses 2/2')
    // Done: badge berupa jam selesai, tanpa simbol %.
    expect(cardBadge('Unduh')).toMatch(/^\d{2}:\d{2}$/)
    expect(cardText('Unduh')).not.toContain('%')
    expect(cardText('Unduh')).not.toContain('NaN')
    expect(goMock).toHaveBeenCalledWith('profile')
  })

  it('mode tamu gagal: tampilkan gagal dan tidak ke Profil', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: false, count: 0, error: 'sambungan terputus, coba lagi' })
    await renderScreen()

    const downloadButton = container.querySelector<HTMLButtonElement>('[data-testid="download-button"]')
    await act(async () => {
      downloadButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2500))
    })

    expect(container.textContent).toContain('gagal')
    expect(container.textContent).toContain('sambungan terputus, coba lagi')
    expect(container.querySelector('[data-testid="download-status"]')?.className).toContain('text-red-600')
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(goMock).not.toHaveBeenCalled()
  })

  it('unduh operasional + ringkasan memakai fraksi akumulasi', async () => {
    prefetchMock.mockImplementation(async () => {
      localStorage.setItem('trip.routes.v2', JSON.stringify({
        dock1: [
          { id: 'r1', name: 'A → B', route_from: 'A', route_to: 'B' },
          { id: 'r2', name: 'B → C', route_from: 'B', route_to: 'C' },
        ],
      }))
      return {
        success: true,
        routes: [
          { code: 'A-B', from: 'A', to: 'B', label: 'A-B', dermagaId: 'dock1' },
          { code: 'B-C', from: 'B', to: 'C', label: 'B-C', dermagaId: 'dock1' },
        ],
        geofencePoints: [{ id: 'g-1' }],
        tariffs: [],
        officers: 2,
        vehicleTypes: 3,
        plates: 4,
        regions: 1,
        regionTariffs: 5,
        errors: [],
      }
    })
    await renderScreen()

    const downloadButton = container.querySelector<HTMLButtonElement>('[data-testid="download-button"]')
    await act(async () => {
      downloadButton!.click()
    })

    // Di tengah jalan: badge terakumulasi real-time dalam format fraksi.
    await act(async () => {
      await new Promise(r => setTimeout(r, 2200))
    })
    expect(cardBadge('Unduh')).toMatch(/^sukses \d+\/\d+$/)
    expect(cardText('Unduh')).not.toContain('%')

    await act(async () => {
      await new Promise(r => setTimeout(r, 7000))
    })

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    // Kartu Unduh tidak ikut mengupload trip.
    expect(s.now).not.toHaveBeenCalled()
    expect(container.textContent).toContain('2 petugas dari master petugas')
    expect(container.textContent).toContain('2 rute dari master rute')
    // Tiap baris item menampilkan fraksi sesuai totalnya.
    expect(fractionsInCard('Unduh')).toEqual([
      '1/1', '2/2', '1/1', '2/2', '1/1', '4/4', '1/1', '3/3', '5/5',
    ])
    expect(fractionForRowWith('Unduh', '2 rute dari master rute')).toBe('2/2')
    expect(fractionForRowWith('Unduh', '2 petugas dari master petugas')).toBe('2/2')
    // Ringkasan + status: 2+1+2+1+4+1+3+5 = 19.
    expect(summaryText('Unduh')).toBe('sukses 19/19')
    expect(container.querySelector('[data-testid="download-status"]')?.textContent).toBe('sukses 19/19')
    // Tidak ada simbol % pada indikator progres, tidak ada NaN.
    expect(cardText('Unduh')).not.toContain('%')
    expect(cardText('Unduh')).not.toContain('NaN')
    expect(cardBadge('Unduh')).toMatch(/^\d{2}:\d{2}$/)
    expect(goMock).not.toHaveBeenCalled()
  }, 15000)
})

describe('kartu Upload (HP → admin)', () => {
  it('antrean kosong: langsung sukses 0/0', async () => {
    await renderScreen()

    const uploadButton = container.querySelector<HTMLButtonElement>('[data-testid="upload-button"]')
    await act(async () => {
      uploadButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 1000))
    })

    expect(s.now).toHaveBeenCalledTimes(1)
    expect(summaryText('Upload')).toBe('sukses 0/0')
    expect(container.querySelector('[data-testid="upload-status"]')?.textContent).toBe('sukses 0/0')
    expect(summaryClass('Upload')).toContain('text-emerald-700')
    expect(uploadButton!.disabled).toBe(false)
    expect(uploadButton!.textContent).toContain('Upload Trip')
  })

  it('gagal koneksi: ringkasan merah diawali "gagal"', async () => {
    s.now.mockRejectedValueOnce(new Error('offline'))
    await renderScreen()

    const uploadButton = container.querySelector<HTMLButtonElement>('[data-testid="upload-button"]')
    await act(async () => {
      uploadButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 1000))
    })

    expect(summaryText('Upload')).toBe('gagal 0/0, sambungan terputus, coba lagi')
    expect(summaryClass('Upload')).toContain('text-red-600')
    expect(container.querySelector('[data-testid="upload-status"]')?.textContent).toBe(
      'gagal 0/0, sambungan terputus, coba lagi',
    )
  })
})
