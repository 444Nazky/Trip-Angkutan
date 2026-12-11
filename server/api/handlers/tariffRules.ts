// Resolusi tarif terpusat — SATU-SATUNYA sumber harga di backend.
//
// Dipakai oleh:
//   - /trips/complete (saat insert kendaraan) -> vehicles.tariff_amount
//   - /reports/trips   (saat baca laporan)   -> tarif_efektif per kendaraan
//
// Urutan prioritas harga (kebijakan disetujui owner):
//   1. Kategori Internal            -> Rp 0 (kendaraan internal selalu gratis)
//   2. Baris tarif region per jenis -> region_tariff_rows (region + jenis kendaraan)
//                                      Eksternal: hasLoad -> muatan_tariff,
//                                      kosong -> kosong_tariff. Lokal: lokal_tariff.
//   3. Tarif terpusat per region    -> region_tariffs (lokal / eksternal)
//   4. Nol                          -> tidak ada sumber harga (ditandai "tanpa-tarif")
//
// Setiap region punya barisnya sendiri; tidak ada fallback ke master. Region
// tanpa baris = tarif 0, dan admin mengisinya di tabel REGION.
//
// Catatan normalisasi: penulisan jenis kendaraan di admin bisa "Truck Besar"
// sedangkan label UI mobile "Truk Besar". both dinormalisasi ke kunci yang sama
// supaya lookup tidak meleset -> penyebab utama laporan "Rp 0" sebelumnya.
//
// Galat baca database TIDAK boleh berubah menjadi harga Rp 0 / daftar kosong:
// itu membuat laporan dan form mobile menampilkan "tanpa tarif" padahal
// penyebabnya server gagal membaca tabel. Semua pembacaan di bawah melempar
// galat supaya handler mengembalikan 5xx dan perangkat mempertahankan cache
// terakhir yang masih benar.

import { db, errorText } from "../_shared.ts";

/** Galat baca tarif dengan konteks tabel/region + cause asli untuk log. */
function tariffReadError(scope: string, error: unknown): Error {
  return new Error(`Gagal membaca ${scope}: ${errorText(error) || "galat database"}`, {
    cause: error,
  });
}

export interface MasterTariffRow {
  id?: string;
  golongan: string;
  vehicle_type: string;
  loaded_tariff: number;
  empty_tariff: number;
  /**
   * Nominal kategori Lokal untuk jenis ini, SUDAH mengikuti aturan server:
   * lokal_tariff per jenis bila > 0, selain itu tarif lokal flat wilayah.
   * Dipakai perangkat supaya harga yang ditampilkan sama dengan yang nanti
   * disimpan server.
   */
  lokal_tariff: number;
  description?: string | null;
  is_active?: number;
}

export interface FlatRegionTariff {
  region_id: string;
  tariff_type: "lokal" | "eksternal";
  nominal_tariff: number;
  is_active: number;
}

export type TariffSource =
  | "internal"
  | "region-row"
  | "region"
  | "tanpa-tarif"
  // Harga yang SUDAH TERSIMPAN di vehicles.tariff_amount (snapshot saat trip
  // dikirim). Dipakai laporan supaya perubahan tarif admin tidak mengubah
  // trip lama — lihat reports.snapshotTariff.
  | "snapshot";

export interface TariffResult {
  amount: number;
  source: TariffSource;
  loaded: number;
  empty: number;
}

// ── Cache master tarif & tarif region (per instance edge function) ────────────

let masterCache: { at: number; regionId: string; rows: MasterTariffRow[] } | null = null;
let regionCache: { at: number; rows: FlatRegionTariff[] } | null = null;
let overrideCache: { at: number; rows: OverrideTariffRow[] } | null = null;

// TTL cache sengaja pendek: admin yang baru saja mengubah tarif harus
// langsung terpakai untuk trip BERIKUTNYA. Cache 60 detik masih bisa membuat
// trip yang dikirim sesaat setelah perubahan ikut memakai harga lama.
const MASTER_TTL_MS = 10_000;
const REGION_TTL_MS = 10_000;

/** Buang cache tarif (dipanggil setelah admin mengubah master tarif). */
export function invalidateTariffCache(): void {
  masterCache = null;
  regionCache = null;
  overrideCache = null;
}

/**
 * Master tarif untuk mobile.
 *
 * Baris diambil dari region petugas (klaim token / officers.region_id), bukan
 * dari kode literal (dulu "BADAU") yang tidak ada lagi di database — kode
 * literal membuat lookup selalu kosong sehingga aplikasi mencatat tarif 0.
 * Pemanggil WAJIB mengirim region yang nyata; bila tidak ada, ini galat
 * (bukan daftar kosong) supaya handler mengembalikan 5xx.
 */
