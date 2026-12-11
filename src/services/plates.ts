import { api, toActionResult, failureReason, type ActionResult } from './api'
import { getStoredOfficer } from './auth'
import {
  findOfflinePlate,
  getOfflineMaster,
  getOfflineRegionCode,
  getOfflineRegionTariff,
  normalizePlateKey,
  type PlateStatus,
} from './offlineMaster'

export type { PlateStatus }



export interface PlateCheck {
  found: boolean
  plate: string
  owner: string | null
  status: PlateStatus
  jenisTarif: 'lokal' | 'eksternal' | null
  originRegionId: string | null
  originRegionCode: string | null
  checkpointRegionId: string | null
  checkpointRegionCode: string | null
  tariffAmount: number
  /** Kolom Application dari master plat (dipakai autofill jenis kendaraan). */
  application?: string | null
  /**
   * Status MENTAH dari master plat (termasuk 'tambahan').
   *
   * `status` di atas adalah hasil turunan untuk tarif — plat 'tambahan' bisa
   * tampil 'eksternal'. Form mobile hanya mengunci kategori bila status
   * mentah ini internal/lokal/eksternal.
   */
  registeredStatus?: PlateStatus | null
  /** true bila hasil dihitung dari cache lokal (server tidak terjangkau). */
  offline?: boolean
  /**
   * true bila plat TIDAK ada di master (kandidat 'tambahan').
   *
   * Flag kontrak dengan dashboard admin: plat baru yang belum terdaftar
   * dikirim dengan status 'tambahan' (lihat VehicleFormScreen), bukan
   * ditebak menjadi lokal/eksternal. Hanya flag baca — tidak mengubah
   * penentuan status di bawah.
   */
  isNew?: boolean
}



// ponytail: cache hasil cek plat di memori supaya plat yang sama tidak
// memicu request server berulang (mis. saat user mengoreksi lalu mengetik ulang).
const plateCheckCache = new Map<string, { at: number; data: PlateCheck | null }>()
const PLATE_CACHE_TTL = 5 * 60 * 1000

/**
 * Cek status plat TANPA server, memakai paket master offline.
 *
 * Aturan penentuan status disalin dari `handlers/plates.ts` (checkPlate) agar
 * hasil offline sama dengan hasil online:
 * - plat terdaftar internal  -> internal (tidak ditagih)
 * - plat terdaftar lokal     -> lokal, atau eksternal bila region asal != region cek
 * - plat terdaftar eksternal -> eksternal
 * - plat 'tambahan'/tidak terdaftar -> lokal (bila region asal = region cek)
 *   atau eksternal (bila beda)
 *
 * Mengembalikan null bila paket master offline belum pernah ditarik.
 */
export function checkPlateOffline(
  plate: string,
  originRegionId?: string | null,
): PlateCheck | null {
  const key = normalizePlateKey(plate)
  if (!key) return null

  // Tanpa paket master offline TIDAK boleh ditebak: kita tidak tahu apakah
  // plat itu terdaftar internal (Rp 0) atau bukan. Menebak "lokal" yang
  // salah akan kenakan tarif pada kendaraan internal — lebih baik tidak ada
  // jawaban sama sekali.
  if (!getOfflineMaster()) return null

  const officer = getStoredOfficer()
  const checkpointRegionId = officer?.regionId ? String(officer.regionId) : null
  const registered = findOfflinePlate(key)
  if (!registered && !checkpointRegionId) return null

  let status: PlateStatus
  let origin: string | null
  // 'tambahan' = plat baru dari mobile yang belum digolongkan: tarifnya
  // mengikuti aturan plat tak terdaftar (lokal/eksternal menurut region).
  const regStatus = registered?.status === 'tambahan' ? null : registered?.status
  if (regStatus === 'internal') {
    status = 'internal'
    origin = registered!.originRegionId || checkpointRegionId
  } else if (regStatus) {
    status = regStatus
    origin = registered!.originRegionId || originRegionId || checkpointRegionId
    if (status === 'lokal' && origin && checkpointRegionId && origin !== checkpointRegionId) {
      status = 'eksternal'
    }
  } else {
    origin = registered?.originRegionId || originRegionId || checkpointRegionId
    status = origin && checkpointRegionId && origin !== checkpointRegionId ? 'eksternal' : 'lokal'
  }

  const jenisTarif = status === 'internal' ? null : status
  const tariffAmount = jenisTarif ? getOfflineRegionTariff(checkpointRegionId, jenisTarif) : 0

  return {
    found: !!registered,
    plate: registered?.plate || key,
    owner: null,
    status,
    jenisTarif,
    originRegionId: origin,
    originRegionCode: getOfflineRegionCode(origin),
    checkpointRegionId,
    checkpointRegionCode: getOfflineRegionCode(checkpointRegionId),
    tariffAmount,
    application: registered?.application ?? null,
    registeredStatus: registered?.status ?? null,
    offline: true,
    isNew: !registered,
  }
}

