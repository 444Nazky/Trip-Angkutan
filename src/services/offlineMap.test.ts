import { describe, expect, it } from 'vitest'
import { parseIndonesiaMap } from './offlineMap'

describe('parseIndonesiaMap', () => {
  it('memisahkan daratan dan batas provinsi, membuang fitur rusak', () => {
    const map = parseIndonesiaMap({
      type: 'FeatureCollection',
      features: [
        { properties: { kind: 'land' }, geometry: { type: 'Polygon', coordinates: [] } },
        { properties: { kind: 'province', name: 'Kalimantan Barat' }, geometry: { type: 'MultiPolygon', coordinates: [] } },
        { properties: { kind: 'land' }, geometry: { type: 'Point', coordinates: [] } },
        { geometry: { type: 'Polygon', coordinates: [] } },
      ],
    })

    expect(map.land).toHaveLength(1)
    expect(map.provinces).toHaveLength(1)
  })

  it('mengembalikan peta kosong untuk data bukan FeatureCollection', () => {
    expect(parseIndonesiaMap(null)).toEqual({ land: [], provinces: [] })
  })
})
