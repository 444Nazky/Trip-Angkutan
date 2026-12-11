// Geofence handlers (port of backend/src/routes/geofences.js).
import { db, json, auth, requireAdmin, dbDetail, type OfficerClaims } from "../_shared.ts";

export function numericCoordinate(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

function validLatLng(lat: number | null, lng: number | null): boolean {
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function clampRadius(value: unknown): number {
  const n = numericCoordinate(value);
  if (n === null || n < 1 || n > 10000) return 100;
  return n;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve dermaga dari UUID atau kode lama ("BADAU-D1"), lalu pastikan hasilnya
 * UUID. Dulu create/update menulis nilai mentah ke kolom uuid sehingga klien
 * lama menghasilkan HTTP 500.
 */
async function resolveDermagaUuidOrNull(raw: unknown): Promise<string | null> {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const resolved = await resolveDermagaId(value);
  return UUID_RE.test(resolved) ? resolved : null;
}

function parseCoordsFromText(text: string): { latitude: number; longitude: number } | null {
  if (!text) return null;
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|destination|daddr|ll|center)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i,
    /"(-?\d+\.\d{4,})",\s*(-?\d+\.\d{4,})"/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { latitude: lat, longitude: lng };
      }
    }
  }
  return null;
}

// ponytail: mobil masih kirim id kode ("BADAU-D1"), DB pakai UUID —
// resolve sekali di sini agar semua client yang pakai kode ikut jalan.
export async function resolveDermagaId(raw: unknown): Promise<string> {
  const value = String(raw ?? "").trim();
  if (!value || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value;
  const m = value.match(/^([A-Za-z0-9]+)-D(\d+)$/i);
  if (!m) return value;
  const { data } = await db
    .from("dermagas")
    .select("id, code, regions!inner(code)")
    .eq("code", `D${m[2]}`)
    .eq("regions.code", m[1].toUpperCase())
    .limit(1)
    .maybeSingle();
  return data?.id ?? value;
}

/**
 * Peran titik geofence: titik awal (input kendaraan) atau titik tujuan
 * (submit / end trip). Nilai tak dikenal disimpan sebagai 'both' agar data
 * lama / klien lama tetap valid.
 */
export function normalizePointType(value: unknown): "start" | "end" | "both" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "start" || raw === "awal" || raw === "input") return "start";
  if (raw === "end" || raw === "tujuan" || raw === "submit") return "end";
  return "both";
}

/**
 * Nilai `enabled` dari body request -> 1/0 untuk kolom integer `geofences.enabled`.
 *
 * Dashboard admin tidak punya kontrol nonaktif: setiap simpan mengirim
 * `enabled: true` dan harus tersimpan sebagai 1. Boolean, angka, dan string
 * umum ("true"/"1"/"false"/"0") diterima supaya klien lama tidak menyimpan
 * titik sebagai nonaktif hanya karena beda tipe data — dulu titik nonaktif
 * membuat aplikasi petugas menyaring semuanya (0 titik).
 */
export function enabledFlagToInt(value: unknown): 0 | 1 {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return value === 0 ? 0 : 1;
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw || raw === "0" || raw === "false" || raw === "off" || raw === "no") return 0;
  return 1;
}

/**
 * Normalisasi kode rute agar nilai dari dashboard, mobile, dan data lama bisa
 * dibandingkan: "SBDZ→SJRE", "SBDZ - SJRE", "sbdz-sjre" => "SBDZ-SJRE".
 *
 * Sama persis dengan `normalizeRouteCode` di src/services/geofence.ts supaya
 * kode yang ditulis server selalu bisa dicocokkan oleh aplikasi petugas.
 */
export function normalizeRouteCode(code: unknown): string {
  return String(code ?? "")
    .toUpperCase()
    .trim()
    .replace(/→|->|>|–|—/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, "");
}

/** Ambil daftar kode rute mentah dari array maupun CSV text. */
function rawRouteCodeList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : String(value ?? "").split(",");
  return items
    .map((item) => String(item ?? "").trim())
    .filter((item) => item.length > 0);
}

/**
 * Pastikan setiap kode rute yang dikirim benar-benar ada di tabel `routes`
 * dan ubah ke bentuk KANONIK "FROM-TO" milik baris database.
 *
 * Mengembalikan `unknown` berisi kode yang tidak cocok supaya handler bisa
 * menolak dengan 400 (bukan diam-diam menyimpan kode palsu). Daftar kosong
 * berarti titik berlaku umum dan tidak perlu menyentuh tabel routes.
 */
async function canonicalizeAllowedRouteCodes(
  value: unknown,
): Promise<{ codes: string[]; unknown: string[] }> {
  const rawCodes = rawRouteCodeList(value);
  if (!rawCodes.length) return { codes: [], unknown: [] };

  const { data, error } = await db
    .from("routes")
    .select("id, route_from, route_to");
  if (error) throw error;

  const known = new Map<string, string>();
  for (const row of (data ?? []) as any[]) {
    const canonical = normalizeRouteCode(`${row.route_from ?? ""}-${row.route_to ?? ""}`);
    if (!canonical || canonical === "-") continue;
    known.set(canonical, canonical);
  }

  const unknown: string[] = [];
  const codes: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawCodes) {
    const normalized = normalizeRouteCode(raw);
    if (!normalized) continue;
    const canonical = known.get(normalized);
    if (!canonical) {
      if (!unknown.includes(normalized)) unknown.push(normalized);
      continue;
    }
    if (!seen.has(canonical)) {
      seen.add(canonical);
      codes.push(canonical);
    }
  }

  return { codes, unknown };
}

