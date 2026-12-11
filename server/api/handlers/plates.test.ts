/**
 * Uji handler plat (server/api/handlers/plates.ts).
 *
 * Kontrak: mobile mengirim plat baru dengan `status: 'tambahan'` (literal),
 * admin memindahkannya ke golongan utama lewat PUT /plates/:id/status.
 *
 * Yang dijaga:
 *  1. POST /plates menerima & menyimpan 'tambahan' (tidak ditolak validasi lama),
 *  2. PUT /plates/:id menerima 'tambahan' maupun golongan utama,
 *  3. PUT /plates/:id/status hanya menerima internal/lokal/eksternal,
 *  4. officer boleh POST hanya dengan status 'tambahan',
 *  5. GET /plates mengembalikan baris 'tambahan' apa adanya,
 *  6. POST /plates/check memperlakukan 'tambahan' seperti plat tak
 *     terdaftar untuk tarif (lokal/eksternal menurut region).
 *
 * Jalankan:
 *   deno test --allow-env --allow-net --allow-read --allow-write server/api/handlers/plates.test.ts
 */

import {
  assertEquals,
  assert,
  assertStringIncludes,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { PLATE_STATUSES } from "./plates.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface FakeTable {
  columns: Set<string>;
  rows: Record<string, unknown>[];
}

const TABLES: Record<string, FakeTable> = {
  vehicle_plates: {
    columns: new Set(["id", "plate", "owner", "origin_region_id", "status", "is_active", "created_at", "pending_status", "application"]),
    rows: [],
  },
  plate_scans: {
    columns: new Set(["id", "plate", "status", "origin_region_id", "checkpoint_region_id", "tariff_amount", "officer_id", "created_at"]),
    rows: [],
  },
  regions: {
    columns: new Set(["id", "name", "code", "password", "created_at"]),
    rows: [],
  },
  region_tariffs: {
    columns: new Set(["id", "region_id", "tariff_type", "nominal_tariff", "is_active"]),
    rows: [],
  },
  officers: {
    columns: new Set(["id", "name", "username", "pin", "region_id", "is_active", "created_at"]),
    rows: [],
  },
};

