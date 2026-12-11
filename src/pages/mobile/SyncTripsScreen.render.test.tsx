import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const h = vi.hoisted(() => ({}))

vi.mock('../store', () => ({
  useApp: () => ({
    trips: [{
      id: 'TRIP-1',
      officer: '',
      officerId: 'o1',
      routeFrom: 'Sabang',
      routeTo: 'Sijere',
      route: 'SBDZ-SJRE',
      date: '2026-10-30',
      time: '08:00',
      vehicles: [],
      load: 'Ada Muatan',
      synced: false,
      canceled: false,
    }],
    officers: [{ id: 'o1', name: 'Petugas Satu' }],
    officer: { id: 'o-current', name: 'Petugas Aktif' },
    setDetailTripId: () => {},
  }),
}))

vi.mock('../../services/sync', () => ({
  classifyTripSync: () => ({ state: 'pending' }),
  onSyncQueueChange: () => () => {},
}))

vi.mock('../data', () => ({
  activeRoutes: () => h.routes,
}))

import SyncTripsScreen from './SyncTripsScreen'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  h.routes = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('daftar trip belum tersinkron', () => {
  it('memakai petugas milik trip, bukan nama sesi HP yang sedang aktif', async () => {
    await act(async () => { root.render(<SyncTripsScreen go={() => {}} onBack={() => {}} />) })

    expect(container.textContent).toContain('Petugas Satu')
    expect(container.textContent).not.toContain('Petugas Aktif')
  })
})
