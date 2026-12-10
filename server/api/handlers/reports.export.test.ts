/**
 * Uji ekspor spreadsheet laporan trip:
 *   1. GET /reports/trips/export membalas .xlsx (ZIP magic + 2 sheet);
 *   2. tiap sheet diawali blok header: judul -> dicetak -> rentang ->
 *      filter -> ringkasan -> tabel data, dengan nilai filter terapan;
 *   3. tanpa filter, baris filter berisi "Semua";
 *   4. dermagaId tidak valid tetap 400 (filter tidak diubah).
 *
 * Jalankan:
 *   deno test --allow-net --allow-env server/api/handlers/reports.export.test.ts
 */

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const DERMAGA_ID = "11111111-1111-4111-8111-111111111111";
const ROUTE_ID = "22222222-2222-4222-8222-222222222222";
const TRIP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const TRIP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

function startFakePostgrest() {
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => {
    const url = new URL(req.url);
    const table = url.pathname.replace(/^\//, "");

    if (table === "trips") {
      const rows = [
        {
          id: TRIP_A,
          no_trip: "T-1",
          status_muatan: "muatan",
          created_at: "2026-01-05T02:00:00Z",
          started_at: "2026-01-05T01:00:00Z",
          completed_at: "2026-01-05T01:40:00Z",
          officer_name: "Petugas A",
          region_name: "Badau",
          route_from: "SJRE",
          route_to: "SBDZ",
        },
        {
          id: TRIP_B,
          no_trip: "T-2",
          status_muatan: "kosong",
          created_at: "2026-01-06T03:00:00Z",
          officer_name: "Petugas B",
          region_code: "BAD",
          route_from: "SJRE",
          route_to: "SBDZ",
        },
      ];
      return Response.json(rows);
    }

    if (table === "trip_vehicles") {
      return Response.json([
        {
          trip_id: TRIP_A,
          vehicles: {
            id: "v1",
            no_polisi: "KB1234AB",
            vehicle_type: "Truk",
            golongan: "Internal",
            kategori: "Internal",
            has_load: 1,
            tariff_amount: 50000,
            foto_path: null,
            latitude: -0.5,
            longitude: 110.1,
          },
        },
        {
          trip_id: TRIP_B,
          vehicles: {
            id: "v2",
            no_polisi: "KB5678CD",
            vehicle_type: "Truk",
            golongan: "Eksternal",
            kategori: "Eksternal",
            has_load: 0,
            tariff_amount: 75000,
            foto_path: null,
            latitude: null,
            longitude: null,
          },
        },
      ]);
    }

    if (table === "dermagas") {
      return Response.json([{ id: DERMAGA_ID, name: "Dermaga Badau", code: "BAD" }]);
    }

    if (table === "routes") {
      return Response.json([{ id: ROUTE_ID, name: "Sungai Badau", route_from: "SJRE", route_to: "SBDZ" }]);
    }

    return Response.json([]);
  });
  return { url: `http://127.0.0.1:${server.addr.port}`, close: () => server.shutdown() };
}

// JWT_SECRET dibaca saat modul diimpor, jadi harus di-set lebih dulu.
Deno.env.set("JWT_SECRET", "secret-uji-ekspor-laporan");
const { signToken } = await import("../_shared.ts");
const token = await signToken({ role: "admin", username: "admin" }, 60);
const { tripsExport, buildTripExportMeta } = await import("./reports.ts");

