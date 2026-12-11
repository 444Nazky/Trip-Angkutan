// Plates handlers (port of backend/src/routes/plates.js).
import { db, json, auth, requireAdmin, dbDetail } from "../_shared.ts";
import { hasColumn } from "./tariffRules.ts";

function normalizePlate(raw: unknown): string {
  return String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Status plat yang sah end-to-end (mobile mengirim 'tambahan' untuk plat baru). */
export const PLATE_STATUSES = ["internal", "lokal", "eksternal", "tambahan"] as const;
export type PlateStatusRow = (typeof PLATE_STATUSES)[number];

/** Golongan utama di kartu dashboard (tanpa 'tambahan'). */
export const MAIN_PLATE_STATUSES = ["internal", "lokal", "eksternal"] as const;

/**
 * Golongan sementara plat 'tambahan' hasil input mobile.
 *
 * Hanya Lokal dan Eksternal. Internal tidak termasuk: plat internal wajib
 * didaftarkan admin karena status itu membebaskan kendaraan dari tarif.
 */
export const PLATE_PENDING_STATUSES = ["lokal", "eksternal"] as const;
export type PlatePendingStatus = (typeof PLATE_PENDING_STATUSES)[number];

function isPlatePendingStatus(raw: unknown): raw is PlatePendingStatus {
  return raw === "lokal" || raw === "eksternal";
}

function isPlateStatus(raw: unknown): raw is PlateStatusRow {
  return raw === "internal" || raw === "lokal" || raw === "eksternal" || raw === "tambahan";
}

/** 1-2 huruf + 1-4 angka + 1-3 huruf, sama dengan plateFormatter mobile. */
const PLATE_SHAPE = /^([A-Z]{1,2})([0-9]{1,4})([A-Z]{1,3})$/;

/** Label resmi untuk kendaraan tanpa nomor polisi. */
export const PLATE_PLACEHOLDER = "gada nomerny";

/** True untuk input kosong atau label lama yang sudah tidak dipakai. */
export function isPlaceholderPlate(raw: unknown): boolean {
  const text = String(raw ?? "").trim().toLowerCase();
  return text === "" || text === "-" || text === "gada nomernya" || text === PLATE_PLACEHOLDER;
}

function parsePlate(raw: unknown): { plate: string } | null {
  // Nomor polisi opsional: kosong atau label lama disatukan ke placeholder.
  if (isPlaceholderPlate(raw)) return { plate: PLATE_PLACEHOLDER };
  const match = normalizePlate(raw).match(PLATE_SHAPE);
  return match ? { plate: `${match[1]} ${match[2]} ${match[3]}` } : null;
}

/**
 * Pola ILIKE yang cocok dengan nomor plat berapa pun bentuk spasinya.
 *
 * Plat bisa tersimpan "B1234XY" maupun "B 1234 XY". `ilike("plate", "B1234XY")`
 * hanya cocok yang tanpa spasi, sehingga plat yang diinput admin dengan spasi
 * selalu dianggap "tidak terdaftar" — petugas lalu salah melihat status
 * kendaraan (internal dikira eksternal). Pola ini menyisipkan wildcard di antara
 * kelompok huruf dan angka, jadi semua bentuk spasi ikut cocok; hasil akhir
 * tetap dibandingkan ulang dengan normalisasi di dalam JS.
 */
function plateMatchPattern(norm: string): string {
  const runs = norm.match(/[A-Z]+|[0-9]+/g);
  if (!runs || runs.length === 0) return `%${norm}%`;
  return `%${runs.join("%")}%`;
}

// GET /plates
export async function getPlates(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    let query = db
      .from("vehicle_plates")
      .select("*, regions:origin_region_id(id, code, name)")
      .order("plate", { ascending: true });

    const plate = url.searchParams.get("plate");
    if (plate) query = query.ilike("plate", `%${normalizePlate(plate)}%`);

    const { data, error } = await query;
    if (error) throw error;

    return json(
      (data ?? []).map((p: any) => ({
        ...p,
        origin_region_code: p.regions?.code,
        origin_region_name: p.regions?.name,
      })),
    );
  } catch (error) {
    console.error("Fetch plates error:", error);
    return json({ error: "Failed to fetch plates" }, 500);
  }
}

