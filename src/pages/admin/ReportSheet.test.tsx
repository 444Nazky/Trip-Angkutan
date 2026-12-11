/**
 * Render harness — Laporan Spreadsheet (ReportSheet).
 *
 * Yang dijaga: kegagalan memuat ulang tidak boleh meninggalkan baris lama di
 * layar. Dulu baris dari refresh sebelumnya tetap tampil (lengkap dengan baris
 * TOTAL) sementara status berubah menjadi "Offline", sehingga data basi
 * terbaca seperti laporan terkini.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import ReportSheet from './ReportSheet'

const mocks = vi.hoisted(() => ({
  fetchTripReports: vi.fn(),
}))

vi.mock('../../services/trips', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/trips')>()
  return {
    ...actual,
    fetchTripReports: mocks.fetchTripReports,
    fetchReportFilters: vi.fn(async () => ({ golongan: [], vehicleTypes: [] })),
  }
})

vi.mock('../../services/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/auth')>()
  return { ...actual, ensureAdminSession: vi.fn(async () => ({ ok: true })) }
})

vi.mock('../../services/geofences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/geofences')>()
  return { ...actual, fetchGeofenceRules: vi.fn(async () => []) }
})

vi.mock('../../services/xlsx', () => ({ downloadXlsx: vi.fn() }))

const TRIP = {
  id: 'trip-1',
  no_trip: 'TRIP-0001',
  officer_name: 'Petugas Satu',
  created_at: '2026-11-01T02:00:00.000Z',
  started_at: '2026-11-01T01:00:00.000Z',
  completed_at: '2026-11-01T02:00:00.000Z',
  vehicles: [
    {
      id: 'veh-1',
      no_polisi: 'B 1234 XY',
      vehicle_type: 'Truk',
      golongan: 'Lokal',
      has_load: 1,
      tariff_amount: 75000,
      foto_path: null,
    },
  ],
}

;(globalThis as unknown as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true

describe('ReportSheet (gagal muat ulang != data basi)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mocks.fetchTripReports.mockReset()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => { root.unmount() })
    container.remove()
    vi.clearAllMocks()
  })

  async function renderSheet() {
    await act(async () => { root.render(React.createElement(ReportSheet)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  }

  const refreshButton = () =>
    Array.from(container.querySelectorAll('button'))
      .find(b => (b.textContent ?? '').trim().includes('Refresh')) as HTMLButtonElement

  it('menampilkan laporan yang berhasil dimuat', async () => {
    mocks.fetchTripReports.mockResolvedValue([TRIP])
    await renderSheet()

    const body = container.textContent ?? ''
    expect(body).toContain('TRIP-0001')
    expect(body).toContain('B 1234 XY')
    expect(container.querySelector('tfoot')).not.toBeNull()
  })

  it('gagal memuat ulang mengosongkan baris dan baris TOTAL', async () => {
    mocks.fetchTripReports.mockResolvedValueOnce([TRIP])
    await renderSheet()
    expect(container.textContent).toContain('TRIP-0001')

    // Refresh berikutnya gagal: server tidak menjawab.
    mocks.fetchTripReports.mockResolvedValueOnce(null)
    await act(async () => {
      refreshButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    const body = container.textContent ?? ''
    expect(body).toContain('Tidak tersambung ke server')
    // Data lama tidak boleh tertinggal, termasuk total palsu di tfoot.
    expect(body).not.toContain('TRIP-0001')
    expect(body).not.toContain('TOTAL')
    expect(container.querySelector('tfoot')).toBeNull()
  })
})