export async function getMasterTariffs(
  regionId?: string | null,
  force = false,
): Promise<MasterTariffRow[]> {
  const target = String(regionId ?? "").trim();
  if (!target) {
    throw new Error(
      "Tarif master tidak bisa dimuat: region petugas tidak diketahui (klaim token/officers.region_id kosong)",
    );
  }
  if (!force && masterCache && masterCache.regionId === target && Date.now() - masterCache.at < MASTER_TTL_MS) {
    return masterCache.rows;
  }

  const { data, error } = await db
    .from("region_tariff_rows")
    .select("id, vehicle_type, lokal_tariff, muatan_tariff, kosong_tariff, is_active")
    .eq("region_id", target)
    .eq("is_active", 1);
  if (error) throw tariffReadError(`baris tarif region ${target}`, error);

  // Lokal per jenis bisa 0 (belum diisi) -> server jatuh ke tarif lokal flat
  // wilayah (resolveTariff langkah 3). Selesaikan di sini juga supaya klien
  // tidak perlu tahu dua sumber itu dan tidak menampilkan harga berbeda.
  const flats = await getRegionTariffs();
  const flatLokal = flats.find(
    (r) => r.region_id === target && r.tariff_type === "lokal" && r.is_active === 1,
  )?.nominal_tariff ?? 0;

  const rows = ((data ?? []) as any[]).map((t) => {
    const perType = Number(t.lokal_tariff ?? 0) || 0;
    return {
      id: t.id,
      golongan: "",
      vehicle_type: String(t.vehicle_type ?? ""),
      loaded_tariff: Number(t.muatan_tariff ?? 0) || 0,
      empty_tariff: Number(t.kosong_tariff ?? 0) || 0,
      lokal_tariff: perType > 0 ? perType : flatLokal,
      description: null,
      is_active: t.is_active ?? 1,
    };
  });
  masterCache = { at: Date.now(), regionId: target, rows };
  return rows;
}

export async function getRegionTariffs(force = false): Promise<FlatRegionTariff[]> {
  if (!force && regionCache && Date.now() - regionCache.at < REGION_TTL_MS) {
    return regionCache.rows;
  }
  const { data, error } = await db
    .from("region_tariffs")
    .select("region_id, tariff_type, nominal_tariff, is_active");
  // Jangan sajikan cache lama seolah-olah pembacaan berhasil: kegagalan DB
  // harus terlihat oleh handler (5xx) supaya perangkat berhenti memakai
  // jawaban ini, bukan menyimpan angka 0 sebagai "tarif resmi".
  if (error) throw tariffReadError("tarif region", error);
  const rows = ((data ?? []) as any[]).map((r) => ({
    region_id: String(r.region_id ?? ""),
    tariff_type: (String(r.tariff_type ?? "").toLowerCase() === "eksternal"
      ? "eksternal"
      : "lokal") as "lokal" | "eksternal",
    nominal_tariff: Number(r.nominal_tariff ?? 0) || 0,
    is_active: Number(r.is_active ?? 0) || 0,
  }));
  regionCache = { at: Date.now(), rows };
  return rows;
}

// ── Baris override tarif region (region_tariff_rows) ─────────────────────────

export interface OverrideTariffRow {
  region_id: string;
  vehicle_type: string;
  lokal_tariff: number;
  muatan_tariff: number;
  kosong_tariff: number;
  is_active: number;
}

export async function getRegionTariffOverrides(force = false): Promise<OverrideTariffRow[]> {
  if (!force && overrideCache && Date.now() - overrideCache.at < REGION_TTL_MS) {
    return overrideCache.rows;
  }
  const { data, error } = await db
    .from("region_tariff_rows")
    .select("region_id, vehicle_type, lokal_tariff, muatan_tariff, kosong_tariff, is_active");
  if (error) throw tariffReadError("baris tarif region", error);
  const rows = ((data ?? []) as any[]).map((r) => ({
    region_id: String(r.region_id ?? ""),
    vehicle_type: String(r.vehicle_type ?? ""),
    lokal_tariff: Number(r.lokal_tariff ?? 0) || 0,
    muatan_tariff: Number(r.muatan_tariff ?? 0) || 0,
    kosong_tariff: Number(r.kosong_tariff ?? 0) || 0,
    is_active: Number(r.is_active ?? 0) || 0,
  }));
  overrideCache = { at: Date.now(), rows };
  return rows;
}

// ── Normalisasi kategori operasional ──────────────────────────────────────────

export const OPERATIONAL_CATEGORIES = ["Internal", "Eksternal", "Lokal"] as const;

export type OperationalCategory = (typeof OPERATIONAL_CATEGORIES)[number];

