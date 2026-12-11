// Region tariffs (admin). Port of backend/src/routes/region-tariffs.js.
//
// Dua lapis tarif per region:
//   - flat  : region_tariffs (lokal/eksternal nominal datar) — nilai cadangan
//             kalau baris per jenis belum punya lokal sendiri.
//   - rows  : region_tariff_rows (lokal/muatan/kosong per jenis kendaraan) —
//             tarif tiap wilayah; region tanpa baris = Rp 0.
import { db, json, requireAdmin, dbDetail } from "../_shared.ts";
import { invalidateTariffCache } from "./tariffRules.ts";

const isUuid = (s: string) =>
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s);

const asInt = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};

export async function getRegionTariffs(_req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(_req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const { data: regions, error } = await db.from("regions").select("id, name, code").order("name", { ascending: true });
    if (error) throw error;

    const regionIds = (regions ?? []).map((r: any) => String(r.id));
    if (!regionIds.length) return json([]);

    const [tariffs, rows] = await Promise.all([
      db.from("region_tariffs").select("*").in("region_id", regionIds),
      db
        .from("region_tariff_rows")
        .select("region_id, vehicle_type, lokal_tariff, muatan_tariff, kosong_tariff, is_active")
        .in("region_id", regionIds)
        .order("vehicle_type", { ascending: true }),
    ]);

    const tariffsByRegion: Record<string, Record<string, any>> = {};
    // Kegagalan salah satu query tidak boleh tampil sebagai "semua tarif 0":
    // itu terlihat seperti admin belum mengisi apa pun, padahal datanya ada.
    if (tariffs.error || rows.error) {
      throw tariffs.error ?? rows.error;
    }
    for (const t of tariffs.data ?? []) {
      (tariffsByRegion[String(t.region_id)] ||= {})[t.tariff_type] = t;
    }
    const rowsByRegion: Record<string, any[]> = {};
    for (const r of rows.data ?? []) (rowsByRegion[String(r.region_id)] ||= []).push(r);

    return json(
      (regions ?? []).map((r: any) => {
        const flat = tariffsByRegion[String(r.id)];
        // Baris flat yang memang belum diisi dikirim sebagai null supaya
        // dasbor bisa menampilkan "—" (belum diatur), bukan Rp 0 palsu.
        const lokal = flat?.lokal;
        const eksternal = flat?.eksternal;
        return {
          id: String(r.id),
          name: r.name,
          code: r.code,
          lokal_tariff: lokal ? (lokal.nominal_tariff ?? null) : null,
          lokal_active: lokal ? (lokal.is_active ?? null) : null,
          eksternal_tariff: eksternal ? (eksternal.nominal_tariff ?? null) : null,
          eksternal_active: eksternal ? (eksternal.is_active ?? null) : null,
          rows: (rowsByRegion[String(r.id)] ?? []).map((x) => ({
            vehicleType: x.vehicle_type,
            lokalTariff: x.lokal_tariff == null ? null : Number(x.lokal_tariff) || 0,
            muatanTariff: x.muatan_tariff,
            kosongTariff: x.kosong_tariff,
            isActive: x.is_active,
          })),
        };
      }),
    );
  } catch (error) {
    console.error("Get region tariffs error:", error);
    return json({ error: "Failed to fetch region tariffs" }, 500);
  }
}

/** Upsert satu baris tarif per jenis kendaraan per region. */
async function updateRegionRow(body: any, regionId: string): Promise<Response> {
  const vehicleType = String(body.vehicleType ?? body.vehicle_type ?? "").trim();
  if (!vehicleType) return json({ error: "vehicleType wajib diisi" }, 400);

  const muatan = asInt(body.muatanTariff);
  const kosong = asInt(body.kosongTariff ?? body.kosong);
  const active = body.isActive === undefined ? 1 : body.isActive ? 1 : 0;

  // lokal_tariff hanya dikirim kalau memang diubah. Upsert bulk (semua region)
  // tidak menyertakannya, jadi nilai yang sudah diisi per jenis tidak terhapus.
  const payload: Record<string, unknown> = {
    region_id: regionId,
    vehicle_type: vehicleType,
    muatan_tariff: muatan,
    kosong_tariff: kosong,
    is_active: active,
    updated_at: new Date().toISOString(),
  };
  if (body.lokalTariff !== undefined || body.lokal_tariff !== undefined) {
    payload.lokal_tariff = asInt(body.lokalTariff ?? body.lokal_tariff);
  }

  const { error: upErr } = await db
    .from("region_tariff_rows")
    .upsert(payload, { onConflict: "region_id,vehicle_type" });
  if (upErr) {
    console.error("Upsert region tariff row failed:", upErr);
    return json({ error: "Gagal menyimpan baris tarif region" }, 500);
  }
  invalidateTariffCache();
  return json({ success: true, regionId, vehicleType, muatanTariff: muatan, kosongTariff: kosong });
}

