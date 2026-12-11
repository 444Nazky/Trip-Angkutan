/**
 * Render harness — halaman server (Endpoint) di aplikasi mobile.
 *
 * Yang diuji:
 *  1. Halaman server mobile menyisakan DUA tombol saja: "Simpan &
 *     Terapkan" dan "Tes Koneksi".
 *  2. Tombol yang mengulang fungsi "Simpan & Terapkan" ("Reset ke Default"
 *     dan "Simpan tanpa tes") TIDAK lagi tampil di halaman mobile.
 *  3. Tombol "Refresh" lama sudah dihapus permanen.
 *  4. Indikator sesi ringkas tampil di atas halaman.
 *
 * Dashboard admin memakai komponen yang sama (EndpointPicker) dengan
 * `showExtraActions` default `true`, jadi kedua tombol itu masih ada di
 * tab Endpoint admin — perilaku itu tidak diuji di sini.
 *
 * Semua sumber jaringan dimock; tidak ada panggilan jaringan sungguhan.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import EndpointScreen from './EndpointScreen'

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
})

async function renderScreen() {
  await act(async () => {
    root.render(<EndpointScreen />)
  })
  await act(async () => {
    await new Promise(r => setTimeout(r, 20))
  })
}

describe('halaman server (mobile)', () => {
  it('menyisakan tombol Simpan & Terapkan dan Tes Koneksi', async () => {
    await renderScreen()

    expect(container.textContent).toContain('Simpan & Terapkan')
    expect(container.textContent).toContain('Tes Koneksi')
  })

  it('tidak menampilkan tombol yang mengulang fungsi Simpan & Terapkan', async () => {
    await renderScreen()

    expect(container.textContent).not.toContain('Reset ke Default')
    expect(container.textContent).not.toContain('Simpan tanpa tes')
    expect(container.textContent).not.toContain('Kembali ke Profil')
  })

  it('tidak menampilkan tombol Refresh lama', async () => {
    await renderScreen()

    expect(container.querySelector('[data-testid="refresh-button"]')).toBeNull()
    expect(container.textContent).not.toContain('Refresh')
  })

  it('menampilkan indikator sesi ringkas di atas halaman', async () => {
    await renderScreen()

    const indicator = container.querySelector('[data-testid="session-indicator"]')
    expect(indicator).not.toBeNull()
    expect(indicator?.textContent).toContain('sesi ok:')
  })

  it('tidak menampilkan input URL manual, tapi punya tombol edit server', async () => {
    await renderScreen()

    expect(container.textContent).not.toContain('URL manual')
    expect(container.querySelector('[aria-label="Edit server"]')).not.toBeNull()
  })

  it('tidak menampilkan indikator progres fraksi sebelum sinkronisasi', async () => {
    await renderScreen()

    expect(container.querySelector('[data-testid="sync-result-card"]')).toBeNull()
    expect(container.querySelectorAll('[data-testid="fraction"]').length).toBe(0)
  })

  it('tidak ada simbol % sebelum sinkronisasi', async () => {
    await renderScreen()

    expect(container.textContent).not.toContain('%')
  })
})