function pgrstError(code: string, message: string, status = 400): Response {
  return new Response(JSON.stringify({ code, message, details: null, hint: null }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function applyFilters(
  rows: Record<string, unknown>[],
  params: URLSearchParams,
): Record<string, unknown>[] {
  let out = rows;
  for (const [key, raw] of params.entries()) {
    if (key === "or" || key === "select" || key === "order" || key === "limit" || key === "offset") continue;
    if (raw.startsWith("eq.")) {
      const wanted = raw.slice("eq.".length);
      out = out.filter((r) => String(r[key] ?? "") === wanted);
      continue;
    }
    if (raw.startsWith("neq.")) {
      const wanted = raw.slice("neq.".length);
      out = out.filter((r) => String(r[key] ?? "") !== wanted);
      continue;
    }
    if (raw.startsWith("ilike.")) {
      const pattern = raw.slice("ilike.".length);
      const re = new RegExp(
        `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`,
        "i",
      );
      out = out.filter((r) => re.test(String(r[key] ?? "")));
    }
  }
  const order = params.get("order");
  if (order) {
    out = [...out].sort((a, b) => {
      for (const clause of order.split(",")) {
        const [col, dir] = clause.trim().split(".");
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        if (av === bv) continue;
        return dir === "desc" ? (av < bv ? 1 : -1) : (av < bv ? -1 : 1);
      }
      return 0;
    });
  }
  const limit = params.get("limit");
  const offset = params.get("offset");
  if (offset) out = out.slice(Number(offset));
  if (limit) out = out.slice(0, Number(limit));
  return out;
}

function startFakePostgrest() {
  let failRegionTariffs = false;
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, async (req) => {
    const url = new URL(req.url);
    const table = decodeURIComponent(url.pathname.slice(1));
    const t = TABLES[table];
    if (!t) return pgrstError("42P01", `relation "${table}" does not exist`, 404);

    const prefer = req.headers.get("Prefer") ?? "";
    const wantsRepresentation = prefer.includes("return=representation");
    const wantsObject = (req.headers.get("Accept") ?? "").includes("pgrst.object");

    if (req.method === "GET") {
      // Simulasi kegagalan DB (bukan "tidak ada baris") untuk uji checkPlate.
      if (table === "region_tariffs" && failRegionTariffs) {
        return pgrstError("08006", "database tidak dapat dihubungi", 500);
      }
      const rows = applyFilters(t.rows, url.searchParams);
      if (wantsObject) {
        if (rows.length !== 1) return new Response(JSON.stringify({ message: "No rows" }), { status: 406 });
        return Response.json(rows[0]);
      }
      return Response.json(rows);
    }

    if (req.method === "POST") {
      const body = await req.json();
      const incoming = Array.isArray(body) ? body : [body];
      const created: Record<string, unknown>[] = [];
      for (const row of incoming) {
        const r = { ...(row as Record<string, unknown>) };
        if (!r.id) r.id = crypto.randomUUID();
        // Kolom DB punya DEFAULT: terapkan di fake supaya filter eq() cocok.
        if (table === "vehicle_plates") {
          if (r.is_active === undefined || r.is_active === null) r.is_active = 1;
          if (r.status === undefined || r.status === null) r.status = "internal";
        }
        created.push(r);
      }
      t.rows.push(...created);
      if (wantsRepresentation) {
        return Response.json(wantsObject ? created[0] : created, { status: 201 });
      }
      return new Response(null, { status: 201 });
    }

    if (req.method === "PATCH") {
      const body = await req.json();
      const targets = applyFilters(t.rows, url.searchParams);
      for (const row of targets) Object.assign(row, body);
      if (wantsRepresentation) return Response.json(wantsObject ? targets[0] : targets);
      return new Response(null, { status: 204 });
    }

    if (req.method === "DELETE") {
      const targets = applyFilters(t.rows, url.searchParams);
      for (const row of targets) {
        const idx = t.rows.indexOf(row);
        if (idx >= 0) t.rows.splice(idx, 1);
      }
      return new Response(null, { status: 204 });
    }

    return new Response("method not allowed", { status: 405 });
  });

  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    setFailRegionTariffs: (value: boolean) => {
      failRegionTariffs = value;
    },
    close: () => server.shutdown(),
  };
}

const fake = startFakePostgrest();

async function loadHandler() {
  Deno.env.set("JWT_SECRET", "secret-untuk-uji");
  Deno.env.set("POSTGREST_URL", fake.url);
  const module = await import("./plates.ts");
  return module as typeof import("./plates.ts");
}

const OFFICER_ID = "11111111-1111-4111-8111-111111111111";
const REGION_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_REGION = "33333333-3333-4333-8333-333333333333";

function resetTables() {
  for (const t of Object.values(TABLES)) t.rows.length = 0;
  TABLES.officers.rows.push({ id: OFFICER_ID, is_active: 1, region_id: REGION_ID });
  TABLES.regions.rows.push({ id: REGION_ID, name: "Badau", code: "BADAU" });
  TABLES.regions.rows.push({ id: OTHER_REGION, name: "Sindang", code: "SBDZ" });
}

function jsonRequest(path: string, method: string, body: unknown, token: string): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

Deno.test("PLATE_STATUSES memuat 'tambahan' end-to-end", () => {
  assert((PLATE_STATUSES as readonly string[]).includes("tambahan"));
  assert((PLATE_STATUSES as readonly string[]).includes("internal"));
});

Deno.test("POST /plates admin menyimpan status 'tambahan'", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const res = await createPlate(jsonRequest("/plates", "POST", { plate: "B 1010 ABC", status: "tambahan" }, token));
  const body = await res.json();
  assertEquals(res.status, 201, `harus 201, dapat ${res.status}: ${JSON.stringify(body)}`);
  assertEquals(body.status, "tambahan");
  assertEquals(TABLES.vehicle_plates.rows[0].status, "tambahan");
});

Deno.test("POST /plates officer hanya boleh status 'tambahan'", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });

  const ok = await createPlate(jsonRequest("/plates", "POST", { plate: "B 2020 XY", status: "tambahan" }, token));
  assertEquals(ok.status, 201, `officer+tambahan harus 201: ${await ok.clone().text()}`);

  const denied = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 3030 XY", status: "internal" }, token),
  );
  assertEquals(denied.status, 403);
});