/** Upsert tarif flat (lokal/eksternal) per region. */
async function updateRegionFlat(body: any, regionId: string): Promise<Response> {  // Dua bentuk payload yang diterima:
  //   legacy : { tariffType: 'lokal'|'eksternal', nominalTariff, isActive }
  //   UI     : { lokal_tariff, lokal_active } | { eksternal_tariff, eksternal_active }
  let type: string | undefined = body.tariffType;  let nominal = body.nominalTariff;
  let active = body.isActive;
  if (type === undefined) {
    if (body.lokal_tariff !== undefined || body.lokal_active !== undefined) {
      type = "lokal";
      nominal = body.lokal_tariff;
      active = body.lokal_active;
    } else if (body.eksternal_tariff !== undefined || body.eksternal_active !== undefined) {
      type = "eksternal";
      nominal = body.eksternal_tariff;
      active = body.eksternal_active;
    }
  }
  if (type !== "lokal" && type !== "eksternal") {
    return json({ error: "tariffType harus 'lokal' atau 'eksternal'" }, 400);
  }

  const nominalValue = asInt(nominal);
  const activeValue = active === undefined ? 1 : active ? 1 : 0;

  const { error } = await db
    .from("region_tariffs")
    .upsert(
      { region_id: regionId, tariff_type: type, nominal_tariff: nominalValue, is_active: activeValue },
      { onConflict: "region_id,tariff_type" },
    );
  if (error) return json({ error: "Region tariff creation failed" }, 500);

  invalidateTariffCache();
  return json({
    success: true,
    regionId,
    tariffType: type,
    nominalTariff: nominalValue,
    isActive: activeValue,
  });
}

export async function updateRegionTariff(req: Request, regionId: string, _url?: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    if (!isUuid(regionId)) return json({ error: "Region id tidak valid" }, 400);

    const { data: region, error: regionErr } = await db.from("regions").select("id").eq("id", regionId).limit(1);
    if (regionErr) throw regionErr;
    if (!region || !region.length) return json({ error: "Region not found" }, 404);

    // Bentuk payload menentukan target: baris per jenis atau flat.
    const body = await req.json().catch(() => ({} as any));
    const isRowPayload = body?.vehicleType !== undefined || body?.vehicle_type !== undefined;
    if (isRowPayload) return await updateRegionRow(body, regionId);
    return await updateRegionFlat(body, regionId);
  } catch (error) {
    console.error("Update region tariff error:", error);
    return json({ error: `Tarif wilayah gagal disimpan karena galat server: ${dbDetail(error)}` }, 500);
  }
}

/** Normalisasi jenis kendaraan (sama dengan aturan resolver tarif). */
const typeKey = (raw: unknown): string =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/truck/g, "truk")
    .replace(/[^a-z0-9]/g, "");

/**
 * Hapus satu baris tarif (region + jenis kendaraan).
 *
 * Pencocokan dilakukan di DALAM server (bukan lewat filter ilike) supaya
 * ejaan jenis kendaraan yang berbeda ("Truk Kecil" vs "truk kecil") tetap
 * ketemu, dan supaya nama dengan spasi tidak tertukar oleh encoding URL.
 */
