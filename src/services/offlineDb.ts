import { Capacitor } from '@capacitor/core'
import bcrypt from 'bcryptjs'
import {




  SEED_VERSION,
  SEED_VERSION_KEY,
  purgeLegacySeedData,
  seedGeofencePointsIfAbsent,
} from './seedData'




export type LocalBackend = 'sqlite' | 'localStorage'

const DB_NAME = 'trip_offline'
const DB_VERSION = 1
const LS_OFFICERS = 'trip.officers.v1'
const LS_CREDENTIALS = 'trip.officers.credentials.v1'




const SCHEMA = `
CREATE TABLE IF NOT EXISTS officers (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT,
  name TEXT NOT NULL,
  region_id TEXT,
  region_name TEXT,
  region_code TEXT,
  is_active INTEGER DEFAULT 1,
  payload TEXT,
  updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS credentials (
  officer_id TEXT PRIMARY KEY NOT NULL,
  pin_hash TEXT NOT NULL,
  updated_at INTEGER DEFAULT 0
);
`




export interface OfficerRow {
  id: string
  username?: string
  name: string
  regionId?: string
  regionName?: string
  regionCode?: string
  isActive?: boolean
  dermagaAccess?: Array<{ id: string; name: string; code: string; region_id?: string }>
  payload: unknown
}

let backend: LocalBackend = 'localStorage'




interface SqliteConn {
  execute: (statements: string, transaction?: boolean) => Promise<unknown>
  run: (statement: string, values?: unknown[]) => Promise<unknown>
  query: (statement: string, values?: unknown[]) => Promise<{ values?: unknown[] }>
}
let conn: SqliteConn | null = null
let initPromise: Promise<LocalBackend> | null = null




async function openSqlite(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const mod = await import('@capacitor-community/sqlite')
    const sqlite = new mod.SQLiteConnection(mod.CapacitorSQLite)
    const connection = await sqlite.createConnection(
      DB_NAME,
      false,
      'no-encryption',
      DB_VERSION,
      false,
    )
    await connection.open()
    await connection.execute(SCHEMA)
    conn = connection as unknown as SqliteConn
    return true
  } catch (err) {
    console.warn('[offline-db] SQLite tidak tersedia, pakai localStorage:', err)
    conn = null
    return false
  }
}




async function migrateFromLocalStorage(): Promise<void> {
  try {
    const rawOfficers = localStorage.getItem(LS_OFFICERS)
    if (rawOfficers) {
      const list = JSON.parse(rawOfficers) as OfficerRow[]
      if (Array.isArray(list)) {
        for (const row of list) {
          if (!row?.id || !row?.name || (row as OfficerRow & { pin?: string }).pin) continue
          const existing = await conn!.query('SELECT id FROM officers WHERE id = ? LIMIT 1', [String(row.id)])
          if (!existing.values?.length) await saveOfficers([row], true)
        }
      }
    }
    const rawCreds = localStorage.getItem(LS_CREDENTIALS)
    if (rawCreds) {
      const map = JSON.parse(rawCreds) as Record<string, string>
      for (const [id, hash] of Object.entries(map)) {
        if (!hash || id === '__member__') continue
        const existing = await conn!.query('SELECT officer_id FROM credentials WHERE officer_id = ? LIMIT 1', [id])
        if (!existing.values?.length) await setPinHash(id, hash, true)
      }
    }
  } catch { /* data rusak — abaikan */ }
}




export function initOfflineDb(): Promise<LocalBackend> {
  if (!initPromise) {
    initPromise = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<boolean>(res => {
        timer = setTimeout(() => { console.warn('[offline-db] init timeout — fallback localStorage'); res(false) }, 5000)
      })
      const ok = await Promise.race([openSqlite(), timeout])
      clearTimeout(timer)
      backend = ok ? 'sqlite' : 'localStorage'
      if (ok) await migrateFromLocalStorage()
      try {
        // Tidak ada data seed lagi: roster & rute contoh dari versi lama
        // dibersihkan supaya petugas tidak melihat data yang tidak ada di
        // database. Master data (petugas, rute, tarif, jenis kendaraan)
        // hanya berasal dari server.
        purgeLegacySeedData()
        seedGeofencePointsIfAbsent()
        try { localStorage.setItem(SEED_VERSION_KEY, String(SEED_VERSION)) } catch { /* quota */ }
      } catch (err) {
        console.warn('[offline-db] pembersihan data seed lama gagal:', err)
      }
      return backend
    })()
  }
  return initPromise
}