// POST /plates
//
// Kontrak 'tambahan': mobile (peran officer) boleh mendaftarkan plat BARU
// hanya dengan status 'tambahan'. Admin boleh memakai semua status.
//
// Plat 'tambahan' membawa `pendingStatus` (lokal/eksternal) = golongan yang
// dipilih petugas di form mobile. Dashboard admin menampilkannya sebagai
// saran, lalu admin memindahkan plat ke kartu utama.
export async function createPlate(req: Request): Promise<Response> {
  try {
    const ctx = await auth(req);
    if (!ctx) return json({ error: "Invalid token" }, 401);
    const isAdmin = ctx.role === "admin";

    const { plate, owner, sid, unit, application, objectType, originRegionId, status, pendingStatus } = await req.json().catch(() => ({})) as any;
    if (!normalizePlate(plate) && !isPlaceholderPlate(plate)) {
      return json({ error: "Nomor plat wajib diisi" }, 400);
    }
    const parsed = parsePlate(plate);
    if (!parsed) {
      return json({ error: "Format plat tidak valid. Contoh: B 1010 ABC" }, 400);
    }
    const norm = normalizePlate(parsed.plate);

    // Label tanpa nomor boleh dipakai banyak kendaraan.
    if (parsed.plate !== PLATE_PLACEHOLDER) {
      const { data: dupRows } = await db
        .from("vehicle_plates")
        .select("id, plate")
        .ilike("plate", plateMatchPattern(norm))
        .limit(10);
      const existing = (dupRows ?? []).find((p: any) => normalizePlate(p.plate) === norm);
      if (existing) return json({ error: "Plat sudah terdaftar" }, 409);
    }

    if (!isAdmin && status !== "tambahan") {
      return json({ error: "Petugas hanya boleh mendaftarkan plat berstatus 'tambahan'" }, 403);
    }
    if (pendingStatus != null && pendingStatus !== "" && !isPlatePendingStatus(pendingStatus)) {
      return json({ error: "Golongan plat tambahan hanya boleh lokal atau eksternal" }, 400);
    }
    // Admin WAJIB menyebut status. Dulu status yang hilang/tidak dikenal
    // diam-diam disimpan sebagai "internal" — yaitu gratis — sehingga salah
    // input admin bisa membebaskan kendaraan dari tarif. Hanya jalur petugas
    // 'tambahan' yang punya nilai default.
    let st: PlateStatusRow;
    if (isAdmin) {
      if (!isPlateStatus(status)) {
        return json(
          { error: "Status plat wajib diisi: internal, lokal, eksternal, atau tambahan" },
          400,
        );
      }
      st = status;
    } else {
      st = "tambahan";
    }
    const row: Record<string, unknown> = {
      plate: parsed.plate,
      owner: owner || null,
      sid: sid || null,
      unit: unit || null,
      application: application || null,
      object_type: objectType || null,
      origin_region_id: originRegionId || null,
      status: st,
    };
    // pending_status hanya bermakna untuk plat 'tambahan' dan hanya ada
    // setelah migrasi kolom dijalankan.
    if (st === "tambahan" && await hasColumn("vehicle_plates", "pending_status")) {
      row.pending_status = isPlatePendingStatus(pendingStatus) ? pendingStatus : null;
    }
    // Jejak pendaftaran dari mobile dipakai kartu history di dashboard admin.
    if (!isAdmin && await hasColumn("vehicle_plates", "created_source")) {
      row.created_source = "mobile";
      if (ctx.officerId) row.created_by_officer_id = ctx.officerId;
    }
    const { data, error } = await db
      .from("vehicle_plates")
      .insert(row)
      .select()
      .single();
    if (error) throw error;

    return json({ id: data.id, plate: data.plate, status: data.status }, 201);
  } catch (error) {
    console.error("Create plate error:", error);
    return json({ error: `Plat gagal didaftarkan karena galat server: ${dbDetail(error)}` }, 500);
  }
}

