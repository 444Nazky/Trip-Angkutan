/**
 * Regresi halaman server (mobile) setelah tombol "Refresh" dihapus.
 *
 * Kontrak baru:
 * - Tidak ada lagi tombol Refresh / handler login ulang manual.
 * - Login/relogin selalu membuat sesi baru (ditangani services/auth.ts).
 * - Indikator sesi aktif ringkas: "sesi ok: N rute, M titik" (hijau),
 *   atau "sesi tamu" (netral) untuk tamu.
 * - Tombol Sinkronisasi selalu tampil untuk petugas login, online maupun offline.
 * - Offline: banner "Error Jaringan Intranet" + tombol "Coba Lagi".
 *
 * Semua sumber jaringan dimock; tidak ada panggilan jaringan sungguhan.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen from './EndpointScreen'

const h = vi.hoisted(() => ({ isGuest: false }))

vi.mock('../../services/prefetch', () => ({
  prefetchAllCriticalData: vi.fn().mockResolvedValue({
    success: true,
    routes: [],
    geofencePoints: [],
    tariffs: [],
    errors: [],
  }),
  getStoredTariffs: () => [],
}))

vi.mock('../store', () => ({
  useApp: () => ({ isGuest: h.isGuest }),
}))

vi.mock('../../services/sync', () => ({
  syncNow: async () => ({ synced: 0, failed: 0, reachable: true }),
  syncOfficerCredentials: async () => ({ ok: true, count: 0 }),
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

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  h.isGuest = false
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

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function renderScreen() {
  await act(async () => {
    root.render(<EndpointScreen />)
  })
  await advance(20)
}

function button(testId: string): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Tombol ${testId} tidak ditemukan`)
  return el
}

function indicator(): Element | null {
  return container.querySelector('[data-testid="session-indicator"]')
}

/** Cache rute & titik geofence seperti hasil sinkron sebelumnya. */
function seedSession(routes: number, points: number) {
  localStorage.setItem('trip.routes.v2', JSON.stringify({
    default: Array.from({ length: routes }, (_, i) => ({
      route_from: `A${i}`,
      route_to: `B${i}`,
    })),
  }))
  localStorage.setItem('trip.geofence.points', JSON.stringify(
    Array.from({ length: points }, (_, i) => ({
      id: `g-${i}`,
      name: `Titik ${i}`,
      latitude: -0.1 + i,
      longitude: 100 + i,
    })),
  ))
}

describe('halaman server tanpa tombol Refresh', () => {
  it('tombol Refresh sudah dihapus dari halaman', async () => {
    await renderScreen()

    expect(container.querySelector('[data-testid="refresh-button"]')).toBeNull()
    expect(container.textContent).not.toContain('Refresh')
  })

  it('indikator sesi menampilkan rute & titik dari cache lokal', async () => {
    seedSession(1, 2)
    await renderScreen()

    expect(indicator()?.textContent).toBe('sesi ok: 1 rute, 2 titik')
    expect(indicator()?.className).toContain('text-emerald-600')
  })

  it('tamu: indikator "sesi tamu" netral dan tanpa tombol sinkronisasi', async () => {
    h.isGuest = true
    await renderScreen()

    expect(indicator()?.textContent).toBe('sesi tamu')
    expect(indicator()?.className).toContain('text-slate-500')
    expect(container.querySelector('[data-testid="sync-button"]')).toBeNull()
  })

  it('login + intranet online: tombol Sinkronisasi tampil', async () => {
    await renderScreen()

    expect(container.querySelector('[data-testid="sync-button"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="intranet-banner"]')).toBeNull()
  })

  it('intranet offline: tombol tetap tampil, banner + Coba Lagi tampil', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))

    await renderScreen()

    expect(container.querySelector('[data-testid="sync-button"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="intranet-banner"]')?.textContent)
      .toContain('Error Jaringan Intranet')
    expect(button('retry-connection').textContent).toContain('Coba Lagi')
  })

  it('Coba Lagi mem-probe ulang dan memunculkan tombol sinkron saat pulih', async () => {
    let online = false
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!online) throw new TypeError('Failed to fetch')
      return new Response('{}', { status: 200 })
    }))

    await renderScreen()
    expect(container.querySelector('[data-testid="sync-button"]')).not.toBeNull()

    online = true
    await act(async () => {
      button('retry-connection').click()
    })
    await advance(50)

    expect(container.querySelector('[data-testid="intranet-banner"]')).toBeNull()
    expect(container.querySelector('[data-testid="sync-button"]')).not.toBeNull()
  })

  it('tidak ada em dash pada teks halaman sebelum sinkronisasi', async () => {
    seedSession(1, 2)
    await renderScreen()

    expect(container.textContent ?? '').not.toContain('—')
  })
})