export async function checkPlate(
  plate: string,
  originRegionId?: string | null,
): Promise<PlateCheck | null> {
  const key = `${String(plate || '').trim().toUpperCase()}::${originRegionId ?? ''}`
  const cached = plateCheckCache.get(key)
  if (cached && Date.now() - cached.at < PLATE_CACHE_TTL) return cached.data

  const res = await api.post<PlateCheck>('/plates/check', {
    plate,
    originRegionId: originRegionId || undefined,
  })
  if (res.ok && res.data) {
    // Lengkapi flag kontrak tanpa mengubah isi jawaban server: plat yang
    // menurut server tidak ada di master (found=false) adalah kandidat
    // 'tambahan' di form kendaraan.
    if (res.data.isNew === undefined) res.data.isNew = res.data.found !== true
    plateCheckCache.set(key, { at: Date.now(), data: res.data })
    return res.data
  }

  // Server tidak terjangkau (offline / timeout / sesi habis): pakai paket
  // master offline supaya petugas tetap bisa menentukan status kendaraan.
  const offline = checkPlateOffline(plate, originRegionId)
  // Kalau paket master offline belum ada, jangan di-cache: begitu paketnya
  // tiba, pemeriksaan berikutnya harus langsung memakai data baru.
  if (offline) plateCheckCache.set(key, { at: Date.now(), data: offline })
  return offline
}

export interface PlateRecord {
  id: string
  plate: string
  owner: string | null
  sid?: string | null
  unit?: string | null
  application?: string | null
  object_type?: string | null
  origin_region_id: string | null
  origin_region_code?: string | null
  origin_region_name?: string | null
  status: PlateStatus
  /**
   * Golongan sementara plat 'tambahan' yang dipilih petugas di mobile.
   *
   * Hanya 'lokal' atau 'eksternal'; NULL bila belum ada saran. Dashboard
   * admin menampilkannya dan memakainya sebagai nilai awal dropdown Pindah.
   */
  pending_status?: 'lokal' | 'eksternal' | null
  /** Golongan tarif (I..V) yang dibawa plat baru dari mobile. */
  golongan?: string | null
  is_active: number
  created_at: string
}

export async function fetchPlates(): Promise<PlateRecord[] | null> {
  return api.getOk<PlateRecord[]>('/plates')
}

/** Satu baris kartu "History Pendaftaran dari Mobile" di dashboard admin. */
export interface PlateRegistration {
  id: string
  plate: string
  created_at: string | null
  officer_name: string | null
  dermaga_name: string | null
}

/**
 * Riwayat pendaftaran no. polisi baru dari aplikasi petugas, terbaru dulu.
 *
 * Endpoint terpisah dari GET /plates supaya kartu history tidak ikut
 * memuat seluruh master kendaraan.
 */
export async function fetchPlateRegistrations(limit = 20): Promise<PlateRegistration[] | null> {
  const data = await api.getOk<{ registrations: PlateRegistration[] }>(
    `/plates/registrations?limit=${limit}`,
  )
  return data?.registrations ?? null
}

export async function createPlate(input: {
  plate: string
  owner?: string
  sid?: string
  unit?: string
  application?: string
  objectType?: string
  originRegionId?: string | null
  status: PlateStatus
  /** Golongan sementara (lokal/eksternal) untuk plat berstatus 'tambahan'. */
  pendingStatus?: 'lokal' | 'eksternal' | null
}): Promise<ActionResult<string>> {
  const res = await api.post<{ id: string }>('/plates', input)
  if (!res.ok) {
    return { ok: false, reason: failureReason(res, 'No. polisi gagal didaftarkan karena server menolak permintaan') }
  }
  const id = res.data?.id
  return id
    ? { ok: true, data: id }
    : { ok: false, reason: 'No. polisi gagal didaftarkan karena server tidak mengembalikan id' }
}

export async function updatePlate(
  id: string,
  input: { plate?: string; owner?: string; sid?: string; unit?: string; application?: string; objectType?: string; originRegionId?: string | null; status?: PlateStatus; isActive?: boolean; pendingStatus?: 'lokal' | 'eksternal' | null },
): Promise<ActionResult> {
  const res = await api.put(`/plates/${id}`, input)
  return toActionResult(res, 'No. polisi gagal diperbarui karena server menolak permintaan')
}

/** Pindah plat kartu Tambahan ke golongan utama (PUT /plates/:id/status). */
export async function movePlateStatus(
  id: string,
  status: 'internal' | 'lokal' | 'eksternal',
): Promise<ActionResult> {
  const res = await api.put(`/plates/${id}/status`, { status })
  return toActionResult(res, 'Status plat gagal dipindahkan karena server menolak permintaan')
}

export async function deletePlate(id: string): Promise<ActionResult> {
  const res = await api.delete(`/plates/${id}`)
  return toActionResult(res, 'No. polisi gagal dihapus karena server menolak permintaan')
}
