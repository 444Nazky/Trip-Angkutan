// Reports handlers (port of backend/src/routes/reports.js) — admin only.
import { db, json, requireAdmin } from "../_shared.ts";
import { wibDateRange, wibLastDaysRange } from "../_dateRange.ts";
import { buildXlsx, type XlsxSheet } from "./xlsx.ts";
import {
  resolveTariff,
  hasColumn,
  normalizeCategory,
  type TariffSource,
} from "./tariffRules.ts";

// Perhitungan batasnya ada di _dateRange.ts supaya ikut WIB (+07:00).
// Kalau klien lama lupa mengirim tanggal, pakai 15 hari terakhir — jangan
// menyapu seluruh riwayat trip.
function dateRange(url: URL): { start: string; end: string } {
  const range = wibDateRange(url);
  if (range.start && range.end) return { start: range.start, end: range.end };
  return wibLastDaysRange(15);
}

// Kategori operasional kendaraan (bukan Golongan master tarif I..V).
const OPERATIONAL_CATEGORIES = ["Internal", "Eksternal", "Lokal"];

// Normalisasi nilai golongan pada tabel vehicles menjadi kategori operasional.
// (Data lawas: kolom `golongan` sempat berisi kategori, bukan gol master I..V.)
function normalizeLegacyCategory(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith("internal")) return "Internal";
  if (s.startsWith("eksternal")) return "Eksternal";
  if (s.startsWith("lokal")) return "Lokal";
  return null;
}

// Id dermaga/rute bertipe uuid di database — divalidasi sebelum dipakai query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Status plat pada tabel vehicle_plates / plate_scans memakai huruf kecil.
function normalizePlateStatus(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === "internal") return "Internal";
  if (s === "eksternal") return "Eksternal";
  if (s === "lokal") return "Lokal";
  return null;
}

