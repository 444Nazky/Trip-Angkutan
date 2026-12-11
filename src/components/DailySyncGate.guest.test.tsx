import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import DailySyncGate from './DailySyncGate'

/* Kontrak: gerbang "Wajib Sinkron Hari Ini" tidak pernah tampil di mode tamu. */

const h = vi.hoisted(() => ({ isGuest: false }))

vi.mock('../pages/store', () => ({
  useApp: () => ({ isGuest: h.isGuest, refreshOfficers: vi.fn() }),
}))

vi.mock('../services/auth', () => ({
  getStoredOfficer: () => ({ id: 'o1', name: 'Petugas' }),
}))

vi.mock('../services/sync', () => ({ syncNow: vi.fn() }))
vi.mock('../services/prefetch', () => ({ prefetchAllCriticalData: vi.fn() }))
vi.mock('../services/syncPolicy', () => ({
  needsDailySync: () => true,
  markSyncedToday: vi.fn(),
  todayKey: () => '2026-12-11',
}))

const TITLE = 'Wajib Sinkron Hari Ini'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (isGuest: boolean) => {
  h.isGuest = isGuest
  await act(async () => { root.render(<DailySyncGate />) })
}

describe('DailySyncGate mode tamu', () => {
  it('tidak menampilkan gerbang saat tamu', async () => {
    await render(true)
    expect(container.textContent).not.toContain(TITLE)
  })

  it('menampilkan gerbang untuk petugas yang login', async () => {
    await render(false)
    expect(container.textContent).toContain(TITLE)
  })
})
