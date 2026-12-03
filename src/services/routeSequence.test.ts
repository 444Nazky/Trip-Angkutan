import { describe, it, expect } from 'vitest'
import { isRouteAllowedBySequence, routeSequenceFor } from './routeSequence'
import type { Trip } from '../pages/store'

const trip = (id: string, routeCode: string, startedAt: string, officerId = 'o1'): Trip => ({
  id,
  route: routeCode.replace('-', ' → '),
  routeCode,
  routeFrom: routeCode.split('-')[0],
  routeTo: routeCode.split('-')[1],
  status: 'Selesai',
  time: '08:00',
  date: '3 Des 2026',
  load: 'Kosong',
  vehicle: '-',
  type: '-',
  category: '-',
  revenue: '-',
  revenueNum: 0,
  officer: 'Petugas',
  officerId,
  duration: '1j',
  photo: false,
  startedAt,
  completedAt: startedAt,
})

describe('urutan rute', () => {
  const now = new Date('2026-12-03T12:00:00').getTime()

  it('sebelum trip pertama tidak ada batasan/notifikasi', () => {
    const state = routeSequenceFor([], 'o1', 'Petugas', now)
    expect(state.hasTrip).toBe(false)
    expect(isRouteAllowedBySequence('SJRE-SBDZ', state)).toBe(true)
  })

  it('setelah SJRE–SBDZ hanya SBDZ–SJRE yang boleh', () => {
    const state = routeSequenceFor([trip('1', 'SJRE-SBDZ', '2026-12-03T08:00:00')], 'o1', 'Petugas', now)
    expect(state.hasTrip).toBe(true)
    expect(state.nextCode).toBe('SBDZ-SJRE')
    expect(isRouteAllowedBySequence('SJRE-SBDZ', state)).toBe(false)
    expect(isRouteAllowedBySequence('SBDZ-SJRE', state)).toBe(true)
  })

  it('memakai trip terbaru hari ini dan mengabaikan trip petugas lain', () => {
    const state = routeSequenceFor([
      trip('1', 'SJRE-SBDZ', '2026-12-03T08:00:00'),
      trip('2', 'SBDZ-SJRE', '2026-12-03T10:00:00'),
      trip('3', 'SJRE-SBDZ', '2026-12-03T11:00:00', 'o2'),
    ], 'o1', 'Petugas', now)
    expect(state.nextCode).toBe('SJRE-SBDZ')
  })
})