// Samakan bentuk nomor plat agar bisa dibandingkan antar tabel.
function plateKey(raw: unknown): string {
  return String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Ambil kategori operasional per plat dari hasil pemindaian plat terbaru.
// Sumber urutan: plate_scans (paling baru) -> vehicle_plates (master plat).
async function fetchPlateCategories(plates: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const keys = [...new Set(plates.map(plateKey).filter(Boolean))];
  if (!keys.length) return map;

  const { data: scans } = await db
    .from("plate_scans")
    .select("*")
    .limit(5000);

  const latest = new Map<string, { status: string; at: string }>();
  for (const row of (scans ?? []) as any[]) {
    const key = plateKey(row.plate);
    const status = normalizePlateStatus(row.status);
    if (!key || !status) continue;
    const at = String(row.created_at ?? row.scanned_at ?? row.checked_at ?? "");
    const prev = latest.get(key);
    if (!prev || at > prev.at) latest.set(key, { status, at });
  }
  for (const [key, v] of latest) map.set(key, v.status);

  const { data: masterPlates } = await db
    .from("vehicle_plates")
    .select("plate, status")
    .limit(5000);

  for (const row of (masterPlates ?? []) as any[]) {
    const key = plateKey(row.plate);
    const status = normalizePlateStatus(row.status);
    if (!key || !status) continue;
    if (!map.has(key)) map.set(key, status);
  }

  return map;
}

// Cocokkan filter golongan: bandingkan kategori operasional, atau nilai mentah
// bila memang kategori lawas (mis. "V") yang dipilih.
function matchesGolongan(raw: unknown, target: string): boolean {
  const t = String(target ?? "").trim().toLowerCase();
  if (!t) return true;
  const norm = normalizeLegacyCategory(raw);
  if (norm) return norm.toLowerCase() === t;
  return String(raw ?? "").trim().toLowerCase() === t;
}

// ── Perhitungan tarif laporan ────────────────────────────────────────────────
//
// ATURAN HARGA LAPORAN: harga yang ditampilkan untuk sebuah trip ADALAH harga
// yang tercatat ketika trip itu dikirim (snapshot di vehicles.tariff_amount).
//
// Admin boleh mengubah tarif kapan saja, tetapi perubahan itu hanya berlaku
// untuk trip SELANJUTNYA. Trip yang sudah terkirim tetap memakai harga
// lamanya.
//
// Contoh: tarif 50.000 berlaku sampai 31 Desember. 2 Januari admin mengubahnya
// jadi 75.000. Trip yang dikirim 1 Januari tetap tercatat Rp 50.000; trip yang
// dikirim 2 Januari tercatat Rp 75.000.
//
// Karena itu laporan TIDAK lagi menghitung ulang tarif memakai master/region
// yang berlaku SEKARANG. Tarif terkini hanya dipakai:
//   - saat INSERT trip (menentukan harga snapshot), dan
//   - untuk baris lawas yang sama sekali tidak punya harga tersimpan
//     (fallback supaya laporan tidak ikut jadi Rp 0).

interface EffectiveTariff {
  amount: number;
  source: TariffSource;
}

/**
 * Ambil harga snapshot yang tersimpan pada baris kendaraan.
 *
 * Mengembalikan null HANYA kalau baris itu benar-benar tidak punya informasi
 * harga (data lawas sebelum tarif_amount terisi) — pemanggil lalu memakai
 * tarif yang berlaku sekarang sebagai gantinya.
 */
export function snapshotTariff(vehicle: any): EffectiveTariff | null {
  const stored = Number(vehicle?.tariff_amount ?? 0) || 0;
  const raw = String(vehicle?.tarif_source ?? "").trim();
  const source = raw as TariffSource;

  // Harga tersimpan > 0 -> inilah harga saat trip dikirim. Dipakai apa adanya,
  // berapa pun harga master/region yang berlaku sekarang.
  if (stored > 0) {
    // "tanpa-tarif" + nominal > 0 berarti nominalnya datang dari perangkat
    // petugas (server tidak punya sumber harga) -> tetap harga saat dikirim.
    return {
      amount: stored,
      source: source && source !== "tanpa-tarif" ? source : "snapshot",
    };
  }
  // Harga 0 yang sudah berlabel (mis. "internal") -> memang gratis / tanpa
  // tarif ketika trip dikirim. Jangan diisi ulang dengan tarif yang lebih baru.
  if (source) return { amount: 0, source };
  return null;
}

/**
 * Hitung tarif efektif untuk satu baris kendaraan.
 * Mengembalikan null bila tidak ada sumber harga (pemanggil pakai nilai lama).
 */
async function effectiveTariff(
  vehicle: any,
  regionId: string | null,
  kategori: string | null,
): Promise<EffectiveTariff | null> {
  const resolved = await resolveTariff({
    vehicleType: vehicle.vehicle_type,
    hasLoad: Number(vehicle.has_load) > 0,
    golongan: vehicle.golongan,
    kategori,
    regionId,
  });
  if (resolved.source === "tanpa-tarif") return null;
  return { amount: resolved.amount, source: resolved.source };
}

// GET /reports/summary
export async function summary(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const range = dateRange(url);

    let tripQuery = db.from("trips").select("id", { count: "exact", head: true });
    let vehicleQuery = db
      .from("vehicles")
      .select("id", { count: "exact", head: true })
      .not("trip_id", "is", null);
    let revenueQuery = db.from("vehicles").select("tariff_amount").not("trip_id", "is", null);

    if (range.start && range.end) {
      tripQuery = tripQuery.gte("created_at", range.start).lte("created_at", range.end);
      vehicleQuery = vehicleQuery.gte("created_at", range.start).lte("created_at", range.end);
      revenueQuery = revenueQuery.gte("created_at", range.start).lte("created_at", range.end);
    }

    const [tripResult, vehicleResult, revenueResult] = await Promise.all([tripQuery, vehicleQuery, revenueQuery]);

    // Jangan pernah menampilkan angka 0 karena query gagal: itu terlihat
    // seperti "tidak ada data" padahal datanya ada.
    const queryError = tripResult.error ?? vehicleResult.error ?? revenueResult.error;
    if (queryError) {
      console.error("Summary query error:", queryError);
      return json({ error: "Failed to fetch summary" }, 500);
    }

    return json({
      totalTrips: tripResult.count || 0,
      totalVehicles: vehicleResult.count || 0,
      totalRevenue: (revenueResult.data ?? []).reduce((s: number, v: any) => s + (v.tariff_amount || 0), 0),
    });
  } catch (error) {
    console.error("Summary error:", error);
    return json({ error: "Failed to fetch summary" }, 500);
  }
}

