import { api } from './api'



export interface BackendTrip {
  id: string
  no_trip: string
  officer_id: string
  region_id: string
  status_muatan: 'muatan' | 'kosong'
  route_from: string
  route_to: string
  keterangan: string | null
  foto_kosong_path: string | null
  is_synced: number
  created_at: string
  vehicle_count: number

  officer_name?: string | null
  region_code?: string | null
}



export async function fetchTrips(): Promise<BackendTrip[] | null> {
  return api.getOk<BackendTrip[]>('/trips')
}



/** Dokumen pembatalan trip yang dikirim dari aplikasi mobile. */
export interface TripCancellation {
  id: string
  no_cancel: string
  officer_id: string
  reason: string
  note: string | null
  route_from: string | null
  route_to: string | null
  route_code: string | null
  condition: string | null
  vehicle_count: number
  vehicles: Array<{ plate?: string; type?: string; category?: string; load?: string; tariff?: number }> | null
  photo_count: number
  /** Foto draft (bukti pembatalan) — dokumen versi lama tidak punya ini. */
  photos?: Array<{ url: string; label?: string | null }> | null
  started_at: string | null
  cancelled_at: string
  created_at: string
  officer_name?: string | null
  region_code?: string | null
}



/** Filter untuk daftar/ringkasan dokumen pembatalan. */
export interface TripCancellationFilters {
  /** Tanggal mulai (YYYY-MM-DD, WIB). */
  startDate?: string
  /** Tanggal selesai (YYYY-MM-DD, WIB). */
  endDate?: string
  /** Alasan pembatalan tertentu. */
  reason?: string
  /** Pencarian bebas (no. dokumen, rute, keterangan). */
  q?: string
}

/** Ringkasan dokumen pembatalan (untuk kartu statistik & grafik). */
export interface TripCancellationSummary {
  total: number
  byReason: { reason: string; count: number }[]
  byDay: { day: string; count: number }[]
  byOfficer: { officerId: string; officerName: string; count: number }[]
  vehicleCount: number
  photoCount: number
}



/**
 * Query string dari filter (kosong kalau tidak ada filter).
 *
 * `extra` dipakai untuk menambahkan parameter mode ke query yang SAMA.
 * Dulu ringkasan menempelkan `&mode=summary` di luar helper ini, sehingga
 * tanpa filter URL-nya menjadi `/trips/cancellations&mode=summary` — `&` tanpa
 * `?` membuat query string ikut jadi bagian path dan server membalas 404.
 */
function cancellationQuery(
  filters?: TripCancellationFilters,
  extra?: Record<string, string>,
): string {
  const params = new URLSearchParams()
  if (filters?.startDate) params.set('startDate', filters.startDate)
  if (filters?.endDate) params.set('endDate', filters.endDate)
  if (filters?.reason) params.set('reason', filters.reason)
  if (filters?.q) params.set('q', filters.q)
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value)
  const s = params.toString()
  return s ? `?${s}` : ''
}



/** Daftar dokumen pembatalan (admin). */
export async function fetchTripCancellations(filters?: TripCancellationFilters): Promise<TripCancellation[] | null> {
  return api.getOk<TripCancellation[]>(`/trips/cancellations${cancellationQuery(filters)}`)
}



/** Ringkasan dokumen pembatalan (admin) — dipakai untuk kartu & grafik. */
export async function fetchTripCancellationSummary(filters?: TripCancellationFilters): Promise<TripCancellationSummary | null> {
  return api.getOk<TripCancellationSummary>(`/trips/cancellations${cancellationQuery(filters, { mode: 'summary' })}`)
}



export interface ReportVehicle {
  id: string
  no_polisi: string
  vehicle_type: string

  golongan: string

  kategori?: string | null
  master_golongan?: string | null
  has_load: number
  tariff_amount: number
  /** Sumber harga yang dipakai: master | master-jenis | region | region-row | internal | snapshot | tanpa-tarif. */
  tarif_source?: string | null
  /** Nominal master saat trip dicatat (audit trail). */
  tariff_amount_saved?: number | null
  foto_path: string | null
  foto_captured_at?: string | null
  latitude?: number | null
  longitude?: number | null

