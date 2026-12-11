/**
 * Uji vault PIN admin (AES-GCM).
 *
 * Jalankan:
 *   JWT_SECRET=uji deno test --allow-env server/api/_pinVault.test.ts
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("JWT_SECRET", "secret-untuk-uji");
const { encryptPin, decryptPin } = await import("./_pinVault.ts");

Deno.test("PIN terenkripsi bisa didekripsi kembali", async () => {
  const stored = await encryptPin("123456");
  assertEquals(typeof stored, "string");
  if (!stored) return;
  // Bukan plaintext.
  assertEquals(stored.includes("123456"), false);
  assertEquals(await decryptPin(stored), "123456");
});

Deno.test("ciphertext rusak / kosong menghasilkan null, bukan error", async () => {
  assertEquals(await decryptPin(null), null);
  assertEquals(await decryptPin(""), null);
  assertEquals(await decryptPin("bukan-format"), null);
  assertEquals(await decryptPin("v1.aaa.bbb"), null);
});