// GET /reports/trips
export async function tripsReport(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const range = dateRange(url);
    const regionId = url.searchParams.get("regionId");
    const dermagaId = url.searchParams.get("dermagaId");
    const routeId = url.searchParams.get("routeId");
    const status = url.searchParams.get("status");
    const golongan = url.searchParams.get("golongan");
    const vehicleType = url.searchParams.get("vehicleType");
    const route = url.searchParams.get("route");
    const muatan = url.searchParams.get("muatan"); // ada | tanpa (status muatan kendaraan)
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();

    if (dermagaId && !UUID_RE.test(dermagaId)) return json({ error: "dermagaId tidak valid" }, 400);
    if (routeId && !UUID_RE.test(routeId)) return json({ error: "routeId tidak valid" }, 400);

    // Laporan tidak boleh terpotong diam-diam di 1.000 trip. Ambil per
    // halaman sampai habis; urutan created_at + id membuat offset stabil.
    const PAGE_SIZE = 1000;
    const fetched: any[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      let page = db
        .from("trips")
        .select("*, officers(name), regions(name, code), dermagas(name, code), routes(name, route_from, route_to)")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (range.start && range.end) page = page.gte("created_at", range.start).lte("created_at", range.end);
      if (regionId) page = page.eq("region_id", regionId);
      if (dermagaId) page = page.eq("dermaga_id", dermagaId);
      if (status) page = page.eq("status_muatan", status);

      const { data: rows, error } = await page;
      if (error) throw error;
      const batch = rows ?? [];
      fetched.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    let trips = fetched;

    // Filter Rute: trip lawas tidak punya route_id (kolom selalu NULL), jadi
    // selain cocok lewat route_id, trip juga cocok lewat identitas rute yang
    // benar-benar tersimpan: route_from + route_to + dermaga_id.
    if (routeId) {
      const { data: routeRows, error: routeError } = await db
        .from("routes")
        .select("id, route_from, route_to, dermaga_id")
        .eq("id", routeId)
        .limit(1);
      if (routeError) throw routeError;
      const route = (routeRows ?? [])[0];
      if (!route) return json([]); // Rute tidak ada -> bukan error, memang tidak ada trip.
      const from = String(route.route_from ?? "").trim().toUpperCase();
      const to = String(route.route_to ?? "").trim().toUpperCase();
      const dock = String(route.dermaga_id ?? "");
      trips = trips.filter((t: any) => {
        if (t.route_id) return String(t.route_id) === routeId;
        return String(t.route_from ?? "").trim().toUpperCase() === from
            && String(t.route_to ?? "").trim().toUpperCase() === to
            && String(t.dermaga_id ?? "") === dock;
      });
    }

    const tripIds = trips.map((t: any) => t.id);
    let vehicles: any[] = [];

    if (tripIds.length) {
      // URL PostgREST punya batas panjang; 1.000 UUID dalam satu `in()` bisa
      // ditolak. Kirim per 100 dan JANGAN diamkan galatnya.
      const CHUNK_SIZE = 100;
      for (let i = 0; i < tripIds.length; i += CHUNK_SIZE) {
        const chunk = tripIds.slice(i, i + CHUNK_SIZE);
        const { data: tvData, error: tvError } = await db
          .from("trip_vehicles")
          .select("trip_id, vehicles(*)")
          .in("trip_id", chunk);
        if (tvError) throw tvError;
        vehicles.push(...(tvData ?? []).map((tv: any) => ({ ...tv.vehicles, trip_id: tv.trip_id })));
      }
    }

    // Kategori operasional kendaraan (Internal / Eksternal / Lokal).
    // Urutan sumber:
    //   1. kolom vehicles.kategori  -> yang dipilih petugas di aplikasi
    //   2. pindaian plat terbaru    -> workaround untuk trip lama
    //   3. kolom vehicles.golongan  -> data lawas
    const hasKategoriCol = await hasColumn("vehicles", "kategori");
    const plateCategories = hasKategoriCol
      ? new Map<string, string>()
      : await fetchPlateCategories(vehicles.map((v: any) => v.no_polisi));

    vehicles = vehicles.map((v) => {
      const fromColumn = hasKategoriCol ? normalizeCategory(v.kategori) : null;
      const fromScan = plateCategories.get(plateKey(v.no_polisi)) ?? null;
      const stored = normalizeLegacyCategory(v.golongan);
      return { ...v, kategori: fromColumn ?? fromScan ?? stored };
    });

    // Harga yang ditampilkan = harga yang tercatat saat trip dikirim.
    // Master/region yang berlaku SEKARANG tidak boleh menimpa harga trip
    // lama; perubahan tarif hanya berlaku untuk trip selanjutnya.
    // Row lawas tanpa harga tersimpan -> pakai tarif terkini (fallback).
    const regionByTrip = new Map<string, string>(
      trips.map((t: any) => [t.id, String(t.region_id ?? "")]),
    );

    vehicles = await Promise.all(vehicles.map(async (v) => {
      const snap = snapshotTariff(v);
      if (snap) {
        return {
          ...v,
          tariff_amount: snap.amount,
          tarif_source: snap.source,
          // Nilai master saat trip dicatat (audit trail).
          tariff_amount_saved: v.tariff_amount ?? null,
        };
      }
      // Tidak ada sumber harga -> pertahankan nominal lama (bukan 0).
      const calc = await effectiveTariff(v, regionByTrip.get(v.trip_id) ?? null, v.kategori);
      if (!calc) {
        return { ...v, tarif_source: "tanpa-tarif" };
      }
      return {
        ...v,
        tariff_amount: calc.amount,
        tarif_source: calc.source,
        // Nilai master saat trip dicatat (audit trail).
        tariff_amount_saved: v.tariff_amount ?? null,
      };
    }));


    let filtered = vehicles;
    if (golongan) filtered = filtered.filter((v) => matchesGolongan(v.kategori, golongan));
    if (vehicleType) filtered = filtered.filter((v) => v.vehicle_type === vehicleType);
    if (muatan === "ada") filtered = filtered.filter((v) => Number(v.has_load) > 0);
    if (muatan === "tanpa") filtered = filtered.filter((v) => !Number(v.has_load));

    // Pencarian bebas: cocok di tingkat trip (no trip, petugas, rute, wilayah)
    // atau di tingkat kendaraan (plat, jenis, kategori).
    if (q) {
      const tripMeta = new Map<string, string[]>();
      for (const t of trips as any[]) {
        tripMeta.set(t.id, [
          t.no_trip,
          t.officer_name ?? t.officers?.name,
          t.route_from,
          t.route_to,
          t.route_from_name,
          t.route_to_name,
          t.regions?.name,
          t.regions?.code,
        ].map((x) => String(x ?? "").toLowerCase()));
      }
      filtered = filtered.filter((v) => {
        const tripHit = (tripMeta.get(v.trip_id) || []).some((x) => x.includes(q));
        if (tripHit) return true;
        return [v.no_polisi, v.vehicle_type, v.golongan, v.kategori]
          .map((x) => String(x ?? "").toLowerCase())
          .some((x) => x.includes(q));
      });
    }

    const vehiclesByTrip = new Map<string, any[]>();
    for (const v of filtered) {
      if (!vehiclesByTrip.has(v.trip_id)) vehiclesByTrip.set(v.trip_id, []);
      vehiclesByTrip.get(v.trip_id)!.push(v);
    }

    let result = trips.map((t: any) => {
      const tv = vehiclesByTrip.get(t.id) ?? [];
      // Semua foto: bukti trip + swafoto petugas + foto tiap kendaraan
      const allPhotos = [
        ...tv.map((v: any) => v.foto_path).filter(Boolean),
        t.foto_kosong_path,
        t.selfie_path,
        t.proof_path,
      ].filter(Boolean);

      return {
        ...t,
        officer_name: t.officer_name ?? t.officers?.name ?? null,
        region_name: t.regions?.name,
        region_code: t.regions?.code,
        dermaga_name: t.dermagas?.name ?? null,
        dermaga_code: t.dermagas?.code ?? null,
        route_name: t.routes?.name ?? null,
        vehicles: tv,
        vehicle_count: tv.length,
        trip_revenue: tv.reduce((s: number, v: any) => s + (v.tariff_amount || 0), 0),
        all_photos: allPhotos,
        trip_photo: t.foto_kosong_path,
        selfie_photo: t.selfie_path ?? null,
        proof_photo: t.proof_path ?? null,
      };
    });

    if (route) {
      const upperRoute = route.toUpperCase();
      result = result.filter(
        (t: any) =>
          (t.route_from && t.route_from.toUpperCase().includes(upperRoute)) ||
          (t.route_to && t.route_to.toUpperCase().includes(upperRoute)),
      );
    }

    // Filter golongan/jenis kendaraan: trip yang tidak punya satu pun
    // kendaraan cocok tidak boleh ikut (dulu muncul sebagai grup 0 unit /
    // baris "tanpa kendaraan" yang membingungkan).
    if (golongan || vehicleType) {
      result = result.filter((t: any) => Number(t.vehicle_count) > 0);
    }

    const response = json(result);
    // Bukti beban payload untuk panel statistik server (tanpa mengirim ulang
    // seluruh JSON hanya untuk menghitung ukuran).
    response.headers.set("X-Row-Count", String(result.length));
    return response;
  } catch (error) {
    console.error("Report error:", error);
    return json({ error: "Failed to fetch report" }, 500);
  }
}

