/**
 * Render harness — Restore Data Mobile (RestoreMobileTab).
 *
 * Yang dijaga: server bisa membalas 200 dengan body kosong. Body kosong itu
 * bukan bukti bahwa arsip sudah kosong atau restore berhasil, jadi tidak boleh
 * dirender sebagai klaim sukses.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RestoreMobileTab } from './RestoreMobileTab'

const mocks = vi.hoisted(() => ({
  postMultipart: vi.fn(),
}))

vi.mock('../../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/api')>()
  return { ...actual, api: { ...actual.api, postMultipart: mocks.postMultipart } }
})

const PREVIEW_TRIP = {
  clientTripId: 'client-1',
  tripCode: 'TRIP-0001',
  officer: 'Petugas Satu',
  completedAt: '2026-11-01T02:00:00.000Z',
  routeFrom: 'SJRE',
  routeTo: 'SBDZ',
  statusMuatan: 'muatan',
  vehicleCount: 1,
  photoCount: 1,
  tariffTotal: 75000,
  exists: false,
}

;(globalThis as unknown as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true

describe('RestoreMobileTab (200 kosong != sukses)', () => {
  let container: HTMLDivElement
  let root: Root
  let toasts: { msg: string; type: string }[]

  beforeEach(() => {
    mocks.postMultipart.mockReset()
    toasts = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => { root.unmount() })
    container.remove()
    vi.clearAllMocks()
  })

  async function renderTab() {
    await act(async () => {
      root.render(
        React.createElement(RestoreMobileTab, {
          showToast: (msg: string, type?: 'success' | 'error') => {
            toasts.push({ msg, type: type ?? 'success' })
          },
        }),
      )
    })
    await act(async () => {})
  }

  async function pickArchive(name = 'export_trip_2026.zip') {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['zip-bytes'], name, { type: 'application/zip' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  }

  const buttonContaining = (text: string) =>
    Array.from(container.querySelectorAll('button'))
      .find(b => (b.textContent ?? '').includes(text)) as HTMLButtonElement | undefined

  it('pratinjau 200 tanpa array trips tampil sebagai error, bukan arsip kosong', async () => {
    mocks.postMultipart.mockResolvedValue({ ok: true, data: {} })
    await renderTab()
    await pickArchive()

    const body = container.textContent ?? ''
    expect(body).toContain('Server tidak mengembalikan daftar trip dari arsip ini.')
    expect(body).not.toContain('Arsip ini tidak berisi trip')
    expect(body).not.toContain('Semua trip di arsip sudah direstore')
  })

  it('pratinjau dengan array trips kosong adalah arsip kosong yang nyata', async () => {
    mocks.postMultipart.mockResolvedValue({ ok: true, data: { trips: [] } })
    await renderTab()
    await pickArchive()

    expect(container.textContent).toContain('Arsip ini tidak berisi trip yang bisa direstore.')
  })

  it('restore 200 tanpa success tidak diklaim berhasil', async () => {
    mocks.postMultipart
      .mockResolvedValueOnce({ ok: true, data: { trips: [PREVIEW_TRIP] } })
      .mockResolvedValueOnce({ ok: true, data: {} })
    await renderTab()
    await pickArchive()

    expect(container.textContent).toContain('TRIP-0001')
    await act(async () => {
      buttonContaining('Restore Semua')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    const body = container.textContent ?? ''
    expect(body).toContain('Server tidak mengonfirmasi hasil restore')
    expect(body).not.toContain('Restore berhasil')
    expect(toasts.at(-1)?.type).toBe('error')
  })

  it('restore dengan success true dan jumlah trip ditampilkan sebagai berhasil', async () => {
    mocks.postMultipart
      .mockResolvedValueOnce({ ok: true, data: { trips: [PREVIEW_TRIP] } })
      .mockResolvedValueOnce({
        ok: true,
        data: { success: true, trips: 1, created: 1, updated: 0, vehicles: 1, photos: 1 },
      })
    await renderTab()
    await pickArchive()

    await act(async () => {
      buttonContaining('Restore Semua')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    const body = container.textContent ?? ''
    expect(body).toContain('Restore berhasil')
    expect(toasts.at(-1)).toEqual({ msg: 'Restore selesai: 1 trip dipulihkan', type: 'success' })
  })
})