// PUT /plates/:id
export async function updatePlate(req: Request, id: string): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const { plate, owner, sid, unit, application, objectType, originRegionId, status, isActive, pendingStatus } = await req.json().catch(() => ({})) as any;

    const { data: existing } = await db.from("vehicle_plates").select("*").eq("id", id).limit(1).single();
    if (!existing) return json({ error: "Plate not found" }, 404);

    if (pendingStatus != null && pendingStatus !== "" && !isPlatePendingStatus(pendingStatus)) {
      return json({ error: "Golongan plat tambahan hanya boleh lokal atau eksternal" }, 400);
    }

    const parsed = plate != null ? parsePlate(plate) : null;
    if (plate != null && !normalizePlate(plate) && !isPlaceholderPlate(plate)) {
      return json({ error: "Nomor plat wajib diisi" }, 400);
    }
    if (plate != null && !parsed) {
      return json({ error: "Format plat tidak valid. Contoh: B 1010 ABC" }, 400);
    }
    const norm = parsed ? normalizePlate(parsed.plate) : null;
    // Banyak aset boleh berbagi label tanpa nomor. Saat nomor TIDAK diubah,
    // duplikat di baris lain bukan alasan menolak update region, status, atau
    // atribut lain. Cek duplikat hanya berlaku bila nomor berubah dan bukan
    // label tanpa nomor.
    const existingNorm = normalizePlate(existing.plate);

    if (norm && norm !== existingNorm && parsed?.plate !== PLATE_PLACEHOLDER) {
      const { data: dupRows } = await db
        .from("vehicle_plates")
        .select("id, plate")
        .ilike("plate", plateMatchPattern(norm))
        .neq("id", id)
        .limit(10);
      const dup = (dupRows ?? []).find((p: any) => normalizePlate(p.plate) === norm);
      if (dup) return json({ error: "Plat sudah terdaftar" }, 409);
    }

    const updateData: Record<string, unknown> = {};
    if (parsed) updateData.plate = parsed.plate;
    if (owner !== undefined) updateData.owner = owner || null;
    if (sid !== undefined) updateData.sid = sid || null;
    if (unit !== undefined) updateData.unit = unit || null;
    if (application !== undefined) updateData.application = application || null;
    if (objectType !== undefined) updateData.object_type = objectType || null;
    if (originRegionId !== undefined) updateData.origin_region_id = originRegionId || null;
    if (status !== undefined) {
      updateData.status = isPlateStatus(status) ? status : existing.status;
    }
    if (isActive !== undefined) updateData.is_active = isActive ? 1 : 0;

    // pending_status hanya berlaku untuk plat 'tambahan'. Begitu statusnya
    // jadi golongan utama, saran golongan lama dibuang supaya tidak
    // menempel di kartu utama.
    if (await hasColumn("vehicle_plates", "pending_status")) {
      const nextStatus = (updateData.status as string | undefined) ?? existing.status;
      if (nextStatus === "tambahan") {
        if (pendingStatus !== undefined) {
          updateData.pending_status = isPlatePendingStatus(pendingStatus) ? pendingStatus : null;
        }
      } else {
        updateData.pending_status = null;
      }
    }

    const { error } = await db.from("vehicle_plates").update(updateData).eq("id", id);
    if (error) throw error;
    return json({ success: true });
  } catch (error) {
    console.error("Update plate error:", error);
    return json({ error: `Plat gagal diperbarui karena galat server: ${dbDetail(error)}` }, 500);
  }
}

// PUT /plates/:id/status — "Pindah" kartu Tambahan ke golongan utama.
//
// Dipakai dropdown "Pindah" pada tiap baris kartu Tambahan di dashboard
// admin. Admin-only. Target wajib salah satu golongan utama
// (internal/lokal/eksternal); 'tambahan' bukan tujuan pindah.
export async function updatePlateStatus(req: Request, id: string): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const { status } = await req.json().catch(() => ({})) as any;
    if (!(MAIN_PLATE_STATUSES as readonly string[]).includes(status)) {
      return json({ error: "Status tujuan wajib salah satu: internal, lokal, eksternal" }, 400);
    }

    const { data: existing } = await db.from("vehicle_plates").select("id").eq("id", id).limit(1).single();
    if (!existing) return json({ error: "Plate not found" }, 404);

    const updateData: Record<string, unknown> = { status };
    // Pindah ke golongan utama = admin sudah menetapkan golongan, saran
    // golongan dari mobile tidak dipakai lagi.
    if (await hasColumn("vehicle_plates", "pending_status")) updateData.pending_status = null;
    const { error } = await db.from("vehicle_plates").update(updateData).eq("id", id);
    if (error) throw error;
    return json({ success: true, id, status });
  } catch (error) {
    console.error("Update plate status error:", error);
    return json({ error: `Status plat gagal dipindahkan karena galat server: ${dbDetail(error)}` }, 500);
  }
}

