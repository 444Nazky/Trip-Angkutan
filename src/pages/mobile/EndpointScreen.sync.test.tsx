/**
 * Sinkronisasi di halaman server (mobile) — SATU tombol "Sinkronisasi"
 * menjalankan Unduh (admin -> HP) lalu Upload (HP -> admin) berurutan.
 *
 * Yang diuji:
 * - tombol hanya tampil saat petugas login DAN intranet online,
 * - baris unduhan: cek server + 7 master (tanpa master tarif),
 * - upload satu baris "data trip" berfraksi terkirim/total,
 * - sambungan putus di tengah: progres dibekukan, X merah, banner + toast,
 * - "Coba Lagi & Lanjutkan Sink" melanjutkan alur yang berhenti.
 *
 * Prefetch + sync di-mock: tidak ada panggilan jaringan sungguhan.
 * Timer palsu (fake timers) dipakai supaya animasi progres deterministik.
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
let goMock: (screen: MobileScreen) => void

beforeEach(() => {
  vi.useFakeTimers()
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
  s.creds.mockReset().mockResolvedValue({ ok: true, count: 3 })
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
  vi.useRealTimers()
  localStorage.clear()
})

/** Majukan timer + flush microtask React. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function renderScreen() {
  await act(async () => {
    root.render(<EndpointScreen go={goMock} />)
  })
  // Selesaikan probe koneksi saat mount.
  await advance(20)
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

/** Semua baris progres di dalam sebuah kartu. */
function rowEls(label: 'Download' | 'Upload'): Element[] {
  const card = cardEl(label)
  return card ? [...card.querySelectorAll('[data-testid="sync-row"]')] : []
}

function rowByKey(label: 'Download' | 'Upload', key: string): Element | null {
  const card = cardEl(label)
  return card ? card.querySelector(`[data-testid="sync-row"][data-key="${key}"]`) : null
}

function rowStatus(label: 'Download' | 'Upload', key: string): string | null {
  return rowByKey(label, key)?.querySelector('[data-testid="row-status"]')?.getAttribute('data-status') ?? null
}

function fractionText(el: Element | null): string | null {
  return el?.querySelector('[data-testid="fraction"]')?.textContent ?? null
}

function syncButton(): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
  if (!el) throw new Error('Tombol Sinkronisasi tidak ditemukan')
  return el
}