Deno.test("PUT /plates/:id memindahkan 'tambahan' ke golongan utama", async () => {
  resetTables();
  const { createPlate, updatePlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const created = await createPlate(jsonRequest("/plates", "POST", { plate: "B 4040 ZZ", status: "tambahan" }, token));
  const { id } = await created.json();

  const moved = await updatePlate(jsonRequest(`/plates/${id}`, "PUT", { status: "lokal" }, token), id);
  assertEquals(moved.status, 200);
  assertEquals(TABLES.vehicle_plates.rows.find((r) => String(r.id) === String(id))?.status, "lokal");
});

Deno.test("PUT /plates/:id boleh menyimpan nomor yang sama pada baris duplikat", async () => {
  resetTables();
  const { createPlate, updatePlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const created = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 7070 DD", status: "internal" }, token),
  );
  const { id } = await created.json();

  // Baris kedua dengan nomor yang sama, seperti hasil impor per aset.
  TABLES.vehicle_plates.rows.push({
    id: "dup-row-1",
    plate: "B 7070 DD",
    status: "internal",
    is_active: 1,
  });

  const res = await updatePlate(
    jsonRequest(`/plates/${id}`, "PUT", { plate: "B 7070 DD", status: "lokal", owner: "Dinas" }, token),
    id,
  );
  assertEquals(res.status, 200, `nomor tidak berubah harus boleh: ${await res.clone().text()}`);
  assertEquals(TABLES.vehicle_plates.rows.find((r) => String(r.id) === String(id))?.status, "lokal");
});

Deno.test("POST /plates menyatukan label tanpa nomor menjadi gada nomerny", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const first = await createPlate(jsonRequest("/plates", "POST", { plate: "-", sid: "A001", status: "internal" }, token));
  const second = await createPlate(jsonRequest("/plates", "POST", { plate: "", sid: "A002", status: "internal" }, token));
  const third = await createPlate(jsonRequest("/plates", "POST", { plate: "gada nomernya", sid: "A003", status: "internal" }, token));
  assertEquals(first.status, 201, `'-' harus 201: ${await first.clone().text()}`);
  assertEquals(second.status, 201, `kosong harus 201: ${await second.clone().text()}`);
  assertEquals(third.status, 201, `label lama harus 201: ${await third.clone().text()}`);
  assertEquals(TABLES.vehicle_plates.rows.filter((r) => r.plate === "gada nomerny").length, 3);
});

Deno.test("PUT /plates/:id bisa mengubah nomor menjadi gada nomerny walau sudah ada barisnya", async () => {
  resetTables();
  const { createPlate, updatePlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  await createPlate(jsonRequest("/plates", "POST", { plate: "-", sid: "A001", status: "internal" }, token));
  const second = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 8080 FF", sid: "A002" }, token),
  );
  const { id } = await second.json();

  const res = await updatePlate(jsonRequest(`/plates/${id}`, "PUT", { plate: "-" }, token), id);
  assertEquals(res.status, 200, `ubah ke label tanpa nomor harus 200: ${await res.clone().text()}`);
  assertEquals(TABLES.vehicle_plates.rows.find((r) => String(r.id) === String(id))?.plate, "gada nomerny");
});

Deno.test("POST /plates menyimpan golongan sementara plat tambahan", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const res = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 1111 LK", status: "tambahan", pendingStatus: "lokal" }, token),
  );
  assertEquals(res.status, 201, `harus 201: ${await res.clone().text()}`);
  assertEquals(TABLES.vehicle_plates.rows[0].pending_status, "lokal");

  // Internal bukan golongan sementara: petugas tidak boleh "menyiapkan"
  // plat untuk lolos dari tarif lewat jalur tambahan.
  const bad = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 2222 IN", status: "tambahan", pendingStatus: "internal" }, token),
  );
  assertEquals(bad.status, 400);
});

Deno.test("PUT /plates/:id/status mengosongkan golongan sementara", async () => {
  resetTables();
  const { createPlate, updatePlateStatus } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const created = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 3333 EX", status: "tambahan", pendingStatus: "eksternal" }, token),
  );
  const { id } = await created.json();
  assertEquals(TABLES.vehicle_plates.rows[0].pending_status, "eksternal");

  const moved = await updatePlateStatus(jsonRequest(`/plates/${id}/status`, "PUT", { status: "eksternal" }, token), id);
  assertEquals(moved.status, 200);
  const row = TABLES.vehicle_plates.rows.find((r) => String(r.id) === String(id));
  assertEquals(row?.status, "eksternal");
  assertEquals(row?.pending_status, null);
});

Deno.test("PUT /plates/:id/status menolak tujuan selain golongan utama", async () => {
  resetTables();
  const { createPlate, updatePlateStatus } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const created = await createPlate(jsonRequest("/plates", "POST", { plate: "B 5050 QQ", status: "tambahan" }, token));
  const { id } = await created.json();

  const bad = await updatePlateStatus(jsonRequest(`/plates/${id}/status`, "PUT", { status: "tambahan" }, token), id);
  assertEquals(bad.status, 400);

  const good = await updatePlateStatus(jsonRequest(`/plates/${id}/status`, "PUT", { status: "eksternal" }, token), id);
  const goodBody = await good.json();
  assertEquals(good.status, 200, `pindah harus 200: ${JSON.stringify(goodBody)}`);
  assertEquals(TABLES.vehicle_plates.rows.find((r) => String(r.id) === String(id))?.status, "eksternal");
  void UUID_RE;
});