function lsOfficers(): OfficerRow[] {
  try {
    const raw = localStorage.getItem(LS_OFFICERS)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch { return [] }
}




export async function saveOfficers(rows: OfficerRow[], migrating = false): Promise<void> {
  if (!rows?.length) return
  // Roster berubah → cache baca berikutnya harus ambil data baru.
  officersCache = null
  if (!migrating) await initOfflineDb()
  const now = Date.now()
  const toRow = (r: OfficerRow): OfficerRow => ({
    id: String(r.id),
    username: r.username,
    name: r.name ?? String(r.id),
    regionId: r.regionId,
    regionName: r.regionName,
    regionCode: r.regionCode,
    isActive: r.isActive ?? true,
    dermagaAccess: r.dermagaAccess,
    payload: r.payload ?? { ...r, dermagaAccess: r.dermagaAccess },
  })

  if (backend === 'sqlite' && conn) {
    try {
      for (const r of rows) {
        const row = toRow(r)
        await conn.run(
          `INSERT INTO officers (id, username, name, region_id, region_name, region_code, is_active, payload, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET username=excluded.username, name=excluded.name,
             region_id=excluded.region_id, region_name=excluded.region_name,
             region_code=excluded.region_code, is_active=excluded.is_active,
             payload=excluded.payload, updated_at=excluded.updated_at`,
          [
            row.id, row.username ?? null, row.name, row.regionId ?? null,
            row.regionName ?? null, row.regionCode ?? null, row.isActive ? 1 : 0,
            JSON.stringify(row.payload), now,
          ],
        )
      }
      return
    } catch (err) {
      console.warn('[offline-db] gagal tulis SQLite, fallback localStorage:', err)
    }
  }

  const merged = new Map<string, OfficerRow>(lsOfficers().map(o => [String(o.id), o]))
  for (const r of rows) {
    const row = toRow(r)
    merged.set(row.id, { ...(merged.get(row.id) ?? {}), ...row })
  }
  try {
    localStorage.setItem(LS_OFFICERS, JSON.stringify([...merged.values()]))
  } catch { /* quota */ }
}




// Roster dibaca ulang beberapa kali dalam satu login (cari petugas, resolve id,
// bangun sesi). Simpan hasil baca terakhir di memori supaya login offline tidak
// membayar query + JSON.parse yang sama berulang kali.
let officersCache: unknown[] | null = null

export async function listOfficers<T = OfficerRow>(): Promise<T[]> {
  if (officersCache) return officersCache as T[]
  await initOfflineDb()
  if (backend === 'sqlite' && conn) {
    try {
      const res = await conn.query('SELECT payload FROM officers ORDER BY name ASC')
      const values = (res?.values ?? []) as Array<Record<string, unknown> | unknown[]>
      const list = values
        .map(v => {
          const cell = Array.isArray(v) ? v[0] : v?.['payload']
          try { return JSON.parse(String(cell)) as T } catch { return null }
        })
        .filter((v): v is T => v !== null)
      officersCache = list
      return list
    } catch (err) {
      console.warn('[offline-db] gagal baca SQLite:', err)
    }
  }
  const list = lsOfficers().map(o => (o.payload as T) ?? (o as unknown as T))
  officersCache = list
  return list
}




export async function findOfficer<T = OfficerRow>(identifier: string): Promise<T | null> {
  const all = await listOfficers<T>()
  const key = String(identifier).toLowerCase()
  return (
    all.find(o => {
      const row = o as unknown as OfficerRow
      return String(row.id) === String(identifier) ||
        String(row.username ?? '').toLowerCase() === key ||
        String(row.name ?? '').toLowerCase() === key
    }) ?? null
  )
}




function lsCredentials(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_CREDENTIALS)
    const map = raw ? JSON.parse(raw) : {}
    return map && typeof map === 'object' ? map : {}
  } catch { return {} }
}




export async function hashPin(officerId: string, pin: string): Promise<string> {
  const payload = `trip.pin:${officerId}:${pin}`
  try {
    if (globalThis.crypto?.subtle) {
      const buf = await globalThis.crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(payload),
      )
      return `sha256:${[...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')}`
    }
  } catch { /* fallback di bawah */ }
  return `fnv1a:${fnv1a(payload)}`
}




function fnv1a(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}




