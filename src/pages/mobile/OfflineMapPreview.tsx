import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { LocateFixed } from 'lucide-react'
import { loadIndonesiaMap, type IndonesiaMap } from '../../services/offlineMap'

/**
 * Pratinjau peta di halaman Lokasi Aktif yang tetap berguna tanpa internet.
 *
 * Peta dasar Indonesia (garis pantai + batas provinsi) dibundel di APK, jadi
 * selalu tampil tanpa internet. Ubin OpenStreetMap lama di IndexedDB hanya
 * menambah detail bila pernah tersimpan; tidak ada unduhan tile baru.
 *
 * Tampilan default fit ke petugas + geofence (sekitar zoom 16, skala 200 m).
 * Peta bisa digeser dan di-zoom dengan cubit dua jari (pinch); tombol
 * pusatkan mengembalikan kamera ke fit awal.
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
// Batasi ke rentang tile offline yang dibundel (z14-17) supaya peta jalan
// selalu tersedia saat zoom in/out.
const MIN_ZOOM = 14
const MAX_ZOOM = 17
/** Skala yang diutamakan di pojok kiri bawah. */
const PREFERRED_SCALE_METERS = 200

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

/** Muat ubin bawaan APK `/assets/maps/{z}/{x}/{y}.png` tanpa jaringan. */
function loadLocalTile(key: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = `/assets/maps/${key}.png`
  })
}

/**
 * Muat satu ubin: utamakan file bawaan APK, lalu cache IndexedDB lama.
 * TIDAK ada request ke tile server online, jadi peta jalan langsung tampil
 * sejak instalasi pertama tanpa kuota data.
 */