  photo_url?: string | null
}



export interface ReportTrip {
  id: string
  no_trip: string
  route_from: string | null
  route_to: string | null
  status_muatan: 'muatan' | 'kosong'
  keterangan: string | null
  foto_kosong_path: string | null
  foto_captured_at?: string | null
  foto_latitude?: number | null
  foto_longitude?: number | null
  started_at?: string | null
  completed_at?: string | null
  created_at: string
  officer_name?: string | null
  region_name?: string | null
  region_code?: string | null

  dermaga_name?: string | null
  dermaga_code?: string | null
  route_name?: string | null
  route_from_name?: string | null
  route_to_name?: string | null
  vehicle_count: number
  trip_revenue: number | null
  vehicles: ReportVehicle[]
  all_photos?: string[]
  trip_photo?: string | null
  /** Swafoto petugas (kalau trip punya). */
  selfie_photo?: string | null
  /** Foto bukti muatan (kalau trip punya). */
  proof_photo?: string | null
}



export const OPERATIONAL_CATEGORIES = ['Internal', 'Eksternal', 'Lokal']



// Bacai kategori operasional kendaraan (Internal / Eksternal / Lokal).
// Backend sudah resolves kategori dari pindaian plat terbaru; nilai pada
// tabel vehicles dipakai sebagai cadangan untuk data lama.
/** Label sumber tarif yang dipakai di laporan. */
export function tarifSourceLabel(source: string | null | undefined): string {
  switch (String(source ?? '')) {
    case 'internal': return 'Internal - tidak ditagih'
    case 'master': return 'Master Tarif'
    case 'master-jenis': return 'Master Tarif (per jenis)'
    case 'region': return 'Tarif Region'
    case 'region-row': return 'Tarif Region (per jenis)'
    // Harga yang dibekukan saat trip dikirim (tidak ikut berubah saat tarif diedit).
    case 'snapshot': return 'Harga saat trip dikirim'
    case 'tanpa-tarif': return 'Tanpa tarif'
    default: return '-'
  }
}


export function reportGolongan(vehicle: ReportVehicle | undefined | null): string {
  const resolved = String(vehicle?.kategori ?? '').trim()
  if (resolved) return resolved
  const raw = String(vehicle?.golongan ?? '').trim()
  const low = raw.toLowerCase()
  if (low.startsWith('internal')) return 'Internal'
  if (low.startsWith('eksternal')) return 'Eksternal'
  if (low.startsWith('lokal')) return 'Lokal'
  return raw || '-'
}



export function vehicleUnitLabel(
  vehicles: ReportVehicle[],
  vehicle: ReportVehicle | undefined,
): string {
  if (!vehicle) return '-'
  const idx = Math.max(0, vehicles.findIndex(x => x.id === vehicle.id))
  const type = (vehicle.vehicle_type || 'Kendaraan').trim()
  const key = type.toLowerCase()
  let n = 0
  for (let i = 0; i <= idx; i++) {
    if ((vehicles[i]?.vehicle_type ?? '').trim().toLowerCase() === key) n++
  }
  return `${type.replace(/^Truck/i, 'Truk')} ${n}`
}



export interface ReportFilters {
  golongan?: string
  vehicleType?: string
  route?: string
  /** Filter per dermaga (uuid). */
  dermagaId?: string
  /** Filter per rute (uuid). */
  routeId?: string
  status?: string
  muatan?: 'ada' | 'tanpa'
  q?: string

  startDate?: string
  endDate?: string
}



