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
const { DEFAULT_PLATE_KEYS, normalizePlateKey, plateAllowedForOfficer, getOfflineMasterPack } = await import(
  "./master.ts"
);
const { signToken } = await import("../_shared.ts");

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

// ── Paket offline: kegagalan baca mapping unit harus fail-closed ──────────────

const REGION_ID = "11111111-1111-4111-8111-111111111111";
const OFFICER_ID = "22222222-2222-4222-8222-222222222222";

let failUnitReads = false;

const fake = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => {
  const table = new URL(req.url).pathname.slice(1);
  if (table === "region_plate_units" && failUnitReads) {
    return Response.json({ message: "database tidak dapat dihubungi", code: "08006" }, { status: 500 });
  }
  if (table === "officers") {
    return Response.json([{ id: OFFICER_ID, is_active: 1, region_id: REGION_ID }]);
  }
  if (table === "regions") {
    return Response.json([{ id: REGION_ID, name: "Badau", code: "KMP1" }]);
  }
  if (table === "vehicle_plates") {
    return Response.json([
      { plate: "KB 9997 INT", status: "internal", unit: "", sid: null, origin_region_id: null },
      { plate: "B 1234 XY", status: "lokal", unit: "SJRE", sid: null, origin_region_id: REGION_ID },
      { plate: "B 2222 ZZ", status: "eksternal", unit: "", sid: "DEFAULT", origin_region_id: null },
    ]);
  }
  if (table === "region_tariffs" || table === "vehicle_types" ||
      table === "officer_regions" || table === "officer_dermagas" ||
      table === "dermaga_plate_units") {
    return Response.json([]);
  }
  return Response.json({ message: `unexpected ${table}`, code: "42P01" }, { status: 400 });
});

Deno.test("paket offline fail-closed (hanya plat default) saat baca mapping unit gagal", async () => {
  Deno.env.set("POSTGREST_URL", `http://127.0.0.1:${(fake.addr as Deno.NetAddr).port}`);
  const token = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });
  failUnitReads = true;
  try {
    const res = await getOfflineMasterPack(
      new Request("http://x/master/offline", { headers: { Authorization: `Bearer ${token}` } }),
    );
    assertEquals(res.status, 200);
    const body = await res.json();
    const plates: string[] = body.plates.map((p: any) => p.plate);
    // Plat default tetap ada supaya form mobile punya pilihan dasar.
    assert(plates.includes("KB 9997 INT"), `plat default harus ikut: ${JSON.stringify(plates)}`);
    // Plat berunit TIDAK boleh ikut saat mapping gagal (dulu fail-open).
    assertEquals(plates.includes("B 1234 XY"), false);
    // isDefault diambil dari sid baris ('DEFAULT'), bukan hanya daftar hardcode.
    const sidDefault = body.plates.find((p: any) => p.plate === "B 2222 ZZ");
    assertEquals(sidDefault?.isDefault, true);
  } finally {
    failUnitReads = false;
  }
});

Deno.test("cleanup", () => fake.shutdown());
