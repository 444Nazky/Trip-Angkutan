/**
 * Alur hasil Sinkronisasi di halaman server (mobile).
 *
 * Prefetch + sync di-mock: tidak ada panggilan jaringan sungguhan. Cache master
 * dikosongkan tiap test sehingga sidik jari sebelum/sesudah sama dan jalur
 * "terbaru" yang diuji (kecuali mock menulis cache untuk jalur berubah).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen from './EndpointScreen'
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

describe('sinkronisasi dari Admin Dashboard (mobile)', () => {
  it('menonaktifkan kedua tombol dan menampilkan kartu progres saat berjalan', async () => {
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    expect(syncButton).not.toBeNull()

    await act(async () => {
      syncButton!.click()
    })

    expect(container.textContent).toContain('sinkron...')
    expect(container.textContent).toContain('cek server...')

    const refreshButton = container.querySelector<HTMLButtonElement>('[data-testid="refresh-button"]')
    expect(syncButton!.disabled).toBe(true)
    expect(refreshButton!.disabled).toBe(true)
    expect(syncButton!.textContent).toContain('sinkron...')
  })

  it('menampilkan terbaru dan mengaktifkan tombol lagi saat tidak ada perubahan', async () => {
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    await act(async () => {
      syncButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2200))
    })

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(s.now).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('sukses')
    expect(container.textContent).toContain('terbaru')
    expect(container.textContent).toContain(
      'tidak ada perubahan',
    )
    expect(container.textContent).toContain('cek ')
    expect(container.textContent).toContain('sukses 0/0')

    const refreshButton = container.querySelector<HTMLButtonElement>('[data-testid="refresh-button"]')
    expect(syncButton!.disabled).toBe(false)
    expect(refreshButton!.disabled).toBe(false)
    expect(syncButton!.textContent).toContain('Sinkronisasi')
  })

  it('mode tamu: hanya tarik kredensial petugas lalu ke Profil', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: true, count: 2 })
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    await act(async () => {
      syncButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2500))
    })

    expect(s.creds).toHaveBeenCalledTimes(1)
    expect(prefetchMock).not.toHaveBeenCalled()
    expect(s.now).not.toHaveBeenCalled()
    expect(container.textContent).toContain('2 petugas dari master petugas')
    expect(container.textContent).toContain('sukses 2/2')
    expect(goMock).toHaveBeenCalledWith('profile')
  })

  it('mode tamu gagal: tampilkan gagal dan tidak ke Profil', async () => {
    h.isGuest = true
    s.creds.mockResolvedValue({ ok: false, count: 0, error: 'sambungan terputus, coba lagi' })
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    await act(async () => {
      syncButton!.click()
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

  it('login: unduh operasional + upload trip, gagal tengah tampilkan fraksi', async () => {
    prefetchMock.mockImplementation(async () => {
      localStorage.setItem('trip.routes.v2', JSON.stringify({
        dock1: [{ id: 'r1', name: 'A → B', route_from: 'A', route_to: 'B' }],
      }))
      return {
        success: true,
        routes: [{ code: 'A-B', from: 'A', to: 'B', label: 'A-B', dermagaId: 'dock1' }],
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
    s.now.mockResolvedValue({ synced: 1, failed: 1, reachable: false })
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    await act(async () => {
      syncButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 9500))
    })

    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(s.now).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('2 petugas dari master petugas')
    expect(container.textContent).toContain('rute dari master rute')
    expect(container.textContent).toContain('gagal 1/2, sambungan terputus, coba lagi')
    expect(goMock).not.toHaveBeenCalled()
  }, 15000)
})