function button(testId: string): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Tombol ${testId} tidak ditemukan`)
  return el
}

function toastText(): string | null {
  return container.querySelector('[data-testid="sync-toast"]')?.textContent ?? null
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

  it('accumulate: kosong -> 0/0', () => {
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
    await advance(100)

    expect(syncButton().disabled).toBe(true)
    expect(syncButton().textContent).toContain('Menyinkron...')
    expect(cardEl('Download')).not.toBeNull()
    // Spinner masih berputar selama proses berjalan.
    expect(syncButton().querySelectorAll('.animate-spin').length).toBeGreaterThan(0)
  })

  it('baris unduhan memakai label master dan tanpa master tarif', async () => {
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(120)

    const text = container.textContent ?? ''
    for (const name of ['rute', 'dermaga', 'petugas', 'geofence', 'plat', 'wilayah', 'kendaraan']) {
      expect(text).toContain(`master ${name}`)
    }
    expect(text).not.toContain('master tarif')
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBeGreaterThan(0)
  })

  it('selesai penuh: ringkasan sukses, spinner berhenti, toast 100%', async () => {
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(4000)

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(s.now).toHaveBeenCalledTimes(1)
    expect(summaryText('Download')).toBe('sukses 0/0')
    expect(summaryText('Upload')).toBe('sukses 0/0')
    expect(summaryClass('Download')).toContain('text-emerald-700')
    expect(summaryClass('Upload')).toContain('text-emerald-700')
    expect(cardText('Download')).not.toContain('NaN')
    expect(cardText('Upload')).not.toContain('NaN')
    // Animasi berhenti setelah selesai (termasuk ikon tombol).
    expect(syncButton().disabled).toBe(false)
    expect(syncButton().textContent).toContain('Sinkronisasi')
    expect(syncButton().querySelectorAll('.animate-spin').length).toBe(0)
    expect(cardEl('Download')?.querySelectorAll('.animate-spin').length).toBe(0)
    expect(rowStatus('Download', 'check')).toBe('done')
    expect(rowStatus('Download', 'routes')).toBe('done')
    // Toast selesai tampil, lalu hilang otomatis.
    expect(toastText()).toContain('Sinkronisasi selesai 100%!')
    await advance(4200)
    expect(toastText()).toBeNull()
  }, 15000)

  it('upload sukses: satu baris "data trip" 12/12, tanpa baris per trip', async () => {
    s.queue = Array.from({ length: 12 }, (_, i) => ({
      syncId: `trip-${i}`,
      trip: { id: `t-${i}`, routeCode: `R${i}`, date: '2026-01-01' },
    }))
    s.now.mockResolvedValue({ synced: 12, failed: 0, reachable: true })
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(4000)

    expect(rowEls('Upload')).toHaveLength(1)
    expect(cardText('Upload')).toContain('data trip')
    expect(fractionText(rowByKey('Upload', 'trip'))).toBe('12/12')
    expect(summaryText('Upload')).toBe('sukses 12/12')
    expect(cardText('Upload')).not.toContain('menyiapkan antrean')
    expect(rowStatus('Upload', 'trip')).toBe('done')
    expect(cardEl('Upload')?.querySelectorAll('.animate-spin').length).toBe(0)
  }, 15000)

  it('sambungan putus saat upload: berhenti di 5/12, X merah, banner + toast', async () => {
    s.queue = Array.from({ length: 12 }, (_, i) => ({
      syncId: `trip-${i}`,
      trip: { id: `t-${i}`, routeCode: `R${i}`, date: '2026-01-01' },
    }))
    s.now.mockResolvedValue({ synced: 5, failed: 7, reachable: false })
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(4000)

    expect(fractionText(rowByKey('Upload', 'trip'))).toBe('5/12')
    expect(rowStatus('Upload', 'trip')).toBe('failed')
    expect(summaryText('Upload')).toBe('gagal 5/12, sambungan terputus, coba lagi')
    expect(container.querySelector('[data-testid="sync-interrupt"]')?.textContent).toContain('Sambungan Terputus')
    expect(container.querySelector('[data-testid="sync-interrupt-detail"]')?.textContent)
      .toBe('Berhenti di data trip (5/12). 7 trip belum terkirim.')
    expect(toastText()).toContain('Error: Sambungan intranet terputus!')
    // Koneksi dianggap putus: tombol sinkron hilang, banner intranet muncul.
    expect(container.querySelector('[data-testid="sync-button"]')).toBeNull()
    expect(container.querySelector('[data-testid="intranet-banner"]')).not.toBeNull()
    // Tidak ada spinner yang tertinggal.
    expect(cardEl('Upload')?.querySelectorAll('.animate-spin').length).toBe(0)
  }, 15000)

  it('sambungan putus saat unduh: baris beku + banner "Berhenti di master petugas"', async () => {
    localStorage.setItem('trip.officers.v1', JSON.stringify([
      { id: 'o1', name: 'Petugas A' },
      { id: 'o2', name: 'Petugas B' },
    ]))
    prefetchMock.mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => resolve({
        success: false,
        networkError: true,
        routes: [],
        geofencePoints: [],
        errors: ['Sambungan ke intranet terputus'],
      }), 690)
    }))
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(1000)

    // Baris yang sedang berjalan dibekukan di fraksi terakhirnya.
    expect(fractionText(rowByKey('Download', 'officers'))).toBe('1/2')
    expect(rowStatus('Download', 'officers')).toBe('failed')
    expect(rowStatus('Download', 'routes')).toBe('done')
    expect(summaryText('Download')).toBe('gagal 1/2, sambungan terputus, coba lagi')
    expect(container.querySelector('[data-testid="sync-interrupt-detail"]')?.textContent)
      .toBe('Berhenti di master petugas (1/2). Sisa data belum tersinkron.')
    expect(toastText()).toContain('Error: Sambungan intranet terputus!')
    // Upload tidak dijalankan sama sekali.
    expect(s.now).not.toHaveBeenCalled()
    expect(cardEl('Upload')).toBeNull()
    expect(cardEl('Download')?.querySelectorAll('.animate-spin').length).toBe(0)
  }, 15000)

  it('"Coba Lagi & Lanjutkan Sink" memulihkan koneksi dan melanjutkan sinkron', async () => {
    prefetchMock.mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => resolve({
        success: false,
        networkError: true,
        routes: [],
        geofencePoints: [],
        errors: ['Sambungan ke intranet terputus'],
      }), 690)
    }))
    await renderScreen()

    await act(async () => {
      syncButton().click()
    })
    await advance(1000)
    expect(container.querySelector('[data-testid="sync-interrupt"]')).not.toBeNull()

    await act(async () => {
      button('retry-sync').click()
    })
    await advance(60)

    // Toast pemulihan tampil lebih dulu...
    expect(toastText()).toContain('Koneksi intranet pulih! Melanjutkan sinkronisasi tertunda...')

    await advance(4000)

    // ...lalu alur yang tadi berhenti diselesaikan.
    expect(summaryText('Download')).toBe('sukses 0/0')
    expect(summaryText('Upload')).toBe('sukses 0/0')
    expect(container.querySelector('[data-testid="sync-interrupt"]')).toBeNull()
    expect(toastText()).toContain('Sinkronisasi selesai 100%!')
  }, 15000)
})

describe('gerbang konektivitas intranet', () => {
  it('offline: tombol sinkron disembunyikan, banner + Coba Lagi tampil', async () => {
    let online = false
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!online) throw new TypeError('Failed to fetch')
      return new Response('{}', { status: 200 })
    }))

    await renderScreen()
    await advance(50)

    expect(container.querySelector('[data-testid="sync-button"]')).toBeNull()
    expect(container.querySelector('[data-testid="intranet-banner"]')?.textContent)
      .toContain('Error Jaringan Intranet')
    expect(container.querySelector('[data-testid="retry-connection"]')).not.toBeNull()

    // "Coba Lagi" mem-probe ulang: begitu intranet hidup, tombol muncul lagi.
    online = true
    await act(async () => {
      button('retry-connection').click()
    })
    await advance(50)

    expect(container.querySelector('[data-testid="intranet-banner"]')).toBeNull()
    expect(container.querySelector('[data-testid="sync-button"]')).not.toBeNull()
  })

  it('tamu: indikator "sesi tamu" dan tidak ada tombol sinkronisasi', async () => {
    h.isGuest = true
    await renderScreen()
    await advance(50)

    const indicator = container.querySelector('[data-testid="session-indicator"]')
    expect(indicator?.textContent).toBe('sesi tamu')
    expect(container.querySelector('[data-testid="sync-button"]')).toBeNull()
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
  })

  it('tamu online: tombol tarik kredensial petugas memanggil syncOfficerCredentials', async () => {
    h.isGuest = true
    await renderScreen()
    await advance(50)

    const button = container.querySelector('[data-testid="guest-credentials-button"]') as HTMLButtonElement | null
    expect(button).not.toBeNull()
    expect(button?.textContent).toContain('Tarik Kredensial Petugas')

    await act(async () => {
      button!.click()
    })
    await advance(50)

    expect(s.creds).toHaveBeenCalledTimes(1)
    expect(s.now).not.toHaveBeenCalled()
  })
})