// DELETE /plates/:id
export async function deletePlate(req: Request, id: string): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const { data: found, error: readError } = await db
      .from("vehicle_plates")
      .select("id, plate")
      .eq("id", id)
      .limit(1);
    if (readError) throw readError;
    const current = (found ?? [])[0] as { plate?: string } | undefined;
    if (!current) return json({ error: "Nomor polisi tidak ditemukan" }, 404);

    const key = normalizePlate(current.plate);
    const [vehicleRows, scanRows] = await Promise.all([
      db.from("vehicles").select("id, no_polisi").ilike("no_polisi", plateMatchPattern(key)),
      db.from("plate_scans").select("id, plate").ilike("plate", plateMatchPattern(key)),
    ]);
    if (vehicleRows.error) throw vehicleRows.error;
    if (scanRows.error) throw scanRows.error;
    const usedVehicles = ((vehicleRows.data ?? []) as any[])
      .filter(row => normalizePlate(row.no_polisi) === key).length;
    const usedScans = ((scanRows.data ?? []) as any[])
      .filter(row => normalizePlate(row.plate) === key).length;
    if (usedVehicles > 0 || usedScans > 0) {
      return json({ error: `Nomor polisi gagal dihapus karena masih dipakai ${usedVehicles + usedScans} transaksi` }, 409);
    }

    const { error } = await db.from("vehicle_plates").delete().eq("id", id);
    if (error) throw error;
    return json({ success: true });
  } catch (error) {
    console.error("Delete plate error:", error);
    return json({ error: `Plat gagal dihapus karena galat server: ${dbDetail(error)}` }, 500);
  }
}

