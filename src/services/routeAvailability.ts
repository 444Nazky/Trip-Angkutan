import { normalizeRouteCode } from './geofence'
import type { UiRoute } from './auth'

/**
 * Apakah sebuah rute ada di daftar izin titik geofence.
 *
 * Memakai `normalizeRouteCode` yang sama dengan validasi trip, jadi
 * "SBDZ→SJRE", "sbdz - sjre", dan "SBDZ-SJRE" dianggap rute yang sama.
 *
 * Fungsi ini mencocokkan arah PERSIS. Arah kebalikan ditambahkan oleh
 * `getActiveGeofenceSnapshot` sesuai peran titik (titik 'end' menghasilkan
 * arah pulang), sehingga kontrol arah tetap di tangan admin.
 */
export function routeAllowed(code: string, allowedRoutes: string[] | null | undefined): boolean {
  if (!allowedRoutes?.length) return false
  const target = normalizeRouteCode(code)
  return allowedRoutes.some(allowed => normalizeRouteCode(allowed) === target)
}

export interface PartitionedRoutes {
  /** Rute yang boleh dipakai di posisi petugas sekarang — tampil paling atas. */
  available: UiRoute[]
  /** Rute lain: tetap ditampilkan (SOP rute ganda) tapi dikunci. */
  locked: UiRoute[]
}

/**
 * Pisahkan rute menjadi tersedia & terkunci tanpa mengubah urutan aslinya.
 *
 * Dulu daftar tampil apa adanya, sehingga rute yang diizinkan geofence bisa
 * berada di bawah dan petugas harus scroll dulu untuk menemukannya.
 */
export function partitionRoutes(
  routes: UiRoute[],
  allowedRoutes: string[] | null | undefined,
): PartitionedRoutes {
  const available: UiRoute[] = []
  const locked: UiRoute[] = []
  for (const route of routes) {
    if (routeAllowed(route.code, allowedRoutes)) available.push(route)
    else locked.push(route)
  }
  return { available, locked }
}

/**
 * Kode rute yang sebaiknya dipilih otomatis.
 *
 * - Pilihan petugas yang masih diizinkan dipertahankan (jangan menimpa).
 * - Kalau belum ada / pilihannya terkunci, ambil rute pertama yang tersedia.
 * - Tidak ada rute tersedia (di luar geofence) → null, biarkan kosong.
 */
export function pickAutoRouteCode(opts: {
  routes: UiRoute[]
  allowedRoutes: string[] | null | undefined
  currentCode?: string | null
}): string | null {
  const { routes, allowedRoutes, currentCode } = opts
  if (currentCode && routeAllowed(currentCode, allowedRoutes)) return currentCode
  if (!allowedRoutes?.length) return null

  // Utamakan kode yang ditulis admin (arah persis).
  const normalizedAllowed = new Set(allowedRoutes.map(normalizeRouteCode))
  const exact = routes.find(route => normalizedAllowed.has(normalizeRouteCode(route.code)))
  return exact?.code ?? null
}
