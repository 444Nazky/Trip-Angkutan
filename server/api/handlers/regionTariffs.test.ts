/**
 * Uji PUT /region-tariffs/:id (handler tarif per region).
 *
 * Akar masalah yang dikunci di sini: `updateRegionTariff` dulu membaca body
 * request sekali untuk menentukan bentuk payload, lalu helper di bawahnya
 * memanggil `req.json()` LAGI. Body Request hanya bisa dibaca sekali, jadi
 * percobaan kedua selalu gagal -> payload dianggap kosong -> 400
 * "vehicleType wajib diisi". Akibatnya hanya BADAU (yang lewat /tariffs)
 * yang bisa diedit; region lain tidak pernah tersimpan.
 *
 * Jalankan:
 *   deno test --allow-env --allow-net server/api/handlers/regionTariffs.test.ts
 */

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";

const REGION_ID = "3f9b1c2e-5a7d-4b8c-9e1f-2a3b4c5d6e7f";

const saved: Record<string, unknown>[] = [];

// Data baca untuk GET /region-tariffs. Region hanya punya tarif flat "lokal";
// "eksternal" belum diisi -> harus dikirim null, bukan 0.
const flatRows = [
  { region_id: REGION_ID, tariff_type: "lokal", nominal_tariff: 45000, is_active: 1 },
];
const vehicleRows = [
  {
    region_id: REGION_ID,
    vehicle_type: "motor",
    lokal_tariff: 15000,
    muatan_tariff: 45000,
    kosong_tariff: 40000,
    is_active: 1,
  },
];
// Simulasi kegagalan query per tabel (bukan "tidak ada data").
let failTable: "region_tariffs" | "region_tariff_rows" | null = null;

const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, async (req) => {
  const url = new URL(req.url);
  const table = url.pathname.slice(1);
  if (table === "regions" && req.method === "GET") {
    return Response.json([{ id: REGION_ID, name: "Badau", code: "KMP1" }]);
  }
  if (table === "region_tariffs" && req.method === "GET") {
    if (failTable === "region_tariffs") {
      return Response.json({ message: "db down", code: "08006" }, { status: 500 });
    }
    return Response.json(flatRows);
  }
  if (table === "region_tariff_rows" && req.method === "GET") {
    if (failTable === "region_tariff_rows") {
      return Response.json({ message: "db down", code: "08006" }, { status: 500 });
    }
    return Response.json(vehicleRows);
  }
  if (table === "region_tariff_rows" && req.method === "POST") {
    saved.push(await req.json());
    return Response.json(saved[saved.length - 1], { status: 201 });
  }
  return Response.json({ message: `unexpected ${req.method} ${table}`, code: "XX000" }, { status: 400 });
});

Deno.env.set("POSTGREST_URL", `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`);
Deno.env.set("JWT_SECRET", "secret-untuk-uji-tarif");

const { signToken } = await import("../_shared.ts");
const { updateRegionTariff, getRegionTariffs } = await import("./regionTariffs.ts");
const token = await signToken({ officerId: REGION_ID, role: "admin", username: "admin" });

function adminGet(): Request {
  return new Request("http://127.0.0.1:3000/api/region-tariffs", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

function put(payload: unknown): Request {
  return new Request(`http://127.0.0.1:3000/api/region-tariffs/${REGION_ID}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

Deno.test("PUT baris tarif region non-BADAU tersimpan (body dibaca sekali)", async () => {
  const res = await updateRegionTariff(
    put({ vehicleType: "motor", muatanTariff: 45000, kosongTariff: 40000 }),
    REGION_ID,
  );
  const body = await res.json();
  assertEquals(res.status, 200, JSON.stringify(body));
  assertEquals(saved.length, 1);
  assertEquals(saved[0].region_id, REGION_ID);
  assertEquals(saved[0].vehicle_type, "motor");
  assertEquals(saved[0].muatan_tariff, 45000);
  assertEquals(saved[0].kosong_tariff, 40000);
});

Deno.test("payload tanpa vehicleType tetap ditolak 400 (bukan 500)", async () => {
  const res = await updateRegionTariff(put({ foo: 1 }), REGION_ID);
  assertStringIncludes(String((await res.json()).error ?? ""), "tariffType");
});

Deno.test("GET tarif region: baris flat yang belum diisi dikirim null, bukan 0", async () => {
  failTable = null;
  const res = await getRegionTariffs(adminGet());
  assertEquals(res.status, 200);
  const rows = await res.json();
  const region = rows.find((r: any) => r.id === REGION_ID);
  assertEquals(region.lokal_tariff, 45000);
  assertEquals(region.eksternal_tariff, null);
  assertEquals(region.eksternal_active, null);
  assertEquals(region.rows[0].lokalTariff, 15000);
});

Deno.test("GET tarif region 500 saat query tarif flat gagal (bukan semua 0)", async () => {
  failTable = "region_tariffs";
  try {
    const res = await getRegionTariffs(adminGet());
    assertEquals(res.status, 500);
  } finally {
    failTable = null;
  }
});

Deno.test("GET tarif region 500 saat query baris tarif gagal (bukan semua 0)", async () => {
  failTable = "region_tariff_rows";
  try {
    const res = await getRegionTariffs(adminGet());
    assertEquals(res.status, 500);
  } finally {
    failTable = null;
  }
});

Deno.test("cleanup", () => server.shutdown());
