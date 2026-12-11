/**
 * Uji aturan paket master offline (plat mana yang boleh masuk HP petugas).
 *
 * Kontrak baru:
 *  1. Plat default SELALU ikut, walau unit belum diset. Plat ini dipakai form
 *     mobile sebagai pilihan dasar, bukan dummy.
 *  2. Bila unit per dermaga/region kosong atau dihapus semua, hanya plat
 *     default yang dikirim. Plat berunit tidak boleh ikut.
 *  3. Selain plat default, hanya plat yang unitnya ada di daftar akses.
 *  4. `allowedUnits === null` = tanpa filter (admin / gagal baca mapping).
 *
 * Jalankan:
 *   JWT_SECRET=uji deno test --allow-env server/api/handlers/master.test.ts
 */

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.env.set("JWT_SECRET", "secret-untuk-uji");
const { DEFAULT_PLATE_KEYS, normalizePlateKey, plateAllowedForOfficer } = await import(
  "./master.ts"
);

Deno.test("plat default selalu ikut walau daftar unit kosong", () => {
  const none = new Set<string>();
  for (const plate of ["KB 9997 INT", "KB 9998 LKL", "KB 9999 EXT"]) {
    assert(DEFAULT_PLATE_KEYS.has(normalizePlateKey(plate)), `${plate} harus default`);
    assertEquals(
      plateAllowedForOfficer({ plate, unit: "" }, none),
      true,
      `${plate} harus ikut`,
    );
  }
});

Deno.test("baris ber-sid DEFAULT dianggap plat default", () => {
  assertEquals(
    plateAllowedForOfficer({ plate: "B 1 X", unit: "", sid: "DEFAULT" }, new Set()),
    true,
  );
});

Deno.test("unit kosong / tidak diset: plat berunit tidak ikut", () => {
  const none = new Set<string>();
  assertEquals(plateAllowedForOfficer({ plate: "B 1234 XY", unit: "SJRE" }, none), false);
  assertEquals(plateAllowedForOfficer({ plate: "B 1234 XY", unit: "" }, none), false);
});

Deno.test("plat berunit hanya ikut bila unitnya ada di akses", () => {
  const allowed = new Set(["SJRE"]);
  assertEquals(plateAllowedForOfficer({ plate: "B 1111 AA", unit: "SJRE" }, allowed), true);
  assertEquals(plateAllowedForOfficer({ plate: "B 2222 BB", unit: "BBSE" }, allowed), false);
  // Default tetap ikut walau tidak ada unit yang cocok.
  assertEquals(plateAllowedForOfficer({ plate: "KB 9997 INT", unit: "" }, allowed), true);
});

Deno.test("tanpa filter (null) semua plat berisi boleh ikut", () => {
  assertEquals(plateAllowedForOfficer({ plate: "B 3333 CC", unit: "BBSE" }, null), true);
  assertEquals(plateAllowedForOfficer({ plate: "B 4444 DD", unit: "" }, null), true);
  // Plat tanpa nomor tetap dibuang.
  assertEquals(plateAllowedForOfficer({ plate: "", unit: "BBSE" }, null), false);
});
