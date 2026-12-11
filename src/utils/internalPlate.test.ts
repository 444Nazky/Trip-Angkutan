import { describe, expect, it } from 'vitest'
import { internalPlatesFrom, isRegisteredInternalPlate } from './internalPlate'
import type { OfflinePlate } from '../services/offlineMaster'

const plates: OfflinePlate[] = [
  {
    key: 'KB1234INT',
    plate: 'KB 1234 INT',
    status: 'internal',
    originRegionId: 'r1',
    originRegionCode: 'KB',
    application: null,
  },
  {
    key: 'KB9999EXT',
    plate: 'KB 9999 EXT',
    status: 'eksternal',
    originRegionId: null,
    originRegionCode: null,
    application: null,
  },
]

describe('internalPlatesFrom', () => {
  it('hanya mengambil plat berstatus internal', () => {
    expect(internalPlatesFrom(plates)).toEqual(['KB 1234 INT'])
  })
})

describe('isRegisteredInternalPlate', () => {
  it('mencocokkan walau spasi dan huruf besar/kecil berbeda', () => {
    expect(isRegisteredInternalPlate('kb1234int', plates)).toBe(true)
    expect(isRegisteredInternalPlate('KB 1234 INT', plates)).toBe(true)
    expect(isRegisteredInternalPlate(' KB 1234 INT ', plates)).toBe(true)
  })

  it('menolak plat yang tidak terdaftar atau bukan internal', () => {
    expect(isRegisteredInternalPlate('KB 9999 EXT', plates)).toBe(false)
    expect(isRegisteredInternalPlate('KB 0000 INT', plates)).toBe(false)
    expect(isRegisteredInternalPlate('', plates)).toBe(false)
  })
})