// GET /reports/trips/filters
export async function tripFilters(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    // Opsi filter diambil dari MASTER data, bukan dari trip yang sudah
    // terkirim: menu harus menampilkan semua pilihan yang sah meskipun belum
    // ada satu pun trip dengan kategori itu (mis. jenis kendaraan yang belum
    // pernah dipakai). Tidak ada opsi karangan — semua baris benar-benar ada
    // di database.
    const { data: typeRows, error: typeError } = await db
      .from("vehicle_types")
      .select("name")
      .eq("is_active", 1)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (typeError) throw typeError;
    const vehicleTypes = [...new Set((typeRows ?? [])
      .map((t: any) => String(t.name ?? "").trim())
      .filter(Boolean))];

    const { data: dermagaRows, error: dermagaError } = await db
      .from("dermagas")
      .select("id, name, code, regions(name, code)")
      .order("name", { ascending: true });
    if (dermagaError) throw dermagaError;
    const dermagas = (dermagaRows ?? []).map((d: any) => ({
      id: d.id,
      name: d.name,
      code: d.code,
      region_name: d.regions?.name ?? null,
      region_code: d.regions?.code ?? null,
    }));

    const { data: routeRows, error: routeError } = await db
      .from("routes")
      .select("id, name, route_from, route_to, dermaga_id, dermagas(name, code)")
      .order("route_from", { ascending: true })
      .order("route_to", { ascending: true });
    if (routeError) throw routeError;
    const routes = (routeRows ?? [])
      .map((r: any) => ({
        id: r.id,
        name: r.name,
        route_from: r.route_from,
        route_to: r.route_to,
        dermaga_id: r.dermaga_id,
        dermaga_name: r.dermagas?.name ?? null,
        dermaga_code: r.dermagas?.code ?? null,
      }))
      .sort((a: any, b: any) =>
        String(a.dermaga_name ?? "").localeCompare(String(b.dermaga_name ?? ""))
        || String(a.route_from ?? "").localeCompare(String(b.route_from ?? ""))
        || String(a.route_to ?? "").localeCompare(String(b.route_to ?? "")));

    // Selalu kembalikan tiga kategori operasional, urut Internal - Eksternal - Lokal.
    const golongan = OPERATIONAL_CATEGORIES.slice();

    return json({ golongan, vehicleTypes, dermagas, routes });
  } catch (error) {
    console.error("Filters error:", error);
    return json({ error: "Failed to fetch filter options" }, 500);
  }
}