export async function deleteRegionTariffRow(
  req: Request,
  regionId: string,
  vehicleType: string,
): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    if (!isUuid(regionId)) return json({ error: "Region id tidak valid" }, 400);

    let type = String(vehicleType ?? "").trim();
    try {
      type = decodeURIComponent(type);
    } catch {
      /* biarkan apa adanya kalau bukan URI-encoded */
    }
    if (!type) return json({ error: "Jenis kendaraan wajib diisi" }, 400);

    const { data: rows, error: selErr } = await db
      .from("region_tariff_rows")
      .select("id, vehicle_type")
      .eq("region_id", regionId);
    if (selErr) {
      console.error("Select region tariff rows failed:", selErr);
      return json({ error: "Gagal membaca baris tarif region" }, 500);
    }

    const key = typeKey(type);
    const hit = (rows ?? []).find((r: any) => typeKey(r.vehicle_type) === key);
    // Tidak ada baris -> sudah bersih, tetap dianggap sukses (idempoten).
    if (!hit) return json({ success: true, regionId, vehicleType: type, deleted: false });

    const { error } = await db.from("region_tariff_rows").delete().eq("id", String(hit.id));
    if (error) {
      console.error("Delete region tariff row failed:", error);
      return json({ error: "Gagal menghapus baris tarif region" }, 500);
    }

    invalidateTariffCache();
    return json({ success: true, regionId, vehicleType: type, deleted: true });
  } catch (error) {
    console.error("Delete region tariff row error:", error);
    return json({ error: `Tarif kendaraan gagal dihapus karena galat server: ${dbDetail(error)}` }, 500);
  }
}

/**
 * Terapkan tarif satu jenis kendaraan ke BANYAK region sekaligus.
 *
 * Body:
 *   {
 *     vehicleType: string,
 *     muatanTariff: number,
 *     kosongTariff: number,
 *     scope: "all" | "existing"
 *   }
 *
 * scope "all"      -> semua region dapat baris (region yang belum punya
 *                      baris untuk jenis ini dibuat dengan nominal ini).
 * scope "existing" -> hanya region yang SUDAH punya baris untuk jenis ini
 *                      yang diperbarui (dipakai saat edit massal).
 *
 * Baris yang sudah ada diupdate memakai ejaan vehicle_type yang tersimpan
 * (bukan ejaan dari payload) supaya tidak tercipta baris duplikat untuk
 * region yang sama.
 */
export async function bulkUpdateRegionTariffRows(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const body = await req.json().catch(() => ({} as any));
    const vehicleType = String(body.vehicleType ?? body.vehicle_type ?? "").trim();
    if (!vehicleType) return json({ error: "Jenis kendaraan wajib diisi" }, 400);

    const muatan = asInt(body.muatanTariff);
    const kosong = asInt(body.kosongTariff ?? body.kosong);
    const scope = body.scope === "existing" ? "existing" : "all";
    const key = typeKey(vehicleType);

    const { data: regions, error: regionErr } = await db
      .from("regions")
      .select("id, name, code")
      .order("name", { ascending: true });
    if (regionErr) throw regionErr;
    if (!regions || !regions.length) return json({ success: true, updated: 0, regions: [] });

    const { data: existingRows, error: rowsErr } = await db
      .from("region_tariff_rows")
      .select("id, region_id, vehicle_type");
    if (rowsErr) throw rowsErr;

    // Baris existing per region (case-insensitive).
    const existingByRegion = new Map<string, any>();
    for (const r of existingRows ?? []) {
      const rid = String(r.region_id);
      if (typeKey(r.vehicle_type) !== key) continue;
      if (!existingByRegion.has(rid)) existingByRegion.set(rid, r);
    }

    const targets: { id: string; vehicleType: string }[] = [];
    for (const region of regions as any[]) {
      const rid = String(region.id);
      const row = existingByRegion.get(rid);
      if (scope === "existing" && !row) continue;
      // Pertahankan ejaan yang tersimpan di DB (hindari baris duplikat).
      targets.push({ id: rid, vehicleType: row ? String(row.vehicle_type) : vehicleType });
    }
    if (!targets.length) {
      return json({ success: true, updated: 0, regions: [], scope });
    }

    const now = new Date().toISOString();
    const { error: upErr } = await db
      .from("region_tariff_rows")
      .upsert(
        targets.map((t) => ({
          region_id: t.id,
          vehicle_type: t.vehicleType,
          muatan_tariff: muatan,
          kosong_tariff: kosong,
          is_active: 1,
          updated_at: now,
        })),
        { onConflict: "region_id,vehicle_type" },
      );
    if (upErr) {
      console.error("Bulk upsert region tariff rows failed:", upErr);
      return json({ error: "Gagal menyimpan tarif untuk semua region" }, 500);
    }

    invalidateTariffCache();
    return json({
      success: true,
      updated: targets.length,
      scope,
      vehicleType,
      regions: targets.map((t) => t.id),
    });
  } catch (error) {
    console.error("Bulk update region tariff rows error:", error);
    return json({ error: `Tarif gagal disimpan karena galat server: ${dbDetail(error)}` }, 500);
  }
}
