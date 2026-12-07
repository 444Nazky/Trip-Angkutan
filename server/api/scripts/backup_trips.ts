// Backup data trip sebelum cleardata.sh menghapusnya.
//
// Hasil: /data/storage/backup/trip-backup-<waktu>.zip
//   ├── data_trip.json   → trips, vehicles, trip_vehicles, trip_cancellations
//   └── images/          → seluruh isi bucket trip-photos
//
// Pemakaian (dari dalam container API):
//   deno run --allow-env --allow-net --allow-read --allow-write \
//     --node-modules-dir=none api/scripts/backup_trips.ts [nama-file.zip]
import JSZip from "npm:jszip@3.10.2";
import { db } from "../_db.ts";

const PAGE_SIZE = 1000;
const storageDir = (Deno.env.get("STORAGE_DIR") || "/data/storage").replace(/\/$/, "");
const photoDir = `${storageDir}/trip-photos`;
const backupDir = `${storageDir}/backup`;
const filename = Deno.args[0] || `trip-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;

async function allRows(table: string, select = "*"): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db
      .from(table)
      .select(select)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const batch = (data ?? []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function addPhotos(zip: JSZip): Promise<number> {
  let count = 0;
  try {
    for await (const entry of Deno.readDir(photoDir)) {
      if (!entry.isFile) continue;
      const bytes = await Deno.readFile(`${photoDir}/${entry.name}`);
      zip.file(`images/${entry.name}`, bytes, { compression: "STORE" });
      count++;
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return count;
}

async function main(): Promise<void> {
  const [trips, vehicles, tripVehicles, cancellations] = await Promise.all([
    allRows("trips"),
    allRows("vehicles"),
    allRows("trip_vehicles"),
    allRows("trip_cancellations").catch(() => []),
  ]);

  const zip = new JSZip();
  const photoCount = await addPhotos(zip);
  const payload = {
    app: "Trip Angkutan",
    kind: "trip-backup",
    format: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      trips: trips.length,
      vehicles: vehicles.length,
      tripVehicles: tripVehicles.length,
      cancellations: cancellations.length,
      photos: photoCount,
    },
    trips,
    vehicles,
    trip_vehicles: tripVehicles,
    trip_cancellations: cancellations,
  };
  zip.file("data_trip.json", JSON.stringify(payload, null, 2), { compression: "DEFLATE" });

  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  await Deno.mkdir(backupDir, { recursive: true });
  const path = `${backupDir}/${filename}`;
  await Deno.writeFile(path, bytes);
  console.log(JSON.stringify({ ok: true, path, bytes: bytes.length, ...payload.counts }));
}

main().catch((error) => {
  console.error("Backup gagal:", error instanceof Error ? error.message : error);
  Deno.exit(1);
});