function toQuery(f?: ReportFilters): string {
  if (!f) return ''
  const params = new URLSearchParams()
  if (f.golongan) params.set('golongan', f.golongan)
  if (f.vehicleType) params.set('vehicleType', f.vehicleType)
  if (f.route) params.set('route', f.route)
  if (f.dermagaId) params.set('dermagaId', f.dermagaId)
  if (f.routeId) params.set('routeId', f.routeId)
  if (f.status) params.set('status', f.status)
  if (f.muatan) params.set('muatan', f.muatan)
  if (f.q) params.set('q', f.q)
  if (f.startDate) params.set('startDate', f.startDate)
  if (f.endDate) params.set('endDate', f.endDate)
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}



export async function fetchTripReports(filters?: ReportFilters): Promise<ReportTrip[] | null> {
  return api.getOk<ReportTrip[]>(`/reports/trips${toQuery(filters)}`)
}



export interface ReportDermagaOption {
  id: string
  name: string
  code?: string | null
  region_name?: string | null
  region_code?: string | null
}

export interface ReportRouteOption {
  id: string
  name: string
  route_from: string
  route_to: string
  dermaga_id?: string | null
  dermaga_name?: string | null
  dermaga_code?: string | null
}

export interface ReportFilterOptions {
  golongan: string[]
  vehicleTypes: string[]
  /** Semua dermaga master, urut nama. */
  dermagas?: ReportDermagaOption[]
  /** Semua rute master, urut dermaga lalu asal/tujuan. */
  routes?: ReportRouteOption[]
}



export async function fetchReportFilters(): Promise<ReportFilterOptions | null> {
  return api.getOk<ReportFilterOptions>('/reports/trips/filters')
}



export interface ReportSummary {
  totalTrips: number
  totalVehicles: number
  totalRevenue: number
}



export async function fetchReportSummary(
  startDate?: string,
  endDate?: string,
): Promise<ReportSummary | null> {
  const params = new URLSearchParams()
  if (startDate) params.set('startDate', startDate)
  if (endDate) params.set('endDate', endDate)
  const qs = params.toString()
  return api.getOk<ReportSummary>(`/reports/summary${qs ? `?${qs}` : ''}`)
}



export function dayKeyWib(raw: string | null | undefined): string {
  if (!raw) return '-'
  const iso = /Z|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d)
}



export function formatReportDateTime(
  raw: string | null | undefined,
  opts: { withSeconds?: boolean } = {},
): { date: string; time: string; full: string } {
  if (!raw) return { date: '-', time: '-', full: '-' }

  const iso = /Z|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: raw, time: '', full: raw }

  const date = d.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const time = d.toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    ...(opts.withSeconds ? { second: '2-digit' } : {}),
    hour12: false,
  }).replace(/\./g, ':')
  return { date, time, full: `${date} · ${time} WIB` }
}



export function reportPlace(t: ReportTrip): string {
  return t.region_name || t.region_code || '-'
}



function placePair(name?: string | null, code?: string | null): string {
  if (name) return code ? `${name} (${code})` : name
  return code || '-'
}



export function reportAsal(t: ReportTrip): string {
  return placePair(t.route_from_name, t.route_from)
}



export function reportTujuan(t: ReportTrip): string {
  return placePair(t.route_to_name, t.route_to)
}



export function reportRentang(f: ReportFilters): string {
  return f.startDate || f.endDate
    ? `${f.startDate || 'Awal'} s/d ${f.endDate || 'Akhir'}`
    : 'Semua tanggal'
}

/** Format tanggal ISO (YYYY-MM-DD) ke gaya Indonesia: "5 Januari 2026". */
export function formatTanggalId(iso?: string): string {
  if (!iso) return ''
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
}

/** Label rentang tanggal untuk judul export: "1 Januari 2026 s/d 5 Januari 2026". */
export function reportRentangLabel(f: ReportFilters): string {
  if (f.startDate || f.endDate) {
    const a = formatTanggalId(f.startDate) || 'Awal'
    const b = formatTanggalId(f.endDate) || 'Akhir'
    return a === b ? a : `${a} s/d ${b}`
  }
  return 'Semua tanggal'
}

/** Label tanggal export hari ini: "7 Januari 2026". */
export function exportTanggalLabel(now: Date = new Date()): string {
  return now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
}
