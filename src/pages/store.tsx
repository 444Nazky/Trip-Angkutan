import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  VEHICLE_TYPES_UPDATED_EVENT,
  getStoredVehicleTypes,
  vehicleTypeKey,
  type VehicleType,
} from '../services/vehicleTypes'
import {
  addToSyncQueue,
  onTripSynced,
  removeSyncItemsForTrip,
  retrySyncItem,
  notifyQueueListeners,
  readQueuedPhotos,
  type QueuedPhotos,
} from '../services/sync'
import { ensureBackendSession, getStoredOfficer, logout as endBackendSession, refreshBackendSession } from '../services/auth'
import { api } from '../services/api'
import { dbAll, dbClear, dbDelete, dbGet, dbPutMany, initLocalDb } from '../services/localDb'
import { syncOfficersToLocal, getStoredOfficers, OFFICERS_UPDATED_EVENT } from '../services/officers'
import { TARIFF_UPDATED_EVENT } from '../services/masterTariffs'
import { prefetchAllCriticalData } from '../services/prefetch'
import {
  draftExpired,
  hasCountedDraft,
  hasDraftContent,
  readDraftFor,
  writeDraftFor,
  type DraftInfo,
} from '../services/tripDraft'
import { getCachedSettings, pullAppSettings } from '../services/appSettings'
import { buildCancelDocument, queueCancelDocument, readDeliveredCancels } from '../services/tripCancel'
import { GUEST_ID, GUEST_NAME, isGuestOfficerId, notifyGuestBlocked } from '../services/guestGuard'
import type { MobileScreen } from './types'
import type { Officer } from './types'




export interface VehicleEntry {
  plate: string
  type: string
  category: string
  golongan?: string
  load?: 'loaded' | 'empty'
  tariff: number

  photoUrl?: string
  photoCapturedAt?: string
  photoLatitude?: number | null
  photoLongitude?: number | null

  plateStatus?: string

  originRegion?: string
  checkpointRegion?: string
}




export interface Trip {
  id: string
  /**
   * Id trip yang dipakai SEBAGAI KUNCI IDEMPOTEN di server.
   *
   * Dulu server memakai `id` (format "TRP-2026-0001") sebagai kunci. Format
   * itu dihitung dari daftar trip DI PERANGKAI, jadi nomor yang sama dipakai
   * ulang ketika riwayat perangkat dihapus atau petugas memakai perangkat
   * kedua. Server lalu menganggap trip itu "sama" dan MENIMPA trip lama:
   * baris baru tidak pernah dibuat dan created_at tetap tanggal lama, jadi
   * petugas melihat "terkirim" padahal trip-nya tidak muncul di dashboard.
   *
   * Sekarang `id` hanya untuk tampilan; kunci idempoten memakai UUID yang
   * dibuat sekali saat trip dicatat dan ikut tersimpan di IndexedDB, jadi
   * unik lintas perangkat dan tetap sama saat retry.
   */
  clientTripId?: string
  route: string
  routeCode?: string
  routeFrom?: string
  routeTo?: string
  status: string
  time: string
  date: string
  load: 'Ada Muatan' | 'Kosong'
  vehicle: string
  type: string
  category: string
  revenue: string
  revenueNum: number
  officer: string
  duration: string
  photo: boolean
  photoUrl?: string
  photoCapturedAt?: string
  photoLatitude?: number | null
  photoLongitude?: number | null
  startedAt?: string
  completedAt?: string
  vehicles?: VehicleEntry[]
  synced?: boolean
  /** Base URL server yang menerima trip ini (menampilkan mismatch endpoint). */
  syncedTarget?: string
  officerId?: string
  selfieUrl?: string
  selfieCapturedAt?: string
  /** Foto bukti muatan (setelah swafoto, wajib sebelum trip dikirim). */
  proofUrl?: string
  proofCapturedAt?: string
  proofLatitude?: number | null
  proofLongitude?: number | null
  /** Dermaga tempat trip dibuat (dasar izin edit di titik awal). */
  dermagaId?: string
  updatedAt?: number
  /** true = trip ini DIBATALKAN (bukan dikirim). */
  canceled?: boolean
  /** Alasan pembatalan (wajib diisi petugas). */
  cancelReason?: string
  /** Id dokumen pembatalan di antrean kirim. */
  cancelId?: string
}




export interface Draft {
  routeCode: string | null
  condition: 'kosong' | 'muatan' | null
  vehicles: VehicleEntry[]
  vehicleForm: { plate: string; type: string; category: string; load: 'loaded' | 'empty' }
  editVehicleIndex?: number | null
  photo: boolean
  photoUrl?: string
  photoCapturedAt?: string
  photoLatitude?: number | null
  photoLongitude?: number | null
  vPhoto: boolean
  vPhotoUrl?: string
  vPhotoCapturedAt?: string
  vPhotoLatitude?: number | null
  vPhotoLongitude?: number | null
  retakeTarget?: { tripId: string; kind: 'trip' | 'vehicle'; index?: number }
  vehiclePhotoTarget?: number
  selfieUrl?: string
  selfieCapturedAt?: string
  proofUrl?: string
  proofCapturedAt?: string
  proofLatitude?: number | null
  proofLongitude?: number | null
  /** Diisi saat mengedit trip yang sudah ada; kosong = trip baru. */
  editingTripId?: string
  cameraReturn?: MobileScreen

  cameraFrom: MobileScreen

  cameraMode: 'photo' | 'ocr' | 'selfie' | 'proof'

  ocrResult?: string

  ocrError?: string
  startedAt: number | null
}




/**
 * Baris tarif untuk dipakai di perangkat.
 *
 * Tipe ini TIDAK lagi diturunkan dari data contoh bawaan - semua nilainya
 * berasal dari master tarif server (lihat services/masterTariffs.ts).
 */
export interface TariffRow {
  id?: string
  golongan: string
  type: string
  loaded: string
  loadedNum: number
  empty: string
  emptyNum: number
  /** Tarif kategori Lokal dari server (per jenis, fallback tarif lokal wilayah). */
  lokalNum?: number
  desc: string
}




export type VerifyIntent = 'switch' | 'security'




interface StoreValue {
  loggedIn: boolean
  login: (userType: 'admin' | 'member' | 'guest') => void
  /**
   * Masuk sebagai tamu: sesi baca-saja (lihat/pratinjau halaman boleh,
   * aksi tulis/kirim diblokir lewat `requireAuth` + guard di bawah).
   * Tidak menyentuh sesi backend, tidak butuh region/rute/dermagaAccess.
   */
  loginGuest: () => void
  /**
   * Penjaga aksi untuk mode tamu. Bila tamu: tampilkan notifikasi
   * "Masuk dulu untuk <action>." dan kembalikan false (aksi JANGAN jalan);
   * bila petugas login: kembalikan true.
   */
  requireAuth: (action: string) => boolean
  /** true bila sesi saat ini adalah tamu (mode lihat saja). */
  isGuest: boolean
  logout: () => void
  userType: 'admin' | 'member' | 'guest'
  officer: Officer
  setOfficerId: (id: string) => void
  refreshOfficers: (force?: boolean) => Promise<void>
  trips: Trip[]
  /** true setelah riwayat dimuat dari IndexedDB (sumber kebenaran). */
  tripsLoaded: boolean
  tariffs: TariffRow[]
  /** Master jenis kendaraan (dari database) - sumber daftar pilihan di form kendaraan. */
  vehicleTypes: VehicleType[]
  officers: Officer[]
  saveOfficers: (rows: Officer[]) => void
  draft: Draft
  /** Umur draft (dasar batas 15 menit) — null kalau tidak ada draft berisi. */
  draftInfo: DraftInfo | null
  /**
   * Draft sudah TERHITUNG (minimal 1 kendaraan sudah diinput).
   *
   * Sumber kebenaran tunggal: store, Beranda, dan Riwayat memakai aturan
   * yang sama (`hasCountedDraft`), jadi tidak mungkin ada layar yang
   * menganggap ada draft sementara layar lain menganggap tidak ada.
   */
  draftCounted: boolean
  /**
   * Draft sudah lewat batas umur: isiannya dibekukan (tidak bisa diedit
   * atau menambah kendaraan). Petugas masih bisa mengirim trip atau
   * membatalkannya dengan alasan.
   */
  draftLocked: boolean
  /**
   * Batas umur draft (menit) yang berlaku di perangkat ini.
   *
   * Diambil dari server (dashboard admin → tab "Pengaturan"), jadi owner
   * bisa mengubahnya tanpa build baru. Nilai bawaan: 15 menit.
   */
  draftTtlMinutes: number
  resetDraft: () => void
  /** Batalkan draft: membuat dokumen pembatalan (alasannya wajib). */
  cancelDraft: (reason: string) => boolean
  patchDraft: (p: Partial<Draft>) => void
  addVehicle: (v: VehicleEntry) => void
  patchDraftVehicle: (index: number, fields: Partial<VehicleEntry>) => void
  removeDraftVehicle: (index: number) => void
  editDraftVehicle: (index: number) => void
  /** Muat trip lama ke draft untuk diedit (hanya dari titik awal trip). */
  editTrip: (trip: Trip) => void
  startTrip: () => void
  finishEmptyTrip: () => void
  finishMuatanTrip: () => void
  patchTripPhoto: (tripId: string, fields: Partial<Trip>) => void
  patchVehiclePhoto: (tripId: string, vehicleIndex: number, fields: Partial<VehicleEntry>) => void
  detailTripId: string | null
  setDetailTripId: (id: string | null) => void
  pendingOfficerId: string | null
  verifyIntent: VerifyIntent
  beginVerify: (opts: { pendingOfficerId: string | null; intent: VerifyIntent }) => void
  clearVerify: () => void

