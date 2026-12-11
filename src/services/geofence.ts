/**
 * Geofence service - sinkronisasi dari server.
 * Tidak ada sesi expired, auto-retry, fallback ke data lokal.
 */

import { api } from './api'
import { getStoredDermaga, getStoredOfficer, getStoredRoutes } from './auth'
import { Geolocation } from '@capacitor/geolocation'
import {
  geofenceRoleServes,
  normalizeGeofenceRole,
  type GeofencePhase,
  type GeofencePointRole,
} from '../utils/geofenceRole'

export const GEOFENCE_UPDATED_EVENT = 'trip:geofence-updated'
/** Dipancarkan saat GPS watch menerima fix baru; layar lokasi tidak perlu menunggu polling. */
export const GPS_FIX_EVENT = 'trip:gps-fix'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GeofencePoint {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusMeters: number
  allowedRoutes: string[]
  dermagaId?: string | null
  /** Titik awal / tujuan / keduanya. Data lama tanpa nilai = 'both'. */
  pointType?: GeofencePointRole
  enabled: boolean
  strictEnforceOutsideArea?: boolean
}

// Partial point for testing
export interface PartialGeofencePoint {
  id?: string
  name?: string
  latitude?: number
  longitude?: number
  radiusMeters?: number
  allowedRoutes?: string[]
  dermagaId?: string | null
  pointType?: GeofencePointRole
  enabled?: boolean
  strictEnforceOutsideArea?: boolean
}

export interface GeofenceScopeDiagnosis {
  received: number
  active: number
  scoped: number
  assignedCodes: string[]
  hasUnassigned: boolean
}

/**
 * Normalisasi kode rute agar data admin dan data petugas selalu bisa
 * dibandingkan: "SBDZ→SJRE", "SBDZ - SJRE", "sbdz-sjre" => "SBDZ-SJRE".
 *
 * Dulu perbandingan memakai string mentah, sehingga titik geofence yang
 * di-set admin dengan format panah/tanpa spasi tidak pernah cocok dengan rute
 * petugas — akibatnya aplikasi menganggap "tidak ada titik lokasi" walau
 * konfigurasinya benar (terutama pada endpoint intranet yang datanya lebih
 * baru). Normalisasi ini dipakai di SEMUA jalur (sync, scope, validasi).
 */
export function normalizeRouteCode(code: string): string {
  return String(code ?? '')
    .toUpperCase()
    .trim()
    .replace(/→|->|>|–|—/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, '')
}

/** Kode rute arah sebaliknya ("SJRE-SBDZ" → "SBDZ-SJRE"). */
export function reverseRouteCode(code: string): string {
  return normalizeRouteCode(code).split('-').reverse().join('-')
}

// ─── Storage keys ───────────────────────────────────────────────────────────────

const GEOFENCE_KEY = 'trip.geofence.points'
const GEOFENCE_DIAG_KEY = 'trip.geofence.diagnosis'
const GPS_FIX_CACHE_KEY = 'trip.geofence.gpsfix'
const LAST_SYNC_KEY = 'trip.geofence.lastSync'

// ─── Cached geofence storage ──────────────────────────────────────────────────