// ── Ekspor spreadsheet sisi server (fallback) ────────────────────────────────
//
// GET /reports/trips/export memakai filter & kolom data yang SAMA dengan
// GET /reports/trips (datanya diambil lewat tripsReport, bukan query ulang),
// lalu membungkusnya menjadi .xlsx dua sheet: "Laporan Trip dan Kendaraan"
// + "Rekap Trip". Setiap sheet diawali blok header yang sama:
// judul → dicetak → rentang → filter → ringkasan → tabel data.

export interface TripExportMetaInput {
  /** Label rentang untuk judul & baris rentang, mis. "1 Jan 2026 s/d 5 Jan 2026". */
  rangeTitle: string;
  /** Label tanggal ekspor hari ini, mis. "10 Desember 2026". */
  exportDate: string;
  /** Label waktu unduh, mis. "10 Desember 2026, 14.30.05 WIB". */
  printedAt: string;
  dermaga: string;
  route: string;
  vehicleType: string;
  golongan: string;
  muatan: string;
  lastSync: string;
  totalTrip: number;
  totalUnit: number;
}

/** Blok header di atas setiap sheet ekspor. Teks singkat & padat. */
export function buildTripExportMeta(m: TripExportMetaInput): (string | number | null)[][] {
  return [
    [`Laporan data trip tanggal ${m.rangeTitle}. Diekspor pada tanggal ${m.exportDate}`],
    ["Dicetak", m.printedAt],
    ["Rentang Tanggal", m.rangeTitle],
    ["Filter Dermaga", m.dermaga],
    ["Filter Rute", m.route],
    ["Filter Jenis Kendaraan", m.vehicleType],
    ["Filter Golongan", m.golongan],
    ["Filter Status Muatan", m.muatan],
    ["Sinkron Terakhir", m.lastSync],
    ["Jumlah Trip", m.totalTrip],
    ["Jumlah Unit", m.totalUnit],
    [],
  ];
}

