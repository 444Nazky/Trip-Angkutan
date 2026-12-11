/**
 * Session management - tidak ada sesi expired, auto-renew dari token.
 * Debug logging ditambahkan untuk troubleshooting auth flow.
 */

import { api } from './api'
import {
  getStoredOfficer as getStoredOfficerApi,
  saveOfficer as saveOfficerApi,
  getStoredRoutes as getStoredRoutesMap,
  saveRoutes as saveRoutesApi,
  getCredentials,
  storeCredentials,
  clearCredentials,
  type Officer as StoredOfficer,
  type Route,
  type Dermaga,
} from './api'
import {
  findOfficer as findOfflineOfficer,
  verifyPin as verifyStoredPin,
} from './offlineDb'

// ─── Debug helpers ───────────────────────────────────────────────────────────────

function debugAuth(label: string, data?: Record<string, unknown>): void {
  if (typeof console !== 'undefined') {
    console.debug(`[auth] ${label}`, data ?? '')
  }
}

// ─── Events ───────────────────────────────────────────────────────────────────

export const SESSION_READY_EVENT = 'trip:session-ready'

/**
 * Check if routes are scoped to a specific dock.
 */
export function hasDockScopedRoutes(): boolean {
  const routes = getStoredRoutes()
  return routes.some(r => r.dermagaId)
}

// ─── Re-export ────────────────────────────────────────────────────────────────

// Didefinisikan lokal (bukan dari api.ts): test-suite mem-mock './api'
// menyeluruh, dan artifact ini harus tetap hidup offline di localStorage.
const DERMAGA_STORAGE_KEY = 'trip.auth.dermaga.v1'