  setActiveDermaga: (id: string | null) => void
  clearAllTrips: () => void
  /** Hapus satu trip lokal (tidak masuk riwayat dan tidak dikirim). */
  deleteTrip: (id: string) => void
  /** Hapus satu kendaraan dari trip tanpa menghapus trip/region lain. */
  deleteTripVehicle: (id: string, vehicleIndex: number) => void
}

/**
 * Bentuk draft di penyimpanan lokal.
 *
 * `createdAt` adalah dasar batas umur 15 menit (lihat services/tripDraft.ts)
 * dan TIDAK bergeser saat draft diubah; `savedAt` hanya untuk menampilkan
 * "terakhir diubah". Setiap petugas punya draft sendiri (kunci penyimpanannya
 * berbeda), jadi perangkat yang dipakai bergantian tidak menampilkan draft
 * orang lain.
 */
type StoredDraft = import('../services/tripDraft').StoredDraft

const emptyDraft: Draft = {
  routeCode: null,
  condition: null,
  vehicles: [],
  vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
  editVehicleIndex: null,
  photo: false,
  photoUrl: undefined,
  photoCapturedAt: undefined,
  photoLatitude: undefined,
  photoLongitude: undefined,
  vPhoto: false,
  vPhotoUrl: undefined,
  vPhotoCapturedAt: undefined,
  vPhotoLatitude: undefined,
  vPhotoLongitude: undefined,
  retakeTarget: undefined,
  vehiclePhotoTarget: undefined,
  selfieUrl: undefined,
  selfieCapturedAt: undefined,
  proofUrl: undefined,
  proofCapturedAt: undefined,
  proofLatitude: undefined,
  proofLongitude: undefined,
  editingTripId: undefined,
  cameraReturn: undefined,
  cameraFrom: 'vehicle-form',
  cameraMode: 'photo',
  startedAt: null,
}

const StoreCtx = createContext<StoreValue | null>(null)




const LS = {
  trips: 'trip.trips.v1',
  officer: 'trip.officerId.v1',
  session: 'trip.session.v1',
  tariffs: 'trip.tariffs.v1',
  officers: 'trip.officers.v1',
}




function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}




export function parseRp(s: string): number {
  const digits = s.replace(/[^\d]/g, '')
  return digits ? parseInt(digits, 10) : 0
}




export function formatRp(n: number): string {
  return `Rp ${n.toLocaleString('id-ID')}`
}
const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']




export function fmtDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`
}




export function fmtTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}




export function fmtClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}




export function fmtElapsed(totalSec: number): string {
  // Tanpa durasi yang sah, tampilkan "-" — jangan klaim "0dtk".
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '-'
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}j ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m`
  return `${s}dtk`
}




/**
 * Cari tarif master untuk satu jenis kendaraan.
 *
 * Pencocokan memakai kunci normalisasi yang sama dengan server
 * ("Truk Kecil" = "truk kecil" = "Truck Kecil"). Kalau jenisnya tidak ada di
 * master, hasilnya `undefined` - BUKAN tarif contoh.
 *
 * Dulu fallback-nya "Truck Sedang" (atau baris pertama daftar contoh), jadi
 * kendaraan yang tidak dikenal ikut membawa angka fiktif yang tersimpan di
 * laporan. Harga yang dipakai server dihitung ulang dari master region saat
 * trip dikirim, jadi angka di perangkat hanya perkiraan tampilan.
 */
export function tariffFor(vehicleType: string): TariffRow | undefined {
  const list = load<TariffRow[]>(LS.tariffs, [])
  const want = vehicleTypeKey(vehicleType)
  if (!want) return undefined
  return list.find(t => vehicleTypeKey(t.type) === want)
}

// Get golongan from tariff table for a vehicle type (for backend submission)
export function golonganFor(vehicleType: string): string {
  return tariffFor(vehicleType)?.golongan ?? ''
}

/**
 * Tarif satu kendaraan sesuai kategori & kondisi muatannya.
 *
 * Aturannya HARUS sama dengan server (resolveTariff):
 * - Internal  -> 0 (tidak ditagih)
 * - Lokal     -> lokalNum (per jenis; server sudah mengisinya dengan tarif
 *                lokal wilayah bila tarif per jenis belum diisi)
 * - lainnya   -> loadedNum / emptyNum master tarif
 *
 * Dulu semua non-Internal memakai loadedNum/emptyNum. Begitu admin mengisi
 * tarif Lokal berbeda, angka di HP dan nominal yang disimpan server berbeda —
 * petugas mengutip satu harga, kantor menagih harga lain.
 * Jenis tanpa tarif master -> 0 (tanpa tarif), bukan angka contoh.
 */
export function vehicleTariff(vehicleType: string, category: string, load: 'loaded' | 'empty'): number {
  const cat = category.trim().toLowerCase()
  if (cat === 'internal') return 0
  const t = tariffFor(vehicleType)
  if (!t) return 0
  if (cat === 'lokal') return t.lokalNum ?? 0
  return load === 'empty' ? t.emptyNum : t.loadedNum
}



/**
 * Nomor urut trip.
 *
 * Disimpan di localStorage TERPISAH dari daftar trip, supaya penomoran tidak
 * reset ketika petugas menghapus riwayat ("Hapus Semua Riwayat"). Dulu
 * penomoran dihitung dari daftar trip, jadi setelah riwayat dihapus nomor
 * mulai dari 1 lagi - dan nomor yang sama dipakai untuk trip yang berbeda.
 * Local memakai id sebagai kunci, jadi dua trip dengan id sama saling
 * menimpa di riwayat, dan server ikut menganggapnya trip yang sama.
 */
const TRIP_SEQ_KEY = 'trip.seq.v1'