/** "2026-01-05" -> "5 Januari 2026". Deterministik: hitung via UTC + format WIB. */
function tanggalId(isoDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay.trim());
  if (!m) return isoDay;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

/** "2026-01-05" & "2026-01-05" -> "5 Januari 2026"; beda -> "A s/d B". */
function rentangTitle(startDay: string, endDay: string): string {
  if (!startDay && !endDay) return "Semua tanggal";
  const a = startDay ? tanggalId(startDay) : "Awal";
  const b = endDay ? tanggalId(endDay) : "Akhir";
  return a === b ? a : `${a} s/d ${b}`;
}

function wibDayKey(raw: unknown): string {
  const s = String(raw ?? "");
  if (!s) return "";
  const iso = /Z|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
}

/** "05/01/2026" + "14:30" dari timestamptz, selalu zona WIB. */
function wibDateTime(raw: unknown): { date: string; time: string } {
  const s = String(raw ?? "");
  if (!s) return { date: "-", time: "-" };
  const iso = /Z|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: s.slice(0, 10), time: "" };
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("day")}/${get("month")}/${get("year")}`, time: `${get("hour")}:${get("minute")}` };
}

/** Label kategori operasional satu kendaraan (samakan dengan klien). */
function exportGolongan(vehicle: any): string {
  const resolved = String(vehicle?.kategori ?? "").trim();
  if (resolved) return resolved;
  const raw = String(vehicle?.golongan ?? "").trim();
  const low = raw.toLowerCase();
  if (low.startsWith("internal")) return "Internal";
  if (low.startsWith("eksternal")) return "Eksternal";
  if (low.startsWith("lokal")) return "Lokal";
  return raw || "-";
}

function placePair(name?: unknown, code?: unknown): string {
  const n = String(name ?? "").trim();
  const c = String(code ?? "").trim();
  if (n) return c ? `${n} (${c})` : n;
  return c || "-";
}

/** Durasi operasional: rute dipilih -> Kirim Trip (bukan waktu sinkron server). */
function exportDuration(trip: any): string {
  const start = Date.parse(trip.started_at ?? "");
  const end = Date.parse(trip.completed_at ?? "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "-";
  const total = Math.floor((end - start) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}j ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}d`;
  return `${s}d`;
}

