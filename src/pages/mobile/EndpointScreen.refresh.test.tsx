/**
 * Regresi tombol "Refresh" di halaman server (mobile).
 *
 * Bug lapangan: Refresh hanya memanggil `renewSessionIfNeeded()` yang langsung
 * `true` selama ADA string token — walau token itu sudah ditolak server
 * (401/403). Akibatnya tombol terlihat sukses, tetapi prefetch tetap gagal.
 *
 * Test ini membuktikan Refresh SELALU mencoba login ulang nyata
 * (`refreshBackendSession`) lebih dulu, punya fallback yang jujur saat gagal,
 * dan hanya menjalankan prefetch setelah sesi benar-benar diperbarui.
 *
 * Semua sumber jaringan dimock; tidak ada panggilan jaringan sungguhan.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen from './EndpointScreen'

const { refreshMock, renewMock, prefetchMock } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  renewMock: vi.fn(),
  prefetchMock: vi.fn(),
}))

vi.mock('../../services/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/auth')>()
  return {
    ...actual,
    refreshBackendSession: refreshMock,
    renewSessionIfNeeded: renewMock,
  }
})

vi.mock('../../services/prefetch', () => ({
  prefetchAllCriticalData: prefetchMock,
  getStoredTariffs: () => [],
}))

vi.mock('../store', () => ({
  useApp: () => ({ isGuest: false }),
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
  localStorage.clear()
  // Token basi hadir: kondisi persis yang dulu membuat Refresh "sukses" palsu.
  localStorage.setItem('trip.auth.token.v2', 'token-basi')
  refreshMock.mockReset()
  renewMock.mockReset()
  prefetchMock.mockReset().mockResolvedValue({
    success: true,
    routes: [{ code: 'A-B', from: 'A', to: 'B', label: 'A-B' }],
    geofencePoints: [{ id: 'g-1' }, { id: 'g-2' }],
    tariffs: [],
    errors: [],
  })
  refreshMock.mockResolvedValue(true)
  renewMock.mockResolvedValue(false)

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

function button(testId: string): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Tombol ${testId} tidak ditemukan`)
  return el
}

async function clickRefresh() {
  await act(async () => {
    button('refresh-button').click()
  })
}

describe('Refresh sesi di halaman server (mobile)', () => {
  it('memaksa login ulang lewat refreshBackendSession walau token sudah ada', async () => {
    await renderScreen()
    await clickRefresh()

    expect(refreshMock).toHaveBeenCalledTimes(1)
    // Login ulang nyata berhasil → tidak perlu jalur renew lama.
    expect(renewMock).not.toHaveBeenCalled()
    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(container.textContent).toContain('sesi ok: 1 rute, 2 titik')
  })

  it('fallback ke renewSessionIfNeeded saat tidak ada PIN/kredensial tersimpan', async () => {
    refreshMock.mockResolvedValue(false)
    renewMock.mockResolvedValue(true)

    await renderScreen()
    await clickRefresh()

    expect(refreshMock).toHaveBeenCalledTimes(1)
    expect(renewMock).toHaveBeenCalledTimes(1)
    expect(prefetchMock).toHaveBeenCalledWith({ force: true })
    expect(container.textContent).toContain('sesi ok: 1 rute, 2 titik')
  })

  it('tidak mengklaim sukses bila sesi tetap tidak valid — prefetch tidak dijalankan', async () => {
    refreshMock.mockResolvedValue(false)
    renewMock.mockResolvedValue(false)

    await renderScreen()
    await clickRefresh()

    expect(prefetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('sesi habis, login PIN lagi')
    expect(container.textContent).not.toContain('sesi ok:')
  })

  it('menonaktifkan Refresh, Unduh, dan Upload selama refresh berjalan', async () => {
    let resolveRefresh: (value: boolean) => void = () => {}
    refreshMock.mockImplementation(() => new Promise<boolean>(resolve => {
      resolveRefresh = resolve
    }))

    await renderScreen()
    await clickRefresh()

    expect(button('refresh-button').disabled).toBe(true)
    expect(button('download-button').disabled).toBe(true)
    expect(button('upload-button').disabled).toBe(true)
    expect(button('refresh-button').textContent).toContain('Memproses…')

    await act(async () => {
      resolveRefresh(true)
      await new Promise(r => setTimeout(r, 0))
    })

    expect(button('refresh-button').disabled).toBe(false)
    expect(button('download-button').disabled).toBe(false)
    expect(button('upload-button').disabled).toBe(false)
  })

  it('refresh sukses tidak memunculkan kartu progres fraksi/%', async () => {
    await renderScreen()
    await clickRefresh()

    expect(container.textContent).toContain('sesi ok: 1 rute, 2 titik')
    expect(container.querySelector('[data-testid="sync-result-card"]')).toBeNull()
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBe(0)
    expect(container.textContent).not.toContain('%')
  })
})