// GET /plates/registrations
//
// Riwayat pendaftaran no. polisi baru dari aplikasi mobile, terbaru dulu.
// Hanya membaca baris yang ditandai created_source = 'mobile', lalu
// melengkapi nama petugas dan dermaga lewat dua query terpisah supaya tidak
// bergantung pada embed relasi PostgREST.
export async function getPlateRegistrations(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    if (!(await hasColumn("vehicle_plates", "created_source"))) {
      return json({ error: "Kolom riwayat pendaftaran belum ada, jalankan migrasi server" }, 500);
    }

    const rawLimit = Number(url.searchParams.get("limit") ?? 20);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
      : 20;

    const { data, error } = await db
      .from("vehicle_plates")
      .select("id, plate, created_at, created_by_officer_id, created_dermaga_id")
      .eq("created_source", "mobile")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;

    const rows = (data ?? []) as any[];
    const officerIds = [...new Set(rows.map((r) => r.created_by_officer_id).filter(Boolean))];
    const dermagaIds = [...new Set(rows.map((r) => r.created_dermaga_id).filter(Boolean))];

    const [officerRes, dermagaRes] = await Promise.all([
      officerIds.length
        ? db.from("officers").select("id, name").in("id", officerIds)
        : Promise.resolve({ data: [] as any[] }),
      dermagaIds.length
        ? db.from("dermagas").select("id, name").in("id", dermagaIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const officerName = new Map(
      ((officerRes.data ?? []) as any[]).map((o) => [String(o.id), o.name]),
    );
    const dermagaName = new Map(
      ((dermagaRes.data ?? []) as any[]).map((d) => [String(d.id), d.name]),
    );

    return json({
      registrations: rows.map((r) => ({
        id: r.id,
        plate: r.plate,
        created_at: r.created_at,
        officer_name: officerName.get(String(r.created_by_officer_id)) ?? null,
        dermaga_name: dermagaName.get(String(r.created_dermaga_id)) ?? null,
      })),
    });
  } catch (error) {
    console.error("Fetch plate registrations error:", error);
    return json({ error: "Failed to fetch plate registrations" }, 500);
  }
}

// POST /plates/check
export async function checkPlate(req: Request): Promise<Response> {
  try {
    const ctx = await auth(req);
    if (!ctx) return json({ error: "Invalid token" }, 401);

    const { plate, originRegionId } = await req.json().catch(() => ({})) as any;
    // Label tanpa nomor bukan identitas yang bisa dicek. Tolak eksplisit
    // supaya tidak menjadi jalur bebas tarif atau scan dengan nomor kosong.
    if (isPlaceholderPlate(plate)) {
      return json({ error: "Nomor polisi tanpa nomor tidak bisa dicek" }, 400);
    }
    const norm = normalizePlate(plate);
    if (!norm) return json({ error: "Nomor plat wajib diisi" }, 400);

    const checkpointRegionId = ctx.regionId ? String(ctx.regionId) : null;

    // Find registered plate (spasi di nomor plat diabaikan).
    const { data: candidateRows } = await db
      .from("vehicle_plates")
      .select("*")
      .eq("is_active", 1)
      .ilike("plate", plateMatchPattern(norm))
      .limit(10);
    const registered =
      (candidateRows ?? []).find((p: any) => normalizePlate(p.plate) === norm) ?? null;

    let status: string;
    let origin: string | null;
    // Region asal dari baris master. Untuk plat TERDAFTAR, ini yang menang —
    // origin yang dikirim klien tidak boleh menggeser status/tarif. Klien
    // hanya dipakai bila baris master sendiri tidak punya region asal.
    const rowOrigin = registered?.origin_region_id
      ? String(registered.origin_region_id).trim() || null
      : null;
    // 'tambahan' = plat baru dari mobile yang belum digolongkan admin.
    // Untuk tarif ia diperlakukan seperti plat tak terdaftar (lokal/eksternal
    // menurut region), supaya tidak gratis (internal) dan tidak menagih
    // jenis tarif 'tambahan' yang tidak ada di tabel tarif.
    const regStatus = registered?.status === "tambahan" ? null : registered?.status;
    if (regStatus === "internal") {
      status = "internal";
      origin = rowOrigin ?? checkpointRegionId;
    } else if (regStatus) {
      status = regStatus;
      origin = rowOrigin ?? originRegionId ?? checkpointRegionId;
      if (status === "lokal" && origin && checkpointRegionId && origin !== checkpointRegionId) {
        status = "eksternal";
      }
    } else {
      origin = rowOrigin ?? originRegionId ?? checkpointRegionId;
      status = origin && checkpointRegionId && origin !== checkpointRegionId ? "eksternal" : "lokal";
    }

    const jenisTarif = status === "internal" ? null : status;
    let tariffAmount = 0;
    if (jenisTarif && checkpointRegionId) {
      // limit(1) (bukan single) supaya "tidak ada baris tarif" bukan galat
      // 406; error yang tersisa berarti database benar-benar gagal dibaca.
      const { data: tariffRows, error: tariffError } = await db
        .from("region_tariffs")
        .select("nominal_tariff")
        .eq("region_id", checkpointRegionId)
        .eq("tariff_type", jenisTarif)
        .eq("is_active", 1)
        .limit(1);
      if (tariffError) {
        console.error("Check plate tariff error:", tariffError);
        // Jangan simpan plate_scan dengan nominal 0 hasil tebakan: itu
        // membuat laporan tampak "tanpa tarif" padahal harga tidak diketahui.
        return json({ error: "Gagal menghitung tarif plat" }, 500);
      }
      tariffAmount = Number(((tariffRows ?? []) as any[])[0]?.nominal_tariff ?? 0) || 0;
    }

    try {
      await db.from("plate_scans").insert({
        plate: norm,
        status,
        origin_region_id: origin,
        checkpoint_region_id: checkpointRegionId,
        tariff_amount: tariffAmount,
        officer_id: ctx.officerId || null,
      });
    } catch (_) {}

    let originRegionCode: string | null = null;
    let checkpointRegionCode: string | null = null;
    if (origin) {
      const { data: originRow } = await db.from("regions").select("code").eq("id", origin).limit(1).single();
      originRegionCode = originRow?.code ?? null;
    }
    if (checkpointRegionId) {
      const { data: cpRow } = await db.from("regions").select("code").eq("id", checkpointRegionId).limit(1).single();
      checkpointRegionCode = cpRow?.code ?? null;
    }

    return json({
      found: !!registered,
      plate: registered?.plate || norm,
      owner: registered?.owner || null,
      application: registered?.application || null,
      // Status mentah dari master (termasuk 'tambahan'). `status` di bawah
      // adalah hasil turunan untuk tarif; form mobile hanya boleh mengunci
      // kategori bila status mentahnya internal/lokal/eksternal.
      registeredStatus: registered?.status ?? null,
      status,
      jenisTarif,
      originRegionId: origin,
      originRegionCode,
      checkpointRegionId,
      checkpointRegionCode,
      tariffAmount,
    });
  } catch (error) {
    console.error("Check plate error:", error);
    return json({ error: "Failed to check plate" }, 500);
  }
}
