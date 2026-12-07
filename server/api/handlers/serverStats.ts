/**
 * Endpoint `GET /server-stats` - panel statistik server untuk Admin Dashboard.
 *
 * Dipakai oleh tab "Endpoint" di admin dashboard untuk memantau server
 * intranet port 3000: total request, success rate, latensi, memori proses,
 * grafik request per menit, dan status tiap komponen server.
 *
 * Akses:
 *   - Wajib punya token admin (sama seperti endpoint master data lain).
 *   - Komponen yang dicek: proses API, database lokal, JWT/auth, dan
 *     direktori penyimpanan file. Tidak ada pengecekan ke internet.
 */

import { db, json, requireAdmin } from "../_shared.ts";
import { snapshot, type MetricsSnapshot } from "../_metrics.ts";
import { systemSnapshot, type SystemMetrics } from "../_system.ts";

type ComponentStatus = "ok" | "degraded" | "down" | "unknown";

type Component = {
  id: string;
  label: string;
  status: ComponentStatus;
  detail: string;
  /** Latensi pengecekan terakhir (ms). */
  ms: number;
};

type ServerStatsResponse = {
  ok: true;
  generatedAt: number;
  mode: "intranet";
  instance: string;
  version: string;
  metrics: MetricsSnapshot;
  system: SystemMetrics;
  components: Component[];
};

async function checkDatabase(): Promise<Component> {
  const started = Date.now();
  try {
    const { error } = await db.from("regions").select("id").limit(1);
    const ms = Date.now() - started;
    if (error) {
      const msg = error.message;
      const keyProblem = /kredensial|unauthorized|auth/i.test(msg);
      return {
        id: "database",
        label: "Local Database",
        status: keyProblem ? "degraded" : "down",
        detail: keyProblem ? `Database host is up but credentials are wrong: ${msg}` : msg,
        ms,
      };
    }
    return {
      id: "database",
      label: "Local Database",
      status: "ok",
      detail: "PostgreSQL reachable, SELECT query succeeded",
      ms,
    };
  } catch (e) {
    return {
      id: "database",
      label: "Database Lokal",
      status: "down",
      detail: e instanceof Error ? e.message : "gagal cek database",
      ms: Date.now() - started,
    };
  }
}

// Panel statistik di-poll tiap 5 detik. Hitung ulang maksimal sekali per
// menit supaya folder dengan puluhan ribu foto tidak dipindai terus-menerus.
let storageCountCache: { at: number; count: number } | null = null;

async function countStorageFiles(dir: string): Promise<number> {
  if (storageCountCache && Date.now() - storageCountCache.at < 60_000) {
    return storageCountCache.count;
  }
  let files = 0;
  for await (const entry of Deno.readDir(dir)) {
    if (entry.isDirectory) {
      for await (const _ of Deno.readDir(`${dir}/${entry.name}`)) files++;
    }
  }
  storageCountCache = { at: Date.now(), count: files };
  return files;
}

async function checkStorage(): Promise<Component> {
  const started = Date.now();
  const dir = Deno.env.get("STORAGE_DIR") || "/data/storage";
  try {
    const files = await countStorageFiles(dir);
    return {
      id: "storage",
      label: "File Storage",
      status: "ok",
      detail: `${dir} reachable (${files} files)`,
      ms: Date.now() - started,
    };
  } catch (e) {
    return {
      id: "storage",
      label: "File Storage",
      status: "down",
      detail: e instanceof Error ? e.message : "storage directory unreadable",
      ms: Date.now() - started,
    };
  }
}

function checkAuth(): Component {
  const secret = Deno.env.get("JWT_SECRET");
  if (!secret) {
    return {
      id: "auth",
      label: "Authentication (JWT)",
      status: "down",
      detail: "JWT_SECRET is empty - tokens cannot be verified",
      ms: 0,
    };
  }
  if (secret === "trip-angkut-secret-key") {
    return {
      id: "auth",
      label: "Authentication (JWT)",
      status: "degraded",
      detail: "JWT_SECRET still uses the default value - must be changed",
      ms: 0,
    };
  }
  return {
    id: "auth",
    label: "Authentication (JWT)",
    status: "ok",
    detail: "JWT_SECRET configured",
    ms: 0,
  };
}

export async function serverStats(req: Request): Promise<Response> {
  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "Akses ditolak. Token admin dibutuhkan." }, 401);

  const metrics = snapshot();
  const system = await systemSnapshot();

  const components: Component[] = [
    {
      id: "api",
      label: "API Process",
      status: "ok",
      detail: `Intranet server running for ${formatUptime(metrics.uptimeMs)}`,
      ms: 0,
    },
    await checkDatabase(),
    checkAuth(),
    await checkStorage(),
  ];

  const body: ServerStatsResponse = {
    ok: true,
    generatedAt: Date.now(),
    mode: "intranet",
    instance: Deno.env.get("API_INSTANCE_LABEL") ?? "api-intranet",
    version: "3.0.0-local",
    metrics,
    system,
    components,
  };

  return json(body);
}

function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