function readTripSeq(): number {
  try {
    const raw = localStorage.getItem(TRIP_SEQ_KEY)
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

function writeTripSeq(value: number): void {
  try { localStorage.setItem(TRIP_SEQ_KEY, String(value)) } catch { /* quota */ }
}

export function nextTripId(trips: Trip[]): string {
  // Format sama dengan server: TRP + YYYYMMDDHHMMSS (WIB), mis.
  // TRP20261117163045. Nomor trip jadi bisa dibaca manusia dan tidak lagi
  // bergantung pada nomor urut perangkat yang bisa bentrok antar HP.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const pick = (type: string) => parts.find(part => part.type === type)?.value ?? '00'
  const base = `TRP${pick('year')}${pick('month')}${pick('day')}${pick('hour')}${pick('minute')}${pick('second')}`
  writeTripSeq(readTripSeq() + 1)
  if (!trips.some(t => t.id === base)) return base
  // Dua trip pada detik yang sama: beri urutan pendek agar riwayat lokal tidak
  // saling menimpa.
  for (let i = 1; i <= 99; i++) {
    const candidate = `${base}-${String(i).padStart(2, '0')}`
    if (!trips.some(t => t.id === candidate)) return candidate
  }
  return `${base}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
}

/**
 * Kunci idempoten untuk trip: UUID, dibuat SEKALI saat trip dicatat.
 *
 * Berbeda dari `id` (yang hanya untuk tampilan), nilai ini ikut tersimpan
 * di IndexedDB, jadi tetap sama saat retry dan tetap berbeda antar perangkat.
 */
export function newClientTripId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch { /* fallback di bawah */ }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}





export function normalizeCategory(c?: string): string | undefined {
  if (!c) return c

  if (!/^ekst/i.test(c)) return c
  return /tanpa|bebas/i.test(c) ? 'Eksternal Bebas' : 'Eksternal'
}




export function unitLabel(list: VehicleEntry[] | undefined, index: number): string {
  const arr = list ?? []
  const v = arr[index]
  if (!v) return `Kendaraan ${index + 1}`
  const key = (v.type ?? '').trim().toLowerCase()
  let n = 0
  for (let i = 0; i <= index; i++) {
    if ((arr[i]?.type ?? '').trim().toLowerCase() === key) n++
  }
  const name = (v.type || 'Kendaraan').replace(/^Truck/i, 'Truk')
  return `${name} ${n}`
}




function normalizeTrips(list: Trip[]): Trip[] {
  return list.map(t => ({
    ...t,
    category: normalizeCategory(t.category) ?? t.category,
    vehicles: t.vehicles?.map(v => ({ ...v, category: normalizeCategory(v.category) ?? v.category })),
  }))
}




/** Apakah trip masih menyimpan data foto (bukan hasil cache metadata). */
function hasTripPhoto(trip: Trip): boolean {
  if (trip.photoUrl) return true
  if (trip.selfieUrl) return true
  if (trip.proofUrl) return true
  return !!trip.vehicles?.some(v => !!v.photoUrl)
}




/**
 * Perbandingan murah untuk memutuskan "state tidak berubah": cukup ada/tidaknya
 * foto. Isi foto hanya berubah lewat aksi yang menaikkan `updatedAt`
 * (patchTripPhoto / patchVehiclePhoto), jadi perbandingan boolean sudah cukup —
 * dan penting: tanpa cek ini, optimasi "sama → pakai state lama" justru
 * membuang foto yang baru dipulihkan dari IndexedDB.
 */
function samePhotoPresence(a: Trip | undefined, b: Trip | undefined): boolean {
  if (!a || !b) return a === b
  return hasTripPhoto(a) === hasTripPhoto(b)
}


/**
 * Buang data foto (base64) dari sebuah trip.
 *
 * Dipakai untuk cache metadata di localStorage: foto disimpan penuh di
 * IndexedDB (kuota besar), sedangkan localStorage hanya ~5 MB. Kalau foto
 * ikut disimpan di localStorage, 3-5 trip sudah menghabiskan kuota dan trip
 * berikutnya hilang dari riwayat.
 */
export function stripTripPhotos(trip: Trip): Trip {
  return {
    ...trip,
    photoUrl: undefined,
    selfieUrl: undefined,
    proofUrl: undefined,
    vehicles: trip.vehicles?.map(v => ({ ...v, photoUrl: undefined })),
  }
}




/**
 * Salin foto (beserta metadata jepretannya) dari versi yang SUDAH tersimpan ke
 * versi baru yang tidak membawa foto.
 *
 * Aturan: foto hanya bergerak MAJU. State `trips` awalnya diisi dari cache
 * metadata `localStorage` — yang sengaja TIDAK memuat foto — sehingga menulis
 * state itu mentah-mentah ke IndexedDB menghapus foto yang tersimpan permanen
 * (gejala: "Foto Dokumentasi (0)" di Riwayat setelah aplikasi dibuka ulang).
 * Versi baru yang benar-benar membawa foto (termasuk hasil ambil ulang) selalu
 * menang, jadi tidak ada foto yang "nyangkut" di data lama.
 */
export function withStoredPhotos(next: Trip, stored?: Trip): Trip {
  if (!stored) return next
  const picked: Partial<Trip> = {}
  if (!next.photoUrl && stored.photoUrl) {
    picked.photoUrl = stored.photoUrl
    picked.photoCapturedAt = stored.photoCapturedAt
    picked.photoLatitude = stored.photoLatitude
    picked.photoLongitude = stored.photoLongitude
  }
  if (!next.selfieUrl && stored.selfieUrl) {
    picked.selfieUrl = stored.selfieUrl
    picked.selfieCapturedAt = stored.selfieCapturedAt
  }
  if (!next.proofUrl && stored.proofUrl) {
    picked.proofUrl = stored.proofUrl
    picked.proofCapturedAt = stored.proofCapturedAt
    picked.proofLatitude = stored.proofLatitude
    picked.proofLongitude = stored.proofLongitude
  }
  const vehicles = next.vehicles?.map(v => {
    if (v.photoUrl) return v
    const plate = v.plate?.trim().toUpperCase()
    // Cocokkan per plat, bukan per index: urutan kendaraan bisa berubah dan
    // index yang bergeser akan menempelkan foto ke unit yang salah.
    const match = stored.vehicles?.find(s => !!s.photoUrl && !!plate && s.plate?.trim().toUpperCase() === plate)
    return match
      ? {
          ...v,
          photoUrl: match.photoUrl,
          photoCapturedAt: match.photoCapturedAt,
          photoLatitude: match.photoLatitude,
          photoLongitude: match.photoLongitude,
        }
      : v
  })
  return { ...next, ...picked, vehicles }
}




/** Isi foto yang masih KOSONG dari salinan antrean (foto yang sudah ada dibiarkan). */
function applyQueuedPhotos(trip: Trip, q: QueuedPhotos): Trip {
  const vehicles = trip.vehicles?.map((v, i) => {
    const url = q.vehiclePhotos[i]
    return !v.photoUrl && url ? { ...v, photoUrl: url } : v
  })
  return {
    ...trip,
    photoUrl: trip.photoUrl ?? q.tripPhotoUrl,
    selfieUrl: trip.selfieUrl ?? q.selfieUrl,
    proofUrl: trip.proofUrl ?? q.proofUrl,
    vehicles,
  }
}




/**
 * Pemulihan terakhir untuk foto yang sudah terlanjur hilang dari store `trips`.
 *
 * Antrean sync (`pending`) menyimpan foto secara utuh dan tidak pernah ditulis
 * sebagai metadata-only, jadi selama trip masih menunggu kirim, fotonya masih
 * bisa dikembalikan ke Riwayat — sekaligus memastikan upload tetap membawa blob
 * foto yang valid.
 */
async function recoverPhotosFromQueue(trips: Trip[]): Promise<Trip[]> {
  const missing = trips.filter(t => !hasTripPhoto(t))
  if (!missing.length) return trips
  const healed = new Map<string, Trip>()
  for (const t of missing) {
    const queued = await readQueuedPhotos(t.id)
    if (queued) healed.set(String(t.id), applyQueuedPhotos(t, queued))
  }
  if (!healed.size) return trips
  return trips.map(t => healed.get(String(t.id)) ?? t)
}




/**
 * Simpan riwayat ke IndexedDB tanpa pernah menghapus foto yang sudah tersimpan.
 * Diekspor agar bisa diuji langsung (lihat store.persistence.test.tsx).
 */
export async function persistTrips(trips: Trip[]): Promise<void> {
  try {
    const rows: Trip[] = []
    for (const t of trips) {
      if (hasTripPhoto(t)) { rows.push(t); continue }
      // Trip tanpa foto = lapisan cache metadata. Baca versi tersimpan dulu
      // supaya foto tetap utuh di IndexedDB.
      const stored = await dbGet<Trip>('trips', t.id).catch(() => null)
      rows.push(withStoredPhotos(t, stored ?? undefined))
    }
    const ok = await dbPutMany<Trip>('trips', rows)
    if (!ok) {
      console.warn('[store] riwayat gagal disimpan ke IndexedDB (kuota penuh?) — foto masih ada di antrean sync')
    }
  } catch (err) {
    console.warn('[store] riwayat gagal disimpan ke IndexedDB:', err)
  }
}


/** Riwayat yang DITAMPILKAN di layar History: 3 hari terakhir. */
export const HISTORY_VIEW_MS = 3 * 24 * 60 * 60 * 1000

/**
 * Data trip disimpan di perangkat sampai 40 hari supaya trip yang sudah
 * tersinkron masih bisa diekspor (menu Profil → Ekspor Data Trip). Server
 * tetap menyimpan seluruh data.
 */
export const LOCAL_TRIP_RETENTION_MS = 40 * 24 * 60 * 60 * 1000

/**
 * Pisahkan trip yang sudah boleh dihapus dari penyimpanan perangkat.
 *
 * Data yang BELUM pasti sampai ke server tidak pernah dihapus:
 * - trip normal hanya dibuang kalau `synced === true`
 * - trip DIBATALKAN hanya dibuang kalau dokumen pembatalannya sudah
 *   dikonfirmasi server (cancelId ada di `deliveredCancels`)
 * Trip lebih muda dari 40 hari dan trip tanpa tanggal valid selalu dipertahankan.
 */
export function pruneExpiredTrips(
  trips: Trip[],
  deliveredCancels: Record<string, unknown>,
  now: number = Date.now(),
): { kept: Trip[]; dropped: Trip[] } {
  const kept: Trip[] = []
  const dropped: Trip[] = []
  for (const t of trips) {
    const ts = Date.parse(t.completedAt ?? '') || 0
    if (!ts || now - ts < LOCAL_TRIP_RETENTION_MS) { kept.push(t); continue }
    if (t.canceled) {
      if (t.cancelId && deliveredCancels[t.cancelId]) dropped.push(t)
      else kept.push(t)
      continue
    }
    if (t.synced === true) dropped.push(t)
    else kept.push(t)
  }
  return { kept, dropped }
}


export function mergeTrips(a: Trip[], b: Trip[]): Trip[] {
  const byId = new Map<string, Trip>()
  for (const t of [...a, ...b]) {
    const key = String(t.id)
    const prev = byId.get(key)
    if (!prev) { byId.set(key, t); continue }
    const prevUpd = prev.updatedAt ?? 0
    const nextUpd = t.updatedAt ?? 0
    if (prevUpd !== nextUpd) { byId.set(key, prevUpd > nextUpd ? prev : t); continue }
    const prevTs = Date.parse(prev.completedAt ?? '') || 0
    const nextTs = Date.parse(t.completedAt ?? '') || 0
    let winner =
      prev.synced === true && t.synced !== true ? prev :
      t.synced === true && prev.synced !== true ? t :
      nextTs >= prevTs ? t : prev
    // When two versions of the same trip are equally recent, keep the one
    // that still has photos. The localStorage cache only holds metadata
    // (photos live in IndexedDB), so blindly picking the newest one would
    // strip the photos from the history list.
    if (winner === t && !hasTripPhoto(t) && hasTripPhoto(prev)) winner = prev
    byId.set(key, winner)
  }
  return [...byId.values()]
}




/**
 * Isi ulang `dermagaAccess` yang kosong dari roster yang sudah tersinkron
 * dari server.
 *
 * Dulu sumbernya adalah roster seed bawaan (nama & region contoh yang sudah
 * DIHAPUS dari database) - jadi petugas bisa mendapat akses dermaga untuk
 * wilayah yang tidak ada. Sekarang satu-satunya sumber adalah data server.
 */
/** Petugas kosong - dipakai kalau roster belum tersedia (bukan data contoh). */
const EMPTY_OFFICER: Officer = {
  id: '',
  name: '',
  username: '',
  initials: '',
  region: '',
  regionName: '',
  regions: [],
  pin: '',
  status: 'Aktif',
  dermagaAccess: [],
}

/**
 * Identitas sesi tamu (mode lihat saja).
 *
 * Sengaja TANPA region/rute/dermagaAccess: tanpa akses dermaga, layar
 * Beranda menampilkan "Hubungi Admin" dan alur mulai-trip tidak bisa jalan
 * (lapis kedua setelah guard `requireAuth`).
 */
export const GUEST_OFFICER: Officer = {
  id: GUEST_ID,
  name: GUEST_NAME,
  username: 'tamu',
  initials: 'TM',
  region: '',
  regionName: '',
  regions: [],
  pin: '',
  status: 'Aktif',
  dermagaAccess: [],
}

export function healDermagaAccess(list: Officer[]): Officer[] {
  const byId = new Map(getStoredOfficers().map(s => [String(s.id), s.dermagaAccess ?? []]))
  return list.map(o => {
    if (o.dermagaAccess?.length) return o
    const fromSeed = byId.get(String(o.id))
    return fromSeed?.length ? { ...o, dermagaAccess: fromSeed } : o
  })
}




export function AppProvider({ children }: { children: ReactNode }) {
  const [loggedIn, setLoggedIn] = useState<boolean>(() => load(LS.session, false))
  const [userType, setUserType] = useState<'admin' | 'member' | 'guest'>(() => load('trip.userType', 'member') as 'admin' | 'member' | 'guest')
  const [officerId, setOfficerIdState] = useState<string>(() => String(load(LS.officer, '')))
  // ponytail: JANGAN mengisi riwayat dengan data contoh. Riwayat & laporan
  // harus murni berasal dari trip yang benar-benar dicatat petugas di perangkat.
  const [trips, setTrips] = useState<Trip[]>(() => normalizeTrips(load(LS.trips, [] as Trip[])))
  // ponytail: tarif bisa di-update runtime oleh prefetch (master tarif server).
  // Dulu state-nya read-only -> hasil prefetch tidak pernah masuk ke UI.
  const [tariffs, setTariffs] = useState<TariffRow[]>(() => load<TariffRow[]>(LS.tariffs, []))
  // Master jenis kendaraan (dari database). Dipakai form kendaraan supaya
  // pilihannya sama persis dengan dashboard admin.
  const [vehicleTypes, setVehicleTypes] = useState<VehicleType[]>(() => getStoredVehicleTypes())
  const [officers, setOfficers] = useState<Officer[]>(() => {
    // Tidak ada roster contoh: daftar petugas hanya berasal dari server.
    const saved = load<Officer[]>(LS.officers, [])
    return healDermagaAccess(saved)
  })
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  // Draft (termasuk foto base64) dipulihkan dari IndexedDB setelah refresh /
  // aplikasi ditutup. Sebelumnya draft hanya di useState → semua foto hilang.
  const draftHydratedRef = useRef(false)
  const draftCreatedAtRef = useRef(0)
  const draftSavedAtRef = useRef(0)
  const hydratedDraftRef = useRef<Draft | null>(null)
  const [draftInfo, setDraftInfo] = useState<DraftInfo | null>(null)
  // Draft yang lewat batas umur: isiannya dibekukan, tapi masih bisa
  // dikirim atau dibatalkan.
  const [draftLocked, setDraftLocked] = useState(false)
  // Batas umur draft yang berlaku (ms). Diambil dari server supaya owner
  // bisa mengubahnya dari dashboard admin tanpa build baru. Nilai awal
  // diambil dari cache perangkat (default 420 menit).
  const [draftTtlMs, setDraftTtlMs] = useState<number>(
    () => getCachedSettings().draftTtlMinutes * 60_000,
  )
  const draftTtlMinutes = Math.round(draftTtlMs / 60_000)
  // Ref supaya efek yang bergantung pada officerId tidak perlu ikut
  // dependensi draftTtlMs (nanti dibuat ulang tiap nilainya berubah).
  const draftTtlMsRef = useRef(draftTtlMs)
  useEffect(() => { draftTtlMsRef.current = draftTtlMs }, [draftTtlMs])

  // Tarik batas umur draft terbaru dari server.
  //
  // Owner bisa mengubahnya dari dashboard admin. Nilai gagal ditarik TIDAK
  // menimpa nilai tersimpan di perangkat, jadi pengaturan yang sudah berlaku
  // tidak hilang hanya karena sesaat offline.
  useEffect(() => {
    let alive = true
    void pullAppSettings().then(s => {
      if (!alive) return
      setDraftTtlMs(s.draftTtlMinutes * 60_000)
    })
    return () => { alive = false }
  }, [loggedIn])
  // Pemilik draft yang sedang ada di state (id petugas). Draft tiap petugas
  // disimpan terpisah, jadi perangkat yang dipakai bergantian tidak saling
  // menimpa isian.
  const draftOwnerRef = useRef<string>('')
  const draftRef = useRef<Draft>(emptyDraft)
  const officerIdRef = useRef(officerId)
  useEffect(() => { officerIdRef.current = officerId }, [officerId])
  useEffect(() => { draftRef.current = draft }, [draft])

  // Muat draft milik petugas yang sedang aktif.
  //
  // DULU hanya ada satu draft untuk seluruh petugas: begitu petugas berganti,
  // draft milik orang lain muncul di layar (dan sebaliknya). Sekarang setiap
  // petugas punya draft sendiri, jadi yang tampil HANYA draft petugas aktif.
  useEffect(() => {
    const owner = String(officerId ?? '')
    let alive = true
    void (async () => {
      try {
        await initLocalDb()
        // Simpan draft yang sedang aktif ke key pemiliknya (petugas lama)
        // supaya tidak hilang saat perangkat dipakai berganti petugas.
        const prevOwner = draftOwnerRef.current
        if (prevOwner && prevOwner !== owner && hasDraftContent(draftRef.current)) {
          await writeDraftFor(prevOwner, {
            createdAt: draftCreatedAtRef.current || draftSavedAtRef.current || Date.now(),
            savedAt: draftSavedAtRef.current || Date.now(),
            officerId: prevOwner,
            draft: draftRef.current,
          })
        }

        const stored = await readDraftFor(owner)
        if (!alive) return
        const data = stored?.draft ?? emptyDraft
        // Draft yang dipulihkan hanya "berhitung" kalau sudah ada minimal 1
        // kendaraan. Kalau belum, jam 420 menit BELUM mulai: begitu petugas
        // menambah kendaraan, timer baru mulai dari saat itu.
        const counted = hasCountedDraft(data)
        const createdAt = counted ? (stored?.createdAt ?? stored?.savedAt ?? 0) : 0
        draftOwnerRef.current = owner
        draftCreatedAtRef.current = createdAt
        draftSavedAtRef.current = stored?.savedAt ?? 0
        hydratedDraftRef.current = stored ? data : null
        draftRef.current = data
        setDraft(data)
        setDraftInfo(createdAt
          ? { createdAt, savedAt: stored?.savedAt ?? createdAt, expiresAt: createdAt + draftTtlMsRef.current }
          : null)
      } catch (err) {
        console.warn('[store] gagal memulihkan draft:', err)
      } finally {
        if (alive) draftHydratedRef.current = true
      }
    })()
    return () => { alive = false }
  }, [officerId])

  // Simpan draft (debounce) supaya foto yang baru diambil tidak hilang saat
  // layar di-refresh atau aplikasi ditutup paksa.
  useEffect(() => {
    if (!draftHydratedRef.current) return
    const now = Date.now()
    const owner = draftOwnerRef.current
    if (!hasDraftContent(draft)) {
      draftCreatedAtRef.current = 0
      draftSavedAtRef.current = 0
      setDraftInfo(prev => (prev === null ? prev : null))
      const timer = setTimeout(() => { void writeDraftFor(owner, null) }, 300)
      return () => clearTimeout(timer)
    }
    // Draft hasil restore bukan perubahan pengguna: pertahankan waktu aslinya
    // agar batas 15 menit tidak ter-reset hanya karena aplikasi dibuka ulang.
    if (draft !== hydratedDraftRef.current) draftSavedAtRef.current = now
    // Jam 15 menit HANYA berjalan untuk draft yang TERHITUNG (minimal 1
    // kendaraan sudah diinput). Isian yang baru berupa status muatan/rute
    // belum dihitung sebagai draft: tidak ada jam, tidak mengunci layar.
    const counted = hasCountedDraft(draft)
    if (!counted) draftCreatedAtRef.current = 0
    else if (!draftCreatedAtRef.current) draftCreatedAtRef.current = now
    const createdAt = draftCreatedAtRef.current
    const savedAt = draftSavedAtRef.current || now
    const info: DraftInfo | null = counted && createdAt
      ? { createdAt, savedAt, expiresAt: createdAt + draftTtlMsRef.current }
      : null
    setDraftInfo(prev => (
      prev && info && prev.createdAt === info.createdAt && prev.savedAt === info.savedAt ? prev : info
    ))
    const timer = setTimeout(() => {
      void writeDraftFor(owner, {
        createdAt,
        savedAt,
        officerId: owner,
        draft,
      } satisfies StoredDraft)
    }, 300)
    return () => clearTimeout(timer)
  }, [draft])

  // Draft yang lewat batas umur tidak boleh diedit lagi. Draft TIDAK
  // dihapus paksa: isiannya dibekukan supaya petugas tetap bisa mengirim
  // trip-nya atau membatalkannya dengan alasan.
  useEffect(() => {
    if (!draftInfo) {
      setDraftLocked(false)
      return
    }
    const check = () => setDraftLocked(draftExpired(draftInfo, Date.now()))
    check()
    const remaining = draftInfo.expiresAt - Date.now()
    if (remaining <= 0) return
    const timer = setTimeout(check, remaining + 50)
    return () => clearTimeout(timer)
  }, [draftInfo])

  // Batas umur draft yang berubah (mis. owner mengaturnya di dashboard)
  // harus langsung berlaku pada draft yang sedang ada: tanggal kedaluwarsa
  // dihitung ulang dari waktu draft DIBUAT, bukan dari waktu pengaturan
  // berubah.
  useEffect(() => {
    setDraftInfo(prev => (
      prev ? { ...prev, expiresAt: prev.createdAt + draftTtlMs } : prev
    ))
  }, [draftTtlMs])
  // Id trip yang dibuang prune di dalam setState (updater harus murni) —
  // barisnya di IndexedDB dihapus di efek terpisah setelah commit.
  const prunedIdsRef = useRef<string[]>([])
  const tripsRef = useRef<Trip[]>(trips)
  useEffect(() => { tripsRef.current = trips }, [trips])
  const [tripsLoaded, setTripsLoaded] = useState(false)
  const [detailTripId, setDetailTripId] = useState<string | null>(null)
  const [pendingOfficerId, setPendingOfficerId] = useState<string | null>(null)
  const [verifyIntent, setVerifyIntent] = useState<VerifyIntent>('security')
  const [, setActiveDermagaId] = useState<string | null>(null)

  const refreshOfficersRef = useRef<((force?: boolean) => Promise<void>) | null>(null)

  useEffect(() => {
    void initLocalDb()
    // Foto (base64) hanya di IndexedDB; localStorage menyimpan metadata saja
    // supaya kuota localStorage tidak habis dan trip tidak hilang dari riwayat.
    try {
      localStorage.setItem(LS.trips, JSON.stringify(trips.map(stripTripPhotos)))
    } catch (err) {
      console.warn('[store] localStorage penuh — data aman di IndexedDB:', err)
    }
    // JANGAN menulis ke IndexedDB sebelum hidrasi selesai: state awal diisi
    // dari cache metadata (tanpa foto), dan menulisnya lebih dulu menghapus
    // SEMUA foto yang tersimpan. `tripsLoaded` ikut jadi dependency supaya
    // state hasil hidrasi tetap tersimpan setelah hidrasi tuntas.
    if (!tripsLoaded) return
    void persistTrips(trips)
  }, [trips, tripsLoaded])

  // Sumber kebenaran riwayat = IndexedDB (lengkap dengan foto).
  // localStorage hanya cache metadata, jadi trip yang masih ada di sana tapi
  // belum tersimpan ke IndexedDB tetap ditampilkan.
  useEffect(() => {
    let alive = true
    void (async () => {
      const stored = await dbAll<Trip>('trips')
      if (!alive) return
      const full = await recoverPhotosFromQueue(normalizeTrips(stored))
      if (!alive) return
      // Bukti pembatalan yang sudah diterima server — menentukan trip
      // dibatalkan yang boleh ikut terhapus dari riwayat lokal.
      let deliveredCancels: Record<string, unknown> = {}
      try { deliveredCancels = await readDeliveredCancels() } catch { /* anggap belum ada yang terkonfirmasi */ }
      if (!alive) return
      setTrips(prev => {
        const prevById = new Map(prev.map(t => [String(t.id), t]))
        const fullIds = new Set(full.map(t => t.id))
        const onlyLocal = prev.filter(t => !fullIds.has(t.id))
        // Hidrasi hanya boleh MENAMBAH foto — tidak pernah menguranginya.
        const merged = mergeTrips(full, onlyLocal)
          .map(t => withStoredPhotos(t, prevById.get(String(t.id))))
        // Auto-clear data trip lokal > 40 hari (hanya yang sudah pasti sampai server).
        const { kept, dropped } = pruneExpiredTrips(merged, deliveredCancels)
        if (dropped.length) {
          prunedIdsRef.current.push(...dropped.map(t => t.id))
          return kept
        }
        if (kept.length === prev.length) {
          const same = kept.every((t, i) => t === prev[i]
            || (t.updatedAt === prev[i]?.updatedAt && samePhotoPresence(t, prev[i])))
          if (same) return prev
        }
        return kept
      })
      setTripsLoaded(true)
    })()
    return () => { alive = false }
  }, [])

  // Hapus baris trip yang dibuang auto-clear dari IndexedDB (updater setState
  // tidak boleh punya efek samping). `trips` sengaja jadi dependensi: efek ini
  // jalan setelah commit, saat prunedIdsRef sudah terisi.
  useEffect(() => {
    if (!prunedIdsRef.current.length) return
    const ids = [...new Set(prunedIdsRef.current)]
    prunedIdsRef.current = []
    for (const id of ids) void dbDelete('trips', id)
  }, [trips])

  useEffect(() => {
    const onStorage = () => {
      // Data dari tab lain hanya metadata (foto disimpan di IndexedDB),
      // jadi merge tanpa menimpa foto yang sudah ada di state.
      setTrips(prev => mergeTrips(prev, normalizeTrips(load(LS.trips, [] as Trip[])).map(stripTripPhotos)))
      setLoggedIn(load(LS.session, false))
      const so = getStoredOfficer()
      if (so?.id) {
        setOfficerIdState(prev => (String(prev) === String(so.id) ? prev : String(so.id)))
        void ensureBackendSession(String(so.id))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  useEffect(() => {
    try { localStorage.setItem(LS.tariffs, JSON.stringify(tariffs)) } catch { /* quota */ }
  }, [tariffs])
  useEffect(() => {
    const onTariffs = () => {
      const next = load<TariffRow[]>(LS.tariffs, [])
      setTariffs(prev => (prev.length === next.length ? prev : next))
    }
    window.addEventListener(TARIFF_UPDATED_EVENT, onTariffs)
    return () => window.removeEventListener(TARIFF_UPDATED_EVENT, onTariffs)
  }, [])
  useEffect(() => {
    const onTypes = () => setVehicleTypes(getStoredVehicleTypes())
    window.addEventListener(VEHICLE_TYPES_UPDATED_EVENT, onTypes)
    return () => window.removeEventListener(VEHICLE_TYPES_UPDATED_EVENT, onTypes)
  }, [])
  useEffect(() => {
    try { localStorage.setItem(LS.officers, JSON.stringify(officers)) } catch { /* quota */ }
  }, [officers])
  useEffect(() => {
    try { localStorage.setItem(LS.officer, JSON.stringify(officerId)) } catch { /* quota */ }
  }, [officerId])
  useEffect(() => {
    try { localStorage.setItem(LS.session, JSON.stringify(loggedIn)) } catch { /* quota */ }
  }, [loggedIn])
  useEffect(() => {
    try { localStorage.setItem('trip.userType', userType) } catch { /* quota */ }
  }, [userType])

  const officer = useMemo(() => {
    // Sesi tamu: identitas tetap "Tamu" walau roster kosong/belum sync.
    if (isGuestOfficerId(officerId)) return GUEST_OFFICER
    const inRoster = officers.find(o => String(o.id) === String(officerId))
    if (inRoster) return inRoster
    try {
      const so = getStoredOfficer()
      if (so?.id && String(so.id) === String(officerId)) {
        return {
          id: String(so.id),
          name: so.name,
          username: (so as { username?: string }).username,
          initials: so.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2),
          region: so.regionCode || so.regionId || '',
          regionName: (so as { regionName?: string }).regionName || so.regionCode || so.regionId || '',
          regions: so.regionCode ? [so.regionCode] : [],
          pin: '',
          status: 'Aktif',
          dermagaAccess: (so as { dermagaAccess?: Officer['dermagaAccess'] }).dermagaAccess ?? [],
        } as Officer
      }
    } catch { /* fallthrough */ }
    // Tidak ada roster (belum sync / belum login) -> petugas kosong, bukan
    // petugas lain. Dulu fallback-nya `officers[0]`, sehingga aplikasi bisa
    // memakai nama/akses dermaga petugas yang berbeda dari sesi yang login —
    // filter geofence dan rute ikut salah. Petugas harus login/sinkron ulang.
    return EMPTY_OFFICER as Officer
  }, [officers, officerId])

  // Mode tamu = sesi lihat-saja. Sumber kebenarannya ganda (userType dan
  // officerId) supaya tetap terdeteksi walau satu sisi terisi lebih dulu
  // (mis. restore localStorage setelah refresh).
  const isGuest = userType === 'guest' || isGuestOfficerId(officerId)
  const isGuestRef = useRef(isGuest)
  useEffect(() => { isGuestRef.current = isGuest }, [isGuest])

  const requireAuth = useCallback((action: string): boolean => {
    if (isGuestRef.current) {
      notifyGuestBlocked(action)
      return false
    }
    return true
  }, [])

  const login = useCallback((type: 'admin' | 'member' | 'guest') => {
    setUserType(type)
    setLoggedIn(true)
    if (type === 'member') {
      const authenticatedOfficerId = getStoredOfficer()?.id
      const id = authenticatedOfficerId ? String(authenticatedOfficerId) : officerId
      if (authenticatedOfficerId) setOfficerIdState(id)

      void ensureBackendSession(id)
      void refreshOfficersRef.current?.(true)
    }
  }, [officerId])
  /**
   * Masuk sebagai tamu (mode lihat saja).
   *
   * - loggedIn = true supaya App mengarah ke MobileApp (bukan LoginPage).
   * - officer = { id: 'guest', name: 'Tamu' } TANPA region/rute/dermagaAccess.
   * - TIDAK menyentuh sesi backend / roster / prefetch.
   */
  const loginGuest = useCallback(() => {
    setDetailTripId(null)
    setPendingOfficerId(null)
    setOfficerIdState(GUEST_ID)
    setUserType('guest')
    setLoggedIn(true)
  }, [])
  const logout = useCallback(() => {
    setLoggedIn(false)
    setUserType('member')

    setDetailTripId(null)
    setPendingOfficerId(null)
    // Sesi tamu dibersihkan juga: jangan sisakan officer 'guest' untuk
    // login berikutnya.
    if (isGuestRef.current) setOfficerIdState('')
    // Draft TIDAK dihapus saat logout: setiap petugas punya draft sendiri,
    // jadi isiannya tetap ada kalau petugas itu login lagi (atau dipakai
    // petugas lain di perangkat yang sama).
    endBackendSession()
  }, [])
  const setOfficerId = useCallback((id: string) => {
    setOfficerIdState(String(id))

    void ensureBackendSession(String(id))
  }, [])
  const resetDraft = useCallback(() => {
    setDraft(emptyDraft)
    setActiveDermagaId(null)
  }, [])
  /**
   * Batalkan draft — bukan "hapus".
   *
   * Pembatalan selalu meninggalkan jejak: dibuatkan DOKUMEN pembatalan (alasan +
   * rincian trip) yang dikirim ke server, dan satu baris riwayat lokal
   * berstatus "Dibatalkan". Jadi membatalkan trip tidak sama dengan
   * menghapusnya tanpa bukti.
   *
   * Alasan pembatalan WAJIB diisi: tanpa alasan, dokumen tidak bisa
   * ditindaklanjuti admin.
   */
  const cancelDraft = useCallback((reason: string): boolean => {
    // Tamu tidak boleh membatalkan/membuat dokumen apa pun.
    if (!requireAuth('membatalkan trip')) return false
    const reasonText = String(reason ?? '').trim()
    if (!reasonText) return false
    const current = draftRef.current
    const doc = buildCancelDocument(
      current,
      { id: String(officer.id), name: officer.name },
      reasonText,
    )
    // Dokumen masuk antrean: offline pun tetap tersimpan & dikirim nanti.
    void queueCancelDocument(doc)

    const now = new Date()
    const routeLabel = doc.routeFrom && doc.routeTo
      ? `${doc.routeFrom} → ${doc.routeTo}`
      : (doc.routeCode || 'Tidak Diketahui')
    const entry: Trip = {
      id: `CNL-${now.getFullYear()}-${String(now.getTime()).slice(-6)}`,
      route: routeLabel,
      routeCode: doc.routeCode,
      routeFrom: doc.routeFrom,
      routeTo: doc.routeTo,
      status: 'Dibatalkan',
      time: fmtClock(now),
      date: fmtDate(now),
      load: current.condition === 'kosong' ? 'Kosong' : 'Ada Muatan',
      vehicle: current.vehicles?.[0]?.plate ?? '-',
      type: current.vehicles?.[0]?.type ?? '-',
      category: current.vehicles?.[0]?.category ?? '-',
      revenue: '-',
      revenueNum: 0,
      officer: officer.name,
      officerId: String(officer.id),
      duration: '-',
      photo: !!current.photoUrl,
      photoUrl: current.photoUrl,
      photoCapturedAt: current.photoCapturedAt,
      photoLatitude: current.photoLatitude ?? null,
      photoLongitude: current.photoLongitude ?? null,
      startedAt: current.startedAt ? new Date(current.startedAt).toISOString() : undefined,
      completedAt: now.toISOString(),
      vehicles: current.vehicles ?? [],
      synced: false,
      selfieUrl: current.selfieUrl,
      selfieCapturedAt: current.selfieCapturedAt,
      canceled: true,
      cancelReason: reasonText,
      cancelId: doc.cancelId,
    }
    setTrips(prev => [entry, ...prev])

    // Draft dibersihkan (isi + penyimpanan).
    draftCreatedAtRef.current = 0
    draftSavedAtRef.current = 0
    hydratedDraftRef.current = emptyDraft
    draftRef.current = emptyDraft
    setDraft(emptyDraft)
    setDraftInfo(null)
    setDraftLocked(false)
    setActiveDermagaId(null)
    void writeDraftFor(draftOwnerRef.current, null)
    return true
  }, [officer.id, officer.name, requireAuth])
  // patchDraft SENGAJA tidak diguard: isinya dipakai juga untuk state
  // navigasi/kamera (cameraFrom, ocrResult, ...). Jalur yang benar-benar
  // menyimpan data (addVehicle, finish*, cancelDraft, ...) diguard
  // satu per satu, jadi ketikan tamu tidak pernah tersimpan/terkirim.
  const patchDraft = useCallback((p: Partial<Draft>) => setDraft(d => ({ ...d, ...p })), [])
  const setActiveDermaga = useCallback((id: string | null) => setActiveDermagaId(id), [])
  const addVehicle = useCallback(
    (v: VehicleEntry) => {
      if (!requireAuth('menyimpan kendaraan')) return
      setDraft(d => ({ ...d, vehicles: [...d.vehicles, v] }))
    },
    [requireAuth],
  )
  const patchDraftVehicle = useCallback(
    (index: number, fields: Partial<VehicleEntry>) => {
      if (!requireAuth('mengubah kendaraan')) return
      setDraft(d => ({
        ...d,
        vehicles: d.vehicles.map((v, i) => (i === index ? { ...v, ...fields } : v)),
      }))
    },
    [requireAuth],
  )
  const removeDraftVehicle = useCallback((index: number) => {
    if (!requireAuth('menghapus kendaraan')) return
    setDraft(d => {
      const vehicles = d.vehicles.filter((_, i) => i !== index)
      return {
        ...d,
        vehicles,
        editVehicleIndex: d.editVehicleIndex != null && d.editVehicleIndex >= vehicles.length
          ? null
          : d.editVehicleIndex,
      }
    })
  }, [requireAuth])
  const editDraftVehicle = useCallback((index: number) => {
    if (!requireAuth('mengubah kendaraan')) return
    setDraft(d => {
    const v = d.vehicles[index]
    if (!v) return d
    return {
      ...d,
      editVehicleIndex: index,
      vehicleForm: { plate: v.plate, type: v.type, category: v.category, load: v.load ?? 'loaded' },
      vPhoto: !!v.photoUrl,
      vPhotoUrl: v.photoUrl,
      vPhotoCapturedAt: v.photoCapturedAt,
      vPhotoLatitude: v.photoLatitude,
      vPhotoLongitude: v.photoLongitude,
      cameraFrom: 'vehicle-form',
      cameraMode: 'photo',
      cameraReturn: 'vehicle-form',
    }
    })
  }, [requireAuth])
  const startTrip = useCallback(() => {
    // Tamu tidak boleh memulai trip.
    if (!requireAuth('memulai trip')) return
    setDraft(d => ({ ...d, startedAt: d.startedAt ?? Date.now() }))
  }, [requireAuth])
  const commitTrip = useCallback((
    t: Trip,
    photos?: { dataUrl: string; mimeType: string }[],
    tripPhoto?: { dataUrl: string; mimeType: string },
  ) => {
    const previous = tripsRef.current.find(x => String(x.id) === String(t.id))
    // Kunci idempoten dibuat SEKALI. Saat mengedit trip lama, kunci dan waktu
    // selesai dari versi lama dipertahankan supaya server memperbarui trip
    // yang sama (bukan membuat trip baru).
    const tripWithSync: Trip = {
      ...t,
      clientTripId: previous?.clientTripId ?? t.clientTripId ?? newClientTripId(),
      completedAt: previous?.completedAt ?? t.completedAt,
      synced: false,
    }
    setTrips(prev => (
      previous
        ? prev.map(x => (String(x.id) === String(t.id) ? tripWithSync : x))
        : [tripWithSync, ...prev]
    ))
    setDetailTripId(t.id)
    setDraft(emptyDraft)
    const photoList = photos?.length
      ? photos
      : (t.vehicles ?? []).map(v => ({ dataUrl: v.photoUrl ?? '', mimeType: 'image/jpeg' }))
    const tripPhotoEntry = tripPhoto ?? (t.photoUrl ? { dataUrl: t.photoUrl, mimeType: 'image/jpeg' } : undefined)
    const proofPhotoEntry = t.proofUrl ? { dataUrl: t.proofUrl, mimeType: 'image/jpeg' } : undefined
    void addToSyncQueue(tripWithSync, photoList, tripPhotoEntry, proofPhotoEntry)
  }, [])
  const finishEmptyTrip = useCallback(() => {
    // Tamu tidak boleh mengirim trip.
    if (!requireAuth('mengirim trip')) return
    if (!draft.selfieUrl) {
      console.warn('[trip] finishEmptyTrip dipanggil tanpa swafoto petugas — dibatalkan')
      return
    }
    if (!draft.proofUrl) {
      console.warn('[trip] finishEmptyTrip dipanggil tanpa foto bukti muatan — dibatalkan')
      return
    }
    const now = new Date()
    const previous = draft.editingTripId
      ? tripsRef.current.find(t => String(t.id) === String(draft.editingTripId))
      : undefined
    const id = previous?.id ?? nextTripId(tripsRef.current)
    const routeCode = draft.routeCode ?? ''
    const sepIdx = routeCode.lastIndexOf('-')
    const routeFrom = sepIdx > 0 ? routeCode.slice(0, sepIdx).trim() : ''
    const routeTo = sepIdx > 0 ? routeCode.slice(sepIdx + 1).trim() : ''
    const routeLabel = sepIdx > 0
      ? `${routeFrom} → ${routeTo}`
      : routeCode || 'Tidak Diketahui'
    const completed = previous ? new Date(previous.completedAt ?? now) : now
    // Durasi dihitung sejak draft pertama dibuat (termasuk waktu mengedit
    // draft), bukan hanya sejak tombol mulai trip ditekan.
    const startedAt = draft.startedAt
      ? new Date(draft.startedAt)
      : new Date(draftInfo?.createdAt ?? completed)
    const elapsed = Math.max(0, Math.floor((completed.getTime() - startedAt.getTime()) / 1000))
    const trip: Trip = {
      id,
      route: routeLabel,
      routeCode,
      routeFrom,
      routeTo,
      status: 'Selesai',
      time: previous?.time ?? fmtClock(now),
      date: previous?.date ?? fmtDate(now),
      load: 'Kosong',
      vehicle: '-',
      type: '-',
      category: '-',
      revenue: '-',
      revenueNum: 0,
      officer: officer.name,
      officerId: String(officer.id),
      duration: fmtElapsed(elapsed),
      photo: !!draft.photoUrl,
      photoUrl: draft.photoUrl,
      photoCapturedAt: draft.photoCapturedAt,
      photoLatitude: draft.photoLatitude ?? null,
      photoLongitude: draft.photoLongitude ?? null,
      startedAt: startedAt.toISOString(),
      completedAt: completed.toISOString(),
      vehicles: [],
      synced: false,
      selfieUrl: draft.selfieUrl,
      selfieCapturedAt: draft.selfieCapturedAt,
      proofUrl: draft.proofUrl,
      proofCapturedAt: draft.proofCapturedAt,
      proofLatitude: draft.proofLatitude ?? null,
      proofLongitude: draft.proofLongitude ?? null,
    }
    commitTrip(trip)
  }, [draft, officer.name, officer.id, commitTrip, requireAuth])
  const finishMuatanTrip = useCallback(() => {
    // Tamu tidak boleh mengirim trip.
    if (!requireAuth('mengirim trip')) return
    if (draft.condition !== 'muatan') return
    if (!draft.selfieUrl) {
      console.warn('[trip] finishMuatanTrip ditolak: swafoto petugas belum diambil')
      return
    }
    if (!draft.proofUrl) {
      console.warn('[trip] finishMuatanTrip ditolak: foto bukti muatan belum diambil')
      return
    }
    const now = new Date()
    const previous = draft.editingTripId
      ? tripsRef.current.find(t => String(t.id) === String(draft.editingTripId))
      : undefined
    const id = previous?.id ?? nextTripId(tripsRef.current)
    const routeCode = draft.routeCode ?? ''
    const sepIdx = routeCode.lastIndexOf('-')
    const routeFrom = sepIdx > 0 ? routeCode.slice(0, sepIdx).trim() : ''
    const routeTo = sepIdx > 0 ? routeCode.slice(sepIdx + 1).trim() : ''
    const routeLabel = sepIdx > 0 ? `${routeFrom} → ${routeTo}` : routeCode || 'Tidak Diketahui'
    const completed = previous ? new Date(previous.completedAt ?? now) : now
    // Durasi dihitung sejak draft pertama dibuat (termasuk waktu mengedit
    // draft), bukan hanya sejak tombol mulai trip ditekan.
    const startedAt = draft.startedAt
      ? new Date(draft.startedAt)
      : new Date(draftInfo?.createdAt ?? completed)
    const elapsed = Math.max(0, Math.floor((completed.getTime() - startedAt.getTime()) / 1000))
    const vehicles = draft.vehicles
    const total = vehicles.reduce((sum, v) => sum + (v.tariff ?? 0), 0)
    const trip: Trip = {
      id,
      route: routeLabel,
      routeCode,
      routeFrom,
      routeTo,
      status: 'Selesai',
      time: previous?.time ?? fmtClock(now),
      date: previous?.date ?? fmtDate(now),
      // `load` = kondisi TRIP, bukan kondisi muatan tiap kendaraan. Trip dengan
      // kendaraan tetap 'Ada Muatan' walau semua unitnya mengangkut kosong;
      // status muatan per-unit tetap disimpan di vehicle.load dan payload sync.
      load: vehicles.length > 0 ? 'Ada Muatan' : 'Kosong',
      vehicle: vehicles[0]?.plate ?? '-',
      type: vehicles[0]?.type ?? '-',
      category: vehicles[0]?.category ?? '-',
      revenue: formatRp(total),
      revenueNum: total,
      officer: officer.name,
      officerId: String(officer.id),
      duration: fmtElapsed(elapsed),
      photo: !!draft.photoUrl,
      photoUrl: draft.photoUrl,
      photoCapturedAt: draft.photoCapturedAt,
      photoLatitude: draft.photoLatitude ?? null,
      photoLongitude: draft.photoLongitude ?? null,
      startedAt: startedAt.toISOString(),
      completedAt: completed.toISOString(),
      vehicles,
      synced: false,
      selfieUrl: draft.selfieUrl,
      selfieCapturedAt: draft.selfieCapturedAt,
      proofUrl: draft.proofUrl,
      proofCapturedAt: draft.proofCapturedAt,
      proofLatitude: draft.proofLatitude ?? null,
      proofLongitude: draft.proofLongitude ?? null,
    }
    commitTrip(trip)
  }, [draft, officer.name, officer.id, commitTrip, requireAuth])
  /**
   * Buka trip yang sudah ada ke draft untuk diedit.
   *
   * Izin lokasi diperiksa di layar Riwayat (hanya titik awal). Fungsi ini
   * hanya menyiapkan isi draft; penyimpanan tetap lewat jalur kirim yang sama
   * sehingga server memperbarui trip berdasarkan clientTripId + completedAt.
   */
  const editTrip = useCallback((trip: Trip) => {
    // Tamu tidak boleh mengedit trip (mode lihat saja).
    if (!requireAuth('mengubah trip')) return
    const startedMs = Date.parse(trip.startedAt ?? '')
    setDraft({
      ...emptyDraft,
      routeCode: trip.routeCode ?? null,
      condition: (trip.vehicles?.length ?? 0) > 0 ? 'muatan' : 'kosong',
      vehicles: trip.vehicles ?? [],
      photo: !!trip.photoUrl,
      photoUrl: trip.photoUrl,
      photoCapturedAt: trip.photoCapturedAt,
      photoLatitude: trip.photoLatitude ?? undefined,
      photoLongitude: trip.photoLongitude ?? undefined,
      selfieUrl: trip.selfieUrl,
      selfieCapturedAt: trip.selfieCapturedAt,
      proofUrl: trip.proofUrl,
      proofCapturedAt: trip.proofCapturedAt,
      proofLatitude: trip.proofLatitude ?? undefined,
      proofLongitude: trip.proofLongitude ?? undefined,
      startedAt: Number.isFinite(startedMs) ? startedMs : Date.now(),
      editingTripId: trip.id,
      cameraFrom: 'trip-summary',
      cameraMode: 'photo',
      cameraReturn: 'trip-summary',
    })
  }, [requireAuth])
  const markTripSynced = useCallback((id: string, target?: string) => {
    setTrips(prev => prev.map(t => (
      t.id === id ? { ...t, synced: true, syncedTarget: target ?? t.syncedTarget } : t
    )))
  }, [])
  const patchTripPhoto = useCallback((tripId: string, fields: Partial<Trip>) => {
    // Mengubah foto = mengubah data + antre kirim ulang: tamu dilarang.
    if (!requireAuth('mengubah foto trip')) return
    const current = tripsRef.current.find(t => t.id === tripId)
    if (!current) return
    const updated: Trip = { ...current, ...fields, synced: false, updatedAt: Date.now() }
    setTrips(prev => prev.map(t => (t.id === tripId ? updated : t)))
    void retrySyncItem(updated)
  }, [requireAuth])
  const patchVehiclePhoto = useCallback((tripId: string, vehicleIndex: number, fields: Partial<VehicleEntry>) => {
    // Mengubah foto = mengubah data + antre kirim ulang: tamu dilarang.
    if (!requireAuth('mengubah foto kendaraan')) return
    const current = tripsRef.current.find(t => t.id === tripId)
    if (!current?.vehicles?.[vehicleIndex]) return
    const vehicles = current.vehicles.map((v, i) => (i === vehicleIndex ? { ...v, ...fields } : v))
    const updated: Trip = { ...current, vehicles, synced: false, updatedAt: Date.now() }
    setTrips(prev => prev.map(t => (t.id === tripId ? updated : t)))
    void retrySyncItem(updated)
  }, [requireAuth])
  const beginVerify = useCallback((opts: { pendingOfficerId: string | null; intent: VerifyIntent }) => {
    setPendingOfficerId(opts.pendingOfficerId)
    setVerifyIntent(opts.intent)
  }, [])
  const clearVerify = useCallback(() => setPendingOfficerId(null), [])
  const saveOfficers = useCallback((rows: Officer[]) => setOfficers(rows), [])

  const clearAllTrips = useCallback(() => {
    // Menghapus SELURUH riwayat lokal: tamu dilarang.
    if (!requireAuth('menghapus data trip')) return
    setTrips([])
    setDetailTripId(null)
    try { localStorage.removeItem(LS.trips) } catch { /* ignore */ }
    void dbClear('trips')
    void dbClear('pending')
    notifyQueueListeners()
  }, [requireAuth])

  const deleteTrip = useCallback((id: string) => {
    // Tamu mode lihat saja: tidak boleh menghapus apa pun.
    if (!requireAuth('menghapus data trip')) return
    setTrips(prev => prev.filter(t => String(t.id) !== String(id)))
    setDetailTripId(prev => (prev && String(prev) === String(id) ? null : prev))
    setDraft(prev => (prev.editingTripId && String(prev.editingTripId) === String(id)
      ? { ...prev, editingTripId: undefined }
      : prev))
    void dbDelete('trips', String(id))
    void removeSyncItemsForTrip(String(id))
  }, [requireAuth])

  const deleteTripVehicle = useCallback((id: string, vehicleIndex: number) => {
    // Tamu mode lihat saja: tidak boleh menghapus apa pun.
    if (!requireAuth('menghapus data kendaraan')) return
    const current = tripsRef.current.find(t => String(t.id) === String(id))
    if (!current?.vehicles?.[vehicleIndex]) return
    const updated: Trip = {
      ...current,
      vehicles: current.vehicles.filter((_, i) => i !== vehicleIndex),
      updatedAt: Date.now(),
    }
    setTrips(prev => prev.map(t => (String(t.id) === String(id) ? updated : t)))
    if (!current.synced) void retrySyncItem(updated)
  }, [requireAuth])

  const refreshOfficers = useCallback(async (force = false) => {
    // Tamu tidak punya sesi backend: jangan sentuh roster/autentikasi.
    if (isGuestRef.current) return
    let synced
    try {
      synced = await syncOfficersToLocal(force)
    } catch (err) {
      console.warn('[officers] Sinkronisasi gagal:', err)
      return
    }
    if (synced.length === 0) return

    const syncedWithDermaga = synced.map(o => ({ ...o, dermagaAccess: o.dermagaAccess || [] }))

    setOfficers(prev => {
      const hasCurrent = syncedWithDermaga.some(o => String(o.id) === String(officerId))
      if (hasCurrent) return syncedWithDermaga
      const current = prev.find(o => String(o.id) === String(officerId))
      if (current) {
        return [...syncedWithDermaga, { ...current, dermagaAccess: current.dermagaAccess || [] }]
      }
      return syncedWithDermaga
    })

    if (force) {
      // tarik manual = segarkan semua: petugas + titik (tanpa logout)
      // ponytail: foreground = force agar edit admin langsung sampai
      void prefetchAllCriticalData({ force: true }).catch(() => undefined)

      const ok = await refreshBackendSession(String(officerId))

      const me = synced.find(o => String(o.id) === String(officerId))
      if (!ok && me && me.status !== 'Aktif' && !api.isAuthenticated) {
        setLoggedIn(false)
        setDetailTripId(null)
        setPendingOfficerId(null)
        endBackendSession()
      }
    }
  }, [officerId])

  // Tidak ada penarikan roster otomatis saat aplikasi dibuka. Roster memakai
  // cache lokal sampai petugas melakukan sinkron manual (gerbang harian).
  useEffect(() => {
    refreshOfficersRef.current = refreshOfficers
  }, [refreshOfficers])

  useEffect(() => {
    const unsub = onTripSynced((id, target) => markTripSynced(id, target))
    return unsub
  }, [markTripSynced])

  // Roster yang ditarik dari server (PIN/petugas/akses baru) langsung
  // menggantikan roster di UI.
  useEffect(() => {
    const onUpdated = (e: Event) => {
      const roster = (e as CustomEvent).detail?.roster
      if (!Array.isArray(roster) || !roster.length) return
      setOfficers(prev => {
        const byId = new Map(prev.map(o => [String(o.id), o]))
        for (const o of roster) {
          const prevO = byId.get(String(o.id))
          byId.set(String(o.id), prevO ? { ...prevO, ...o } : o)
        }
        return [...byId.values()]
      })
    }
    window.addEventListener(OFFICERS_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(OFFICERS_UPDATED_EVENT, onUpdated)
  }, [])

  const value = useMemo<StoreValue>(() => ({
    loggedIn, login, loginGuest, requireAuth, isGuest, logout, userType,
    officer, setOfficerId, refreshOfficers,
    trips,
    tripsLoaded,
    tariffs,
    vehicleTypes,
    officers, saveOfficers,
    draft, draftInfo, draftLocked, draftCounted: hasCountedDraft(draft), draftTtlMinutes, resetDraft, cancelDraft, patchDraft, addVehicle, patchDraftVehicle, removeDraftVehicle, editDraftVehicle, editTrip,
    startTrip, finishEmptyTrip, finishMuatanTrip,
    patchTripPhoto, patchVehiclePhoto,
    detailTripId, setDetailTripId,
    pendingOfficerId, verifyIntent, beginVerify, clearVerify,
    setActiveDermaga,
    clearAllTrips, deleteTrip, deleteTripVehicle,
  }), [loggedIn, login, loginGuest, requireAuth, isGuest, logout, userType, officer, setOfficerId, refreshOfficers, trips, tripsLoaded, tariffs, vehicleTypes, officers, saveOfficers,
    draft, draftInfo, draftLocked, draftTtlMinutes, resetDraft, cancelDraft, patchDraft, addVehicle, patchDraftVehicle, removeDraftVehicle, editDraftVehicle, editTrip,
    startTrip, finishEmptyTrip, finishMuatanTrip,
    patchTripPhoto, patchVehiclePhoto, detailTripId, pendingOfficerId, verifyIntent, beginVerify, clearVerify,
    setActiveDermaga, clearAllTrips, deleteTrip, deleteTripVehicle])

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}




export function useApp(): StoreValue {
  const ctx = useContext(StoreCtx)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