/** Kategori dari plat/plat scan memakai huruf kecil (internal/lokal/eksternal). */
export function normalizeCategory(raw: unknown): OperationalCategory | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith("internal")) return "Internal";
  if (s.startsWith("eksternal")) return "Eksternal";
  if (s.startsWith("lokal")) return "Lokal";
  return null;
}

/** Kunci perbandingan jenis kendaraan.
 * "Truck Besar" / "TruckBesar" / "Truk Besar" -> "trukbesar"
 */
export function normalizeVehicleType(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/truck/g, "truk")
    .replace(/[^a-z0-9]/g, "");
}

/** Samakan golongan (I/ii/ "3 ") agar lookup tidak miss karena format. */
export function normalizeGolongan(raw: unknown): string {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return "";
  const roman: Record<string, string> = { i: "i", ii: "ii", iii: "iii", iv: "iv", v: "v" };
  if (roman[s]) return roman[s];
  const n = Number(s);
  if (Number.isInteger(n) && n >= 1 && n <= 5) return ["i", "ii", "iii", "iv", "v"][n - 1];
  return s;
}

// ── Resolver tarif ────────────────────────────────────────────────────────────

export interface ResolveTariffInput {
  vehicleType: string;
  hasLoad: boolean;
  /** @deprecated golongan sudah tidak dipakai; dipertahankan agar pemanggil lama tetap kompatibel. */
  golongan?: string | null;
  /** Kategori operasional kendaraan (Internal / Eksternal / Lokal). */
  kategori?: string | null;
  /** Region tempat trip dicatat — dipakai untuk tarif terpusat per region. */
  regionId?: string | null;
}

export interface ResolvedTariff extends TariffResult {
  /** Kategori final yang dipakai (Internal -> 0). */
  category: OperationalCategory | null;
}

export async function resolveTariff(input: ResolveTariffInput): Promise<ResolvedTariff> {
  const category = normalizeCategory(input.kategori);
  const vehicleType = String(input.vehicleType ?? "").trim();
  const hasLoad = !!input.hasLoad;
  const wantType = normalizeVehicleType(vehicleType);

  // 1. Internal selalu gratis.
  if (category === "Internal") {
    return { amount: 0, source: "internal", loaded: 0, empty: 0, category };
  }

  // 2. Baris tarif region untuk jenis kendaraan ini (satu baris per region+jenis).
  if (input.regionId) {
    const overrides = await getRegionTariffOverrides();
    const hit = overrides.find(
      (o) =>
        o.region_id === String(input.regionId) &&
        o.is_active === 1 &&
        (wantType ? normalizeVehicleType(o.vehicle_type) === wantType : true),
    );
    if (hit && category === "Lokal") {
      // Tarif lokal per jenis. 0 = belum diisi -> pakai nilai flat di langkah 3.
      const lokal = Number(hit.lokal_tariff ?? 0) || 0;
      if (lokal > 0) {
        return { amount: lokal, source: "region-row", loaded: lokal, empty: lokal, category };
      }
    } else if (hit) {
      const loaded = Number(hit.muatan_tariff ?? 0) || 0;
      const empty = Number(hit.kosong_tariff ?? 0) || 0;
      return {
        amount: hasLoad ? loaded : empty,
        source: "region-row",
        loaded,
        empty,
        category,
      };
    }
  }

  // 3. Tarif terpusat per region (kategori lokal / eksternal, region aktif).
  if (category && input.regionId) {
    const regions = await getRegionTariffs();
    const wanted = category === "Lokal" ? "lokal" : "eksternal";
    const hit = regions.find(
      (r) => r.region_id === String(input.regionId) && r.tariff_type === wanted && r.is_active === 1,
    );
    if (hit) {
      const nominal = Number(hit.nominal_tariff ?? 0) || 0;
      if (nominal > 0) {
        return { amount: nominal, source: "region", loaded: nominal, empty: nominal, category };
      }
    }
  }

  // 4. Tidak ada sumber harga.
  return { amount: 0, source: "tanpa-tarif", loaded: 0, empty: 0, category };
}

// ── Deteksi ketersediaan kolom (deploy aman sebelum migrasi) ─────────────────

const columnSupport = new Map<string, boolean>();

/**
 * Cek apakah sebuah kolom ada di tabel tertentu. Dipakai supaya backend bisa
 * jalan baik sebelum maupun sesudah migrasi kolom baru (kategori, selfie_path)
 * diterapkan — tidak sampai insert gagal total.
 */
export async function hasColumn(table: string, column: string): Promise<boolean> {
  const key = `${table}.${column}`;
  const cached = columnSupport.get(key);
  if (cached !== undefined) return cached;
  const { error } = await db.from(table).select(`id, ${column}`).limit(1);
  const ok = !error;
  columnSupport.set(key, ok);
  return ok;
}
