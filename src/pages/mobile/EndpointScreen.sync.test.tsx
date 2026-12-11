/**
 * Sinkronisasi di halaman server (mobile) — SATU tombol "Sinkronisasi"
 * menjalankan Unduh (admin → HP) lalu Upload (HP → admin) berurutan.
 * Laporan output dipisah 2 kartu ringkas TANPA rincian item: Unduh + Upload.
 *
 * Prefetch + sync di-mock: tidak ada panggilan jaringan sungguhan.
 * Setiap sinkron SELALU menarik data (force) — tidak ada lagi jalur
 * "terbaru / tidak ada perubahan".
 *
 * Kontrak ringkasan (lihat EndpointScreen.tsx):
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
  queue: [] as unknown[],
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
  getSyncQueue: () => s.queue,
  refreshSyncQueue: () => {},
  onTripSynced: () => () => {},
  onSyncQueueChange: (cb: (count: number, queue: unknown[]) => void) => {
    cb(s.queue.length, s.queue)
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
  s.queue = []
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

/** Kartu laporan berdasarkan nama ("Download" / "Upload"). */
function cardEl(label: 'Download' | 'Upload'): Element | null {
  return container.querySelector(`[data-testid="sync-result-card"][data-card="${label}"]`)
}

/** Ringkasan di dalam kartu laporan. */
function summaryText(label: 'Download' | 'Upload'): string | null {
  return cardEl(label)?.querySelector('[data-testid="sync-summary"]')?.textContent ?? null
}

/** Kelas warna ringkasan di dalam kartu laporan. */
function summaryClass(label: 'Download' | 'Upload'): string {
  return cardEl(label)?.querySelector('[data-testid="sync-summary"]')?.className ?? ''
}

function cardText(label: 'Download' | 'Upload'): string {
  return cardEl(label)?.textContent ?? ''
}

function syncButton(): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
  if (!el) throw new Error('Tombol Sinkronisasi tidak ditemukan')
  return el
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

  it('masterLine: label ringkas "master <sumber>"', () => {
    expect(masterLine('petugas')).toBe('master petugas')
    expect(masterLine('rute')).toBe('master rute')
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

describe('tombol Sinkronisasi (Download lalu Upload)', () => {
  it('menonaktifkan tombol saat berjalan dan menampilkan status berjalan', async () => {
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })

    expect(syncButton().disabled).toBe(true)
    expect(syncButton().textContent).toContain('Menyinkron...')
    expect(cardEl('Download')).not.toBeNull()
  })

  it('semua baris langsung tampil di awal dengan estimasi, progres jalan berurutan', async () => {
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })

    // Langsung tampil tanpa menunggu antrean: estimasi per baris 0/N,
    // dan kartu Upload sudah muncul meski unduh belum selesai.
    await act(async () => {
      await new Promise(r => setTimeout(r, 300))
    })
    expect(container.textContent).toContain('master rute')
    expect(cardEl('Upload')).not.toBeNull()
    expect(cardEl('Download')).not.toBeNull()
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBeGreaterThan(0)

    await act(async () => {
      await new Promise(r => setTimeout(r, 9500))
    })

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(s.now).toHaveBeenCalledTimes(1)
    // Tidak ada lagi output "terbaru / tidak ada perubahan".
    expect(container.textContent).not.toContain('terbaru')
    expect(container.textContent).not.toContain('tidak ada perubahan')
    // Ringkasan + status konsisten, tanpa NaN dan persen.
    expect(summaryText('Download')).toBe('sukses 0/0')
    expect(summaryText('Upload')).toBe('sukses 0/0')
    expect(summaryClass('Download')).toContain('text-emerald-700')
    expect(summaryClass('Upload')).toContain('text-emerald-700')
    expect(cardText('Download')).not.toContain('NaN')
    expect(cardText('Upload')).not.toContain('NaN')
    expect(syncButton().disabled).toBe(false)
    expect(syncButton().textContent).toContain('Sinkronisasi')
  }, 15000)

  it('upload gagal koneksi: ringkasan merah diawali "gagal"', async () => {
    s.now.mockRejectedValueOnce(new Error('offline'))
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 9500))
    })

    expect(summaryText('Upload')).toBe('gagal 0/0, sambungan terputus, coba lagi')
    expect(summaryClass('Upload')).toContain('text-red-600')
    // Unduh tetap sukses hijau.
    expect(summaryText('Download')).toBe('sukses 0/0')
    expect(summaryClass('Download')).toContain('text-emerald-700')
  }, 15000)

  it('mode tamu: hanya tarik kredensial lalu ke Profil, tanpa kartu Upload', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: true, count: 2 })
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2500))
    })

    expect(s.creds).toHaveBeenCalledTimes(1)
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(summaryText('Download')).toBe('sukses 2/2')
    expect(cardEl('Upload')).toBeNull()
    expect(goMock).toHaveBeenCalledWith('profile')
  })

  it('mode tamu gagal: tampilkan gagal dan tidak ke Profil', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: false, count: 0, error: 'sambungan terputus, coba lagi' })
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2500))
    })

    expect(container.textContent).toContain('gagal')
    expect(container.textContent).toContain('sambungan terputus, coba lagi')
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(goMock).not.toHaveBeenCalled()
  })

  it('tidak terhubung intranet: tidak ada output master, dihitung error jaringan', async () => {
    // fetch gagal total = HP tidak menjangkau intranet. Output sinkronisasi
    // tidak boleh muncul sebagai sukses/progres palsu dari cache.
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await act(async () => {
      await new Promise(r => setTimeout(r, 1500))
    })

    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(cardText('Download')).toContain('error jaringan')
    expect(container.textContent).not.toContain('master rute')
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBe(0)
    expect(summaryText('Download')).toBeNull()
    expect(cardEl('Upload')).toBeNull()
    expect(syncButton().disabled).toBe(false)
  })

  it('offline dengan antrean: kartu Upload tidak sempat muncul', async () => {
    s.queue = [{ syncId: 'trip-1', trip: { routeCode: 'R1', date: '2026-01-01' } }]
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await act(async () => {
      await new Promise(r => setTimeout(r, 1500))
    })

    // Preflight dilakukan SEBELUM snapshot antrean: tidak ada kartu Upload
    // berputar yang muncul lalu hilang saat intranet tidak terjangkau.
    expect(cardEl('Upload')).toBeNull()
    expect(cardText('Download')).toContain('error jaringan')
    expect(s.now).not.toHaveBeenCalled()
  })

  it('sambungan putus di tengah sinkron: proses berhenti, progres belum selesai + error', async () => {
    prefetchMock.mockResolvedValueOnce({
      success: false,
      networkError: true,
      routes: [],
      geofencePoints: [],
      tariffs: [],
      errors: ['Sambungan ke intranet terputus'],
    })
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await act(async () => {
      await new Promise(r => setTimeout(r, 2200))
    })

    // Baris master tetap terlihat (belum selesai 0/N) + notifikasi error.
    expect(container.textContent).toContain('master rute')
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBeGreaterThan(0)
    expect(cardText('Download')).toContain('sambungan terputus')
    expect(summaryText('Download')).toContain('gagal')
    // Proses dihentikan: upload tidak dijalankan dan kartunya tidak berputar.
    expect(s.now).not.toHaveBeenCalled()
    expect(cardEl('Upload')).toBeNull()
    expect(syncButton().disabled).toBe(false)
  })
})
