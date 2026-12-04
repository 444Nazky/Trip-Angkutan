import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Izin "akses folder" untuk menyimpan ekspor langsung ke
 * Documents/Trip-Angkutan. Di Android 11+ ini adalah All files access;
 * di Android 10 ke bawah izin WRITE_EXTERNAL_STORAGE biasa.
 *
 * Tanpa izin, ekspor tetap dicoba lewat MediaStore (Android 10+), tetapi
 * folder tidak bisa dibuat/ditulis langsung sehingga sebagian perangkat
 * gagal menyimpan berkas.
 */
interface StoragePermissionPlugin {
  status(): Promise<{ granted: boolean; sdk: number }>
  request(): Promise<{ granted: boolean }>
}

const StoragePermission = registerPlugin<StoragePermissionPlugin>('StoragePermission')

export interface StorageAccessStatus {
  granted: boolean
  sdk: number
  native: boolean
}

export async function checkStorageAccess(): Promise<StorageAccessStatus> {
  const native = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
  if (!native) return { granted: true, sdk: 0, native: false }
  try {
    const result = await StoragePermission.status()
    return { granted: Boolean(result?.granted), sdk: Number(result?.sdk) || 0, native: true }
  } catch {
    return { granted: false, sdk: 0, native: true }
  }
}

/** Buka dialog izin sistem. Hasilnya dibaca ulang dari sistem, bukan ditebak. */
export async function requestStorageAccess(): Promise<StorageAccessStatus> {
  const current = await checkStorageAccess()
  if (!current.native || current.granted) return current
  try {
    await StoragePermission.request()
  } catch {
    // Pengguna menutup dialog atau perangkat menolak; status di bawah yang benar.
  }
  return checkStorageAccess()
}

export const STORAGE_PROMPT_KEY = 'trip.storage.permission.asked'