function unknownRouteCodesError(unknown: string[]): string {
  return `Kode rute tidak dikenal: ${unknown.join(", ")}. Pilih kode rute yang benar-benar ada di master rute.`;
}

export function shape(rows: any[] | null): unknown[] {
  return (rows ?? []).map((r) => ({
    id: r.id,
    name: r.name || r.location_name,
    locationName: r.location_name || r.name,
    dermagaId: r.dermaga_id ?? null,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    radiusMeters: clampRadius(r.radius_meters),
    allowedRouteCodes: String(r.allowed_route_codes ?? "")
      .split(",")
      .map((code) => normalizeRouteCode(code))
      .filter(Boolean),
    allowedDirections: String(r.allowed_directions ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    description: r.description ?? "",
    enabled: r.enabled === undefined || r.enabled === null ? true : Number(r.enabled) !== 0,
    pointType: normalizePointType(r.point_type),
  }));
}

export async function getGeofences(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await auth(req);
    if (!ctx) return json({ error: "Invalid token" }, 401);

    const rawDermagaId = url.searchParams.get("dermagaId");
    const dermagaId = await resolveDermagaId(rawDermagaId);
    const scopeAll = String(url.searchParams.get("scope") ?? "").toLowerCase() === "all";

    // Nilai non-UUID tidak boleh masuk ke filter PostgREST `.or()` — selain
    // gagal 500, teks mentah bisa menyuntik sintaks filter.
    if (rawDermagaId && !UUID_RE.test(dermagaId)) {
      return json({ error: "dermagaId tidak valid" }, 400);
    }

    // Petugas hanya boleh menarik titik dermaga yang memang menjadi aksesnya.
    if (dermagaId && ctx.role !== "admin" && ctx.officerId) {
      const { data: access, error: accessError } = await db
        .from("officer_dermagas")
        .select("dermaga_id")
        .eq("officer_id", ctx.officerId)
        .eq("dermaga_id", dermagaId)
        .limit(1);
      if (accessError) throw accessError;
      if (!access?.length) return json({ error: "Tidak punya akses ke dermaga ini" }, 403);
    }

    if (!dermagaId || scopeAll) {
      const { data, error } = await db
        .from("geofences")
        .select("*")
        .order("location_name", { ascending: true, nullsFirst: true });
      if (error) throw error;
      return json(shape(data));
    }

    const { data, error } = await db
      .from("geofences")
      .select("*")
      .or(`dermaga_id.eq.${dermagaId},dermaga_id.is.null`)
      .order("location_name", { ascending: true, nullsFirst: true });
    if (error) throw error;
    return json(shape(data));
  } catch (error) {
    console.error("Get geofences error:", error);
    return json({ error: "Failed to fetch geofences" }, 500);
  }
}

export async function resolveLink(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await auth(req);
    if (!ctx) return json({ error: "Invalid token" }, 401);

    const raw = String(url.searchParams.get("url") ?? "").trim();
    if (!/^https?:\/\//i.test(raw)) return json({ error: "url wajib berupa http(s) URL" }, 400);
    let host = "";
    try { host = new URL(raw).hostname.toLowerCase(); } catch { return json({ error: "url tidak valid" }, 400); }
    if (!/(^|\.)(goo\.gl|g\.co|google\.com|maps\.app\.goo\.gl)$/i.test(host)) {
      return json({ error: "Hanya link Google Maps (goo.gl / maps.app.goo.gl / google.com) yang didukung" }, 400);
    }
    const response = await fetch(raw, {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
      },
    });
    const finalUrl = response.url || raw;
    const fromUrl = parseCoordsFromText(finalUrl);
    if (fromUrl) return json({ url: finalUrl, ...fromUrl });
    const html = await response.text();
    const fromHtml = parseCoordsFromText(html.slice(0, 262144));
    if (fromHtml) return json({ url: finalUrl, ...fromHtml });
    return json({ url: finalUrl });
  } catch (error) {
    console.error("Resolve maps link error:", error);
    return json({ error: "Gagal membuka link" }, 502);
  }
}

