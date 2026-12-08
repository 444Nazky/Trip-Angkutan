/**
 * Alur hasil Sinkronisasi di halaman server (mobile).
 *
 * Prefetch dimock: tidak ada panggilan jaringan sungguhan. Cache master
 * dikosongkan tiap test sehingga sidik jari sebelum/sesudah sama dan jalur
 * "Data Sudah Terbaru" yang diuji.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen from './EndpointScreen'

const { prefetchMock } = vi.hoisted(() => ({ prefetchMock: vi.fn() }))

vi.mock('../../services/prefetch', () => ({
  prefetchAllCriticalData: prefetchMock,
  getStoredTariffs: () => [],
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  localStorage.clear()
  prefetchMock.mockResolvedValue({
    success: true,
    routes: [],
    geofencePoints: [],
    tariffs: [],
    errors: [],
  })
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
    root.render(<EndpointScreen />)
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

    expect(container.textContent).toContain('Menyinkronkan Data...')
    expect(container.textContent).toContain('Memeriksa pembaruan data dari server...')

    const refreshButton = container.querySelector<HTMLButtonElement>('[data-testid="refresh-button"]')
    expect(syncButton!.disabled).toBe(true)
    expect(refreshButton!.disabled).toBe(true)
    expect(syncButton!.textContent).toContain('Menyinkronkan...')
  })

  it('menampilkan Data Sudah Terbaru dan mengaktifkan tombol lagi saat tidak ada perubahan', async () => {
    await renderScreen()

    const syncButton = container.querySelector<HTMLButtonElement>('[data-testid="sync-button"]')
    await act(async () => {
      syncButton!.click()
    })

    await act(async () => {
      await new Promise(r => setTimeout(r, 2200))
    })

    expect(container.textContent).toContain('Sinkronisasi Selesai')
    expect(container.textContent).toContain('Data Sudah Terbaru')
    expect(container.textContent).toContain(
      'Belum ada perubahan baru. Seluruh data rute, dermaga, dan konfigurasi sudah sinkron dengan Admin Dashboard.',
    )
    expect(container.textContent).toContain('Terakhir dicek')

    const refreshButton = container.querySelector<HTMLButtonElement>('[data-testid="refresh-button"]')
    expect(syncButton!.disabled).toBe(false)
    expect(refreshButton!.disabled).toBe(false)
    expect(syncButton!.textContent).toContain('Sinkronisasi')
  })
})
