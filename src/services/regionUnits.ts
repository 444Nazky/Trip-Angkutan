import { api } from './api'

/**
 * Mapping unit no. polisi per region (diatur admin di Pengaturan).
 * Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
 * region-region milik petugas yang login (difilter di server). Bila kosong,
 * hanya plat default yang diunduh.
 */

export async function getRegionUnits(): Promise<Record<string, string[]> | null> {
  const res = await api.getOk<{ units: Record<string, string[]> }>('/region-units')
  return res?.units ?? null
}

export async function saveRegionUnits(units: Record<string, string[]>): Promise<{ ok: boolean; reason?: string }> {
  const res = await api.put<{ success?: boolean }>('/region-units', { units })
  if (res.ok) return { ok: true }
  return { ok: false, reason: res.error?.message || 'Gagal menyimpan unit region karena server menolak permintaan' }
}

export async function getPlateUnits(): Promise<string[] | null> {
  const res = await api.getOk<{ units: string[] }>('/plate-units')
  return res?.units ?? null
}
