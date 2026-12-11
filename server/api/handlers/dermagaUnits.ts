import { db, json, requireAdmin } from "../_shared.ts";

// Unit no. polisi yang boleh ditarik per dermaga (diatur admin di Pengaturan).
// Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
// dermaga-dermaga milik petugas yang login (lihat getOfflineMasterPack).
// Bila unit kosong, server memakai Unit per Region; bila keduanya kosong,
// hanya plat default yang ikut.

/** GET /dermaga-units → { units: Record<dermagaId, string[]> } */
export async function getDermagaUnits(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const { data, error } = await db.from("dermaga_plate_units").select("dermaga_id, unit");
    if (error) throw error;
    const units: Record<string, string[]> = {};
    for (const row of (data ?? []) as any[]) {
      const id = String(row.dermaga_id ?? "");
      const unit = String(row.unit ?? "").trim();
      if (!id || !unit) continue;
      if (!units[id]) units[id] = [];
      if (!units[id].includes(unit)) units[id].push(unit);
    }
    for (const id of Object.keys(units)) units[id].sort((a, b) => a.localeCompare(b));
    return json({ units });
  } catch (error) {
    console.error("Get dermaga units error:", error);
    return json({ error: "Failed to fetch dermaga units" }, 500);
  }
}

/** PUT /dermaga-units { units: Record<dermagaId, string[]> } — ganti seluruh peta. */
export async function putDermagaUnits(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const body = (await req.json().catch(() => ({}))) as any;
    const input = body?.units;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return json({ error: "Body harus berupa { units: { dermagaId: string[] } }" }, 400);
    }
    const rows: { dermaga_id: string; unit: string }[] = [];
    for (const [dermagaId, list] of Object.entries(input)) {
      if (!dermagaId || !Array.isArray(list)) continue;
      for (const u of list) {
        const unit = String(u ?? "").trim();
        if (!unit) continue;
        if (!rows.some(r => r.dermaga_id === dermagaId && r.unit === unit)) {
          rows.push({ dermaga_id: dermagaId, unit });
        }
      }
    }
    const { error: delError } = await db.from("dermaga_plate_units").delete();
    if (delError) throw delError;
    if (rows.length > 0) {
      const { error } = await db.from("dermaga_plate_units").insert(rows);
      if (error) throw error;
    }
    return json({ success: true, count: rows.length });
  } catch (error) {
    console.error("Put dermaga units error:", error);
    return json({ error: "Gagal menyimpan unit dermaga" }, 500);
  }
}

/** GET /plate-units → daftar UNIT unik dari master plat (opsi checkbox admin). */
export async function getPlateUnits(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const { data, error } = await db.from("vehicle_plates").select("unit").eq("is_active", 1);
    if (error) throw error;
    const units = [...new Set(((data ?? []) as any[])
      .map((r: any) => String(r.unit ?? "").trim())
      .filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return json({ units });
  } catch (error) {
    console.error("Get plate units error:", error);
    return json({ error: "Failed to fetch plate units" }, 500);
  }
}