export async function createGeofence(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const body = await req.json().catch(() => ({})) as any;
    const lat = numericCoordinate(body.latitude);
    const lng = numericCoordinate(body.longitude);

    if (!body.locationName || String(body.locationName).trim() === "") {
      return json({ error: "locationName wajib diisi" }, 400);
    }
    if (!validLatLng(lat, lng)) {
      return json({ error: "latitude & longitude wajib angka valid (bukan kosong/placeholder) — lat ±90, lng ±180" }, 400);
    }

    // Tolak kode rute palsu: hanya kode yang punya baris di tabel routes.
    const routeCodes = await canonicalizeAllowedRouteCodes(body.allowedRouteCodes);
    if (routeCodes.unknown.length) {
      return json({ error: unknownRouteCodesError(routeCodes.unknown) }, 400);
    }

    const dermagaId = await resolveDermagaUuidOrNull(body.dermagaId);
    if (body.dermagaId && !dermagaId) {
      return json({ error: "Dermaga tidak valid atau tidak ditemukan" }, 400);
    }

    const id = crypto.randomUUID();
    const { data, error } = await db
      .from("geofences")
      .insert({
        id,
        name: String(body.locationName).trim(),
        location_name: String(body.locationName).trim(),
        dermaga_id: dermagaId,
        latitude: lat,
        longitude: lng,
        radius_meters: clampRadius(body.radiusMeters),
        allowed_route_codes: routeCodes.codes.join(","),
        allowed_directions: Array.isArray(body.allowedDirections) ? body.allowedDirections.join(",") : String(body.allowedDirections ?? ""),
        description: body.description ? String(body.description) : "",
        enabled: body.enabled === undefined || body.enabled === null ? 1 : enabledFlagToInt(body.enabled),
        point_type: normalizePointType(body.pointType),
      })
      .select("id")
      .single();

    if (error) throw error;
    return json({ id: data.id }, 201);
  } catch (error) {
    console.error("Create geofence error:", error);
    return json({ error: `Titik geofence gagal ditambahkan karena galat server: ${dbDetail(error)}` }, 500);
  }
}

export async function updateGeofence(req: Request, id: string): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const b = await req.json().catch(() => ({})) as any;

    const { data: existing } = await db.from("geofences").select("id").eq("id", id).limit(1);
    if (!existing?.length) return json({ error: "Geofence not found" }, 404);

    const updateData: Record<string, unknown> = {};
    const lat = b.latitude !== undefined ? numericCoordinate(b.latitude) : undefined;
    const lng = b.longitude !== undefined ? numericCoordinate(b.longitude) : undefined;

    if ((b.latitude !== undefined && lat === null) || (b.longitude !== undefined && lng === null)) {
      return json({ error: "latitude & longitude wajib angka valid" }, 400);
    }
    if (lat !== undefined && lng !== undefined && !validLatLng(lat, lng)) {
      return json({ error: "Koordinat di luar rentang valid — lat ±90, lng ±180" }, 400);
    }

    if (b.locationName !== undefined) {
      const n = String(b.locationName).trim();
      updateData.location_name = n;
      updateData.name = n;
    }
    if (lat !== undefined) updateData.latitude = lat;
    if (lng !== undefined) updateData.longitude = lng;
    if (b.radiusMeters !== undefined) updateData.radius_meters = clampRadius(b.radiusMeters);
    if (b.allowedRouteCodes !== undefined) {
      // Sama seperti create: tolak kode rute yang tidak ada di master rute,
      // lalu simpan bentuk kanonik "FROM-TO" dari baris database.
      const routeCodes = await canonicalizeAllowedRouteCodes(b.allowedRouteCodes);
      if (routeCodes.unknown.length) {
        return json({ error: unknownRouteCodesError(routeCodes.unknown) }, 400);
      }
      updateData.allowed_route_codes = routeCodes.codes.join(",");
    }
    if (b.allowedDirections !== undefined) {
      updateData.allowed_directions = Array.isArray(b.allowedDirections) ? b.allowedDirections.join(",") : String(b.allowedDirections);
    }
    if (b.description !== undefined) updateData.description = String(b.description ?? "");
    if (b.pointType !== undefined) updateData.point_type = normalizePointType(b.pointType);
    if (b.dermagaId !== undefined) {
      const dermagaId = await resolveDermagaUuidOrNull(b.dermagaId);
      if (b.dermagaId && !dermagaId) {
        return json({ error: "Dermaga tidak valid atau tidak ditemukan" }, 400);
      }
      updateData.dermaga_id = dermagaId;
    }
    // Dashboard admin selalu mengirim `enabled: true` (tidak ada kontrol
    // nonaktif di UI) dan itu harus tersimpan sebagai 1. Mobile tetap boleh
    // mengirim `false` untuk menonaktifkan titik.
    if (b.enabled !== undefined) updateData.enabled = enabledFlagToInt(b.enabled);

    if (Object.keys(updateData).length) {
      const { error } = await db.from("geofences").update(updateData).eq("id", id);
      if (error) throw error;
    }
    return json({ success: true });
  } catch (error) {
    console.error("Update geofence error:", error);
    return json({ error: `Titik geofence gagal diperbarui karena galat server: ${dbDetail(error)}` }, 500);
  }
}

export async function deleteGeofence(req: Request, id: string): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const { error } = await db.from("geofences").delete().eq("id", id);
    if (error) throw error;
    return json({ success: true });
  } catch (error) {
    console.error("Delete geofence error:", error);
    return json({ error: `Titik geofence gagal dihapus karena galat server: ${dbDetail(error)}` }, 500);
  }
}
