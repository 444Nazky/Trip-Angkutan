import { describe, expect, it } from 'vitest'
import { metaRows, tanggalLabel } from './xlsx'

describe('xlsx meta header', () => {
  it('tanggalLabel memakai format Indonesia', () => {
    expect(tanggalLabel(new Date(2026, 0, 5))).toBe('5 Januari 2026')
  })

  it('metaRows: judul + Dicetak + filter + baris kosong', () => {
    const rows = metaRows('Master data petugas. Diekspor pada tanggal 7 Januari 2026', [
      ['Filter Pencarian', 'Semua'],
      ['Jumlah Petugas', 12],
    ])
    expect(rows[0]).toEqual(['Master data petugas. Diekspor pada tanggal 7 Januari 2026'])
    expect(rows[1][0]).toBe('Dicetak')
    expect(rows).toContainEqual(['Filter Pencarian', 'Semua'])
    expect(rows).toContainEqual(['Jumlah Petugas', 12])
    expect(rows[rows.length - 1]).toEqual([])
  })
})
