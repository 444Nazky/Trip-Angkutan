import { describe, expect, it } from 'vitest'
import { safeRatio } from './progress'

describe('safeRatio', () => {
  it('total 0 menghasilkan 0 (bukan NaN)', () => {
    expect(safeRatio(0, 0)).toBe(0)
    expect(safeRatio(5, 0)).toBe(0)
    expect(safeRatio(5, -3)).toBe(0)
  })

  it('menolak input non-finite', () => {
    expect(safeRatio(NaN, 10)).toBe(0)
    expect(safeRatio(5, NaN)).toBe(0)
    expect(safeRatio(5, Infinity)).toBe(0)
    expect(safeRatio(Infinity, 10)).toBe(0)
  })

  it('done negatif / nol menghasilkan 0', () => {
    expect(safeRatio(0, 10)).toBe(0)
    expect(safeRatio(-2, 10)).toBe(0)
  })

  it('menghitung rasio normal dan menjepit ke 0..1', () => {
    expect(safeRatio(1, 2)).toBe(0.5)
    expect(safeRatio(2, 2)).toBe(1)
    expect(safeRatio(9, 2)).toBe(1)
  })
})
