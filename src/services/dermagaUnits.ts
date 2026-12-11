import { api } from './api'

/**
 * Mapping unit no. polisi per dermaga (diatur admin di Pengaturan).
 * Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
 * dermaga-dermaga milik petugas yang login (difilter di server). Bila kosong,
 * server memakai Unit per Region; bila itu juga kosong, hanya plat default.
 */

export async function getDermagaUnits(): Promise<Record<string, string[]> | null> {
  const res = await api.getOk<{ units: Record<string, string[]> }>('/dermaga-units')
  return res?.units ?? null
}

export async function saveDermagaUnits(units: Record<string, string[]>): Promise<{ ok: boolean; reason?: string }> {
  const res = await api.put<{ success?: boolean }>('/dermaga-units', { units })
  if (res.ok) return { ok: true }
  return { ok: false, reason: res.error?.message || 'Gagal menyimpan unit dermaga karena server menolak permintaan' }
}

export async function getPlateUnits(): Promise<string[] | null> {
  const res = await api.getOk<{ units: string[] }>('/plate-units')
  return res?.units ?? null
}