const LAPORAN_COLUMNS = [
  "No Trip", "Tanggal", "Jam Server (WIB)", "Waktu Input (WIB)", "Jam Kirim (WIB)",
  "Durasi", "Tempat / Wilayah", "Rute Asal", "Rute Tujuan", "Petugas",
  "No. Polisi", "Jenis Kendaraan", "Golongan", "Status Muatan", "Tarif (Rp)",
  "Foto", "Lokasi",
];

const REKAP_COLUMNS = [
  "Golongan", "Jenis Kendaraan", "Tanpa Muatan", "Dengan Muatan",
  "Total Kendaraan", "Total Pendapatan (Rp)",
];

// Urutan rekap mengikuti klien: Internal, Lokal, Eksternal, lalu alfabet.
const REKAP_GOL_ORDER = ["Internal", "Lokal", "Eksternal"];

// GET /reports/trips/export — unduh .xlsx (butuh admin).
export async function tripsExport(req: Request, url: URL): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);

    const params = url.searchParams;
    const dermagaId = params.get("dermagaId");
    const routeId = params.get("routeId");
    const vehicleType = (params.get("vehicleType") || "").trim();
    const golongan = (params.get("golongan") || "").trim();
    const muatan = (params.get("muatan") || "").trim().toLowerCase();

    // Data + filter SAMA dengan laporan JSON — jangan query ulang sendiri.
    const report = await tripsReport(req, url);
    if (report.status !== 200) return report;
    const trips = (await report.json()) as any[];

    // Label filter terapan ("Semua" bila tidak difilter).
    let dermagaLabel = "Semua";
    if (dermagaId) {
      try {
        const { data } = await db.from("dermagas").select("id, name, code").eq("id", dermagaId).limit(1);
        const d = (data ?? [])[0] as any;
        dermagaLabel = d ? placePair(d.name, d.code) : dermagaId;
      } catch {
        dermagaLabel = dermagaId;
      }
    }
    let routeLabel = "Semua";
    if (routeId) {
      try {
        const { data } = await db.from("routes").select("id, name, route_from, route_to").eq("id", routeId).limit(1);
        const r = (data ?? [])[0] as any;
        routeLabel = r ? (String(r.name ?? "").trim() || [r.route_from, r.route_to].filter(Boolean).join(" → ") || routeId) : routeId;
      } catch {
        routeLabel = routeId;
      }
    }
    const muatanLabel = muatan === "ada" ? "Ada Muatan" : muatan === "tanpa" ? "Tanpa Muatan" : "Semua";

    // Tanggal tampil = filter yang dikirim klien (sama seperti label klien).
    const startDay = (params.get("startDate") || "").trim();
    const endDay = (params.get("endDate") || "").trim();
    const title = rentangTitle(startDay, endDay);

    const now = new Date();
    const exportDate = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(now);
    const printedAt = `${exportDate}, ${new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(now).replace(/\./g, ":")} WIB`;

    const totalTrip = trips.length;
    const totalUnit = trips.reduce((n: number, t: any) => n + Number(t.vehicle_count ?? (t.vehicles?.length ?? 0)), 0);
    const totalRevenue = trips.reduce((s: number, t: any) => s + Number(t.trip_revenue ?? 0), 0);
    const latest = trips.map((t: any) => String(t.created_at ?? "")).filter(Boolean).sort().pop() ?? "";
    const lastSync = latest
      ? (() => {
        const w = wibDateTime(latest);
        return `${tanggalId(wibDayKey(latest))} · ${w.time} WIB`;
      })()
      : "-";

    const meta = buildTripExportMeta({
      rangeTitle: title,
      exportDate,
      printedAt,
      dermaga: dermagaLabel,
      route: routeLabel,
      vehicleType: vehicleType || "Semua",
      golongan: golongan || "Semua",
      muatan: muatanLabel,
      lastSync,
      totalTrip,
      totalUnit,
    });

    // ── Sheet 1: satu baris per unit kendaraan ──────────────────────────────
    const body: (string | number | null)[][] = [];
    for (const t of trips) {
      for (const v of (t.vehicles ?? []) as any[]) {
        const stamp = wibDateTime(t.created_at);
        const input = wibDateTime(t.started_at);
        const complete = wibDateTime(t.completed_at);
        const lat = Number(v.latitude);
        const lng = Number(v.longitude);
        body.push([
          t.no_trip,
          stamp.date,
          stamp.time,
          input.time === "-" && !t.started_at ? "-" : input.time,
          complete.time === "-" && !t.completed_at ? "-" : complete.time,
          exportDuration(t),
          t.region_name || t.region_code || "-",
          placePair(t.route_from_name, t.route_from),
          placePair(t.route_to_name, t.route_to),
          t.officer_name || "-",
          v.no_polisi,
          v.vehicle_type || "-",
          exportGolongan(v),
          Number(v.has_load) > 0 ? "Ada Muatan" : "Tanpa Muatan",
          Number(v.tariff_amount || 0),
          v.foto_path || null,
          Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? `${v.latitude}, ${v.longitude}` : null,
        ]);
      }
    }

    const sheetLaporan: XlsxSheet = {
      name: "Laporan Trip dan Kendaraan",
      rows: [
        ...meta,
        LAPORAN_COLUMNS,
        ...body,
        [],
        ["TOTAL", `${totalTrip} trip - ${totalUnit} unit`, "", "", "", "", "", "", "", "", "", "", "", "", totalRevenue, "", ""],
      ],
    };

    // ── Sheet 2: rekap per golongan & jenis ──────────────────────────────────
    const groups = new Map<string, Map<string, { jenis: string; loaded: number; empty: number; total: number; revenue: number }>>();
    for (const t of trips) {
      for (const v of (t.vehicles ?? []) as any[]) {
        const g = exportGolongan(v);
        const jenis = String(v.vehicle_type || "-").trim() || "-";
        if (!groups.has(g)) groups.set(g, new Map());
        const rows = groups.get(g)!;
        if (!rows.has(jenis)) rows.set(jenis, { jenis, loaded: 0, empty: 0, total: 0, revenue: 0 });
        const row = rows.get(jenis)!;
        if (Number(v.has_load) > 0) row.loaded++;
        else row.empty++;
        row.total++;
        row.revenue += Number(v.tariff_amount || 0);
      }
    }
    for (const g of REKAP_GOL_ORDER) {
      if (!groups.has(g)) groups.set(g, new Map());
    }
    const ordered = [...groups.entries()].sort((a, b) => {
      const oa = REKAP_GOL_ORDER.includes(a[0]) ? REKAP_GOL_ORDER.indexOf(a[0]) : REKAP_GOL_ORDER.length;
      const ob = REKAP_GOL_ORDER.includes(b[0]) ? REKAP_GOL_ORDER.indexOf(b[0]) : REKAP_GOL_ORDER.length;
      return oa - ob || a[0].localeCompare(b[0]);
    });
    const rekapBody: (string | number | null)[][] = [];
    let gLoaded = 0;
    let gEmpty = 0;
    let gTotal = 0;
    let gRevenue = 0;
    for (const [g, rows] of ordered) {
      const list = [...rows.values()].sort((a, b) => a.jenis.localeCompare(b.jenis));
      for (const r of list) rekapBody.push([g, r.jenis, r.empty, r.loaded, r.total, r.revenue]);
      const loaded = list.reduce((n, r) => n + r.loaded, 0);
      const empty = list.reduce((n, r) => n + r.empty, 0);
      const total = list.reduce((n, r) => n + r.total, 0);
      const revenue = list.reduce((n, r) => n + r.revenue, 0);
      gLoaded += loaded;
      gEmpty += empty;
      gTotal += total;
      gRevenue += revenue;
      rekapBody.push(["", `Total golongan ${g.toLowerCase()}`, empty, loaded, total, revenue]);
    }

    const sheetRekap: XlsxSheet = {
      name: "Rekap Trip",
      rows: [
        ...meta,
        REKAP_COLUMNS,
        ...rekapBody,
        ["", "Total All Golongan", gEmpty, gLoaded, gTotal, gRevenue],
      ],
    };

    const bytes = buildXlsx([sheetLaporan, sheetRekap]);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(buffer, {
      status: 200,
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="laporan-trip-${day}.xlsx"`,
      },
    });
  } catch (error) {
    console.error("Export error:", error);
    return json({ error: "Failed to export report" }, 500);
  }
}
