/**
 * Peta dasar Indonesia yang dibundel di APK.
 *
 * Sumber: Natural Earth 1:10m (public domain), disederhanakan. Isinya garis
 * pantai/pulau + batas provinsi — cukup untuk layar Lokasi Aktif tanpa
 * internet, dan jauh lebih kecil daripada ubin raster seluruh Indonesia.
 */
export type MapPosition = [number, number]

export interface MapGeometry {
  type: 'Polygon' | 'MultiPolygon'
  coordinates: number[][][] | number[][][][]
}

export interface MapFeature {
  properties: { kind: 'land' | 'province'; name?: string }
  geometry: MapGeometry
}

export interface IndonesiaMap {
  land: MapGeometry[]
  provinces: MapGeometry[]
}

export function parseIndonesiaMap(raw: unknown): IndonesiaMap {
  const empty: IndonesiaMap = { land: [], provinces: [] }
  const features = (raw as { features?: unknown })?.features
  if (!Array.isArray(features)) return empty

  const land: MapGeometry[] = []
  const provinces: MapGeometry[] = []
  for (const item of features) {
    const feature = item as Partial<MapFeature>
    const geometry = feature?.geometry
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) continue
    if (feature.properties?.kind === 'land') land.push(geometry)
    else if (feature.properties?.kind === 'province') provinces.push(geometry)
  }
  return { land, provinces }
}

let loadPromise: Promise<IndonesiaMap> | null = null

export function loadIndonesiaMap(): Promise<IndonesiaMap> {
  if (!loadPromise) {
    loadPromise = fetch('/assets/offline/indonesia.geojson')
      .then(response => {
        if (!response.ok) throw new Error(`Peta offline ${response.status}`)
        return response.json()
      })
      .then(parseIndonesiaMap)
      .catch(() => ({ land: [], provinces: [] }))
  }
  return loadPromise
}