Deno.test("GET /plates mengembalikan baris 'tambahan'", async () => {
  resetTables();
  const { createPlate, getPlates } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });
  await createPlate(jsonRequest("/plates", "POST", { plate: "B 6060 WW", status: "tambahan" }, token));

  const res = await getPlates(
    new Request("http://x/plates", { headers: { Authorization: `Bearer ${token}` } }),
    new URL("http://x/plates"),
  );
  assertEquals(res.status, 200);
  const rows = await res.json();
  assert(rows.some((r: { status: string }) => r.status === "tambahan"), "daftar harus memuat status tambahan");
});

Deno.test("POST /plates/check 'tambahan' ditagih seperti plat baru (lokal/eksternal)", async () => {
  resetTables();
  const { createPlate, checkPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const admin = await signToken({ role: "admin", username: "admin" });
  await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 7070 EE", status: "tambahan", originRegionId: OTHER_REGION }, admin),
  );

  const officer = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });
  const res = await checkPlate(
    jsonRequest("/plates/check", "POST", { plate: "B7070EE" }, officer),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.found, true);
  // Region asal (SBDZ) != region cek (BADAU) -> eksternal, bukan 'tambahan'.
  assertEquals(body.status, "eksternal", `tambahan harus diturunkan jadi eksternal: ${JSON.stringify(body)}`);
  assertStringIncludes(JSON.stringify(body), "eksternal");
  // Status mentah tetap 'tambahan' -> form mobile TIDAK mengunci kategori,
  // petugas masih bisa menggolongkannya.
  assertEquals(body.registeredStatus, "tambahan");
});

Deno.test("POST /plates admin tanpa status ditolak 400, bukan disimpan internal", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const res = await createPlate(jsonRequest("/plates", "POST", { plate: "B 9090 AA" }, token));
  assertEquals(res.status, 400, `harus 400: ${await res.clone().text()}`);
  assertEquals(TABLES.vehicle_plates.rows.length, 0);
});

Deno.test("POST /plates admin status tidak dikenal ditolak 400", async () => {
  resetTables();
  const { createPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const token = await signToken({ role: "admin", username: "admin" });

  const res = await createPlate(
    jsonRequest("/plates", "POST", { plate: "B 9091 AA", status: "gratis" }, token),
  );
  assertEquals(res.status, 400);
  assertEquals(TABLES.vehicle_plates.rows.length, 0);
});

Deno.test("checkPlate plat terdaftar mengabaikan origin dari klien bila baris punya origin", async () => {
  resetTables();
  const { createPlate, checkPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const admin = await signToken({ role: "admin", username: "admin" });
  await createPlate(
    jsonRequest(
      "/plates",
      "POST",
      { plate: "B 9092 AA", status: "lokal", originRegionId: OTHER_REGION },
      admin,
    ),
  );

  const officer = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });
  // Klien mengaku plat ini berasal dari region checkpoint (ingin tarif lokal),
  // padahal baris master menyatakan OTHER_REGION -> harus tetap eksternal.
  const res = await checkPlate(
    jsonRequest("/plates/check", "POST", { plate: "B9092AA", originRegionId: REGION_ID }, officer),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.originRegionId, OTHER_REGION);
  assertEquals(body.status, "eksternal");
});

Deno.test("checkPlate gagal baca tarif -> 500 dan tidak menyimpan scan bernominal 0", async () => {
  resetTables();
  const { checkPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const officer = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });

  fake.setFailRegionTariffs(true);
  try {
    const res = await checkPlate(
      jsonRequest("/plates/check", "POST", { plate: "B 9093 AA" }, officer),
    );
    assertEquals(res.status, 500, `harus 500: ${await res.clone().text()}`);
    assertEquals(TABLES.plate_scans.rows.length, 0);
  } finally {
    fake.setFailRegionTariffs(false);
  }
});

Deno.test("POST /plates/check mengembalikan application untuk autofill jenis kendaraan", async () => {
  resetTables();
  const { createPlate, checkPlate } = await loadHandler();
  const { signToken } = await import("../_shared.ts");
  const admin = await signToken({ role: "admin", username: "admin" });
  await createPlate(
    jsonRequest(
      "/plates",
      "POST",
      { plate: "B 8080 FF", ation: "LIGHT VEHICLE INVENTARIS STAFF" },
      admin,
    ),
  );

  const officer = await signToken({ officerId: OFFICER_ID, regionId: REGION_ID, role: "officer" });
  const res = await checkPlate(
    jsonRequest("/plates/check", "POST", { plate: "B8080FF" }, officer),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.found, true);
  // Kolom Application ikut ke HP supaya form bisa mengisi jenis kendaraan
  // otomatis untuk plat internal yang dikenali.
  assertEquals(body.application, "LIGHT VEHICLE INVENTARIS STAFF");
  // Status mentah ikut dikirim: form hanya mengunci kategori untuk status
  // internal/lokal/eksternal, bukan status turunan tarif.
  assertEquals(body.registeredStatus, "internal");
});
