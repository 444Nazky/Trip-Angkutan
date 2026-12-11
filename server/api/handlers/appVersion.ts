// Handler update aplikasi: metadata rilis di tabel `app_versions`, berkas APK
// di direktori lokal `apks`.
//
// Pembaruan aplikasi SELALU lewat paket APK penuh (tanpa OTA).
import { auth, corsHeaders, db, json, requireAdmin } from "../_shared.ts";

const APK_BUCKET = "apks";
function storagePublicUrl(bucket: string, path: string): string {
  return db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/**
 * Jadikan path berkas menjadi URL absolut sesuai origin server yang sedang
 * melayani request.
 *
 * Path di database disimpan relatif (`/files/<bucket>/<path>`) supaya tetap
 * valid saat alamat IP PC kantor berubah. Untuk pengunduhan APK, klien butuh
 * URL absolut, jadi path relatif resolving-nya dilakukan di sini - bukan
 * disimpan ke database.
 */
function absoluteUrl(req: Request, path: string): string {
  const value = String(path ?? "").trim();
  if (!value) return value;
  if (/^https?:\/\//i.test(value)) return value;
  const origin = new URL(req.url).origin;
  return `${origin}${value.startsWith("/") ? "" : "/"}${value}`;
}

/**
 * Tambahkan hash ke URL unduhan agar build ulang versi yang sama tidak
 * memakai berkas APK lama dari cache browser/CDN.
 */
function withApkHash(url: string, hash: string | null | undefined): string {
  const value = String(url ?? "").trim();
  const digest = String(hash ?? "").trim();
  if (!value || !digest) return value;
  return `${value}${value.includes("?") ? "&" : "?"}h=${encodeURIComponent(digest.slice(0, 16))}`;
}

function parse(v: string): [number, number, number, number] {
  const [core = "", stamp = "0"] = String(v ?? "").split("+");
  const [a = 0, b = 0, c = 0] = String(core).split(".").map((n) => Number(n) || 0);
  return [a, b, c, Number(stamp) || 0];
}

function compareVersions(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return String(a).localeCompare(String(b));
}

function compareVersionFilter(current: string, latest: string): number {
  // update available when latest > current
  return compareVersions(latest, current) > 0 ? 1 : 0;
}
function compareVersionsNoStamp(v: string): string {
  return String(v ?? "").split("+")[0];
}

function isForce(row: any): boolean {
  return Boolean(row?.is_force_update);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// GET /app-version?current=1.0.0
export async function getAppVersion(req: Request, url: URL): Promise<Response> {
  try {
    const current = String(url.searchParams.get("current") ?? "0.0.0").trim() || "0.0.0";
    const { data, error } = await db
      .from("app_versions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;

    const releases = (data ?? []).sort((x: any, y: any) => compareVersions(x.version, y.version));
    const latest = releases[releases.length - 1];
    if (!latest) {
      // Belum ada rilis: jangan menggemakan `current` seolah-olah itu versi
      // terbaru yang benar-benar diterbitkan.
      return json({ latestVersion: null, updateAvailable: false, downloadUrl: null, releaseNotes: null });
    }

    const releaseNotes = latest.release_notes || null;
    // Jangan janjikan unduhan kalau berkas APK-nya tidak ada di penyimpanan:
    // perangkat akan mengunduh 404 lalu menampilkan "update gagal". Lebih baik
    // tidak menawarkan pembaruan sampai berkas benar-benar tersedia.
    const apkAvailable = await db.storage.from(APK_BUCKET).exists(`app-${latest.version}.apk`);
    const updateAvailable = apkAvailable
      && compareVersionFilter(compareVersionsNoStamp(current), latest.version) === 1;
    const downloadUrl = apkAvailable
      ? absoluteUrl(req, latest.download_url || storagePublicUrl(APK_BUCKET, `app-${latest.version}.apk`))
      : null;

    return json({
      latestVersion: latest.version,
      updateAvailable,
      isForceUpdate: isForce(latest),
      downloadUrl: downloadUrl ? withApkHash(downloadUrl, latest.apk_hash) : null,
      releaseNotes,
      apkSize: latest.apk_size ?? null,
      apkHash: latest.apk_hash ?? null,
      minVersion: latest.min_version || null,
      releaseDate: latest.release_date || null,
      apkAvailable,
    });
  } catch (error) {
    console.error("App version check error:", error);
    return json({ error: "VERSION_CHECK_FAILED", message: "Gagal memeriksa versi" }, 500);
  }
}

// GET /release-notes/:version
export async function releaseNotes(_req: Request, version: string): Promise<Response> {
  try {
    const { data } = await db.from("app_versions").select("*").eq("version", version).limit(1).single();
    if (!data) {
      return json({ error: "RELEASE_NOT_FOUND", message: `Catatan rilis ${version} tidak ditemukan` }, 404);
    }
    return json({
      version,
      releaseDate: data.release_date || null,
      notes: (data.release_notes || "")
        .split(/[\n;]+/)
        .map((line: string) => line.replace(/^[-*•]\s*/, "").trim())
        .filter(Boolean)
        .map((line: string) => ({
          type: /fix|perbaikan|bug/i.test(line) ? "bugfix" : /security|keamanan/i.test(line) ? "security" : /improve|peningkat|optim/i.test(line) ? "improvement" : "feature",
          title: line,
          description: "",
        })),
    });
  } catch {
    return json({ error: "RELEASE_NOTES_FAILED", message: "Gagal membaca catatan rilis" }, 500);
  }
}

// GET /apk-list
export async function apkList(_req: Request): Promise<Response> {
  try {
    const { data, error } = await db.from("app_versions").select("version").order("created_at", { ascending: true });
    if (error) throw error;
    const versions = (data ?? [])
      .map((r: any) => ({ version: r.version, filename: `app-${r.version}.apk` }))
      .sort((a: any, b: any) => compareVersions(a.version, b.version));
    return json({ count: versions.length, apks: versions });
  } catch (error) {
    console.error("List APK error:", error);
    return json({ error: "APK_LIST_FAILED", message: "Daftar APK gagal dimuat" }, 500);
  }
}

// POST /publish-version  (x-publish-secret)
export async function publishVersion(req: Request): Promise<Response> {
  // Publishing code is an admin action, not a LAN-presence action. Even when
  // the legacy ADMIN_AUTH_DISABLED mode is explicitly enabled, a publish must
  // still carry a verified admin identity.
  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "UNAUTHORIZED", message: "Unauthorized" }, 401);

  // No source-known default: an unset PUBLISH_SECRET must make publishing
  // impossible. local_server.ts also checks this at startup.
  const expected = Deno.env.get("PUBLISH_SECRET");
  if (!expected || expected === "trip-angkut-secret") {
    return json({ error: "PUBLISH_SECRET_NOT_CONFIGURED", message: "PUBLISH_SECRET belum dikonfigurasi di server" }, 503);
  }
  const secret = req.headers.get("x-publish-secret");
  if (secret !== expected) return json({ error: "UNAUTHORIZED", message: "Unauthorized" }, 401);

  const { version, apkBase64, releaseNotes, isForceUpdate, minVersion, apkVersionName, apkVersionCode } = await req.json().catch(() => ({})) as any;
  if (!version) return json({ error: "MISSING_VERSION", message: "Versi harus diisi" }, 400);
  if (!/^\d+\.\d+\.\d+$/.test(version)) return json({ error: "INVALID_VERSION", message: "Format versi tidak valid" }, 400);
  // The client now refuses an update without a trusted digest, so every
  // release must include the APK bytes and the server-computed hash. A
  // downloadUrl-only release would advertise apk_hash = null and be rejected.
  if (!apkBase64) {
    return json({ error: "APK_REQUIRED", message: "Kirim apkBase64 agar APK disimpan lokal dan hash dapat dihitung" }, 400);
  }

  let apkBytes: Uint8Array | null = null;
  apkBytes = Uint8Array.from(atob(apkBase64), (c) => c.charCodeAt(0));
  if (apkBytes.length < 1_000_000) {
    return json({ error: "APK_TOO_SMALL", message: `Data APK terlalu kecil (${apkBytes.length} byte)` }, 400);
  }

  let apkSize: number | null = null;
  let apkHash: string | null = null;
  if (apkBytes) {
    try {
      apkSize = apkBytes.length;
      apkHash = await sha256Hex(apkBytes);
      // ponytail: capak default path app-<versi>.apk; migrasi ke multipart storage kalau body limit kena
      const { error } = await db.storage.from(APK_BUCKET).upload(`app-${version}.apk`, apkBytes.buffer as ArrayBuffer, {
        contentType: "application/vnd.android.package-archive",
        upsert: true,
      });
      if (error) throw error;
    } catch (err) {
      console.error("APK upload error:", err);
      return json({ error: "APK_SAVE_FAILED", message: "Gagal menyimpan APK" }, 500);
    }
  }

  // Yang disimpan ke database selalu path RELATIF. Kalau nanti alamat IP PC
  // kantor berubah, URL yang sudah tersimpan tidak ikut rusak.
  const download_url = storagePublicUrl(APK_BUCKET, `app-${version}.apk`);
  // upsert onConflict version: publish ulang versi yang sama (mis. build
  // ulang karena aset basi) HARUS menimpa baris lama — sebelumnya insert
  // polos kena unique constraint `app_versions_version_key` dan membalas 500,
  // sehingga flag --force di publish-apk.mjs tidak pernah bisa bekerja.
  const { error: insertErr } = await db
    .from("app_versions")
    .upsert(
      {
        version,
        download_url,
        release_date: new Date().toISOString(),
        release_notes: releaseNotes || "",
        is_force_update: Boolean(isForceUpdate),
        min_version: minVersion || null,
        apk_size: apkSize,
        apk_hash: apkHash,
        apk_version_name: apkVersionName ? String(apkVersionName).trim() : null,
        apk_version_code: Number.isFinite(Number(apkVersionCode)) ? Number(apkVersionCode) : null,
      },
      { onConflict: "version" },
    );
  if (insertErr) throw insertErr;

  return json({
    success: true,
    version,
    apkAvailable: true,
    apkHash,
    apkSize,
    message: `Versi ${version} dipublish`,
  });
}

// GET /app-download/:version → redirect ke berkas APK di penyimpanan lokal
export async function appDownload(req: Request, version: string): Promise<Response> {
  try {
    const { data } = await db.from("app_versions").select("download_url, apk_hash").eq("version", version).limit(1).single();
    // Versi yang tidak pernah diterbitkan tidak boleh diarahkan ke path APK
    // karangan; balas 404 apa adanya.
    if (!data) return json({ error: "APK_NOT_FOUND" }, 404);
    const url = withApkHash(
      absoluteUrl(req, data?.download_url || storagePublicUrl(APK_BUCKET, `app-${version}.apk`)),
      data?.apk_hash,
    );
    if (!/^https?:\/\//i.test(url)) return json({ error: "APK_NOT_FOUND" }, 404);
    return new Response(null, {
      status: 302,
      headers: {
        Location: url,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return json({ error: "APK_NOT_FOUND" }, 404);
  }
}

// POST /report-version (upsert device)
export async function reportDeviceVersion(req: Request): Promise<Response> {
  try {
    // Laporan versi mengubah data perangkat; tanpa identitas, siapa pun di
    // jaringan bisa menulis baris device_versions.
    const ctx = await auth(req);
    if (!ctx) return json({ error: "UNAUTHORIZED", message: "Unauthorized" }, 401);

    const body = await req.json().catch(() => ({})) as any;
    const deviceId = String(body.deviceId ?? "").trim();
    const version = String(body.version ?? "").trim();
    const platform = String(body.platform ?? "").trim() || "unknown";

    if (!deviceId || !version) {
      return json({ error: "INVALID_PAYLOAD", message: "deviceId & version wajib diisi" }, 400);
    }
    if (deviceId.length > 128 || version.length > 32 || platform.length > 32) {
      return json({ error: "INVALID_PAYLOAD", message: "deviceId/version/platform terlalu panjang" }, 400);
    }

    await db
      .from("device_versions")
      .upsert({ device_id: deviceId, version, platform, last_seen: new Date().toISOString() }, { onConflict: "device_id" });

    return json({ success: true, version, platform });
  } catch (error) {
    console.error("Report version error:", error);
    return json({ error: "REPORT_VERSION_FAILED", message: "Gagal menyimpan versi perangkat" }, 500);
  }
}

// GET /device-versions (admin)
export async function deviceVersions(req: Request): Promise<Response> {
  try {
    const ctx = await requireAdmin(req);
    if (!ctx) return json({ error: "Admin access required" }, 403);
    const { data, error } = await db.from("device_versions").select("version, platform");
    if (error) throw error;
    const groups: Record<string, { version: string; platform: string; devices: number }> = {};
    for (const dv of (data ?? []) as any[]) {
      const key = `${dv.version}|${dv.platform}`;
      if (!groups[key]) groups[key] = { version: dv.version, platform: dv.platform, devices: 0 };
      groups[key].devices++;
    }
    return json({ totalDevices: (data ?? []).length, versions: Object.values(groups).sort((a, b) => b.version.localeCompare(a.version)) });
  } catch (error) {
    console.error("Device versions error:", error);
    return json({ error: "DEVICE_VERSIONS_FAILED" }, 500);
  }
}