export function getStoredGeofencePoints(): GeofencePoint[] {
  try {
    const raw = localStorage.getItem(GEOFENCE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((point: PartialGeofencePoint & Record<string, unknown>) => ({
      id: String(point.id ?? ''),
      name: String(point.name ?? 'Titik Geofence'),
      latitude: Number(point.latitude),
      longitude: Number(point.longitude),
      radiusMeters: Number(point.radiusMeters ?? point['radius_meters']) || 100,
      allowedRoutes: Array.isArray(point.allowedRoutes)
        ? point.allowedRoutes.map(String)
        : Array.isArray(point['allowedRouteCodes'])
          ? point['allowedRouteCodes'].map(String)
          : Array.isArray(point['allowed_route_codes'])
            ? point['allowed_route_codes'].map(String)
            : [],
      dermagaId: (point.dermagaId ?? null) as string | null,
      pointType: normalizeGeofenceRole(point.pointType ?? point['point_type']),
      enabled: point.enabled !== false,
      strictEnforceOutsideArea: point.strictEnforceOutsideArea !== false,
    })).filter(point => point.id && Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
  } catch {
    return []
  }
}

export function saveGeofencePoints(points: GeofencePoint[]) {
  try {
    if (points.length) {
      localStorage.setItem(GEOFENCE_KEY, JSON.stringify(points))
    } else {
      localStorage.removeItem(GEOFENCE_KEY)
    }
  } catch {}
}

function saveDiagnosis(d: GeofenceScopeDiagnosis) {
  try { localStorage.setItem(GEOFENCE_DIAG_KEY, JSON.stringify(d)) } catch {}
}

export function getLastGeofenceDiagnosis(): GeofenceScopeDiagnosis | null {
  try {
    const raw = localStorage.getItem(GEOFENCE_DIAG_KEY)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

export function resetGpsFixCache() {
  _cachedFix = null
  try { localStorage.removeItem(GPS_FIX_CACHE_KEY) } catch {}
}

// UUID helpers ────────────────────────────────────────────────────────────

export function isUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))
}

/**
 * Apakah nilai bisa dipakai sebagai referensi dermaga.
 *
 * Cache rute versi lama menyimpan key `'default'` ketika backend belum
 * mengirim `dermaga_id`. Kalau nilai itu ikut dipakai sebagai filter, semua
 * titik geofence (yang memakai UUID) dibuang dan petugas melihat "area belum
 * tersedia". Nilai selain UUID / kode dermaga (`BADAU-D1`) diabaikan.
 */
export function isDockRef(id: string | null | undefined): boolean {
  const value = String(id ?? '').trim()
  if (!value) return false
  return isUuid(value) || /^[A-Z]+-D\d+$/i.test(value)
}

// ─── Geofence matching ─────────────────────────────────────────────────────────

export function pointIsForOtherDermaga(point: PartialGeofencePoint, dockId: string): boolean {
  if (!point.dermagaId) return false // Legacy = applies to all
  if (isUuid(point.dermagaId)) return point.dermagaId !== dockId
  if (/^[A-Z]+-D\d+$/i.test(point.dermagaId)) return false // ID warisan yang diketahui = shared
  return point.dermagaId !== dockId
}

export function belongsTo(point: GeofencePoint, dockId: string | null): boolean {
  if (!dockId) return true
  if (!point.dermagaId) return true
  if (point.dermagaId === dockId) return true
  return !isUuid(point.dermagaId) && /^[A-Z]+-D\d+$/i.test(point.dermagaId)
}

/**
 * Filter titik yang boleh dipakai petugas.
 *
 * LOGIKA:
 * - Hanya titik aktif.
 * - Jika daftar dermaga petugas diketahui: buang titik milik dermaga LAIN.
 * - Titik yang kode rutenya cocok dengan penugasan diurutkan paling depan,
 *   tetapi TIDAK dibuang. Dulu titik yang tidak cocok dihapus dari daftar;
 *   akibatnya petugas yang berdiri di titik SBDZ tetap dianggap "di luar
 *   area" ketika rute arah sebaliknya belum ada di cache / master rute
 *   masih satu arah. Titik terdekatlah yang menentukan lokasi, bukan
 *   penugasan rute di perangkat.
 */
export function scopedGeofencePoints(points: GeofencePoint[]): GeofencePoint[] {
  const routes = getStoredRoutes()
  const routeCodes = new Set(routes.map(r => normalizeRouteCode(r.code)))
  const assignedDockIds = new Set(routes.map(r => r.dermagaId).filter((id): id is string => isDockRef(id)))
  const routeCount = routes.length

  console.debug('[geofence] scopedGeofencePoints:', {
    totalPoints: points.length,
    storedRoutes: routeCount,
    routeCodes: [...routeCodes],
  })

  const active = points.filter(p => {
    if (!p.enabled) return false
    return !assignedDockIds.size || !p.dermagaId || !isUuid(p.dermagaId) || assignedDockIds.has(p.dermagaId)
  })

  // Tanpa penugasan rute tersimpan, tidak ada gunanya mengurutkan: pakai
  // semua titik aktif (fallback supaya layar tidak kosong sebelum sync).
  if (routeCount === 0) {
    console.debug('[geofence] Tidak ada routes tersimpan - menampilkan semua titik aktif')
    return active
  }

  const matching: GeofencePoint[] = []
  const rest: GeofencePoint[] = []
  for (const point of active) {
    const matches = point.allowedRoutes.length === 0
      || point.allowedRoutes.some(r => routeCodes.has(normalizeRouteCode(r)))
    ;(matches ? matching : rest).push(point)
  }

  const ordered = [...matching, ...rest]
  console.debug('[geofence] scopedGeofencePoints hasil:', {
    input: points.length,
    output: ordered.length,
    matched: matching.length,
  })

  return ordered
}

// ─── Foreign route detection ───────────────────────────────────────────────────

export function foreignRouteCodesForPoint(point: GeofencePoint): string[] {
  const routes = getStoredRoutes()
  const localCodes = new Set(routes.map(r => normalizeRouteCode(r.code)))
  return point.allowedRoutes.filter(r => !localCodes.has(normalizeRouteCode(r)))
}

// ─── GPS fix ───────────────────────────────────────────────────────────────────

interface GpsFix {
  latitude: number
  longitude: number
  accuracy?: number
  timestamp: number
}

let _cachedFix: GpsFix | null = null

function getCachedGpsFix(): GpsFix | null {
  if (_cachedFix) return _cachedFix
  try {
    const raw = localStorage.getItem(GPS_FIX_CACHE_KEY)
    if (!raw) return null
    _cachedFix = JSON.parse(raw)
    return _cachedFix
  } catch { return null }
}

let _gpsFixWrittenAt = 0
let _lastGpsEventAt = 0

function cacheGpsFix(fix: GpsFix) {
  _cachedFix = fix
  const now = Date.now()
  // Beri tahu layar lokasi seketika. Dulu UI hanya polling tiap 30 detik,
  // jadi petugas yang sudah tiba di titik tetap melihat "di luar area".
  // Batasi event maksimal 1x/detik agar GPS watch tidak memicu render spam.
  if (now - _lastGpsEventAt >= 1_000) {
    _lastGpsEventAt = now
    try { window.dispatchEvent(new CustomEvent(GPS_FIX_EVENT, { detail: fix })) } catch { /* bukan browser */ }
  }
  // ponytail: GPS watch bisa update tiap beberapa detik. Menulis ke
  // localStorage tiap update bikin jank; tulis ke storage paling sering
  // setiap 10 detik (cache di memori tetap real-time).
  if (now - _gpsFixWrittenAt < 10_000) return
  _gpsFixWrittenAt = now
  try { localStorage.setItem(GPS_FIX_CACHE_KEY, JSON.stringify(fix)) } catch {}
}

// ─── Distance calculation ───────────────────────────────────────────────────────

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

/** Koordinat dalam dua bentuk yang dipakai di aplikasi. */
export type LatLngInput = { latitude: number; longitude: number } | { lat: number; lng: number }

function toLatLng(p: LatLngInput): { latitude: number; longitude: number } {
  return 'latitude' in p
    ? { latitude: p.latitude, longitude: p.longitude }
    : { latitude: p.lat, longitude: p.lng }
}

/**
 * Jarak haversine (meter) antara dua koordinat. Dipakai kartu rute untuk
 * menampilkan jarak posisi GPS petugas ke titik tujuan.
 */
export function distanceMeters(a: LatLngInput, b: LatLngInput): number {
  const pa = toLatLng(a)
  const pb = toLatLng(b)
  return haversineDistance(pa.latitude, pa.longitude, pb.latitude, pb.longitude)
}

/**
 * Format jarak: <1000 → "Xm" dibulatkan ("50m"); >=1000 → "x.xkm"
 * satu desimal ("1.2km"). Nilai tak valid → string kosong.
 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return ''
  if (meters < 1000) return `${Math.round(meters)}m`
  return `${parseFloat((meters / 1000).toFixed(1))}km`
}

// ─── Sync from server ──────────────────────────────────────────────────────────

export interface SyncResult {
  ok: boolean
  count: number
  reason?: 'ok' | 'empty' | 'unauthorized' | 'network' | 'cached'
  error?: string
}

/**
 * Token basi: login ulang sekali dari PIN tersimpan.
 *
 * Dynamic import (bukan static import dari './auth') supaya tidak ada cycle
 * statis auth <-> geofence — auth.ts hanya me-load modul ini secara dinamis.
 */
async function refreshSessionOnce(): Promise<boolean> {
  try {
    const m = await import('./auth')
    if (typeof m.refreshBackendSession !== 'function') return false
    return await m.refreshBackendSession()
  } catch {
    return false
  }
}

export async function syncFromServer(): Promise<SyncResult> {
  const cached = getStoredGeofencePoints()
  console.debug('[geofence] syncFromServer mulai', { cachedCount: cached.length, isAuthenticated: api.isAuthenticated })

  if (!api.isAuthenticated) {
    console.log('[geofence] No auth, using cache:', cached.length)
    // Jika tidak authenticated tapi ada cached, coba renew session dulu
    // Ini akan dipanggil dari luar untuk retry auth
    return { ok: !!cached.length, count: cached.length, reason: cached.length ? 'ok' : 'unauthorized' }
  }

  try {
    let rows = await fetchGeofenceRows()
    if (!rows.ok && rows.reason === 'unauthorized' && await refreshSessionOnce()) {
      rows = await fetchGeofenceRows()
    }
    if (!rows.ok) {
      return { ok: false, count: cached.length, reason: rows.reason, error: rows.error }
    }
    if (!rows.data.length) {
      console.log('[geofence] Server mengirim array kosong, pakai cache')
      return { ok: true, count: cached.length, reason: 'empty' }
    }

    return saveSyncedRows(rows.data, cached)
  } catch (e) {
    console.error('[geofence] Sync error:', e)
    return { ok: false, count: cached.length, reason: 'network', error: String(e) }
  }
}

export interface ForceSyncResult {
  ok: boolean
  count: number
  reason?: 'ok' | 'empty' | 'unauthorized' | 'network'
  error?: string
}

/**
 * Force sync = tanpa throttle, untuk refresh manual.
 */
export async function forceSyncGeofencesFromBackend(): Promise<ForceSyncResult> {
  const cached = getStoredGeofencePoints()
  console.debug('[geofence] forceSyncGeofencesFromBackend mulai', { cachedCount: cached.length, isAuthenticated: api.isAuthenticated })

  if (!api.isAuthenticated) {
    console.log('[geofence] No auth, returning unauthorized (bukan empty) untuk trigger retry')
    return { ok: !!cached.length, count: cached.length, reason: cached.length ? 'ok' : 'unauthorized' }
  }

  try {
    let rows = await fetchGeofenceRows()
    if (!rows.ok && rows.reason === 'unauthorized' && await refreshSessionOnce()) {
      rows = await fetchGeofenceRows()
    }
    if (!rows.ok) {
      return { ok: false, count: cached.length, reason: rows.reason, error: rows.error }
    }
    if (!rows.data.length) {
      // Tarikan paksa (app dibuka / tombol sinkron) boleh menghapus cache
      // kalau server benar-benar tidak punya titik sama sekali. Dulu cache
      // last-known-good dipertahankan selamanya, sehingga titik yang sudah
      // dihapus admin tetap "nyangkut" di HP dan petugas terus dianggap di
      // area lama. Konfirmasi dengan satu request tanpa filter dermaga
      // supaya respons kosong karena filter akses tidak menghapus data.
      if (cached.length && await serverHasNoGeofences()) {
        saveGeofencePoints([])
        saveDiagnosis(buildDiagnosis([]))
        try { localStorage.setItem(LAST_SYNC_KEY, String(Date.now())) } catch {}
        try { window.dispatchEvent(new CustomEvent(GEOFENCE_UPDATED_EVENT, { detail: { count: 0 } })) } catch { /* ignore */ }
        console.log('[geofence] Server mengonfirmasi tidak ada titik — cache dikosongkan')
        return { ok: true, count: 0, reason: 'empty' }
      }
      console.log('[geofence] Server kosong (belum tentu final), pakai cache yang ada')
      return { ok: true, count: cached.length, reason: 'empty' }
    }

    const saved = saveSyncedRows(rows.data, cached)
    return { ...saved, reason: saved.reason === 'cached' ? 'ok' : saved.reason }
  } catch (e) {
    console.error('[geofence] Force sync error:', e)
    return { ok: false, count: cached.length, reason: 'network', error: String(e) }
  }
}

type FetchRowsResult = { ok: true; data: GeofenceRaw[] } | { ok: false; reason: 'unauthorized' | 'network'; error?: string }

async function fetchGeofenceRows(): Promise<FetchRowsResult> {
  const officer = getStoredOfficer()
  const accessibleIds = new Set<string>([
    ...(officer?.dermagaAccess ?? []).map(d => d.id).filter((id): id is string => isDockRef(id)),
    // `'default'` (cache rute lama) bukan dermaga — jangan dikirim sebagai
    // filter; query ke PostgREST dengan nilai non-UUID akan gagal 500 dan
    // seluruh sinkronisasi geofence berhenti.
    ...getStoredRoutes().map(route => route.dermagaId).filter((id): id is string => isDockRef(id)),
  ])
  const selected = getStoredDermaga()?.id
  // Jangan menambahkan dermaga tersimpan yang sudah tidak menjadi akses
  // petugas: server akan menolak (403) dan SELURUH sinkronisasi gagal.
  if (selected && isDockRef(selected) && (!accessibleIds.size || accessibleIds.has(selected))) {
    accessibleIds.add(selected)
  }

  // Hanya UUID yang dikirim sebagai filter. Kode dermaga lama yang tidak
  // ditemukan server akan dibalas 400 dan menggagalkan SELURUH sinkronisasi;
  // titik lama ber-kode tersebut tetap masuk lewat query tanpa filter.
  const requestIds = [...accessibleIds].filter(isUuid)
  const paths = requestIds.length
    ? requestIds.map(id => `/geofences?dermagaId=${encodeURIComponent(id)}`)
    : ['/geofences']
  const responses = await Promise.all(paths.map(path => api.get<GeofenceRaw[]>(path, 15000)))
  const failed = responses.find(response => !response.ok)
  if (failed) {
    const code = String(failed.error?.code ?? '')
    return {
      ok: false,
      reason: code === '401' || code === '403' || code.toLowerCase() === 'unauthorized' ? 'unauthorized' : 'network',
      error: failed.error?.message,
    }
  }

  const byId = new Map<string, GeofenceRaw>()
  for (const response of responses) {
    for (const row of response.data ?? []) {
      const id = String(row.id ?? '')
      if (id) byId.set(id, row)
    }
  }
  return { ok: true, data: [...byId.values()] }
}

/**
 * Konfirmasi bahwa server benar-benar tidak punya titik geofence.
 *
 * Dipakai hanya saat hasil tarikan kosong dan perangkat masih punya cache:
 * respons kosong karena filter dermaga tidak boleh menghapus titik yang
 * masih sah, tetapi titik yang sudah dihapus admin harus benar-benar hilang.
 */
async function serverHasNoGeofences(): Promise<boolean> {
  const res = await api.get<GeofenceRaw[]>('/geofences', 15000)
  if (!res.ok || !Array.isArray(res.data)) return false
  return res.data.length === 0
}

function saveSyncedRows(rows: GeofenceRaw[], cached: GeofencePoint[]): SyncResult {
  const routes = getStoredRoutes()
  const routeCodes = new Set(routes.map(route => normalizeRouteCode(route.code)))
  const accessibleIds = new Set<string>([
    ...(getStoredOfficer()?.dermagaAccess ?? []).map(d => d.id).filter((id): id is string => isDockRef(id)),
    ...routes.map(route => route.dermagaId).filter((id): id is string => isDockRef(id)),
  ])
  const selectedId = getStoredDermaga()?.id
  if (selectedId && isDockRef(selectedId) && (!accessibleIds.size || accessibleIds.has(selectedId))) {
    accessibleIds.add(selectedId)
  }

  // Petakan baris mentah LEBIH DULU, lalu diagnosis dihitung dari titik milik
  // dermaga petugas TANPA melihat flag `enabled`. Dulu filter `enabled`
  // dijalankan sebelum diagnosis, sehingga server yang mengirim 2 titik
  // nonaktif tampil sebagai "0 titik diterima" dan penyebabnya tidak terlihat
  // sama sekali di layar.
  const mapped = rows.map(mapGeofence).filter((point): point is GeofencePoint => !!point)
  const receivedPoints = mapped.filter(point => {
    const dermagaId = point.dermagaId
    return !accessibleIds.size || !dermagaId || accessibleIds.has(dermagaId) || /^[A-Z]+-D\d+$/i.test(dermagaId)
  })
  const points = receivedPoints.filter(point => point.enabled)
  const diagnosis = buildDiagnosis(receivedPoints)

  if (!points.length) {
    // Server mengirim baris tetapi tidak ada satu pun titik aktif untuk
    // petugas ini (semua dinonaktifkan / dihapus admin). Cache lama HARUS
    // dikosongkan; dulu perangkat tetap memakai titik yang sudah tidak
    // berlaku sehingga geofence seolah-olah "nyangkut". Diagnosis tetap
    // disimpan agar layar bisa menyebut jumlah yang diterima vs aktif.
    saveDiagnosis(diagnosis)
    if (cached.length) {
      saveGeofencePoints([])
      try { localStorage.setItem(LAST_SYNC_KEY, String(Date.now())) } catch {}
      try { window.dispatchEvent(new CustomEvent(GEOFENCE_UPDATED_EVENT, { detail: { count: 0 } })) } catch { /* ignore */ }
    }
    return { ok: true, count: 0, reason: 'empty' }
  }

  // Yang DISIMPAN adalah semua titik aktif milik dermaga yang boleh diakses
  // petugas — BUKAN hanya yang kode rutenya cocok saat sync ini.
  //
  // Dulu cache ditimpa dengan irisan rute (routeMatched). Begitu rute/petugas
  // berganti dermaga (atau kode rute di master berbeda format), titik yang
  // "tidak cocok" terhapus dari perangkat dan petugas melihat "Area bertugas
  // belum tersedia" — persis keluhan geofence yang berhenti berfungsi lagi
  // setelah sempat normal. Penyaringan per rute cukup dilakukan saat MEMBACA
  // (scopedGeofencePoints), yang punya fallback dan tidak menghapus data.
  const canonical = (items: GeofencePoint[]) => items.map(point => ({
    id: point.id,
    name: point.name,
    latitude: point.latitude,
    longitude: point.longitude,
    radiusMeters: point.radiusMeters,
    allowedRoutes: point.allowedRoutes,
    dermagaId: point.dermagaId ?? null,
    pointType: point.pointType ?? 'both',
    enabled: point.enabled,
  }))
  const oldSerialized = JSON.stringify(canonical(cached))
  const newSerialized = JSON.stringify(canonical(points))
  saveGeofencePoints(points)
  saveDiagnosis(diagnosis)
  localStorage.setItem(LAST_SYNC_KEY, String(Date.now()))
  if (oldSerialized !== newSerialized) {
    try { window.dispatchEvent(new CustomEvent(GEOFENCE_UPDATED_EVENT, { detail: { count: points.length } })) } catch { /* ignore */ }
  }
  console.log('[geofence] Synced', points.length, 'points, rute cocok:', routeCodes.size)
  return { ok: true, count: points.length, reason: 'ok' }
}

export async function syncGeofencesFromBackend(opts?: { force?: boolean }): Promise<SyncResult> {
  console.debug('[geofence] syncGeofencesFromBackend', { force: opts?.force })
  if (opts?.force) {
    return forceSyncGeofencesFromBackend()
  }
  // Check throttle
  const lastSync = Number(localStorage.getItem(LAST_SYNC_KEY) || 0)
  const THROTTLE = 5 * 60 * 1000 // 5 minutes
  if (Date.now() - lastSync < THROTTLE && !opts?.force) {
    const cached = getStoredGeofencePoints()
    console.debug('[geofence] Throttled, pakai cache')
    return { ok: !!cached.length, count: cached.length, reason: 'cached' }
  }
  return syncFromServer()
}

// ─── Raw mapping ───────────────────────────────────────────────────────────────

interface GeofenceRaw {
  id: string
  name?: string
  locationName?: string
  location_name?: string
  latitude: number
  longitude: number
  radius_meters?: number
  radiusMeters?: number
  allowed_routes?: string[]
  allowedRoutes?: string[]
  allowed_route_codes?: string[]
  allowedRouteCodes?: string[]
  dermaga_id?: string
  dermagaId?: string
  point_type?: string
  pointType?: string
  enabled?: boolean
}

function mapGeofence(g: GeofenceRaw): GeofencePoint | null {
  const lat = Number(g.latitude)
  const lon = Number(g.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const routes = g.allowed_routes || g.allowedRoutes || g.allowed_route_codes || g.allowedRouteCodes || []
  return {
    id: String(g.id),
    name: g.locationName || g.location_name || g.name || 'Titik Geofence',
    latitude: lat,
    longitude: lon,
    radiusMeters: Number(g.radius_meters ?? g.radiusMeters) || 100,
    allowedRoutes: Array.isArray(routes) ? routes.map(String).filter(Boolean) : [],
    dermagaId: g.dermaga_id || g.dermagaId || null,
    pointType: normalizeGeofenceRole(g.point_type ?? g.pointType),
    enabled: g.enabled === undefined || g.enabled === null || g.enabled !== false,
    strictEnforceOutsideArea: true,
  }
}

// ─── Diagnosis ─────────────────────────────────────────────────────────────────

/**
 * Ringkasan hasil sinkronisasi untuk layar diagnosa.
 *
 * `points` harus berisi SEMUA titik milik dermaga petugas, termasuk yang
 * nonaktif. Dengan begitu `received > active === 0` bisa dibedakan dari
 * "server tidak mengirim apa pun": penyebabnya admin menonaktifkan titik,
 * bukan rute yang tidak cocok atau konfigurasi yang hilang.
 */
function buildDiagnosis(points: GeofencePoint[]): GeofenceScopeDiagnosis {
  const routes = getStoredRoutes()
  const routeCodes = new Set(routes.map(r => normalizeRouteCode(r.code)))

  const scoped = points.filter(p =>
    p.enabled && (p.allowedRoutes.length === 0 || p.allowedRoutes.some(r => routeCodes.has(normalizeRouteCode(r))))
  )

  return {
    received: points.length,
    active: points.filter(p => p.enabled).length,
    scoped: scoped.length,
    assignedCodes: [...routeCodes],
    hasUnassigned: scoped.length === 0 && points.length > 0,
  }
}

// ─── Active geofence snapshot ─────────────────────────────────────────────────

export interface ActiveSnapshot {
  valid: boolean
  /** Titik utama (terdekat / sesuai peran) — dipertahankan untuk kompatibilitas. */
  activePoint: GeofencePoint | null
  /**
   * SEMUA titik milik dermaga yang radiusnya mencakup posisi petugas,
   * diurutkan dari yang terdekat. Dipakai banner "Sedang bertugas di ...".
   */
  activePoints: GeofencePoint[]
  blocked?: boolean
  configMissing?: boolean
  reason?: string
  /**
   * Gabungan rute dari SEMUA titik geofence yang mencakup posisi petugas,
   * bukan hanya titik terdekat. Satu area bisa punya beberapa titik (mis.
   * SJRE→SBDZ dan SBDZ→SJRE); petugas boleh memilih rute mana pun yang
   * diizinkan di area itu.
   */
  allowedRoutes?: string[]
  /** true = ada titik umum (tanpa batas rute) di posisi ini. */
  unrestrictedRoutes?: boolean
  /**
   * Titik terdekat dari posisi petugas, walaupun posisinya di luar radius.
   * Dipakai layar untuk menjelaskan "di luar area" beserta jaraknya, bukan
   * sekadar "titik aktif belum tersedia".
   */
  nearestPoint?: GeofencePoint | null
  nearestDistanceMeters?: number | null
}

/**
 * Pilih titik yang benar-benar ditempati petugas.
 * Urutan: titik milik dermaga terpilih dulu, peran eksplisit sesuai tahap
 * (start/end) bila diminta, lalu jarak terdekat. Dengan begitu beberapa titik
 * di lokasi/radius sama (mis. titik awal & tujuan pada koordinat identik untuk
 * testing) tetap terdeteksi presisi sesuai perannya, bukan hanya 1 lokasi.
 */
function pickPointAt(
  points: GeofencePoint[],
  pos: { latitude: number; longitude: number },
  dockId?: string | null,
  phase?: GeofencePhase,
): GeofencePoint | null {
  const scored = points
    .map(p => {
      const dist = haversineDistance(pos.latitude, pos.longitude, p.latitude, p.longitude)
      const inRange = dist <= p.radiusMeters
      let dockMatch = true
      if (dockId) {
        // Legacy IDs (non-UUID) selalu match
        dockMatch = !p.dermagaId || !isUuid(p.dermagaId) || p.dermagaId === dockId
      }
      const dockPriority = !dockId || dockMatch ? 0 : (p.dermagaId && isUuid(p.dermagaId) ? 2 : 1)
      const role = normalizeGeofenceRole(p.pointType)
      const explicitRolePriority = phase && role === phase ? 0 : 1
      return { point: p, dist, inRange, dockPriority, explicitRolePriority }
    })
    .filter(s => s.inRange)
    .sort(
      (a, b) =>
        a.dockPriority - b.dockPriority ||
        a.explicitRolePriority - b.explicitRolePriority ||
        a.dist - b.dist,
    )
  return scored[0]?.point ?? null
}

async function resolvePosition(
  gpsPosition?: { latitude: number; longitude: number },
): Promise<{ latitude: number; longitude: number } | null> {
  if (gpsPosition) return gpsPosition
  const cached = getCachedGpsFix()
  if (cached) return { latitude: cached.latitude, longitude: cached.longitude }
  const fix = await getCurrentPosition()
  return fix ? { latitude: fix.lat, longitude: fix.lng } : null
}

function pointsForDock(points: GeofencePoint[], dockId?: string | null): GeofencePoint[] {
  if (!dockId) return points
  const exactDock = points.filter(point => point.dermagaId === dockId)
  const shared = points.filter(point => !point.dermagaId || !isUuid(point.dermagaId))
  const scoped = exactDock.length ? [...exactDock, ...shared] : shared
  // Titik bisa saja tertaut ke dermaga lain (data admin berubah / petugas
  // memilih dermaga berbeda). Jangan langsung menyimpulkan "konfigurasi
  // kosong": nilai dulu posisi sebenarnya, lalu UI menampilkan status
  // "di luar area bertugas" (mismatch) apa adanya. Dulu kondisi ini memicu
  // sync berulang dan memblokir petugas yang sudah berdiri di titiknya.
  return scoped.length ? scoped : points
}

/**
 * Rute yang boleh DIMULAI dari sebuah titik.
 *
 * - Titik `start`/`both` mengizinkan kode yang tertulis.
 * - Titik `end` hanya mengizinkan arah PULANG (kebalikan kode). Contoh:
 *   titik tujuan "SJRE-SBDZ" di SBDZ boleh dipakai memulai "SBDZ-SJRE",
 *   tetapi tidak boleh memulai "SJRE-SBDZ" dari SBDZ.
 * - Titik `both` (data lama) mengizinkan kedua arah.
 */
function startRouteCodesFor(point: GeofencePoint): string[] {
  const role = normalizeGeofenceRole(point.pointType)
  if (role === 'both') {
    return [...point.allowedRoutes, ...point.allowedRoutes.map(reverseRouteCode)]
  }
  if (role === 'end') return point.allowedRoutes.map(reverseRouteCode)
  return [...point.allowedRoutes]
}

/**
 * Gabungan rute dari semua titik yang mencakup posisi petugas.
 *
 * Titik tanpa `allowedRoutes` berarti umum: seluruh rute di dermaga itu
 * boleh dipakai (`unrestricted = true`). Titik lain menyumbang kode rutenya,
 * disesuaikan dengan peran titik untuk tahap yang diminta.
 */
function routesAtPosition(
  points: GeofencePoint[],
  pos: { latitude: number; longitude: number },
  dockId?: string | null,
  phase?: GeofencePhase,
): { routes: string[]; unrestricted: boolean } {
  const inRange = points.filter(point =>
    belongsTo(point, dockId ?? null)
    && haversineDistance(pos.latitude, pos.longitude, point.latitude, point.longitude) <= point.radiusMeters,
  )

  const unrestricted = inRange.some(point => point.allowedRoutes.length === 0)
  const seen = new Set<string>()
  const routes: string[] = []
  for (const point of inRange) {
    const codes = phase === 'start' ? startRouteCodesFor(point) : point.allowedRoutes
    for (const route of codes) {
      const key = normalizeRouteCode(route)
      if (!key || seen.has(key)) continue
      seen.add(key)
      routes.push(route)
    }
  }
  return { routes, unrestricted }
}

/**
 * Dapatkan titik geofence aktif berdasarkan lokasi GPS saat ini.
 *
 * `phase` membatasi titik sesuai perannya:
 *  - 'start' → titik awal + titik 'both' (dipakai saat memilih rute/input)
 *  - 'end'   → titik tujuan + titik 'both' (dipakai saat submit/end trip)
 *  - tanpa phase → semua titik (dipakai layar yang hanya menampilkan posisi)
 * Kalau dockId disediakan → hanya titik milik dermaga tsb.
 */
export async function getActiveGeofenceSnapshot(
  gpsPosition?: { latitude: number; longitude: number },
  dockId?: string | null,
  phase?: GeofencePhase,
): Promise<ActiveSnapshot> {
  const scoped = scopedGeofencePoints(getStoredGeofencePoints())
  if (scoped.length === 0) {
    return { valid: false, activePoint: null, activePoints: [], blocked: true, configMissing: true }
  }

  const phasePoints = phase
    ? scoped.filter(point => geofenceRoleServes(point.pointType, phase))
    : scoped
  const allForDock = pointsForDock(scoped, dockId)

  const pos = await resolvePosition(gpsPosition)
  if (!pos) {
    return { valid: false, activePoint: null, activePoints: [], blocked: true, reason: 'GPS tidak tersedia' }
  }

  // Titik terdekat dari SEMUA titik dermaga (walau di luar radius), supaya
  // layar bisa menjelaskan jarak saat petugas di luar area.
  const nearest = allForDock
    .map(point => ({
      point,
      distance: haversineDistance(pos.latitude, pos.longitude, point.latitude, point.longitude),
    }))
    .sort((a, b) => a.distance - b.distance)[0]
  const nearestPoint = nearest?.point ?? null
  const nearestDistanceMeters = nearest ? nearest.distance : null

  // Utamakan titik yang sesuai tahap (start/end). Kalau di lokasi petugas
  // TIDAK ADA titik untuk tahap itu, jangan langsung memblokir: satu titik
  // terminal bisa ditandai admin sebagai 'end' untuk rute masuk, tetapi
  // petugas yang berdiri di sana justru perlu memulai rute kebalikannya.
  // Fallback ke titik mana pun yang mencakup posisi, selama rutenya cocok
  // (lihat routeAllowed yang menerima arah terbalik).
  let activePoint = pickPointAt(pointsForDock(phasePoints, dockId), pos, dockId, phase)
  if (!activePoint) {
    activePoint = pickPointAt(allForDock, pos, dockId, phase)
  }
  if (!activePoint) {
    return {
      valid: false,
      activePoint: null,
      activePoints: [],
      nearestPoint,
      nearestDistanceMeters,
      blocked: true,
      reason: phase && phasePoints.length === 0
        ? (phase === 'end'
          ? 'Titik tujuan (end trip) belum diatur admin.'
          : 'Titik awal (input) belum diatur admin.')
        : undefined,
    }
  }

  // Semua titik dermaga yang radiusnya mencakup posisi petugas, terdekat
  // lebih dulu. Satu area bisa punya beberapa titik (mis. satu titik per
  // arah rute), jadi banner perlu menyebut keduanya.
  const activePoints = allForDock
    .filter(point =>
      belongsTo(point, dockId ?? null)
      && haversineDistance(pos.latitude, pos.longitude, point.latitude, point.longitude) <= point.radiusMeters,
    )
    .sort((a, b) =>
      haversineDistance(pos.latitude, pos.longitude, a.latitude, a.longitude)
      - haversineDistance(pos.latitude, pos.longitude, b.latitude, b.longitude),
    )

  // Satu area bisa punya beberapa titik (mis. satu titik per arah rute).
  // Semua rute dari titik yang mencakup posisi ini digabung, supaya petugas
  // bisa memilih rute mana pun yang memang diizinkan di area tersebut.
  const access = routesAtPosition(allForDock, pos, dockId, phase)
  return {
    valid: true,
    activePoint,
    activePoints,
    nearestPoint,
    nearestDistanceMeters,
    allowedRoutes: access.routes,
    unrestrictedRoutes: access.unrestricted,
  }
}

// ─── Purge ─────────────────────────────────────────────────────────────────────

export function purgeGeofenceCache(): void {
  try {
    localStorage.removeItem(GEOFENCE_KEY)
    localStorage.removeItem(GEOFENCE_DIAG_KEY)
    localStorage.removeItem(LAST_SYNC_KEY)
  } catch {}
}

// ─── Validation ────────────────────────────────────────────────────────────────

export interface RouteValidationResult {
  valid: boolean
  blocked?: boolean
  configMissing?: boolean
  activePoint?: GeofencePoint | null
  reason?: string
}

/**
 * Apakah titik mengizinkan rute ini.
 *
 * - `allowedRoutes` kosong = titik umum, berlaku untuk SEMUA rute. Ini sama
 *   dengan perlakuan `scopedGeofencePoints`; dulu titik umum dianggap tidak
 *   mengizinkan apa pun sehingga petugas yang berdiri di titik umum selalu
 *   diblokir saat validasi trip.
 * - Arah terbalik dianggap rute yang sama untuk pasangan pulang-pergi
 *   ("SBDZ-SJRE" == "SJRE-SBDZ").
 */
export function routeMatchesPoint(
  point: Pick<GeofencePoint, 'allowedRoutes'>,
  routeCode: string,
): boolean {
  if (!point.allowedRoutes.length) return true

  const normalizedRouteCode = normalizeRouteCode(routeCode)
  const normalizedAllowed = point.allowedRoutes.map(normalizeRouteCode)
  const directMatch = normalizedAllowed.includes(normalizedRouteCode)
  const reverseCode = normalizedRouteCode.split('-').reverse().join('-')
  const reverseMatch = normalizedAllowed.includes(reverseCode)

  console.debug('[geofence] Route match:', {
    requestedCode: routeCode,
    normalizedCode: normalizedRouteCode,
    reverseCode,
    allowedCodes: point.allowedRoutes,
    directMatch,
    reverseMatch,
  })

  return directMatch || reverseMatch
}

/**
 * Validasi LOKASI AWAL: rute hanya bisa dipakai kalau petugas berada di titik
 * awal (atau titik 'both') yang mengizinkan rute tersebut.
 *
 * Kandidat dipilih per rute + peran + posisi (bukan 1 titik global), supaya
 * beberapa titik geofence di lokasi/radius sama tetap terdeteksi presisi.
 */
export async function validateRouteForCurrentLocation(
  routeCode: string,
  gpsPosition?: { latitude: number; longitude: number },
  dockId?: string | null,
): Promise<RouteValidationResult> {
  const scoped = scopedGeofencePoints(getStoredGeofencePoints())
  if (scoped.length === 0) {
    return { valid: false, blocked: true, configMissing: true }
  }

  // Titik awal dikenali dari kode asal pada nama titik (mis. "TITIK SJRE"),
  // lalu diperiksa peran titik: titik 'end' hanya boleh memulai arah pulang.
  const allowsStart = (point: GeofencePoint): boolean => {
    if (!point.allowedRoutes.length) return true
    const target = normalizeRouteCode(routeCode)
    return startRouteCodesFor(point).some(code => normalizeRouteCode(code) === target)
  }
  const routePoints = scoped.filter(allowsStart)
  // Nama titik yang memuat kode asal (mis. "TITIK SJRE") menang atas peran
  // point_type untuk data lama yang perannya tertukar. Titik tujuan biasa
  // (namanya memuat kode tujuan) tidak ikut aturan ini.
  const originPoints = routeEndpointPoints(routeCode).origin
  const startCapable = originPoints.length ? originPoints : routePoints

  // Tidak ada titik awal yang mengizinkan rute ini sama sekali.
  if (startCapable.length === 0) {
    const snap = await getActiveGeofenceSnapshot(gpsPosition, dockId, 'start')
    if (snap.configMissing) {
      return { valid: false, blocked: true, configMissing: true }
    }
    if (!snap.valid || !snap.activePoint) {
      // Belum ada titik awal untuk tahap ini, atau GPS/posisi tidak valid.
      if (snap.blocked && snap.reason) {
        return { valid: false, blocked: true, activePoint: null, reason: snap.reason }
      }
      if (scoped.some(point => geofenceRoleServes(point.pointType, 'start'))) {
        return { valid: false, blocked: true, activePoint: null }
      }
      return {
        valid: false,
        blocked: true,
        activePoint: null,
        reason: 'Titik awal (input) belum diatur admin.',
      }
    }
    // Titik aktif bisa berupa titik 'end' di terminal yang sama. Kalau titik
    // itu mengizinkan rute ini sebagai arah PULANG, rute sah dipakai —
    // jangan mengembalikan "tidak diizinkan" hanya karena peran titiknya end.
    if (allowsStart(snap.activePoint)) {
      return { valid: true, activePoint: snap.activePoint }
    }
    const allowed = snap.activePoint.allowedRoutes.join(', ')
    return {
      valid: false,
      blocked: true,
      activePoint: snap.activePoint,
      reason: `Rute ${routeCode} tidak diizinkan di titik ${snap.activePoint.name}. Rute yang diizinkan: ${allowed}`,
    }
  }

  const pos = await resolvePosition(gpsPosition)
  if (!pos) {
    return { valid: false, blocked: true, activePoint: null, reason: 'GPS tidak tersedia' }
  }

  let activePoint = pickPointAt(pointsForDock(startCapable, dockId), pos, dockId, 'start')
  if (!activePoint && routePoints.length) {
    // Titik bernama kode asal bisa berada jauh (nama lama), sementara titik
    // lain di posisi petugas tetap mengizinkan rute ini. Jangan blokir.
    activePoint = pickPointAt(pointsForDock(routePoints, dockId), pos, dockId, 'start')
  }
  if (!activePoint) {
    return { valid: false, blocked: true, activePoint: null }
  }

  return { valid: true, activePoint }
}

/** Apakah nama lokasi titik memuat kode lokasi (SJRE/SBDZ) sebagai kata. */
function pointNameHasCode(point: GeofencePoint, code: string): boolean {
  const want = String(code ?? '').trim().toUpperCase()
  if (!want) return false
  const tokens = String(point.name ?? '').toUpperCase().split(/[^A-Z0-9]+/)
  return tokens.includes(want)
}

/** Titik awal & tujuan untuk sebuah rute, berdasarkan kode lokasi di nama titik. */
function routeEndpointPoints(routeCode: string): {
  all: GeofencePoint[]
  origin: GeofencePoint[]
  destination: GeofencePoint[]
} {
  const normalized = normalizeRouteCode(routeCode)
  const [from, to] = normalized.split('-')
  const all = scopedGeofencePoints(getStoredGeofencePoints())
    .filter(point => routeMatchesPoint(point, routeCode))
  return {
    all,
    origin: all.filter(point => pointNameHasCode(point, from)),
    destination: all.filter(point => pointNameHasCode(point, to)),
  }
}

/**
 * Titik geofence TUJUAN sebuah rute — ujung `to` pada kode "FROM-TO"
 * (mis. "SBDZ-SJRE" → titik yang namanya memuat "SJRE", mis. "TITIK SJRE").
 *
 * Penentuan titik (prioritas berurutan):
 *  1. titik yang namanya memuat kode tujuan (aturan yang sama dengan
 *     validasi kirim/edit trip),
 *  2. titik berperan `end` yang mengizinkan rute ini,
 *  3. titik mana pun yang mengizinkan rute ini.
 * Bila `dockId` diisi, hanya titik milik dermaga itu yang dipertimbangkan.
 * Mengembalikan null kalau tidak ada titik yang cocok (GPS mati / data
 * belum sinkron) — pemanggil memakai fallback jarak statis atau
 * menyembunyikan teks, bukan menampilkan "0m".
 */
export function getRouteDestinationPoint(
  routeCode: string,
  dockId?: string | null,
): GeofencePoint | null {
  const { all, destination } = routeEndpointPoints(routeCode)
  const inDock = (point: GeofencePoint): boolean => !dockId || belongsTo(point, dockId)
  return (
    destination.find(inDock) ??
    all.find(point => inDock(point) && normalizeGeofenceRole(point.pointType) === 'end') ??
    all.find(inDock) ??
    null
  )
}

/**
 * Validasi LOKASI PENGIRIMAN trip.
 *
 * Aturan revisi: trip boleh DIKIRIM dari titik awal MAUPUN titik tujuan.
 * Contoh input di SJRE lalu kirim di SJRE (sebelum berangkat) atau di SBDZ
 * (setelah sampai). Yang tidak boleh di titik tujuan hanyalah MENGEDIT trip
 * (lihat validateTripEditForCurrentLocation).
 *
 * Titik dipilih dari semua titik yang mengizinkan rute ini, bukan hanya peran
 * 'end', karena data admin lama bisa punya peran yang tertukar untuk rute
 * arah sebaliknya.
 */
export async function validateTripEndForCurrentLocation(
  routeCode: string,
  gpsPosition?: { latitude: number; longitude: number },
  dockId?: string | null,
): Promise<RouteValidationResult> {
  const points = getStoredGeofencePoints()
  if (scopedGeofencePoints(points).length === 0) {
    return { valid: false, blocked: true, configMissing: true }
  }

  const { all, origin, destination } = routeEndpointPoints(routeCode)
  const candidates = all.length ? [...origin, ...destination, ...all] : []
  const unique = [...new Map(candidates.map(point => [point.id, point])).values()]

  if (unique.length === 0) {
    return {
      valid: false,
      blocked: true,
      activePoint: null,
      reason: `Titik awal/tujuan untuk rute ${routeCode} belum diatur admin.`,
    }
  }

  const pos = await resolvePosition(gpsPosition)
  if (!pos) {
    return { valid: false, blocked: true, activePoint: null, reason: 'GPS tidak tersedia' }
  }

  const activePoint = pickPointAt(pointsForDock(unique, dockId), pos, dockId)
  if (!activePoint) {
    return { valid: false, blocked: true, activePoint: null }
  }
  return { valid: true, activePoint }
}

/**
 * Validasi izin MENGEDIT trip: hanya di titik awal trip.
 *
 * Titik awal dicari dari nama titik yang memuat kode asal rute (mis. SJRE),
 * dengan cadangan peran 'start' untuk data lama yang namanya tidak memuat
 * kode lokasi. Di titik tujuan tombol edit tidak boleh muncul.
 */
export async function validateTripEditForCurrentLocation(
  routeCode: string,
  gpsPosition?: { latitude: number; longitude: number },
  dockId?: string | null,
): Promise<RouteValidationResult> {
  const scoped = scopedGeofencePoints(getStoredGeofencePoints())
  if (scoped.length === 0) {
    return { valid: false, blocked: true, configMissing: true }
  }

  const { origin } = routeEndpointPoints(routeCode)
  const startRole = scoped
    .filter(point => routeMatchesPoint(point, routeCode))
    .filter(point => geofenceRoleServes(point.pointType, 'start'))
  const candidates = origin.length ? origin : startRole

  if (candidates.length === 0) {
    return {
      valid: false,
      blocked: true,
      activePoint: null,
      reason: 'Titik awal trip ini belum diatur admin.',
    }
  }

  const pos = await resolvePosition(gpsPosition)
  if (!pos) {
    return { valid: false, blocked: true, activePoint: null, reason: 'GPS tidak tersedia' }
  }

  const activePoint = pickPointAt(pointsForDock(candidates, dockId), pos, dockId, 'start')
  if (!activePoint) {
    return {
      valid: false,
      blocked: true,
      activePoint: null,
      reason: 'Edit trip hanya bisa dilakukan di titik awal trip.',
    }
  }
  return { valid: true, activePoint }
}

// ─── Validation helpers ──────────────────────────────────────────────────

/**
 * Validasi apakah data titik geofence valid.
 */
export function isValidGeofencePoint(p: GeofencePoint): string[] {
  const errors: string[] = []
  if (!p.name.trim()) errors.push('Nama lokasi wajib diisi')
  if (!Number.isFinite(p.latitude) || Math.abs(p.latitude) > 90) errors.push('Latitude tidak valid')
  if (!Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180) errors.push('Longitude tidak valid')
  if (!Number.isFinite(p.radiusMeters) || p.radiusMeters <= 0) errors.push('Radius harus > 0')
  return errors
}

// ─── GPS location ─────────────────────────────────────────────────────────────

/**
 * Coba dapat posisi GPS dari browser/device.
 * Mengembalikan null pada kegagalan (bukan throw).
 */
/**
 * Ambil posisi GPS.
 *
 * Mengembalikan null hanya kalau benar-benar TIDAK ADA posisi yang bisa
 * dipakai - termasuk posisi lama (stale) yang masih dipakai sebagai
 * cadangan. Field `stale` menandai bahwa koordinat bukan fix terbaru.
 *
 * Timeout Android untuk GPS cold start sering lebih dari 8 detik, jadi
 * batas 8 detik guarantee kode 3 (Timeout expired) dan memblokir petugas
 * di layar "Pilih Rute".
 */
export interface GpsPosition {
  lat: number
  lng: number
  accuracy?: number
  /** true = koordinat berasal dari fix lama, bukan permintaan terbaru. */
  stale?: boolean
  /** Umur fix dalam milidetik (hanya kalau stale). */
  ageMs?: number
}

const GPS_CACHE_TTL = 30_000

// Timeout permintaan GPS.
//
// DULU 8 detik -> di lapangan (HP petugas di bawah naungan/beton, kondisi
// sinyal GPS yang bersih) hampir selalu berakhir sebagai
// `GeolocationPositionError { code: 3, message: 'Timeout expired' }`.
// Akibatnya validasi rute terblokir padahal GPS sebenarnya bisa lock dalam
// 10-25 detik.
//
// 30 detik untuk mode high-accuracy (GPS chipset butuh waktu mengunci),
// 15 detik untuk mode jaringan (fallback, biasanya jauh lebih cepat).
const GPS_HIGH_ACCURACY_TIMEOUT_MS = 30_000
const GPS_NETWORK_TIMEOUT_MS = 15_000

let pendingGpsRequest: Promise<{ lat: number; lng: number; accuracy?: number } | null> | null = null

// ponytail: GPS watch Keeping cache tetap hangat. Dengan watch, layar "Pilih
// Rute" hampir selalu punya fix instan (tidak menunggu 8-15 detik GPS cold
// start). Watch hanya hidup selama aplikasi aktif.
let _gpsWatchId: string | null = null
let _gpsWatchWanted = false
let _gpsWatchRetry: ReturnType<typeof setTimeout> | null = null

/**
 * Error GPS yang masih bisa dicoba dengan provider lain.
 *
 * Kode GeolocationPositionError:
 *   1 = PERMISSION_DENIED  -> jangan dicoba ulang (izin sudah ditolak)
 *   2 = POSITION_UNAVAILABLE -> coba provider jaringan
 *   3 = TIMEOUT -> GPS belum lock -> coba provider jaringan
 */
function isRetryableFixError(error: unknown): boolean {
  const code = (error as { code?: number } | null)?.code
  return code === 2 || code === 3
}

/**
 * Fix GPS terakhir yang diketahui (dari watch GPS atau cache), TANPA
 * permintaan jaringan. Dipakai sebagai fallback terakhir supaya petugas
 * tidak terblokir total hanya karena GPS belum lock.
 */
export function getLastKnownPosition():
  | { lat: number; lng: number; accuracy?: number; timestamp: number }
  | null {
  const fix = getCachedGpsFix()
  if (!fix) return null
  return {
    lat: fix.latitude,
    lng: fix.longitude,
    accuracy: fix.accuracy,
    timestamp: fix.timestamp,
  }
}

export function startGpsWatch(): void {
  _gpsWatchWanted = true
  if (_gpsWatchId) return
  try {
    void Geolocation.watchPosition(
      { enableHighAccuracy: true, timeout: GPS_HIGH_ACCURACY_TIMEOUT_MS, maximumAge: 3000 },      // Capacitor mengirim error watch lewat parameter kedua callback ini
      // (watchPosition hanya menerima options + satu callback).
      (position: { coords?: { latitude: number; longitude: number; accuracy?: number } } | null, err?: unknown) => {
        const c = position?.coords
        if (c) {
          cacheGpsFix({
            latitude: c.latitude,
            longitude: c.longitude,
            accuracy: c.accuracy,
            timestamp: Date.now(),
          })
          return
        }
        if (!err) return
        // Watch bisa berhenti sendiri (GPS di-restart OS, izin dicabut sementara,
        // layar mati). Dulu `_gpsWatchId` tetap terisi sehingga start berikutnya
        // dianggap "sudah jalan" — cache GPS membeku dan cek lokasi kembali
        // menunggu cold start. Sekarang dijadwalkan satu percobaan ulang.
        _gpsWatchId = null
        if (!_gpsWatchWanted || _gpsWatchRetry) return
        _gpsWatchRetry = setTimeout(() => {
          _gpsWatchRetry = null
          if (_gpsWatchWanted) startGpsWatch()
        }, 10_000)
      },
    )
      .then(id => {
        if (!_gpsWatchWanted) {
          try { void Geolocation.clearWatch({ id }) } catch { /* ignore */ }
          return
        }
        _gpsWatchId = id
      })
      .catch(() => { _gpsWatchId = null })
  } catch { /* GPS tidak tersedia */ }
}

export function stopGpsWatch(): void {
  _gpsWatchWanted = false
  if (_gpsWatchRetry) {
    clearTimeout(_gpsWatchRetry)
    _gpsWatchRetry = null
  }
  if (!_gpsWatchId) return
  try { void Geolocation.clearWatch({ id: _gpsWatchId }) } catch { /* ignore */ }
  _gpsWatchId = null
}

export function getCurrentPosition(options: { force?: boolean } = {}): Promise<GpsPosition | null> {
  const cached = getCachedGpsFix()
  if (!options.force && cached && Date.now() - cached.timestamp <= GPS_CACHE_TTL) {
    return Promise.resolve({ lat: cached.latitude, lng: cached.longitude, accuracy: cached.accuracy })
  }
  if (pendingGpsRequest) return pendingGpsRequest

  const requestFix = (highAccuracy: boolean) => Geolocation.getCurrentPosition({
    enableHighAccuracy: highAccuracy,
    timeout: highAccuracy ? GPS_HIGH_ACCURACY_TIMEOUT_MS : GPS_NETWORK_TIMEOUT_MS,
    maximumAge: highAccuracy ? 15_000 : 60_000,
  })

  pendingGpsRequest = requestFix(true)
      // Timeout (code 3) / POSITION_UNAVAILABLE (code 2) = GPS belum lock;
      // coba sekali pakai provider jaringan (biasanya jauh lebih cepat).
      .catch(error => {
        if (isRetryableFixError(error)) return requestFix(false)
        throw error
      })
      .then(position => {
        const fix = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Date.now(),
        }
        cacheGpsFix(fix)
        return { lat: fix.latitude, lng: fix.longitude, accuracy: fix.accuracy }
      })
      .catch(error => {
        console.warn('[geofence] Gagal mendapatkan GPS:', error)
        // Fallback terakhir: pakai fix terakhir yang diketahui. Membiarkan
        // petugas lanjut dengan posisi (sedikit) lama lebih baik daripada
        // memblokir perjalanan hanya karena GPS belum lock.
        const last = getLastKnownPosition()
        if (last) {
          console.warn('[geofence] Pakai fix GPS terakhir yang tersimpan (akurasi', last.accuracy, 'm)')
          return { lat: last.lat, lng: last.lng, accuracy: last.accuracy }
        }
        return null
      })
      .finally(() => { pendingGpsRequest = null })

  return pendingGpsRequest
}
