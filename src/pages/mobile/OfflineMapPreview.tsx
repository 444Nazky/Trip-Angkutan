import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { LocateFixed, Minus, Plus } from 'lucide-react'
import { loadIndonesiaMap, type IndonesiaMap } from '../../services/offlineMap'

/**
 * Pratinjau peta di halaman Lokasi Aktif yang tetap berguna tanpa internet.
 *
 * Peta dasar Indonesia (garis pantai + batas provinsi) dibundel di APK, jadi
 * selalu tampil tanpa internet. Ubin OpenStreetMap lama di IndexedDB hanya
 * menambah detail bila pernah tersimpan; tidak ada unduhan tile baru.
 */
export interface MapGeofence {
  lat: number
  lng: number
  radiusMeters: number
  name?: string
}

interface OfflineMapPreviewProps {
  lat: number
  lng: number
  accuracy?: number | null
  geofence?: MapGeofence | null
  inside?: boolean
}

const HEIGHT = 240
const TILE_SIZE = 256
// Zoom 3 = seluruh Indonesia muat di layar; zoom 18 = detail titik GPS.
const MIN_ZOOM = 3
const MAX_ZOOM = 18
const INDONESIA_CENTER = { lat: -2.5, lng: 118 }

const images = new Map<string, HTMLImageElement>()
const objectUrls = new Map<string, string>()
const failed = new Set<string>()

let dbPromise: Promise<IDBDatabase | null> | null = null

function tileDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!dbPromise) {
    dbPromise = new Promise(resolve => {
      try {
        const request = indexedDB.open('trip-map-tiles', 1)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('tiles')) db.createObjectStore('tiles')
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => resolve(null)
        request.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }
  return dbPromise
}

async function readCachedTile(key: string): Promise<Blob | null> {
  const db = await tileDb()
  if (!db) return null
  return new Promise(resolve => {
    try {
      const request = db.transaction('tiles', 'readonly').objectStore('tiles').get(key)
      request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Muat satu ubin DARI CACHE saja (tanpa jaringan). Peta dasar sudah dibundel
 * sebagai vektor Indonesia; ubin lama yang pernah tersimpan hanya menambah
 * detail. Jadi layar Lokasi Aktif tidak memakai kuota data saat dibuka.
 * `onReady` dipanggil sekali saat gambar siap digambar.
 */
function ensureTile(key: string, onReady: () => void): void {
  if (images.has(key) || objectUrls.has(key) || failed.has(key)) return
  objectUrls.set(key, '') // kunci sementara supaya tidak dimuat ganda
  void (async () => {
    const blob = await readCachedTile(key)
    if (!blob) {
      objectUrls.delete(key)
      failed.add(key)
      return
    }
    const objectUrl = URL.createObjectURL(blob)
    objectUrls.set(key, objectUrl)
    const image = new Image()
    image.onload = () => {
      images.set(key, image)
      onReady()
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      objectUrls.delete(key)
      failed.add(key)
    }
    image.src = objectUrl
  })()
}

function project(lng: number, lat: number, worldSize: number): { x: number; y: number } {
  const clamped = Math.max(-85, Math.min(85, lat))
  const sin = Math.sin((clamped * Math.PI) / 180)
  return {
    x: ((lng + 180) / 360) * worldSize,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * worldSize,
  }
}

function chooseZoom(fitMeters: number, lat: number): number {
  const metersPerPixel = fitMeters / HEIGHT
  const raw = Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180)) / metersPerPixel)
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(raw)))
}

function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
}

/**
 * Proyeksikan seluruh geometri SEKALI per level zoom. Saat pengguna menggeser
 * peta, gambar hanya digeser (bukan memproyeksikan ulang ribuan titik), jadi
 * peta tidak pecah/tersendat dan seluruh Indonesia tetap utuh.
 */