function authedRequest(path: string): Request {
  return new Request(`http://127.0.0.1:3000${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Urutan kemunculan potongan teks di dalam byte file. */
function assertOrder(haystack: string, parts: string[]) {
  let from = -1;
  for (const p of parts) {
    const at = haystack.indexOf(p, from + 1);
    assert(at > from, `tidak menemukan "${p}" setelah posisi ${from}`);
    from = at;
  }
}

Deno.test("ekspor xlsx memuat 2 sheet + blok header lengkap sesuai filter", async () => {
  const fake = startFakePostgrest();
  try {
    Deno.env.set("POSTGREST_URL", fake.url);
    const req = authedRequest(
      `/api/reports/trips/export?startDate=2026-01-01&endDate=2026-01-10&dermagaId=${DERMAGA_ID}&routeId=${ROUTE_ID}&vehicleType=Truk&golongan=Internal&muatan=ada`,
    );
    const res = await tripsExport(req, new URL(req.url));

    assertEquals(res.status, 200);
    assertEquals(
      res.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    assert((res.headers.get("content-disposition") ?? "").includes('filename="laporan-trip-'), "content-disposition");

    const bytes = new Uint8Array(await res.arrayBuffer());
    assertEquals(bytes[0], 0x50);
    assertEquals(bytes[1], 0x4b);
    const text = new TextDecoder().decode(bytes);

    // Kedua sheet terdaftar di workbook.
    assert(text.includes("Laporan Trip dan Kendaraan"), "sheet laporan");
    assert(text.includes("Rekap Trip"), "sheet rekap");

    // Blok header urut: judul -> dicetak -> rentang -> filter -> ringkasan.
    assertOrder(text, [
      "Laporan data trip tanggal 1 Januari 2026 s/d 10 Januari 2026. Diekspor pada tanggal",
      "Dicetak",
      "Rentang Tanggal",
      "Filter Dermaga",
      "Dermaga Badau",
      "Filter Rute",
      "Sungai Badau",
      "Filter Jenis Kendaraan",
      "Truk",
      "Filter Golongan",
      "Internal",
      "Filter Status Muatan",
      "Ada Muatan",
      "Sinkron Terakhir",
      "Jumlah Trip",
      "Jumlah Unit",
      "No Trip",
      "TOTAL",
      "Total All Golongan",
    ]);
  } finally {
    fake.close();
  }
});

Deno.test("ekspor tanpa filter memakai label Semua dan judul Semua tanggal", async () => {
  const fake = startFakePostgrest();
  try {
    Deno.env.set("POSTGREST_URL", fake.url);
    const req = authedRequest("/api/reports/trips/export");
    const res = await tripsExport(req, new URL(req.url));

    assertEquals(res.status, 200);
    const text = new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()));
    assert(text.includes("Laporan data trip tanggal Semua tanggal."), "judul semua tanggal");
    assertOrder(text, ["Filter Dermaga", "Semua", "Filter Rute", "Semua"]);
  } finally {
    fake.close();
  }
});

Deno.test("ekspor meneruskan 400 untuk dermagaId tidak valid", async () => {
  const fake = startFakePostgrest();
  try {
    Deno.env.set("POSTGREST_URL", fake.url);
    const req = authedRequest("/api/reports/trips/export?dermagaId=bukan-uuid");
    const res = await tripsExport(req, new URL(req.url));
    assertEquals(res.status, 400);
  } finally {
    fake.close();
  }
});

Deno.test("buildTripExportMeta urut judul, dicetak, rentang, filter, ringkasan", () => {
  const rows = buildTripExportMeta({
    rangeTitle: "1 Januari 2026 s/d 10 Januari 2026",
    exportDate: "10 Januari 2026",
    printedAt: "10 Januari 2026, 09:00:00 WIB",
    dermaga: "Semua",
    route: "Semua",
    vehicleType: "Semua",
    golongan: "Semua",
    muatan: "Semua",
    lastSync: "-",
    totalTrip: 3,
    totalUnit: 5,
  });
  const first = rows.map((r) => String(r[0] ?? ""));
  assertEquals(first, [
    "Laporan data trip tanggal 1 Januari 2026 s/d 10 Januari 2026. Diekspor pada tanggal 10 Januari 2026",
    "Dicetak",
    "Rentang Tanggal",
    "Filter Dermaga",
    "Filter Rute",
    "Filter Jenis Kendaraan",
    "Filter Golongan",
    "Filter Status Muatan",
    "Sinkron Terakhir",
    "Jumlah Trip",
    "Jumlah Unit",
    "",
  ]);
});
