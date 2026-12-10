import { db, json, requireAdmin } from "../_shared.ts";

// Unit no. polisi yang boleh ditarik per region (diatur admin di Pengaturan).
// Mobile hanya mengunduh plat yang unit-nya termasuk dalam gabungan unit
// region-region milik petugas yang login (lihat getOfflineMasterPack);
// plat tanpa unit (termasuk plat default) selalu ikut.

/** GET /region-units → { units: Record<regionId, string[]> } */
export async function getRegionUnits(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const { data, error } = await db.from("region_plate_units").select("region_id, unit");
    if (error) throw error;
    const units: Record<string, string[]> = {};
    for (const row of (data ?? []) as any[]) {
      const id = String(row.region_id ?? "");
      const unit = String(row.unit ?? "").trim();
      if (!id || !unit) continue;
      if (!units[id]) units[id] = [];
      if (!units[id].includes(unit)) units[id].push(unit);
    }
    for (const id of Object.keys(units)) units[id].sort((a, b) => a.localeCompare(b));
    return json({ units });
  } catch (error) {
    console.error("Get region units error:", error);
    return json({ error: "Failed to fetch region units" }, 500);
  }
}

/** PUT /region-units { units: Record<regionId, string[]> } — ganti seluruh peta. */
export async function putRegionUnits(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const body = (await req.json().catch(() => ({}))) as any;
    const input = body?.units;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return json({ error: "Body harus berupa { units: { regionId: string[] } }" }, 400);
    }
    const rows: { region_id: string; unit: string }[] = [];
    for (const [regionId, list] of Object.entries(input)) {
      if (!regionId || !Array.isArray(list)) continue;
      for (const u of list) {
        const unit = String(u ?? "").trim();
        if (!unit) continue;
        if (!rows.some(r => r.region_id === regionId && r.unit === unit)) {
          rows.push({ region_id: regionId, unit });
        }
      }
    }
    const { error: delError } = await db.from("region_plate_units").delete();
    if (delError) throw delError;
    if (rows.length > 0) {
      const { error } = await db.from("region_plate_units").insert(rows);
      if (error) throw error;
    }
    return json({ success: true, count: rows.length });
  } catch (error) {
    console.error("Put region units error:", error);
    return json({ error: "Gagal menyimpan unit region" }, 500);
  }
}