function ensureTile(key: string, onReady: () => void): void {
  if (images.has(key) || objectUrls.has(key) || failed.has(key)) return
  objectUrls.set(key, '') // kunci sementara supaya tidak dimuat ganda
  void (async () => {
    const local = await loadLocalTile(key)
    if (local) {
      objectUrls.delete(key)
      images.set(key, local)
      onReady()
      return
    }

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

/**
 * Fit view: pusat di antara petugas dan geofence, zoom cukup untuk memuat
 * seluruh lingkaran geofence + margin. Minimum 640 m supaya tampilan awal
 * berada di sekitar zoom 16 dengan skala 200 m (bukan zoom jalan yang terlalu
 * sempit).
 */
function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
}

function fitView(
  lat: number,
  lng: number,
  geofence: MapGeofence | null | undefined,
  width: number,
): { lat: number; lng: number; zoom: number } {
  const radius = Math.max(0, geofence?.radiusMeters ?? 0)
  const gLat = geofence?.lat ?? lat
  const gLng = geofence?.lng ?? lng
  const margin = Math.max(80, radius * 0.5)
  const centerLat = (lat + gLat) / 2
  const latPad = (radius + margin) / 111_320
  const lngPad = (radius + margin) / (111_320 * Math.cos(centerLat * Math.PI / 180))

  const minLat = Math.min(lat, gLat) - latPad
  const maxLat = Math.max(lat, gLat) + latPad
  const minLng = Math.min(lng, gLng) - lngPad
  const maxLng = Math.max(lng, gLng) + lngPad

  const spanMeters = Math.max(
    (maxLat - minLat) * 111_320,
    (maxLng - minLng) * 111_320 * Math.cos(centerLat * Math.PI / 180),
    640,
  )
  const metersPerPixel = Math.max(
    spanMeters / HEIGHT,
    width > 0 ? spanMeters / width : 0,
  )
  const raw = Math.log2(
    (156543.03392 * Math.cos(centerLat * Math.PI / 180)) / metersPerPixel,
  )
  const zoom = clampZoom(Math.round(raw))
  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2, zoom }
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

const SCALE_STEPS = [
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000,
  10_000, 20_000, 50_000, 100_000, 200_000, 500_000,
  1_000_000, 2_000_000, 5_000_000,
]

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
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const pinchRef = useRef<{
    distance: number
    zoom: number
    midX: number
    midY: number
    panX: number
    panY: number
  } | null>(null)
  const mapPathsRef = useRef<{ worldSize: number; land: Path2D; provinces: Path2D } | null>(null)
  // Radar pulse: cincin halus mengembang dari titik petugas. Digambar di
  // dalam draw() berdasar waktu, dianimasikan lewat rAF di bawah.
  const pulseOnRef = useRef(
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [width, setWidth] = useState(0)
  const [tilesReady, setTilesReady] = useState(0)
  const [map, setMap] = useState<IndonesiaMap | null>(null)
  const [zoomAdjust, setZoomAdjust] = useState(0)

  const baseView = fitView(lat, lng, geofence, width)
  const currentZoom = clampZoom(baseView.zoom + zoomAdjust)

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
    // Jangan ganti ukuran canvas saat hanya menggeser: mengganti width/height
    // mengalokasikan ulang buffer dan mengosongkan gambar, yang membuat peta
    // berkedip/blank di tengah drag. Cukup set saat ukuran memang berubah.
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(HEIGHT * dpr)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    canvas.style.width = `${width}px`
    canvas.style.height = `${HEIGHT}px`
    context.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Fit ke posisi petugas + seluruh lingkaran geofence (dengan margin).
    const view = fitView(lat, lng, geofence, width)
    const zoom = clampZoom(view.zoom + zoomAdjust)
    const worldSize = TILE_SIZE * Math.pow(2, zoom)
    const metersPerPixel =
      (156543.03392 * Math.cos((view.lat * Math.PI) / 180)) / Math.pow(2, zoom)

    const center = project(view.lng, view.lat, worldSize)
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

    // Radar ping: dua cincin mengembang bergantian (siklus 2,4 dtk) supaya
    // indikator GPS terasa hidup. Dilewati bila prefers-reduced-motion.
    if (pulseOnRef.current) {
      const cycle = (Date.now() % 2400) / 2400
      for (let k = 0; k < 2; k += 1) {
        const phase = (cycle + k / 2) % 1
        context.beginPath()
        context.arc(officerX, officerY, 9 + phase * 26, 0, Math.PI * 2)
        context.strokeStyle = `rgba(37, 99, 235, ${(0.5 * (1 - phase)).toFixed(3)})`
        context.lineWidth = 2
        context.stroke()
      }
    }

    // Skala jarak di pojok kiri bawah. Tampilkan 100 m selama batangnya muat;
    // pickScale() hanya dipakai sebagai cadangan di layar yang sangat sempit.
    const maxScalePixels = Math.max(0, width - 16)
    const preferredPixels = PREFERRED_SCALE_METERS / metersPerPixel
    const scale = preferredPixels >= 40 && preferredPixels <= maxScalePixels
      ? { meters: PREFERRED_SCALE_METERS, pixels: preferredPixels }
      : pickScale(metersPerPixel)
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
  }, [accuracy, geofence, inside, lat, lng, map, tilesReady, width, zoomAdjust])

  useEffect(() => {
    drawRef.current = draw
    draw()
  }, [draw])

  // Putar ulang draw (~20 fps) khusus untuk animasi radar pulse. Berhenti
  // saat tab disembunyikan; tidak jalan sama sekali bila reduced-motion.
  useEffect(() => {
    if (!pulseOnRef.current) return
    let raf = 0
    let last = 0
    let alive = true
    const loop = (now: number) => {
      if (!alive) return
      if (!document.hidden && now - last > 50) {
        last = now
        drawRef.current()
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [])

  const recenter = () => {
    panRef.current = { x: 0, y: 0 }
    setZoomAdjust(0)
    drawRef.current()
  }

  const startPinch = () => {
    const points = [...pointersRef.current.values()]
    if (points.length < 2) return
    const [a, b] = points
    pinchRef.current = {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      zoom: currentZoom,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      panX: panRef.current.x,
      panY: panRef.current.y,
    }
    dragRef.current = null
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)
    if (pointersRef.current.size === 1) {
      dragRef.current = {
        x: event.clientX,
        y: event.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      }
    } else {
      startPinch()
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = pointersRef.current.get(event.pointerId)
    if (!point) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })

    // Cubit dua jari: zoom mengikuti rasio jarak antar-jari, tetap berpusat
    // di titik tengah cubitan.
    if (pointersRef.current.size >= 2) {
      const pinch = pinchRef.current
      if (!pinch) { startPinch(); return }
      const points = [...pointersRef.current.values()]
      const [a, b] = points
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      const nextZoom = clampZoom(
        pinch.zoom + Math.round(Math.log2(distance / pinch.distance)),
      )
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      const ratio = Math.pow(2, nextZoom - pinch.zoom)
      const oldWorld = TILE_SIZE * Math.pow(2, pinch.zoom)
      const newWorld = oldWorld * ratio
      const baseOld = project(baseView.lng, baseView.lat, oldWorld)
      const baseNew = project(baseView.lng, baseView.lat, newWorld)
      const oldLeft = baseOld.x - width / 2 + pinch.panX
      const oldTop = baseOld.y - HEIGHT / 2 + pinch.panY
      const anchorX = (oldLeft + pinch.midX) * ratio - midX
      const anchorY = (oldTop + pinch.midY) * ratio - midY
      panRef.current = {
        x: anchorX - baseNew.x + width / 2,
        y: anchorY - baseNew.y + HEIGHT / 2,
      }
      if (nextZoom !== currentZoom) setZoomAdjust(nextZoom - baseView.zoom)
      drawRef.current()
      return
    }

    const drag = dragRef.current
    if (!drag) return
    panRef.current = {
      x: drag.panX + (event.clientX - drag.x),
      y: drag.panY + (event.clientY - drag.y),
    }
    // Gambar ulang setiap gerakan supaya peta ikut bergeser dan tidak blank.
    drawRef.current()
  }

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(event.pointerId)
    pinchRef.current = null
    const remaining = [...pointersRef.current.values()][0]
    dragRef.current = remaining
      ? {
          x: remaining.x,
          y: remaining.y,
          panX: panRef.current.x,
          panY: panRef.current.y,
        }
      : null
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