export function getStoredDermaga(): Dermaga | null {
  try {
    const raw = localStorage.getItem(DERMAGA_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function storeDermaga(d: Dermaga): void {
  try { localStorage.setItem(DERMAGA_STORAGE_KEY, JSON.stringify(d)) } catch { /* quota */ }
}

/** Hapus dermaga aktif (mis. petugas dengan akses ganda harus memilih ulang). */
export function clearStoredDermaga(): void {
  try { localStorage.removeItem(DERMAGA_STORAGE_KEY) } catch { /* quota */ }
  try { localStorage.removeItem('trip.dermaga') } catch { /* quota */ }
}

// getStoredOfficer is defined locally below (with fallback to legacy storage)

// ─── Types ─────────────────────────────────────────────────────────────────────

export interface UiRoute {
  code: string
  from: string
  to: string
  label: string
  distance?: string
  duration?: string
  dermagaId?: string
}

export type Officer = StoredOfficer
export { type Route, type Dermaga }

// ─── Officer / Dermaga / Routes storage ─────────────────────────────────────

export function getStoredOfficerLocal(): StoredOfficer | null {
  try {
    const raw = localStorage.getItem('trip.officer') ?? localStorage.getItem('trip.auth.officer.v1')
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

/** Simpan sesi officer ke storage + legacy key untuk perangkat lama. */
function saveOfficerSession(officer: StoredOfficer): void {
  saveOfficerApi(officer)
  try { localStorage.setItem('trip.officer', JSON.stringify(officer)) } catch {}
  try { localStorage.setItem('trip.auth.officer.v1', JSON.stringify(officer)) } catch {}
}

/**
 * Get officer from storage (api.ts storage + legacy trip.officer fallback).
 */
export function getStoredOfficer(): StoredOfficer | null {
  const fromApi = getStoredOfficerApi()
  if (fromApi) return fromApi
  return getStoredOfficerLocal()
}

export function clearAuth(): void {
  api.setToken(null)
  clearCredentials()
  try {
    localStorage.removeItem('trip.officer')
    localStorage.removeItem('trip.dermaga')
    localStorage.removeItem('trip.routes')
  } catch {}
}

/**
 * Semua rute yang tersimpan, dikonversi ke bentuk UI.
 */
/** UUID atau kode dermaga lama (BADAU-D1); `'default'` bukan dermaga. */
function isDockRef(id: string): boolean {
  const value = String(id ?? '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    || /^[A-Z]+-D\d+$/i.test(value)
}

export function getStoredRoutes(): UiRoute[] {
  const map = getStoredRoutesMap()
  const result: UiRoute[] = []
  for (const [key, routes] of Object.entries(map)) {
    // Cache rute versi lama memakai key `'default'` saat backend belum
    // mengirim dermaga_id. Itu BUKAN dermaga: kalau diteruskan, filter akses
    // dermaga membuang semua rute dan layar "Pilih Rute" jadi kosong.
    const dermagaId = isDockRef(key) ? key : undefined
    for (const r of routes) {
      const code = `${r.route_from}-${r.route_to}`
      result.push({
        code,
        from: r.route_from,
        to: r.route_to,
        label: r.name || code,
        distance: r.distance,
        duration: r.duration,
        dermagaId,
      })
    }
  }
  return result
}

// ─── Pin-based offline login ──────────────────────────────────────────────────

// ponytail: officer WAJIB memuat dermagaAccess — beberapa endpoint login
// mengirim `dermagas` terpisah (bukan di dalam officer), sehingga sesi
// tersimpan kehilangan akses dermaga dan filter geofence per-dermaga mati.
function enrichOfficerWithDermagaAccess(
  officer: StoredOfficer,
  dermagas?: Array<{ id: string; name?: string; code?: string; region_id?: string }>,
): StoredOfficer {
  // Server tidak mengirim daftar dermaga (server lama) -> pertahankan sesi.
  if (!Array.isArray(dermagas)) return officer
  const fromArgs = dermagas
    .map(d => ({ id: String(d.id), name: String(d.name ?? ''), code: String(d.code ?? ''), region_id: d.region_id }))
    .filter(d => d.id)
  // Array kosong berarti SEMUA akses dermaga dicabut. Dulu kondisi ini
  // diabaikan sehingga sesi lama (beserta aksesnya) tetap dipakai.
  return { ...officer, dermagaAccess: fromArgs }
}

// Titik geofence hanya dibuang saat GANTI petugas — bukan setiap login.
function purgeGeofenceOnlyIfOfficerChanged(prevOfficerId?: string | null, nextOfficerId?: string | null): void {
  if (!prevOfficerId) return
  if (nextOfficerId && String(prevOfficerId) === String(nextOfficerId)) return
  void import('./geofence').then(m => m.purgeGeofenceCache()).catch(() => {})
}

export async function loginWithPin(officerId: string, pin: string): Promise<{ success: boolean; error?: string }> {
  debugAuth('loginWithPin mulai', { officerId, hasPin: !!pin })

  try {
    const res = await api.post<{ token: string; officer: StoredOfficer; dermagas?: Dermaga[]; routes?: Record<string, Route[]> }>('/auth/login', { officerId, pin })
    debugAuth('loginWithPin response', { ok: res.ok, hasToken: !!res.data?.token, hasOfficer: !!res.data?.officer })

    if (!res.ok || !res.data?.token || !res.data.officer) {
      debugAuth('loginWithPin gagal', { error: res.error?.message })
      return { success: false, error: res.error?.message || 'Login gagal' }
    }

    const prevOfficerId = getStoredOfficer()?.id ?? null
    const prevToken = api.token

    // Sesi baru TIDAK BOLEH menumpang token/payload petugas lama. Buang
    // keduanya SEBELUM token hasil login ini ditulis, supaya tidak ada jalur
    // yang "berhasil" dengan JWT atau officer dari sesi sebelumnya.
    clearStaleSessionBeforeLogin(res.data.officer)

    // Set token FIRST - ini yang paling penting untuk API calls selanjutnya
    api.setToken(res.data.token)
    if (!api.isAuthenticated) {
      debugAuth('loginWithPin: token gagal disimpan')
      return { success: false, error: 'Token sesi gagal disimpan di perangkat' }
    }
    if (prevToken && prevToken === res.data.token) {
      // Server seharusnya menerbitkan token baru (iat ikut berubah). Kalau
      // stringnya sama, tetap dipakai, tetapi dicatat agar tidak dikira bug.
      debugAuth('loginWithPin: server mengembalikan token identik', { tokenLength: res.data.token.length })
    }
    debugAuth('Token disimpan', { tokenLength: res.data.token.length })

    // Officer + dermagaAccess + legacy keys (backward compatibility)
    saveOfficerSession(enrichOfficerWithDermagaAccess(res.data.officer, res.data.dermagas))
    debugAuth('Officer disimpan', { id: res.data.officer.id, name: res.data.officer.name })

    // Store credentials untuk session renewal
    storeCredentials({ officerId, pin })
    try { storeLoginCredential({ kind: 'pin', officerId, pin }) } catch { /* quota */ }
    debugAuth('Credentials disimpan', { officerId })

    // Ganti petugas = mulai bersih; login ulang petugas yang sama TIDAK menghapus
    // titik geofence (dulu terhapus lalu sync gagal → perangkat kosong permanen).
    purgeGeofenceOnlyIfOfficerChanged(prevOfficerId, res.data.officer.id)

    // Store routes - INI KRUSIAL UNTUK GEOFENCE FILTERING
    if (res.data.routes) {
      saveRoutesApi(res.data.routes)
      try { localStorage.setItem('trip.routes', JSON.stringify(res.data.routes)) } catch {}
      try { localStorage.setItem('trip.routes.v2', JSON.stringify(res.data.routes)) } catch {}
      const routeCount = Object.values(res.data.routes).flat().length
      debugAuth('Routes disimpan', { routeCount, keys: Object.keys(res.data.routes) })
    }

    // ponytail: dermaga tunggal → langsung aktif; dermaga ganda → biarkan petugas memilih.
    if (res.data.dermagas?.length === 1) {
      storeDermaga(res.data.dermagas[0])
      try { localStorage.setItem('trip.dermaga', JSON.stringify(res.data.dermagas[0])) } catch {}
      debugAuth('Dermaga tunggal aktif', { id: res.data.dermagas[0].id })
    } else if (res.data.dermagas?.length) {
      // Akses ganda: jangan mewarisi dermaga petugas sebelumnya. Petugas
      // harus memilih dermaga sesi ini agar geofence/rute tidak dievaluasi
      // terhadap dermaga yang salah.
      clearStoredDermaga()
      try { localStorage.setItem('trip.dermaga.all', JSON.stringify(res.data.dermagas)) } catch {}
      debugAuth('Dermaga ganda disimpan', { count: res.data.dermagas.length })
    }

    setSessionReady(true)
    console.log('[auth] PIN login OK:', res.data.officer.name, '| routes:', res.data.routes ? Object.values(res.data.routes).flat().length : 0)
    return { success: true }
  } catch (e) {
    debugAuth('loginWithPin exception', { error: String(e) })
    return { success: false, error: String(e) }
  }
}

/**
 * Login offline: verifikasi PIN lokal (credential hasil sinkron server),
 * lalu buka sesi petugas tanpa jaringan. Sesi dipertahankan bila petugasnya
 * sama; dibersihkan saat GANTI petugas.
 */
export interface OfflineOfficerRecord {
  id: string
  name: string
  username?: string
  region?: string
  regions?: string[]
  regionId?: string
  regionName?: string
  regionCode?: string
  status?: string
  pin?: string
  dermagaAccess?: Array<{ id: string; name: string; code: string; region_id?: string }>
}

function findStoredOfficerRecord(identifier: string): OfflineOfficerRecord | null {
  const key = String(identifier).toLowerCase()
  const pools: OfflineOfficerRecord[][] = []
  const read = (k: string): OfflineOfficerRecord[] => {
    try {
      const raw = localStorage.getItem(k)
      const list = raw ? JSON.parse(raw) : []
      return Array.isArray(list) ? list : []
    } catch { return [] }
  }
  pools.push(read('trip.officers.v1'))
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith('trip.dermaga.officers.')) pools.push(read(k))
    }
  } catch { /* ignore */ }

  for (const pool of pools) {
    const hit = pool.find(o =>
      String(o.id) === String(identifier) ||
      String(o.username ?? '').toLowerCase() === key ||
      String(o.name ?? '').toLowerCase() === key,
    )
    if (hit) return hit
  }
  return null
}

async function buildOfflineSession(identifier: string): Promise<StoredOfficer | null> {
  let row: OfflineOfficerRecord | null = null
  try { row = await findOfflineOfficer<OfflineOfficerRecord>(identifier) } catch { row = null }
  if (!row) row = findStoredOfficerRecord(identifier)
  if (!row) return null
  if (row.status && /^(nonaktif|non-aktif|inactive)$/i.test(String(row.status))) return null

  const roster = findStoredOfficerRecord(String(row.id))
  // Array kosong pada record terbaru = akses sudah dicabut; jangan diisi
  // ulang dari roster lama (yang bisa saja masih menyimpan akses lama).
  const access = Array.isArray(row.dermagaAccess) ? row.dermagaAccess : roster?.dermagaAccess
  const region = String(row.region ?? row.regionCode ?? row.regionId ?? '')
  const officer: StoredOfficer = {
    id: String(row.id ?? identifier),
    name: String(row.name ?? ''),
    regionId: String(row.regionId ?? region),
    regionName: String(row.regionName ?? region),
    regionCode: String(row.regionCode ?? region),
    dermagaAccess: access ?? [],
  }
  // ponytail: dulu di sini token DIHAPUS dan dermaga aktif DIHAPUS — akibatnya
  // setelah login offline aplikasi mengira "belum login": sync geofence selalu
  // `session renewal failed` dan filter per-dermaga ikut hilang. Sekarang sesi
  // dipertahankan bila petugasnya sama; hanya dibersihkan saat GANTI petugas.
  const prev = getStoredOfficer()
  const sameOfficer = !!prev?.id && String(prev.id) === String(officer.id)
  saveOfficerSession(officer)
  if (!sameOfficer) {
    api.setToken(null)
    try { localStorage.removeItem('trip.auth.dermaga.v1') } catch { /* quota */ }
  }
  const accessIds = new Set((access ?? []).map(d => String(d.id)))
  const storedDock = getStoredDermaga()
  if (storedDock && !accessIds.has(String(storedDock.id))) {
    try { localStorage.removeItem('trip.auth.dermaga.v1') } catch { /* quota */ }
  }
  return officer
}

export async function loginOffline(
  identifier?: string,
  pin?: string,
): Promise<{ success: boolean; officer?: StoredOfficer; error?: string }> {
  if (!identifier || !pin) {
    // Tanpa argumen: cukup cek sesi tersimpan (dipakai startup / PinVerify).
    if (api.isAuthenticated || getStoredOfficer()) {
      const officer = getStoredOfficer()
      if (officer) return { success: true, officer }
    }
    return { success: false, error: 'Tidak ada sesi aktif' }
  }

  const verify = await checkOfflineCredential(identifier, pin)
  if (!verify.ok) return { success: false, error: 'PIN tidak cocok' }

  // id sudah ter-resolve saat verifikasi (bukan username yang diketik) — tidak
  // perlu membaca roster sekali lagi hanya untuk mencari id petugas.
  const resolvedId = verify.officerId
  storeLoginCredential({ kind: 'pin', officerId: resolvedId, pin })

  const officer = await buildOfflineSession(resolvedId)
  if (!officer && resolvedId !== String(identifier)) {
    // fallback: coba lagi dengan identifier mentah (bisa jadi username)
    const fallback = await buildOfflineSession(identifier)
    if (!fallback) return { success: false, error: 'Sesi petugas tidak dapat dibuat' }
    storeLoginCredential({ kind: 'pin', officerId: String(fallback.id), pin })
    // Samakan kredensial renew dengan petugas yang baru masuk. Tanpa ini,
    // refreshBackendSession bisa login ulang sebagai petugas SEBELUMNYA
    // (kredensial tersimpan masih milik petugas lama).
    storeCredentials({ officerId: String(fallback.id), pin })
    return { success: true, officer: fallback }
  }
  if (!officer) return { success: false, error: 'Sesi petugas tidak dapat dibuat' }
  storeLoginCredential({ kind: 'pin', officerId: String(officer.id), pin })
  storeCredentials({ officerId: String(officer.id), pin })
  return { success: true, officer }
}

// ─── Session management ────────────────────────────────────────────────────────

let _sessionReady = false

export async function isSessionReady(): Promise<boolean> {
  if (api.isAuthenticated) {
    setSessionReady(true)
    return true
  }
  return renewSessionIfNeeded()
}

function setSessionReady(ready: boolean) {
  // ponytail: guard re-entrancy — ponsel yang sudah siap mengundang
  // ensureBackendSession→fetch→setSessionReady melingkar tanpa batas
  if (_sessionReady === ready) return
  _sessionReady = ready
  if (ready) {
    markSessionActive()
    try { window.dispatchEvent(new Event(SESSION_READY_EVENT)) } catch { /* ignore */ }
  }
}

/**
 * Pastikan ada sesi backend yang valid.
 * Kalau belum ada token → coba renew dari kredensial PIN tersimpan.
 */
export async function ensureBackendSession(officerId?: string): Promise<boolean> {
  // Check token first
  if (api.isAuthenticated) {
    debugAuth('ensureBackendSession: token sudah ada, session ready')
    setSessionReady(true)
    return true
  }

  debugAuth('ensureBackendSession: token kosong, coba renew dari credentials')

  const cred = getCredentials()
  debugAuth('Credentials ditemukan', { hasOfficerId: !!cred.officerId, hasPin: !!cred.pin, username: cred.username })

  // Case 1: Ada officerId + PIN → gunakan loginWithPin
  if (cred.officerId && cred.pin) {
    const id = officerId || cred.officerId
    const pin = cred.pin
    debugAuth('Memanggil loginWithPin untuk renew', { id })

    const result = await loginWithPin(id, pin)
    if (result.success) {
      debugAuth('Renew session BERHASIL (loginWithPin)')
      setSessionReady(true)
      return true
    } else {
      debugAuth('Renew session GAGAL (loginWithPin)', { error: result.error })
    }
  }

  // Case 2: Hanya ada username (tanpa PIN) → coba memberLogin ulang
  // Ini terjadi jika login pertama kali pakai username/password
  if (cred.username) {
    debugAuth('Tidak ada PIN, coba memberLogin dengan username saja')
    // Tapi kita tidak punya password di credentials...
    // Dalam kasus ini, kita tidak bisa renew - petugas perlu login ulang
    debugAuth('Tidak bisa renew tanpa PIN/password - petugas perlu login ulang')
  }

  debugAuth('Tidak ada credentials untuk renew', { credKeys: Object.keys(cred).filter(k => cred[k as keyof typeof cred]) })

  setSessionReady(false)
  return false
}

/**
 * Perbarui sesi dari server (paksa login ulang dengan kredensial tersimpan).
 *
 * Berbeda dari `renewSessionIfNeeded()` yang hanya memastikan "ada token":
 * fungsi ini SELALU menukar kredensial login terakhir dengan token baru,
 * sehingga token basi (401/403) benar-benar diganti.
 */
export async function refreshBackendSession(officerId?: string): Promise<boolean> {
  debugAuth('refreshBackendSession mulai')
  const cred = getCredentials()
  const prevToken = api.token
  debugAuth('Credentials', { hasOfficerId: !!cred.officerId, hasPin: !!cred.pin })

  // Token lama sudah ditolak server (pemanggil datang dari 401/403). Buang
  // lebih dulu agar tidak ada tahap yang menganggap sesi lama masih hidup,
  // dan agar kegagalan tidak meninggalkan token basi yang tampak valid.
  clearSessionToken()

  // Sukses hanya bila token BARU benar-benar tersimpan. Bandingkan dengan
  // token sebelumnya: token yang identik berarti server tidak menerbitkan
  // sesi baru (dicatat, bukan dianggap token lama yang dipakai ulang).
  const finish = (): boolean => {
    const next = api.token
    if (!next) return false
    if (prevToken && next === prevToken) {
      debugAuth('refreshBackendSession: token identik dengan sebelumnya', { tokenLength: next.length })
    }
    _sessionProbe = null
    setSessionReady(true)
    return true
  }

  // Jalur utama: PIN petugas → login penuh (officer, dermaga, rute ikut segar).
  if (cred.officerId && cred.pin) {
    const id = officerId || cred.officerId
    const result = await loginWithPin(id, cred.pin)
    if (result.success && finish()) {
      debugAuth('Refresh session BERHASIL (loginWithPin)')
      return true
    }
    debugAuth('Refresh via loginWithPin GAGAL', { error: result.error })
  }

  // Fallback: kredensial login terakhir (termasuk akun member username/password
  // yang password-nya bukan PIN, sehingga /auth/login di atas pasti ditolak).
  try {
    if (await silentReLogin()) {
      if (finish()) {
        debugAuth('Refresh session BERHASIL (silentReLogin)')
        return true
      }
    }
  } catch { /* offline: biarkan pemanggil memakai cache */ }

  // Tidak ada kredensial yang diterima server. Token sudah dibuang di atas;
  // kredensial offline (hash PIN) sengaja TIDAK dihapus agar PIN tetap bisa
  // diverifikasi saat perangkat offline.
  debugAuth('Refresh session GAGAL: tidak ada kredensial yang diterima server')
  setSessionReady(false)
  return false
}

// Probe murah ke endpoint khusus petugas. `api.isAuthenticated` hanya berarti
// "ada token di storage", BUKAN "token diterima server": setelah token basi,
// renew lama langsung mengembalikan true sehingga prefetch tetap 401/403.
// Hasil probe disimpan sebentar supaya startup tidak menembak jaringan
// berulang-ulang untuk token yang sama.
const SESSION_PROBE_TTL_MS = 15_000
const SESSION_PROBE_PATH = '/routes/mine'
let _sessionProbe: { token: string; at: number } | null = null

/**
 * Buang token yang sedang dipakai beserta cache probe-nya.
 * Dipakai sebelum login ulang supaya token basi tidak pernah ikut terpakai.
 */
function clearSessionToken(): void {
  api.setToken(null)
  _sessionProbe = null
}

/**
 * Buang token + payload petugas lama sebelum menulis sesi hasil login baru.
 * Officer lama hanya dihapus bila respons login benar-benar membawa officer
 * pengganti, supaya login yang tidak mengirim officer tidak mengosongkan sesi.
 */
function clearStaleSessionBeforeLogin(nextOfficer?: StoredOfficer | null): void {
  clearSessionToken()
  if (!nextOfficer) return
  try {
    localStorage.removeItem('trip.officer')
    localStorage.removeItem('trip.auth.officer.v1')
    localStorage.removeItem('trip.officer.v2')
  } catch { /* quota */ }
}

async function hasAcceptedToken(): Promise<boolean> {
  let token: string | null = null
  try { token = api.token } catch { /* storage offline */ }
  if (!token) return false
  if (
    _sessionProbe &&
    _sessionProbe.token === token &&
    Date.now() - _sessionProbe.at < SESSION_PROBE_TTL_MS
  ) {
    return true
  }
  const probe = await api.get(SESSION_PROBE_PATH, 8000)
  if (probe.ok) {
    _sessionProbe = { token, at: Date.now() }
    return true
  }
  // Offline / server error: jangan buang token yang mungkin masih sah.
  if (probe.error?.code !== '401' && probe.error?.code !== '403') return true
  _sessionProbe = null
  return false
}

/**
 * Renew sesi jika token sudah ada tapi perlu di-refresh.
 * Tanpa mengganggu petugas jika gagal.
 */
// ponytail: „login diam-diam" — pakai kredensial login terakhir yang tersimpan di
// localStorage untuk mengambil token baru TANPA meminta petugas mengetik ulang PIN.
const LOGIN_CRED_KEY = 'trip.auth.lastCredential.v1'
// Marker untuk membedakan "sesi masih aktif, token perlu di-refresh" dengan
// "petugas sudah logout". Setelah logout, silentReLogin tidak boleh mengubah
// keputusan logout itu dengan memakai kredensial yang tertinggal.
const SESSION_ACTIVE_KEY = 'trip.auth.sessionActive.v1'

function isSessionActive(): boolean {
  try { return localStorage.getItem(SESSION_ACTIVE_KEY) === '1' } catch { return false }
}

function markSessionActive(): void {
  try { localStorage.setItem(SESSION_ACTIVE_KEY, '1') } catch { /* quota */ }
}

interface LoginCred {
  kind: 'pin' | 'member'
  officerId?: string
  pin?: string
  username?: string
  password?: string
}

function getLoginCredential(): LoginCred | null {
  try {
    const raw = localStorage.getItem(LOGIN_CRED_KEY)
    const c = raw ? JSON.parse(raw) as LoginCred : null
    if (!c?.kind) return null
    if (c.kind === 'pin' && (!c.officerId || !c.pin)) return null
    if (c.kind === 'member' && !c.username) return null
    return c
  } catch {
    return null
  }
}

export function storeLoginCredential(cred: LoginCred | null): void {
  try {
    if (cred) localStorage.setItem(LOGIN_CRED_KEY, JSON.stringify(cred))
    else localStorage.removeItem(LOGIN_CRED_KEY)
  } catch { /* quota */ }
}

async function silentReLogin(): Promise<boolean> {
  const cred = getLoginCredential()
  if (!cred) return false
  try {
    if (cred.kind === 'member') {
      const r = await api.post<{ token: string; officer: StoredOfficer }>('/auth/member-login', { username: cred.username, password: cred.password })
      if (!r.ok || !r.data?.token) return false
      // Login ulang = sesi baru: buang token + officer lama dulu.
      clearStaleSessionBeforeLogin(r.data.officer)
      api.setToken(r.data.token)
      if (!api.isAuthenticated) return false
      if (r.data.officer) saveOfficerSession(r.data.officer)
      return true
    }
    const r = await api.post<{ token: string; officer: StoredOfficer }>('/auth/login', { officerId: cred.officerId, pin: cred.pin })
    if (!r.ok || !r.data?.token) return false
    clearStaleSessionBeforeLogin(r.data.officer)
    api.setToken(r.data.token)
    if (!api.isAuthenticated) return false
    if (r.data.officer) saveOfficerSession(r.data.officer)
    return true
  } catch {
    return false
  }
}

export async function renewSessionIfNeeded(): Promise<boolean> {
  debugAuth('renewSessionIfNeeded mulai', { hasToken: api.isAuthenticated })
  if (api.isAuthenticated) {
    if (await hasAcceptedToken()) {
      debugAuth('renewSessionIfNeeded: token diterima server, tidak login ulang')
      setSessionReady(true)
      return true
    }
    // Token ADA tetapi sudah ditolak server. Jangan pernah mempertahankannya:
    // serahkan ke jalur login ulang penuh yang membuang token lama lebih dulu
    // lalu menukarnya dengan token baru.
    debugAuth('renewSessionIfNeeded: token basi, delegasi ke refreshBackendSession')
    if (isSessionActive() && (await refreshBackendSession())) {
      return true
    }
    // Tidak ada kredensial yang diterima: pastikan token basi benar-benar
    // hilang supaya tidak tampak valid bagi pemanggil berikutnya.
    clearSessionToken()
    if (api.isAuthenticated) {
      setSessionReady(true)
      return true
    }
    return ensureBackendSession()
  }

  // Tanpa token: hanya sesi yang masih aktif yang boleh login diam-diam
  // (logout menghapus marker + kredensial, jadi sesi tamu/petugas baru tidak
  // ikut masuk sebagai petugas sebelumnya).
  if (isSessionActive() && (await refreshBackendSession())) {
    debugAuth('renewSessionIfNeeded: token baru dari kredensial tersimpan')
    return true
  }
  if (api.isAuthenticated) {
    debugAuth('renewSessionIfNeeded: sudah authenticated')
    setSessionReady(true)
    return true
  }
  debugAuth('renewSessionIfNeeded: memanggil ensureBackendSession')
  return ensureBackendSession()
}

// ─── Logout ───────────────────────────────────────────────────────────────────

export function logout(): void {
  clearSessionToken()
  clearCredentials()
  // Hapus SEMUA kredensial login: logout lama meninggalkan
  // trip.auth.lastCredential.v1 sehingga renewSessionIfNeeded bisa diam-diam
  // memasang token petugas lama tanpa PIN.
  storeLoginCredential(null)
  setAdminCredentials(null)
  // Jangan sisakan payload petugas: getStoredOfficer() punya fallback legacy,
  // jadi officer lama bisa tampak "masih login" setelah logout.
  try {
    localStorage.removeItem('trip.officer')
    localStorage.removeItem('trip.auth.officer.v1')
    localStorage.removeItem('trip.officer.v2')
  } catch { /* quota */ }
  try { localStorage.removeItem(SESSION_ACTIVE_KEY) } catch { /* quota */ }
  setSessionReady(false)
}

// ─── Dock/Officer helpers ──────────────────────────────────────────────────────

export async function cacheDockOfficers(officerId?: string): Promise<void> {
  try {
    const id = officerId || getStoredOfficer()?.id
    if (!id) return
    const res = await api.get<StoredOfficer[]>(`/officers/${id}/dermaga-access`)
    if (res.ok && res.data) {
      const officer = getStoredOfficer()
      if (officer) {
        const updated = { ...officer, dermagaAccess: res.data }
        saveOfficerApi(updated)
        try { localStorage.setItem('trip.officer', JSON.stringify(updated)) } catch {}
      }
    }
  } catch { /* offline: abaikan */ }
}

export async function syncDermagaOfficersToDb(dermagaId: string): Promise<void> {
  try {
    const res = await api.get<StoredOfficer[]>(`/dermaga/${dermagaId}/officers`)
    if (res.ok && Array.isArray(res.data)) {
      localStorage.setItem(`trip.dermaga.officers.${dermagaId}`, JSON.stringify(res.data))
    }
  } catch { /* offline: abaikan */ }
}

// ─── Route helpers ─────────────────────────────────────────────────────────────

const ROUTES_SYNC_KEY = 'trip.routes.lastSync'
const ROUTES_SYNC_TTL_MS = 60_000

/**
 * Perbarui rute dari server.
 * Default: skip network bila baru di-sync < 1 menit lalu (TTL) — supaya
 * membuka layar "Pilih Rute" tidak memicu request berulang tiap kali.
 * Cache lokal TETAP tersedia seketika — layar tidak perlu menunggu jaringan.
 */
export async function refreshStoredRoutes(
  opts?: { force?: boolean },
): Promise<UiRoute[] | null> {
  try {
    if (!opts?.force) {
      const last = Number(localStorage.getItem(ROUTES_SYNC_KEY) || 0)
      if (last && Date.now() - last < ROUTES_SYNC_TTL_MS) {
        const cached = getStoredRoutes()
        if (cached.length) return cached
      }
    }
    const fetchRoutes = () => api.get<Route[]>('/routes/mine')
    let res = await fetchRoutes()
    if (!res.ok && (res.error?.code === '401' || res.error?.code === '403')) {
      // Token basi: login ulang sekali dari PIN tersimpan, lalu ulangi sekali.
      // Offline (NETWORK/TIMEOUT) langsung return null seperti sebelumnya.
      try {
        if (await refreshBackendSession()) res = await fetchRoutes()
      } catch { /* offline: jatuh ke return null di bawah */ }
    }
    if (!res.ok || !Array.isArray(res.data)) return null
    const map: Record<string, Route[]> = {}
    for (const r of res.data) {
      // ponytail: server mengirim `dermaga_id` (snake_case) — dulu key selalu
      // jatuh ke 'default' sehingga rute per dermaga hilang dari layar pilih rute.
      const key = ((r as any).dermagaId || (r as any).dermaga_id) || 'default'
      if (!map[key]) map[key] = []
      map[key].push(r)
    }
    saveRoutesApi(map)
    try { localStorage.setItem('trip.routes', JSON.stringify(map)) } catch {}
    try { localStorage.setItem(ROUTES_SYNC_KEY, String(Date.now())) } catch {}
    return getStoredRoutes()
  } catch {
    return null
  }
}

// ─── Select Dermaga (local + remote) ─────────────────────────────────────────

export async function selectDermagaLocal(
  dockId: string,
  opts?: { name?: string; code?: string; regionName?: string; regionCode?: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const dermaga: Dermaga = {
      id: dockId,
      name: opts?.name || dockId,
      code: opts?.code || dockId,
      region_name: opts?.regionName,
      region_code: opts?.regionCode,
    }
    storeDermaga(dermaga)
    try { localStorage.setItem('trip.dermaga', JSON.stringify(dermaga)) } catch {}
    return { success: true }
  } catch (e) {
    return { success: false, error: String(e) }
  }
}

// ─── Select Dermaga (remote) ─────────────────────────────────────────────────

/**
 * Pilih dermaga dan simpan rute terkait.
 * Can be called with just dockId (will use stored data) or full params.
 */
export async function selectDermaga(
  dockId: string,
  dock?: Dermaga,
  routes?: Route[],
): Promise<{ success: boolean; error?: string }> {
  try {
    // If dock and routes not provided, try to get from stored data
    const dermaga = dock || getStoredDermaga()
    const storedRoutes = routes || []

    if (dermaga) {
      storeDermaga(dermaga)
      try { localStorage.setItem('trip.dermaga', JSON.stringify(dermaga)) } catch {}
    }

    if (storedRoutes.length > 0) {
      const map: Record<string, Route[]> = {}
      map[dockId] = storedRoutes
      saveRoutesApi(map)
      try { localStorage.setItem('trip.routes', JSON.stringify(map)) } catch {}
    }

    return { success: true }
  } catch (e) {
    return { success: false, error: String(e) }
  }
}

// ─── Member login ─────────────────────────────────────────────────────────────

/**
 * Login sebagai member (petugas).
 * Response dari backend sekarang sudah menyertakan dermagas dan routes.
 */
export async function memberLogin(
  username: string,
  password: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    // Endpoint /auth/member-login sekarang mengembalikan dermagas dan routes
    const res = await api.post<{
      token: string
      officer: StoredOfficer
      dermagas?: Dermaga[]
      routes?: Record<string, Route[]>
      isDualAccess?: boolean
    }>('/auth/member-login', { username, password })

    if (!res.ok || !res.data?.token) {
      debugAuth('memberLogin gagal', { error: res.error?.message })
      return { success: false, error: res.error?.message || 'Login gagal' }
    }

    debugAuth('memberLogin berhasil', {
      hasToken: !!res.data.token,
      hasDermagas: !!res.data.dermagas?.length,
      hasRoutes: !!res.data.routes,
    })

    const prevToken = api.token
    // Buang token + payload petugas lama sebelum menulis sesi hasil login ini.
    clearStaleSessionBeforeLogin(res.data.officer)

    // Set token FIRST - ini yang paling penting untuk API calls selanjutnya
    api.setToken(res.data.token)
    if (!api.isAuthenticated) {
      debugAuth('memberLogin: token gagal disimpan')
      return { success: false, error: 'Token sesi gagal disimpan di perangkat' }
    }
    if (prevToken && prevToken === res.data.token) {
      debugAuth('memberLogin: server mengembalikan token identik')
    }
    if (res.data.officer) saveOfficerSession(res.data.officer)

    // Simpan credentials untuk session renewal. Tanpa password, token yang
    // basi tidak bisa diperbarui diam-diam dan semua endpoint officer balas
    // 401/403 terus (rute, geofence, tarif tidak turun; trip tidak terkirim).
    const officerId = res.data.officer?.id
    storeCredentials({ username, officerId: officerId || username, pin: password })
    try { storeLoginCredential({ kind: 'member', username, password }) } catch { /* quota */ }

    // Store ALL dermagas
    if (res.data.dermagas && res.data.dermagas.length > 0) {
      try {
        localStorage.setItem('trip.dermaga.all', JSON.stringify(res.data.dermagas))
      } catch {}
      if (res.data.dermagas.length === 1) {
        storeDermaga(res.data.dermagas[0])
        try { localStorage.setItem('trip.dermaga', JSON.stringify(res.data.dermagas[0])) } catch {}
      } else {
        // Akses ganda: petugas memilih sendiri; jangan pakai dermaga lama.
        clearStoredDermaga()
      }
      debugAuth('Dermagas disimpan', { count: res.data.dermagas.length })
    }

    // Store routes - INI KRUSIAL UNTUK GEOFENCE FILTERING
    if (res.data.routes) {
      saveRoutesApi(res.data.routes)
      try { localStorage.setItem('trip.routes', JSON.stringify(res.data.routes)) } catch {}
      try { localStorage.setItem('trip.routes.v2', JSON.stringify(res.data.routes)) } catch {}
      const routeCount = Object.values(res.data.routes).flat().length
      debugAuth('Routes disimpan', { routeCount, keys: Object.keys(res.data.routes) })
    }

    setSessionReady(true)
    debugAuth('memberLogin selesai, session ready')
    return { success: true }
  } catch (e) {
    debugAuth('memberLogin exception', { error: String(e) })
    return { success: false, error: String(e) }
  }
}

interface OfflineVerify {
  ok: boolean
  officerId: string
}

// Hasil verifikasi PIN yang baru berhasil disimpan sebentar DI MEMORI (bukan
// storage) supaya satu kali tekan "Masuk" tidak menghitung bcrypt dua kali saat
// jalur online dan offline berjalan bersamaan.
let lastOfflineVerify: { key: string; officerId: string; at: number } | null = null
const OFFLINE_VERIFY_TTL_MS = 60_000
const offlineVerifyKey = (identifier: string, pin: string) =>
  `${String(identifier).toLowerCase()}\u0000${pin}`

async function resolveOfflineCredential(identifier: string, pin: string): Promise<OfflineVerify> {
  let officerId = String(identifier)
  let resolved = false
  let inactive = false
  try {
    const row = await findOfflineOfficer<OfflineOfficerRecord & { isActive?: boolean; is_active?: number; payload?: { status?: string } }>(identifier)
    if (row?.id) { officerId = String(row.id); resolved = true }
    const status = row?.status ?? row?.payload?.status
    if (status && /^(nonaktif|non-aktif|inactive)$/i.test(String(status))) inactive = true
    if (row?.isActive === false || row?.is_active === 0) inactive = true
  } catch { /* database offline belum siap */ }

  const storedRecord = findStoredOfficerRecord(identifier)
  if (!resolved && storedRecord?.id) { officerId = String(storedRecord.id); resolved = true }
  if (storedRecord && storedRecord.status && /^(nonaktif|non-aktif|inactive)$/i.test(String(storedRecord.status))) inactive = true
  if (inactive) return { ok: false, officerId }

  try { localStorage.removeItem('trip.memberCredential.v1') } catch {}

  try {
    if (await verifyStoredPin(officerId, pin) || await verifyStoredPin(`member:${officerId}`, pin)) {
      return { ok: true, officerId }
    }
  } catch { /* lanjut ke fallback legacy */ }

  // TIDAK ada jalur PIN plaintext/legacy. Nilai lama seperti `plain:123456`
  // dulu diterima dan langsung di-hash ulang, sehingga PIN default tetap
  // hidup. Sekarang hanya hash hasil sinkron server yang sah.

  // TIDAK ada jalur PIN dari seedData: PIN default yang ter-bundle di klien adalah
  // temuan F001 (login offline "123456" tanpa server). Verifikasi hanya lewat
  // credential hasil sinkron server (verifyStoredPin di atas) atau server online.
  return { ok: false, officerId }
}

async function checkOfflineCredential(identifier: string, pin: string): Promise<OfflineVerify> {
  const key = offlineVerifyKey(identifier, pin)
  const cached = lastOfflineVerify
  if (cached && cached.key === key && Date.now() - cached.at < OFFLINE_VERIFY_TTL_MS) {
    return { ok: true, officerId: cached.officerId }
  }
  const result = await resolveOfflineCredential(identifier, pin)
  if (result.ok) {
    lastOfflineVerify = { key, officerId: result.officerId, at: Date.now() }
  }
  return result
}

/**
 * Verifikasi PIN offline (dari credentials tersimpan).
 */
export async function verifyPinOffline(
  identifier: string,
  pin?: string,
): Promise<boolean> {
  if (!identifier) return false
  if (!pin) {
    // Tanpa PIN: hanya cek ada credential tersimpan untuk petugas ini.
    const cred = getCredentials()
    return !!cred.officerId &&
      (!!cred.pin || (!!getLoginCredential()?.pin && String(getLoginCredential()?.officerId) === String(cred.officerId)))
  }
  return (await checkOfflineCredential(identifier, pin)).ok
}


// ─── Admin session ────────────────────────────────────────────────────────────

export interface AdminSessionResult {
  ok: boolean
  authDenied: boolean
  /** Alasan kegagalan (aman ditampilkan ke pengguna). */
  error?: string
}

// Kredensial admin TIDAK punya nilai bawaan. Password default yang ikut
// ter-bundle di client pernah membuat siapa pun bisa membuka dashboard
// dengan kredensial yang sama. Sekarang kredensial hanya disimpan setelah
// admin benar-benar mengetik username dan password di form login.
const ADMIN_CREDENTIALS_KEY = 'trip.admin.credentials.v1'

export interface AdminCredentials {
  username: string
  password: string
}

// Password admin HANYA hidup di memori modul. Menyimpannya di localStorage
// berarti siapa pun yang bisa membaca storage perangkat (atau menjalankan
// skrip lewat XSS) langsung memegang kredensial admin. Username tetap
// disimpan supaya form login dapat diisi ulang; password harus diketik lagi
// setelah halaman dimuat ulang.
let adminCredentialMemory: AdminCredentials | null = null

export function getAdminCredentials(): AdminCredentials | null {
  return adminCredentialMemory
}

export function setAdminCredentials(cred: AdminCredentials | null): void {
  adminCredentialMemory = cred?.username && cred?.password
    ? { username: cred.username, password: cred.password }
    : null
  try {
    if (cred?.username) {
      localStorage.setItem(ADMIN_CREDENTIALS_KEY, JSON.stringify({ username: cred.username }))
    } else {
      localStorage.removeItem(ADMIN_CREDENTIALS_KEY)
    }
  } catch { /* storage penuh */ }
}

async function mintAdminToken(): Promise<{ ok: boolean; error?: string }> {
  const cred = getAdminCredentials()
  try {
    // Tanpa kredensial, tetap coba endpoint sekali. Server intranet dengan
    // ADMIN_AUTH_DISABLED=1 membalas token langsung (dashboard tanpa login);
    // server yang dikunci membalas 401/503 dan form login ditampilkan.
    const res = await fetch(`${api.baseUrl}/auth/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cred
        ? { username: cred.username, password: cred.password }
        : {}),
    })
    const data = await res.json().catch(() => null)
    if (res.ok && data?.token) {
      api.setToken(String(data.token))
      try { localStorage.setItem('trip.admin', JSON.stringify(data.admin ?? { username: cred?.username ?? 'admin', role: 'admin' })) } catch { /* quota */ }
      return { ok: true }
    }
    if (!cred) return { ok: false, error: 'Masukkan username dan password admin.' }
    return { ok: false, error: data?.error ? String(data.error) : `Login admin ditolak (HTTP ${res.status})` }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Server tidak bisa dihubungi' }
  }
}

export async function ensureAdminSession(): Promise<AdminSessionResult> {
  const probeWith = async (): Promise<AdminSessionResult | null> => {
    const probe = await api.get('/tariffs')
    if (probe.ok) return { ok: true, authDenied: false }
    if (probe.error?.code === '401' || probe.error?.code === '403') {
      api.setToken(null)
      return null
    }
    return { ok: false, authDenied: false, error: probe.error?.message ?? 'Server tidak merespons' }
  }

  // Coba langsung tanpa token lebih dulu. Pada server intranet dengan
  // ADMIN_AUTH_DISABLED=1, request anonim sudah dianggap admin sehingga
  // dashboard langsung terbuka tanpa perlu mencetak token. Pada server yang
  // dikunci, probe ini 401 lalu alur login normal dijalankan.
  const first = await probeWith()
  if (first) return first

  const minted = await mintAdminToken()
  if (!minted.ok) return { ok: false, authDenied: true, error: minted.error ?? 'Login admin gagal' }
  const second = await probeWith()
  if (second) return second
  return { ok: false, authDenied: false, error: 'Sesi admin tidak bisa diverifikasi' }
}
