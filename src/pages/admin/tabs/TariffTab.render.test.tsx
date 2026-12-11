/**
 * Render harness — tab "Master Tarif" (TariffTab).
 *
 * Fokus test ini:
 *   1. accordion tabel tarif per region harus **terbuka secara default** saat
 *      halaman dimuat (tidak perlu klik "Tampilkan" satu per satu),
 *   2. sel nominal bersifat read-only — mengubah nominal hanya lewat tombol
 *      pensil di kolom "Aksi", bukan dengan mengklik angka,
 *   3. tombol hapus benar-benar mengeluarkan jenis kendaraan dari region
 *      (bukan hanya menampilkannya lagi dengan Rp 0),
 *   4. region tanpa baris tersimpan menampilkan keterangan, bukan daftar jenis
 *      bernominal Rp 0.
 *
 * Tidak ada panggilan jaringan sungguhan: service `services/tariffs` dimock.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TariffTab } from './TariffTab'
import {
  deleteRegionTariffRow,
  fetchRegionTariffs,
  upsertRegionTariffRow,
} from '../../../services/tariffs'
import { fetchVehicleTypes } from '../../../services/vehicleTypes'

const regionRows = vi.hoisted(() => ({
  list: [] as any[],
}))

/**
 * Master jenis kendaraan di database.
 *
 * Dulu tab ini punya daftar jenis hardcode di dalam kodenya sendiri, jadi
 * dashboard admin dan aplikasi petugas bisa punya pilihan yang berbeda.
 * Sekarang daftarnya dibaca dari database - test ini memock "database" itu.
 */
const MASTER_TYPES = [
  { id: 'vt-1', name: 'Motor', key: 'motor', sortOrder: 1, isActive: true },
  { id: 'vt-2', name: 'Mobil', key: 'mobil', sortOrder: 2, isActive: true },
  { id: 'vt-3', name: 'Truk Kecil', key: 'trukkecil', sortOrder: 3, isActive: true },
  { id: 'vt-4', name: 'Truk Sedang', key: 'truksedang', sortOrder: 4, isActive: true },
  { id: 'vt-5', name: 'Truk Besar', key: 'trukbesar', sortOrder: 5, isActive: true },
]

vi.mock('../../../services/vehicleTypes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/vehicleTypes')>()
  return {
    ...actual,
    fetchVehicleTypes: vi.fn(async () => MASTER_TYPES.map((t) => ({ ...t }))),
  }
})

vi.mock('../../../services/tariffs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/tariffs')>()
  return {
    ...actual,
    fetchRegionTariffs: vi.fn(async () => (regionRows.list as any[]).map((r) => ({ ...r }))),
    // Simpan sel: default sukses; test tertentu menggantinya dengan rejection.
    upsertRegionTariffRow: vi.fn(async () => ({ ok: true })),
    // Hapus baris tarif: hilangkan jenis dari region di "database" palsu ini,
    // persis seperti endpoint DELETE /region-tariffs/:id/rows/:type.
    deleteRegionTariffRow: vi.fn(async (regionId: string, vehicleType: string) => {
      regionRows.list = regionRows.list.map((r) => {
        if (String(r.id) !== String(regionId)) return r
        return {
          ...r,
          rows: (r.rows ?? []).filter(
            (o: any) => String(o.vehicleType).toLowerCase() !== vehicleType.toLowerCase(),
          ),
        }
      })
      return { ok: true }
    }),
  }
})