/**
 * Hapus hash PIN petugas.
 *
 * Dipakai saat server mengirim `pin_hash = null` (admin mengosongkan PIN).
 * Dulu hash lama tetap tersimpan dan masih bisa dipakai login offline.
 */
export async function clearPinHash(officerId: string): Promise<void> {
  if (!officerId) return
  await initOfflineDb()
  if (backend === 'sqlite' && conn) {
    try {
      await conn.run('DELETE FROM credentials WHERE officer_id = ?', [String(officerId)])
      return
    } catch (err) {
      console.warn('[offline-db] gagal hapus kredensial:', err)
    }
  }
  try {
    const map = lsCredentials()
    delete map[String(officerId)]
    localStorage.setItem(LS_CREDENTIALS, JSON.stringify(map))
  } catch { /* quota */ }
}

/**
 * Hapus petugas yang tidak ada lagi di roster server.
 *
 * `saveOfficers` hanya upsert; petugas yang dihapus admin tetap tersimpan
 * (dan bisa login offline) tanpa prune ini.
 */
export async function pruneOfficers(keepIds: string[]): Promise<void> {
  const keep = new Set((keepIds ?? []).map(String))
  officersCache = null
  await initOfflineDb()
  if (backend === 'sqlite' && conn) {
    try {
      const rows = await conn.query('SELECT id FROM officers')
      const existing = ((rows.values ?? []) as Array<{ id?: unknown }>).map(row => String(row.id))
      for (const id of existing) {
        if (!keep.has(id)) {
          await conn.run('DELETE FROM officers WHERE id = ?', [id])
          await conn.run('DELETE FROM credentials WHERE officer_id = ?', [id])
        }
      }
      return
    } catch (err) {
      console.warn('[offline-db] gagal prune petugas:', err)
    }
  }
  try {
    const rows = lsOfficers().filter(row => keep.has(String(row.id)))
    localStorage.setItem(LS_OFFICERS, JSON.stringify(rows))
    const creds = lsCredentials()
    for (const id of Object.keys(creds)) {
      if (!keep.has(String(id)) && !id.startsWith('member:')) delete creds[id]
    }
    localStorage.setItem(LS_CREDENTIALS, JSON.stringify(creds))
  } catch { /* quota */ }
}

export async function setPinHash(officerId: string, hash: string, migrating = false): Promise<void> {
  if (!officerId || !hash) return
  if (!migrating) await initOfflineDb()
  if (backend === 'sqlite' && conn) {
    try {
      await conn.run(
        `INSERT INTO credentials (officer_id, pin_hash, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(officer_id) DO UPDATE SET pin_hash=excluded.pin_hash, updated_at=excluded.updated_at`,
        [String(officerId), hash, Date.now()],
      )
      return
    } catch (err) {
      console.warn('[offline-db] gagal simpan kredensial:', err)
    }
  }
  try {
    const map = lsCredentials()
    map[String(officerId)] = hash
    localStorage.setItem(LS_CREDENTIALS, JSON.stringify(map))
  } catch { /* quota */ }
}




export async function getPinHash(officerId: string): Promise<string | null> {
  await initOfflineDb()
  if (backend === 'sqlite' && conn) {
    try {
      const res = await conn.query(
        'SELECT pin_hash FROM credentials WHERE officer_id = ? LIMIT 1',
        [String(officerId)],
      )
      const row = (res?.values as Array<Record<string, unknown> | unknown[]> | undefined)?.[0]
      const value = Array.isArray(row) ? row[0] : row?.['pin_hash']
      if (value) return String(value)
    } catch (err) {
      console.warn('[offline-db] gagal baca kredensial:', err)
    }
  }
  return lsCredentials()[String(officerId)] ?? null
}




export async function verifyPin(officerId: string, pin: string): Promise<boolean> {
  const stored = await getPinHash(officerId)
  if (!stored) return false
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    // compare async: bcryptjs mengerjakan hash bertahap, jadi UI (spinner login)
    // tidak membeku selama verifikasi.
    try { return await bcrypt.compare(pin, stored) } catch { return false }
  }
  if (stored.startsWith('sha256:') || stored.startsWith('fnv1a:')) {
    return stored === (await hashPin(officerId, pin))
  }
  // Format hash tidak dikenal (termasuk PIN plaintext versi lama seperti
  // `plain:123456`) DITOLAK. Dulu nilai plaintext diterima apa adanya,
  // sehingga PIN default hasil seed lama tetap bisa dipakai offline.
  return false
}
