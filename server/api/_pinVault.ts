/**
 * Penyimpanan PIN yang bisa dibaca admin (khusus dashboard).
 *
 * Kenapa ada:
 * - Login petugas memakai hash bcrypt (satu arah). Admin tidak mungkin
 *   menampilkan PIN lama dari hash.
 * - Dashboard butuh menampilkan PIN petugas agar admin bisa memberitahukannya.
 *   Karena itu, saat PIN dibuat/diganti, salinan PIN disimpan terenkripsi
 *   AES-GCM (bukan plaintext) di kolom `officers.pin_view`.
 *
 * Kunci diambil dari env `PIN_VIEW_KEY`, fallback ke `JWT_SECRET`. Tanpa kunci,
 * fungsi ini mengembalikan null dan PIN tetap hanya tersimpan sebagai hash.
 * Endpoint yang mengembalikan hasil dekripsi WAJIB admin-only.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function keyMaterial(): string {
  return (Deno.env.get("PIN_VIEW_KEY") ?? Deno.env.get("JWT_SECRET") ?? "").trim()
}

async function aesKey(): Promise<CryptoKey | null> {
  const material = keyMaterial()
  if (!material) return null
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(material))
  return await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"])
}

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Enkripsi PIN untuk kolom `pin_view`. Null bila kunci server tidak tersedia. */
export async function encryptPin(pin: string): Promise<string | null> {
  const key = await aesKey()
  if (!key) return null
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(String(pin)),
  )
  return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(ciphertext))}`
}

/** Dekripsi `pin_view`. Null bila kosong, format salah, atau kunci berubah. */
export async function decryptPin(value: string | null | undefined): Promise<string | null> {
  if (!value) return null
  const parts = String(value).split(".")
  if (parts.length !== 3 || parts[0] !== "v1") return null
  const key = await aesKey()
  if (!key) return null
  try {
    const iv = fromBase64(parts[1])
    const ciphertext = fromBase64(parts[2])
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource,
    )
    return decoder.decode(plain)
  } catch {
    return null
  }
}
