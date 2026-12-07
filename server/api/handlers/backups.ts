// Daftar arsip backup trip yang dibuat cleardata.sh.
//
// File disimpan di `<STORAGE_DIR>/backup` dan dilayani lewat `/files/backup/`.
// Hanya admin yang boleh melihat daftar; unduhan memakai URL file biasa.
import { json, requireAdmin } from "../_shared.ts";

const BACKUP_DIR = () => `${(Deno.env.get("STORAGE_DIR") || "/data/storage").replace(/\/$/, "")}/backup`;

function absoluteFileUrl(req: Request, name: string): string {
  const origin = new URL(req.url).origin;
  return `${origin}/files/backup/${encodeURIComponent(name)}`;
}

export async function listBackups(req: Request): Promise<Response> {
  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "Admin access required" }, 403);

  const files: Array<{ name: string; size: number; modified: number; url: string }> = [];
  try {
    for await (const entry of Deno.readDir(BACKUP_DIR())) {
      if (!entry.isFile || !entry.name.toLowerCase().endsWith(".zip")) continue;
      const stat = await Deno.stat(`${BACKUP_DIR()}/${entry.name}`);
      files.push({
        name: entry.name,
        size: stat.size,
        modified: stat.mtime?.getTime() ?? 0,
        url: absoluteFileUrl(req, entry.name),
      });
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      console.error("Backup list error:", error);
      return json({ error: "Gagal membaca folder backup" }, 500);
    }
  }

  files.sort((a, b) => b.modified - a.modified);
  return json({ files });
}
