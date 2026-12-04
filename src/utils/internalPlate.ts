import { normalizePlateKey, type OfflinePlate } from '../services/offlineMaster'

/**
 * Nomor plat internal yang terdaftar di dashboard admin (dari paket master
 * offline). Dipakai untuk mengisi pilihan plat sekaligus memverifikasi input
 * kategori Internal.
 */
export function internalPlatesFrom(plates: OfflinePlate[]): string[] {
  return plates.filter(row => row.status === 'internal').map(row => row.plate)
}

/**
 * true bila `plate` cocok dengan salah satu plat internal terdaftar.
 * Perbandingan memakai `normalizePlateKey`, jadi beda spasi/huruf besar-kecil
 * tidak membuat plat yang sah ditolak.
 */
export function isRegisteredInternalPlate(plate: string, plates: OfflinePlate[]): boolean {
  const key = normalizePlateKey(plate)
  if (!key) return false
  return plates.some(row => row.status === 'internal' && normalizePlateKey(row.plate) === key)
}
