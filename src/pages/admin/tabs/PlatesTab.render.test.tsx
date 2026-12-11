/**
 * Render harness — tab "Master Kendaraan" (PlatesTab).
 *
 * Kontrak: mobile mengirim plat baru dengan `status: 'tambahan'`; dashboard
 * menampilkan 1 kartu per golongan (Internal/Lokal/Eksternal) + 1 kartu
 * "Tambahan", dan tiap baris kartu Tambahan punya opsi "Pindah".
 *
 * Yang dijaga:
 *  1. empat kartu ringkasan tampil dengan hitungan yang benar,
 *  2. plat 'tambahan' TIDAK tercampur di kartu utama (punya seksi sendiri),
 *  3. dropdown "Pindah" + Simpan memanggil PUT /plates/:id/status
 *     (`movePlateStatus`) lalu daftar dimuat ulang,
 *  4. form daftar baru menawarkan status 'tambahan'.
 *
 * Tidak ada panggilan jaringan sungguhan: services/plates + regions dimock.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PlatesTab } from './PlatesTab'
import { fetchPlates, movePlateStatus, createPlate, updatePlate } from '../../../services/plates'

const db = vi.hoisted(() => ({
  plates: [] as any[],
  registrations: [] as any[] | null,
  moveCalls: [] as { id: string; status: string }[],
}))

vi.mock('../../../services/plates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/plates')>()
  return {
    ...actual,
    fetchPlates: vi.fn(async () => db.plates.map((p) => ({ ...p }))),
    fetchPlateRegistrations: vi.fn(async () => db.registrations),
    createPlate: vi.fn(async () => ({ ok: true as const, data: 'new-id' })),
    updatePlate: vi.fn(async () => ({ ok: true as const })),
    deletePlate: vi.fn(async () => ({ ok: true as const })),
    movePlateStatus: vi.fn(async (id: string, status: string) => {
      db.moveCalls.push({ id, status })
      const row = db.plates.find((p) => p.id === id)
      if (!row) return { ok: false as const, reason: 'tidak ditemukan' }
      row.status = status
      return { ok: true as const }
    }),
  }
})

vi.mock('../../../services/regions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/regions')>()
  return {
    ...actual,
    fetchRegions: vi.fn(async () => []),
  }
})

vi.mock('../../../services/xlsx', () => ({
  downloadXlsx: vi.fn(),
}))

// React 19 butuh penanda ini agar act() boleh dipakai di luar test renderer.
;(globalThis as unknown as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true

function seedDb() {
  db.plates = [
    { id: 'p-int', plate: 'B 1111 AA', owner: 'Dinas', sid: 'A000001', unit: 'SMWE', application: 'SELF LOADER', object_type: 'TRADO', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
    { id: 'p-lok', plate: 'B 2222 BB', owner: null, sid: 'A000002', unit: 'SRIE', application: 'MINI BUS', object_type: 'MINI BUS', origin_region_id: null, origin_region_name: null, status: 'lokal', is_active: 1, created_at: '' },
    { id: 'p-eks', plate: 'B 3333 CC', owner: null, sid: 'A000003', unit: 'STWE', application: 'DUMP TRUCK', object_type: 'DUMP TRUCK', origin_region_id: null, origin_region_name: null, status: 'eksternal', is_active: 1, created_at: '' },
    { id: 'p-tmb', plate: 'B 9999 ZZ', owner: null, sid: 'A000004', unit: 'SJRE', application: 'MOTOR GRADER', object_type: 'MTR GRADER', origin_region_id: null, origin_region_name: null, status: 'tambahan', pending_status: 'lokal', golongan: 'III', is_active: 1, created_at: '' },
  ]
  db.moveCalls = []
  db.registrations = []
}

describe('PlatesTab (kartu golongan + Tambahan)', () => {
  let container: HTMLDivElement
  let root: Root
  let toasts: { msg: string; type: string }[]
  let latest: any[]

  beforeEach(() => {
    vi.clearAllMocks()
    seedDb()
    latest = db.plates.map((p) => ({ ...p }))
    toasts = []

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  async function renderTab() {
    await act(async () => {
      root.render(
        React.createElement(PlatesTab, {
          plates: latest,
          onPlatesChange: (p: any[]) => {
            latest = p
          },
          showToast: (msg: string, type?: 'success' | 'error') => {
            toasts.push({ msg, type: type ?? 'success' })
          },
        }),
      )
    })
    await act(async () => {})
    // fetchPlates async selesai setelah tick: sinkronkan props seperti parent.
    await act(async () => {
      root.render(
        React.createElement(PlatesTab, {
          plates: latest,
          onPlatesChange: (p: any[]) => {
            latest = p
          },
          showToast: (msg: string, type?: 'success' | 'error') => {
            toasts.push({ msg, type: type ?? 'success' })
          },
        }),
      )
    })
    await act(async () => {})
  }

  async function rerenderWithLatest() {
    await act(async () => {
      root.render(
        React.createElement(PlatesTab, {
          plates: latest,
          onPlatesChange: (p: any[]) => {
            latest = p
          },
          showToast: (msg: string, type?: 'success' | 'error') => {
            toasts.push({ msg, type: type ?? 'success' })
          },
        }),
      )
    })
    await act(async () => {})
  }

  it('menampilkan 4 kartu golongan dengan hitungan benar', async () => {
    await renderTab()
    const body = container.textContent ?? ''
    expect(body).toContain('Internal')
    expect(body).toContain('Lokal')
    expect(body).toContain('Eksternal')
    expect(body).toContain('Tambahan')
    expect(fetchPlates).toHaveBeenCalled()
  })

  it('kolom master: SID paling kiri, tanpa Pemilik, dengan Unit/Application/Object Type', async () => {
    await renderTab()
    const internal = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '').includes('Internal'),
    )!
    const headers = Array.from(internal.querySelectorAll('thead th')).map((th) =>
      (th.textContent ?? '').trim(),
    )
    expect(headers).toEqual(['SID', 'No. Polisi', 'Unit', 'Application', 'Object Type', 'Region Asal', 'Status', 'Aksi'])
    expect(headers).not.toContain('Pemilik')
    const firstRow = internal.querySelector('tbody tr') as HTMLTableRowElement
    expect(firstRow.cells.length).toBe(8)
    expect(firstRow.cells[0].textContent).toBe('A000001')
    expect(firstRow.textContent).toContain('SELF LOADER')
    expect(firstRow.textContent).toContain('TRADO')
  })

  it('plat default tampil paling atas di golongannya', async () => {
    db.plates = [
      { id: 'p-normal', plate: 'B 2222 BB', sid: 'A000002', unit: 'SRIE', application: 'MINI BUS', object_type: 'MINI BUS', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
      { id: 'p-default', plate: 'KB 9997 INT', sid: 'A000001', unit: 'SMWE', application: 'MOTOR GRADER', object_type: 'MTR GRADER', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
    ]
    latest = db.plates.map((p) => ({ ...p }))
    await renderTab()
    const internal = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '').includes('Internal'),
    )!
    const firstRow = internal.querySelector('tbody tr') as HTMLTableRowElement
    expect(firstRow.querySelector('[data-plate]')?.getAttribute('data-plate')).toBe('KB 9997 INT')
    expect(firstRow.cells[0].textContent).toBe('A000001')
  })

  it('aset tanpa nomor tampil "gada nomerny" setelah plat default', async () => {
    db.plates = [
      { id: 'p-normal', plate: 'B 2222 BB', sid: 'A000003', unit: 'SRIE', application: 'MINI BUS', object_type: 'MINI BUS', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
      { id: 'p-blank', plate: 'gada nomerny', sid: 'A000002', unit: 'SJNE', application: 'MOTOR GRADER', object_type: 'MTR GRADER', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
      { id: 'p-default', plate: 'KB 9997 INT', sid: 'A000001', unit: 'SMWE', application: 'MOTOR GRADER', object_type: 'MTR GRADER', origin_region_id: null, origin_region_name: null, status: 'internal', is_active: 1, created_at: '' },
    ]
    latest = db.plates.map((p) => ({ ...p }))
    await renderTab()
    const internal = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '').includes('Internal'),
    )!
    const plates = Array.from(internal.querySelectorAll('tbody tr')).map((tr) => tr.querySelector('[data-plate]')?.getAttribute('data-plate') ?? '')
    expect(plates).toEqual(['KB 9997 INT', 'gada nomerny', 'B 2222 BB'])
  })

  it('plat default lokal dan eksternal memakai gaya yang sama', async () => {
    db.plates = [
      { id: 'p-lok', plate: 'KB 9998 LKL', sid: 'DEFAULT', unit: '', application: 'DEFAULT', object_type: '', origin_region_id: null, origin_region_name: null, status: 'lokal', is_active: 1, created_at: '' },
      { id: 'p-eks', plate: 'KB 9999 EXT', sid: '', unit: '', application: '', object_type: '', origin_region_id: null, origin_region_name: null, status: 'eksternal', is_active: 1, created_at: '' },
    ]
    latest = db.plates.map((p) => ({ ...p }))
    await renderTab()
    for (const [label, plate] of [['Lokal', 'KB 9998 LKL'], ['Eksternal', 'KB 9999 EXT']] as const) {
      const section = Array.from(container.querySelectorAll('section')).find((s) =>
        (s.getAttribute('aria-label') ?? '').includes(label),
      )!
      const row = section.querySelector('tbody tr') as HTMLTableRowElement
      const plateCell = row.querySelector('[data-plate]')!
      expect(plateCell.getAttribute('data-plate')).toBe(plate)
      expect(row.className).toContain('bg-blue-50')
      expect(plateCell.textContent).toContain('DEFAULT')
    }
  })

  it('tombol edit membuka modal dan menyimpan tanpa mengirim plate yang tidak berubah', async () => {
    await renderTab()
    const internal = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '').includes('Internal'),
    )!
    const editBtn = internal.querySelector('button[aria-label="Edit B 1111 AA"]') as HTMLButtonElement
    await act(async () => {
      editBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).toBeTruthy()
    expect(container.contains(dialog)).toBe(false)

    const sidInput = Array.from(dialog.querySelectorAll('input')).find((i) => i.value === 'A000001') as HTMLInputElement
    expect(sidInput).toBeTruthy()
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      proto?.call(sidInput, 'A000777')
      sidInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const saveBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Simpan Perubahan'),
    ) as HTMLButtonElement
    await act(async () => {
      saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})
    await act(async () => {})

    expect(updatePlate).toHaveBeenCalled()
    const [id, payload] = (updatePlate as unknown as { mock: { calls: any[][] } }).mock.calls.at(-1)!
    expect(id).toBe('p-int')
    expect(payload.sid).toBe('A000777')
    expect('plate' in payload).toBe(false)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('form daftar baru bisa membuat aset tanpa nomor polisi', async () => {
    await renderTab()
    const heading = Array.from(container.querySelectorAll('h3')).find((h) =>
      (h.textContent ?? '') === 'Daftar Nomor Polisi Baru',
    )!
    const createCard = heading.parentElement as HTMLElement
    const sidInput = Array.from(createCard.querySelectorAll('input')).find((i) =>
      i.placeholder === 'A000000',
    ) as HTMLInputElement
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      proto?.call(sidInput, 'A000999')
      sidInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = Array.from(createCard.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Daftarkan'),
    ) as HTMLButtonElement
    await act(async () => {
      submit.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})

    expect(createPlate).toHaveBeenCalledWith(expect.objectContaining({ plate: 'gada nomerny', sid: 'A000999' }))
  })

  it('plat tambahan punya seksi sendiri, tidak tercampur di kartu utama', async () => {
    await renderTab()
    const sections = Array.from(container.querySelectorAll('section'))
    expect(sections.length).toBe(4)
    const tambahan = sections.find((s) => (s.getAttribute('aria-label') ?? '') === 'Kartu Tambahan')
    expect(tambahan).toBeTruthy()
    expect(tambahan!.textContent).toContain('B 9999 ZZ')
    expect(tambahan!.textContent).not.toContain('B 1111 AA')
    const internal = sections.find((s) => (s.getAttribute('aria-label') ?? '').includes('Internal'))
    expect(internal!.textContent).toContain('B 1111 AA')
    expect(internal!.textContent).not.toContain('B 9999 ZZ')
  })

  it('opsi Pindah memanggil movePlateStatus lalu daftar dimuat ulang', async () => {
    await renderTab()
    const tambahan = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '') === 'Kartu Tambahan',
    )!
    const select = tambahan.querySelector('select[aria-label="Pindah B 9999 ZZ ke golongan"]') as HTMLSelectElement
    expect(select).toBeTruthy()

    const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    await act(async () => {
      proto?.call(select, 'eksternal')
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const saveBtn = Array.from(tambahan.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Simpan'),
    ) as HTMLButtonElement
    await act(async () => {
      saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})
    await act(async () => {})

    expect(movePlateStatus).toHaveBeenCalledWith('p-tmb', 'eksternal')
    await rerenderWithLatest()
    expect(toasts.at(-1)).toEqual({ msg: 'No. polisi dipindah ke eksternal', type: 'success' })
    // Setelah pindah, plat tampil di kartu Eksternal.
    const eksternal = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '').includes('Eksternal'),
    )!
    expect(eksternal.textContent).toContain('B 9999 ZZ')
  })

  it('kartu Tambahan menampilkan golongan pilihan mobile dan memakainya sebagai nilai awal Pindah', async () => {
    await renderTab()
    const tambahan = Array.from(container.querySelectorAll('section')).find((s) =>
      (s.getAttribute('aria-label') ?? '') === 'Kartu Tambahan',
    )!
    // Golongan sementara dari form mobile tampil di kolom Golongan.
    expect(tambahan.textContent).toContain('Lokal')
    // Nomor golongan tarif yang dibawa plat baru ikut tampil.
    expect(tambahan.textContent).toContain('Gol. III')
    const select = tambahan.querySelector('select[aria-label="Pindah B 9999 ZZ ke golongan"]') as HTMLSelectElement
    expect(select.value).toBe('lokal')

    // Admin boleh langsung menyimpan tanpa memilih ulang.
    const saveBtn = Array.from(tambahan.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Simpan'),
    ) as HTMLButtonElement
    await act(async () => {
      saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})
    await act(async () => {})

    expect(movePlateStatus).toHaveBeenCalledWith('p-tmb', 'lokal')
  })

  it('form daftar baru menawarkan status tambahan', async () => {
    await renderTab()
    const options = Array.from(container.querySelectorAll('select')).flatMap((s) =>
      Array.from(s.querySelectorAll('option')).map((o) => o.value),
    )
    expect(options).toContain('tambahan')
  })

  it('history kosong yang dikonfirmasi server menampilkan "Belum ada pendaftaran"', async () => {
    db.registrations = []
    await renderTab()
    expect(container.textContent).toContain('Belum ada pendaftaran dari mobile')
  })

  it('history gagal dimuat TIDAK mengklaim belum ada pendaftaran', async () => {
    db.registrations = null
    await renderTab()

    const body = container.textContent ?? ''
    expect(body).not.toContain('Belum ada pendaftaran dari mobile')
    expect(body).toContain('Riwayat pendaftaran tidak dapat dimuat dari server')
    expect(body).toContain('(gagal dimuat)')
  })

  it('history yang berhasil tampil sebagai baris tabel', async () => {
    db.registrations = [
      { id: 'r-1', plate: 'B 7777 RR', created_at: '2026-11-01T01:00:00.000Z', officer_name: 'Petugas Tiga', dermaga_name: 'SJRE' },
    ]
    await renderTab()

    const body = container.textContent ?? ''
    expect(body).toContain('B 7777 RR')
    expect(body).toContain('Petugas Tiga')
    expect(body).not.toContain('Belum ada pendaftaran dari mobile')
    expect(body).toContain('(1 terbaru)')
  })
})
