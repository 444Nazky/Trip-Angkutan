import type { Trip } from '../pages/store'

/**
 * Urutan rute petugas berdasarkan riwayat trip HARI INI di perangkat.
 *
 * Aturan operasional: rute yang baru dipakai tidak boleh diulang berturut-
 * turut; rute berikutnya adalah arah kebalikannya. Setelah SJRE–SBDZ,
 * disarankan SBDZ–SJRE. Sebelum trip pertama hari itu, belum ada batasan.
 * Ini bukan master data: sumbernya trip yang benar-benar dicatat petugas.
 */
export interface RouteSequenceState {
  /** Sudah ada trip hari ini? Notifikasi baru muncul setelah trip pertama. */
  hasTrip: boolean
  lastCode: string | null
  nextCode: string | null
  nextFrom: string | null
  nextTo: string | null
}

export function normalizeRouteCode(code: string | null | undefined): string {
  return String(code ?? '').trim().toUpperCase().replace(/\s*(→|->|–|—)\s*/g, '-')
}

function tripCode(trip: Trip): string {
  const direct = normalizeRouteCode(trip.routeCode)
  if (direct.includes('-')) return direct
  const from = String(trip.routeFrom ?? '').trim().toUpperCase()
  const to = String(trip.routeTo ?? '').trim().toUpperCase()
  return from && to ? `${from}-${to}` : direct
}

function tripTime(trip: Trip): number {
  return Date.parse(trip.startedAt ?? '')
    || Date.parse(trip.completedAt ?? '')
    || Date.parse(`${trip.date ?? ''} ${trip.time ?? ''}`)
    || 0
}

function sameDay(ts: number, now: number): boolean {
  if (!ts) return false
  const a = new Date(ts)
  const b = new Date(now)
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate()
}

/** Rute berikutnya berdasarkan trip petugas hari ini (terbaru menang). */
export function routeSequenceFor(
  trips: Trip[] | undefined | null,
  officerId: string,
  officerName: string,
  now: number = Date.now(),
): RouteSequenceState {
  const mine = (trips ?? [])
    .filter(t => !t.canceled)
    .filter(t => t.officerId ? String(t.officerId) === String(officerId) : t.officer === officerName)
    .map(t => ({ trip: t, ts: tripTime(t), code: tripCode(t) }))
    .filter(x => !!x.code && sameDay(x.ts, now))
    .sort((a, b) => a.ts - b.ts)

  const last = mine[mine.length - 1]
  if (!last) {
    return { hasTrip: false, lastCode: null, nextCode: null, nextFrom: null, nextTo: null }
  }
  const [from, to] = last.code.split('-')
  if (!from || !to) {
    return { hasTrip: true, lastCode: last.code, nextCode: null, nextFrom: null, nextTo: null }
  }
  return {
    hasTrip: true,
    lastCode: last.code,
    nextCode: `${to}-${from}`,
    nextFrom: to,
    nextTo: from,
  }
}

/** Apakah rute ini boleh dipilih sebagai trip berikutnya. */
export function isRouteAllowedBySequence(code: string, state: RouteSequenceState): boolean {
  if (!state.hasTrip || !state.nextCode) return true
  return normalizeRouteCode(code) === state.nextCode
}