function buildMapPath(geometries: IndonesiaMap['land'], worldSize: number): Path2D {
  const path = new Path2D()
  for (const geometry of geometries) {
    const polygons = geometry.type === 'Polygon'
      ? [geometry.coordinates as number[][][]]
      : geometry.coordinates as number[][][][]
    for (const polygon of polygons) {
      for (const ring of polygon) {
        for (let i = 0; i < ring.length; i += 1) {
          const point = project(ring[i][0], ring[i][1], worldSize)
          if (i === 0) path.moveTo(point.x, point.y)
          else path.lineTo(point.x, point.y)
        }
        path.closePath()
      }
    }
  }
  return path
}

const SCALE_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000]

function pickScale(metersPerPixel: number): { meters: number; pixels: number } {
  let meters = SCALE_STEPS[0]
  for (const step of SCALE_STEPS) {
    meters = step
    if (step / metersPerPixel >= 56) break
  }
  return { meters, pixels: meters / metersPerPixel }
}

export default function OfflineMapPreview({
  lat,
  lng,
  accuracy,
  geofence,
  inside = false,
}: OfflineMapPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const drawRef = useRef<() => void>(() => {})
  const panRef = useRef({ x: 0, y: 0 })
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const mapPathsRef = useRef<{ worldSize: number; land: Path2D; provinces: Path2D } | null>(null)
  const [width, setWidth] = useState(0)
  const [tilesReady, setTilesReady] = useState(0)
  const [map, setMap] = useState<IndonesiaMap | null>(null)
  const [zoomAdjust, setZoomAdjust] = useState(0)

  const baseZoom = chooseZoom(
    Math.max((geofence?.radiusMeters ?? 0) * 2.8, (accuracy ?? 0) * 3, 160),
    lat,
  )
  const currentZoom = clampZoom(baseZoom + zoomAdjust)

  useEffect(() => {
    let alive = true
    void loadIndonesiaMap().then(data => {
      if (alive) setMap(data)
    })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const node = wrapRef.current
    if (!node) return
    const update = () => setWidth(node.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const retry = () => {
      failed.clear()
      setTilesReady(n => n + 1)
    }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || width <= 0) return
    const context = canvas.getContext('2d')
    if (!context) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(HEIGHT * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${HEIGHT}px`
    context.setTransform(dpr, 0, 0, dpr, 0, 0)

    const zoom = clampZoom(baseZoom + zoomAdjust)
    const worldSize = TILE_SIZE * Math.pow(2, zoom)
    const metersPerPixel =
      (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom)

    const center = project(lng, lat, worldSize)
    const pan = panRef.current
    const left = center.x - width / 2 + pan.x
    const top = center.y - HEIGHT / 2 + pan.y

    context.clearRect(0, 0, width, HEIGHT)
    context.fillStyle = '#f8fafc'
    context.fillRect(0, 0, width, HEIGHT)

    // Grid radar: latar yang selalu ada, sekaligus penanda mode hemat data.
    context.strokeStyle = 'rgba(148, 163, 184, 0.28)'
    context.lineWidth = 1
    const grid = 32
    for (let x = 0; x <= width; x += grid) {
      context.beginPath()
      context.moveTo(x + 0.5, 0)
      context.lineTo(x + 0.5, HEIGHT)
      context.stroke()
    }
    for (let y = 0; y <= HEIGHT; y += grid) {
      context.beginPath()
      context.moveTo(0, y + 0.5)
      context.lineTo(width, y + 0.5)
      context.stroke()
    }

    // Peta dasar vektor Indonesia: selalu ada walau belum pernah online.
    if (map && map.land.length > 0) {
      if (!mapPathsRef.current || mapPathsRef.current.worldSize !== worldSize) {
        mapPathsRef.current = {
          worldSize,
          land: buildMapPath(map.land, worldSize),
          provinces: buildMapPath(map.provinces, worldSize),
        }
      }
      const paths = mapPathsRef.current
      context.save()
      context.translate(-left, -top)
      context.fillStyle = '#e2e8f0'
      context.fill(paths.land, 'evenodd')
      context.strokeStyle = '#94a3b8'
      context.lineWidth = 1.2
      context.stroke(paths.land)
      // Batas provinsi terlalu padat saat seluruh Indonesia ditampilkan.
      if (zoom >= 5 && map.provinces.length > 0) {
        context.strokeStyle = 'rgba(148, 163, 184, 0.55)'
        context.lineWidth = 0.8
        context.stroke(paths.provinces)
      }
      context.restore()
    }

    const startX = Math.floor(left / TILE_SIZE)
    const endX = Math.floor((left + width) / TILE_SIZE)
    const startY = Math.floor(top / TILE_SIZE)
    const endY = Math.floor((top + HEIGHT) / TILE_SIZE)
    const maxIndex = Math.pow(2, zoom) - 1
    let drawnTiles = 0

    for (let tx = startX; tx <= endX; tx += 1) {
      for (let ty = startY; ty <= endY; ty += 1) {
        if (ty < 0 || ty > maxIndex) continue
        const wrappedX = ((tx % (maxIndex + 1)) + maxIndex + 1) % (maxIndex + 1)
        const key = `${zoom}/${wrappedX}/${ty}`
        const image = images.get(key)
        if (image) {
          context.drawImage(
            image,
            tx * TILE_SIZE - left,
            ty * TILE_SIZE - top,
            TILE_SIZE,
            TILE_SIZE,
          )
          drawnTiles += 1
        } else if (!failed.has(key)) {
          ensureTile(key, () => setTilesReady(n => n + 1))
        }
      }
    }

    if (drawnTiles === 0) {
      // Tanpa ubin: tambahkan cincin jarak supaya skala tetap terbaca.
      context.strokeStyle = 'rgba(100, 116, 139, 0.25)'
      for (let ring = 1; ring <= 3; ring += 1) {
        context.beginPath()
        context.arc(width / 2, HEIGHT / 2, ring * 42, 0, Math.PI * 2)
        context.stroke()
      }
    }

    const officerX = center.x - left
    const officerY = center.y - top
    const geofenceScreen = geofence
      ? project(geofence.lng, geofence.lat, worldSize)
      : null
    if (geofence && geofenceScreen) {
      const gx = geofenceScreen.x - left
      const gy = geofenceScreen.y - top
      const gr = Math.max(geofence.radiusMeters / metersPerPixel, 3)
      context.beginPath()
      context.arc(gx, gy, gr, 0, Math.PI * 2)
      context.fillStyle = inside ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.14)'
      context.fill()
      context.lineWidth = 2
      context.strokeStyle = inside ? 'rgba(5, 150, 105, 0.85)' : 'rgba(220, 38, 38, 0.8)'
      context.stroke()
      context.beginPath()
      context.arc(gx, gy, 4, 0, Math.PI * 2)
      context.fillStyle = inside ? '#059669' : '#dc2626'
      context.fill()
    }

    if (accuracy && accuracy > 0) {
      context.beginPath()
      context.arc(officerX, officerY, Math.max(accuracy / metersPerPixel, 4), 0, Math.PI * 2)
      context.fillStyle = 'rgba(37, 99, 235, 0.14)'
      context.fill()
      context.strokeStyle = 'rgba(37, 99, 235, 0.45)'
      context.lineWidth = 1
      context.stroke()
    }

    context.save()
    context.shadowColor = 'rgba(15, 23, 42, 0.35)'
    context.shadowBlur = 6
    context.beginPath()
    context.arc(officerX, officerY, 8, 0, Math.PI * 2)
    context.fillStyle = '#ffffff'
    context.fill()
    context.restore()
    context.beginPath()
    context.arc(officerX, officerY, 5, 0, Math.PI * 2)
    context.fillStyle = '#2563eb'
    context.fill()

    // Skala jarak di pojok kiri bawah.
    const scale = pickScale(metersPerPixel)
    const scaleY = HEIGHT - 14
    context.strokeStyle = 'rgba(15, 23, 42, 0.55)'
    context.lineWidth = 2
    context.beginPath()
    context.moveTo(12, scaleY)
    context.lineTo(12 + scale.pixels, scaleY)
    context.stroke()
    context.fillStyle = 'rgba(15, 23, 42, 0.75)'
    context.font = '10px system-ui, sans-serif'
    context.fillText(
      scale.meters >= 1000 ? `${scale.meters / 1000} km` : `${scale.meters} m`,
      12,
      scaleY - 5,
    )
  }, [accuracy, baseZoom, geofence, inside, lat, lng, map, tilesReady, width, zoomAdjust])

  useEffect(() => {
    drawRef.current = draw
    draw()
  }, [draw])

  const recenter = () => {
    panRef.current = { x: 0, y: 0 }
    drawRef.current()
  }

  const changeZoom = (delta: number) => {
    const next = clampZoom(currentZoom + delta)
    if (next === currentZoom) return
    // Jaga titik tengah layar tetap sama saat zoom berubah.
    const oldCenter = project(lng, lat, TILE_SIZE * Math.pow(2, currentZoom))
    const newCenter = project(lng, lat, TILE_SIZE * Math.pow(2, next))
    panRef.current = {
      x: panRef.current.x + oldCenter.x - newCenter.x,
      y: panRef.current.y + oldCenter.y - newCenter.y,
    }
    setZoomAdjust(next - baseZoom)
  }

  const showIndonesia = () => {
    const worldSize = TILE_SIZE * Math.pow(2, MIN_ZOOM)
    const gps = project(lng, lat, worldSize)
    const target = project(INDONESIA_CENTER.lng, INDONESIA_CENTER.lat, worldSize)
    panRef.current = { x: target.x - gps.x, y: target.y - gps.y }
    setZoomAdjust(MIN_ZOOM - baseZoom)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag) return
    panRef.current = {
      x: drag.panX + (event.clientX - drag.x),
      y: drag.panY + (event.clientY - drag.y),
    }
    drawRef.current()
  }

  const endDrag = () => {
    dragRef.current = null
  }

  return (
    <div ref={wrapRef} className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
      <canvas
        ref={canvasRef}
        className="block h-[240px] w-full touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-label="Pratinjau peta lokasi aktif"
        role="img"
      />
      <span className="pointer-events-none absolute left-2 top-2 rounded-lg bg-white/85 px-2 py-1 text-[10px] font-bold text-slate-600 backdrop-blur">
        Peta offline
      </span>
      <button
        type="button"
        onClick={showIndonesia}
        className="absolute right-2 top-2 rounded-lg border border-slate-200 bg-white/90 px-2 py-1 text-[10px] font-bold text-slate-600 shadow-sm backdrop-blur active:bg-slate-100"
      >
        Indonesia
      </button>
      <div className="absolute bottom-14 right-2 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/90 shadow-sm backdrop-blur">
        <button
          type="button"
          onClick={() => changeZoom(1)}
          disabled={currentZoom >= MAX_ZOOM}
          aria-label="Perbesar peta"
          className="flex h-9 w-9 items-center justify-center text-slate-700 active:bg-slate-100 disabled:text-slate-300"
        >
          <Plus size={16} />
        </button>
        <span className="h-px bg-slate-200" />
        <button
          type="button"
          onClick={() => changeZoom(-1)}
          disabled={currentZoom <= MIN_ZOOM}
          aria-label="Perkecil peta"
          className="flex h-9 w-9 items-center justify-center text-slate-700 active:bg-slate-100 disabled:text-slate-300"
        >
          <Minus size={16} />
        </button>
      </div>
      <button
        type="button"
        onClick={recenter}
        aria-label="Pusatkan ke posisi petugas"
        className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white/90 text-slate-700 shadow-sm backdrop-blur active:bg-slate-100"
      >
        <LocateFixed size={16} />
      </button>
      <span className="pointer-events-none absolute bottom-1 left-14 text-[9px] text-slate-500">
        © OpenStreetMap
      </span>
    </div>
  )
}