// React 19 butuh penanda ini agar act() boleh dipakai di luar test renderer.
;(globalThis as unknown as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true

const REGION_BADAU = {
  id: 'r-badau',
  name: 'Badau',
  code: 'BADAU',
  lokal_tariff: 15000,
  lokal_active: 1,
  eksternal_tariff: null,
  eksternal_active: null,
  rows: [
    { vehicleType: 'Truk Besar', lokalTariff: 15000, muatanTariff: 50000, kosongTariff: 50000, isActive: 1 },
    { vehicleType: 'Motor', lokalTariff: 15000, muatanTariff: 50000, kosongTariff: 50000, isActive: 1 },
  ],
}

const REGION_BELITUNG = {
  id: 'r-belitung',
  name: 'Belitung',
  code: 'BLT',
  lokal_tariff: null,
  lokal_active: null,
  eksternal_tariff: null,
  eksternal_active: null,
  // Ejaan huruf kecil: baris lama di database.
  rows: [{ vehicleType: 'motor', lokalTariff: 0, muatanTariff: 45000, kosongTariff: 40000, isActive: 1 }],
}

/** Region yang belum punya satu pun baris tarif. */
const REGION_SEJIRAM = {
  id: 'r-sejiram',
  name: 'Sejiram',
  code: 'SJR',
  lokal_tariff: 0,
  lokal_active: 0,
  eksternal_tariff: null,
  eksternal_active: null,
  rows: [],
}

/** Total baris tarif yang tampil = jumlah baris tersimpan di semua region. */
const ROWS_TOTAL =
  REGION_BADAU.rows.length + REGION_BELITUNG.rows.length + REGION_SEJIRAM.rows.length

describe('TariffTab (accordion per region)', () => {
  let container: HTMLDivElement
  let root: Root
  let toasts: { msg: string; type: string }[]

  beforeEach(() => {
    vi.clearAllMocks()
    toasts = []
    regionRows.list = [
      { ...REGION_BADAU, rows: REGION_BADAU.rows.map((r) => ({ ...r })) },
      { ...REGION_BELITUNG, rows: REGION_BELITUNG.rows.map((r) => ({ ...r })) },
      { ...REGION_SEJIRAM, rows: [] },
    ]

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
        React.createElement(TariffTab, {
          serverState: 'online' as const,
          showToast: (msg: string, type?: 'success' | 'error') => {
            toasts.push({ msg, type: type ?? 'success' })
          },
        }),
      )
    })
    // Flush kedua: fetchRegionTariffs baru selesai setelah tick berikutnya.
    await act(async () => {})
  }

  /** Baris header region (tombol yang Expansion) */
  function regionHeader(text: string): HTMLTableRowElement | undefined {
    return Array.from(container.querySelectorAll('tbody tr')).find(
      (tr) => (tr.textContent ?? '').includes(`Region ${text}`),
    ) as HTMLTableRowElement | undefined
  }

  /** Baris tarif (punya tombol "Edit tarif"); hanya ada kalau region TERBUKA. */
  function tariffRows(): HTMLTableRowElement[] {
    return Array.from(container.querySelectorAll('tbody tr')).filter((tr) =>
      tr.querySelector('[title="Edit tarif"]'),
    ) as HTMLTableRowElement[]
  }

  /** Baris tarif untuk satu jenis kendaraan. */
  function tariffRowForType(label: string): HTMLTableRowElement | undefined {
    return tariffRows().find((tr) =>
      (tr.querySelector('td')?.textContent ?? '').includes(label),
    )
  }

  async function click(el: HTMLElement | undefined) {
    expect(el).toBeTruthy()
    await act(async () => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})
  }

  async function setValue(el: HTMLInputElement | undefined, value: string) {
    expect(el).toBeTruthy()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(el, value)
    await act(async () => {
      el!.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('membuka SEMUA region secara default tanpa perlu klik "Tampilkan"', async () => {
    await renderTab()

    expect(fetchRegionTariffs).toHaveBeenCalled()
    const body = container.textContent ?? ''
    expect(body).toContain('Region Badau')
    expect(body).toContain('Region Belitung')

    // Baris tarif yang tampil = baris yang tersimpan (2 + 1 + 0).
    expect(tariffRows().length).toBe(ROWS_TOTAL)

    expect(regionHeader('Badau')?.textContent).toContain('Sembunyikan')
    expect(regionHeader('Belitung')?.textContent).toContain('Sembunyikan')
  })

  it('menampilkan nominal dari baris yang tersimpan saja', async () => {
    await renderTab()
    const text = container.textContent ?? ''
    expect(text).toContain('50.000')
    expect(text).toContain('45.000')
    expect(text).toContain('40.000')
    // Jenis master yang tidak punya baris di region mana pun tidak dirender
    // sebagai baris tarif bernominal Rp 0.
    expect(tariffRowForType('Mobil')).toBeUndefined()
    expect(tariffRowForType('Truk Kecil')).toBeUndefined()
  })

  it('region tanpa baris tersimpan menampilkan keterangan untuk menambah', async () => {
    await renderTab()
    expect(regionHeader('Sejiram')?.textContent).toContain('0 jenis kendaraan')
    expect(container.textContent ?? '').toContain('Belum ada jenis kendaraan di region ini')
  })

  it('tombol toggle tetap bisa menutup region (collapse)', async () => {
    await renderTab()
    expect(tariffRows().length).toBe(ROWS_TOTAL)

    // Klik header region -> accordion-nya menutup.
    await click(regionHeader('Belitung'))
    expect(tariffRows().length).toBe(ROWS_TOTAL - REGION_BELITUNG.rows.length)

    // Klik lagi -> terbuka kembali.
    await click(regionHeader('Belitung'))
    expect(tariffRows().length).toBe(ROWS_TOTAL)
  })

  it('menutup hanya region yang diklik, region lain tetap terbuka', async () => {
    await renderTab()

    await click(regionHeader('Badau'))
    expect(tariffRows().length).toBe(ROWS_TOTAL - REGION_BADAU.rows.length)
    expect(regionHeader('Belitung')?.textContent).toContain('Sembunyikan')
  })

  it('sel nominal read-only: klik angka tidak membuka input edit', async () => {
    await renderTab()

    // Tidak ada input di dalam tabel (semua nominal hanya dibaca).
    expect(container.querySelectorAll('tbody input').length).toBe(0)

    // Klik sel kolom Lokal pada baris pertama: tetap tidak ada input.
    const cell = tariffRows()[0]?.querySelectorAll('td')[2] as HTMLElement | undefined
    await click(cell)
    expect(container.querySelectorAll('tbody input').length).toBe(0)
  })

  it('tombol hapus aktif untuk setiap baris yang tampil', async () => {
    await renderTab()

    const deleteButtons = Array.from(
      container.querySelectorAll('[title="Hapus tarif kendaraan ini"]'),
    ) as HTMLButtonElement[]
    expect(deleteButtons.length).toBe(ROWS_TOTAL)
    expect(deleteButtons.every((b) => !b.disabled)).toBe(true)
  })

  it('hapus kendaraan benar-benar mengeluarkannya dari region (bukan Rp 0)', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await renderTab()
      expect(tariffRowForType('Truk Besar')).toBeTruthy()

      const row = tariffRowForType('Truk Besar')!
      const button = row.querySelector('[title="Hapus tarif kendaraan ini"]') as HTMLButtonElement
      await click(button)

      // Server dipanggil dengan region + jenis yang benar.
      expect(deleteRegionTariffRow).toHaveBeenCalledWith(REGION_BADAU.id, 'Truk Besar')

      // Baris itu hilang dari tabel - tidak muncul lagi sebagai Rp 0.
      expect(tariffRowForType('Truk Besar')).toBeUndefined()
      expect(tariffRows().length).toBe(ROWS_TOTAL - 1)
      // Jenis lain di region yang sama tidak ikut terhapus.
      expect(tariffRowForType('Motor')).toBeTruthy()
    } finally {
      confirmSpy.mockRestore()
    }
  })

  it('form tambah tarif punya pilihan "Semua Region"', async () => {
    await renderTab()

    const form = container.querySelector('#tariff-form') as HTMLElement | null
    expect(form).toBeTruthy()
    const regionSelect = form!.querySelector('select') as HTMLSelectElement
    const labels = Array.from(regionSelect.options).map((o) => o.textContent ?? '')
    expect(labels.some((l) => l.includes('Semua Region'))).toBe(true)
  })

  it('jenis kendaraan dipilih dari daftar master (dropdown), bukan input teks bebas', async () => {
    await renderTab()

    const form = container.querySelector('#tariff-form') as HTMLElement | null
    const selects = Array.from(form!.querySelectorAll('select')) as HTMLSelectElement[]
    // 2 select: Region + Jenis Kendaraan.
    expect(selects.length).toBeGreaterThanOrEqual(2)
    const typeSelect = selects[1]
    const labels = Array.from(typeSelect.options).map((o) => o.textContent ?? '')
    // Daftar jenis = master di database (persis, tanpa tambahan hardcode).
    expect(labels.filter((l) => l && !l.includes('Pilih jenis'))).toEqual(
      MASTER_TYPES.map((t) => t.name),
    )
    // Tidak ada input teks untuk jenis kendaraan di form tarif.
    const typeInputs = Array.from(
      form!.querySelectorAll('input'),
    ).filter((i) => (i.getAttribute('placeholder') ?? '').toLowerCase().includes('jenis kendaraan'))
    expect(typeInputs.length).toBe(0)
  })

  it('daftar jenis diambil dari database, bukan dari daftar hardcode', async () => {
    await renderTab()
    expect(fetchVehicleTypes).toHaveBeenCalled()
    const body = container.textContent ?? ''
    for (const t of MASTER_TYPES) expect(body).toContain(t.name)
  })

  it('lokal 0 memakai tarif lokal wilayah dan ditandai "tarif wilayah", bukan Rp 0', async () => {
    regionRows.list = [
      {
        id: 'r-flat',
        name: 'Belitung',
        code: 'BLT',
        lokal_tariff: 12000,
        lokal_active: 1,
        eksternal_tariff: null,
        eksternal_active: null,
        rows: [
          { vehicleType: 'Motor', lokalTariff: 0, muatanTariff: 45000, kosongTariff: 40000, isActive: 1 },
        ],
      },
    ]
    await renderTab()

    const row = tariffRowForType('Motor')
    expect(row).toBeTruthy()
    const lokalCell = row!.querySelectorAll('td')[2] as HTMLTableCellElement
    expect(lokalCell.textContent).toContain('12.000')
    expect(lokalCell.textContent).toContain('tarif wilayah')
    // Nominal mentah baris (0) tidak ditampilkan sebagai Rp 0.
    expect(lokalCell.textContent).not.toMatch(/Rp\s*0\b/)
  })

  it('lokal per jenis > 0 tidak ditandai sebagai tarif wilayah', async () => {
    await renderTab()
    const row = tariffRowForType('Motor')
    const lokalCell = row!.querySelectorAll('td')[2] as HTMLTableCellElement
    expect(lokalCell.textContent).toContain('15.000')
    expect(lokalCell.textContent).not.toContain('tarif wilayah')
  })

  it('PUT yang gagal saat edit menampilkan toast error, bukan sukses diam-diam', async () => {
    vi.mocked(upsertRegionTariffRow).mockRejectedValueOnce(new Error('network down'))
    await renderTab()

    const row = tariffRowForType('Motor')!
    const editButton = row.querySelector('[title="Edit tarif"]') as HTMLButtonElement
    await click(editButton)

    const muatanInput = Array.from(
      container.querySelectorAll<HTMLInputElement>('#tariff-form input'),
    ).find((i) => i.getAttribute('placeholder') === 'Contoh: 25000')
    await setValue(muatanInput, '60000')

    const saveButton = Array.from(container.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim() === 'Simpan',
    )
    await click(saveButton)

    expect(toasts.at(-1)).toEqual({
      msg: 'Tarif kendaraan gagal disimpan karena server tidak bisa dihubungi',
      type: 'error',
    })
    expect(toasts.some((t) => t.msg === 'Perubahan berhasil diterapkan')).toBe(false)
  })
})
