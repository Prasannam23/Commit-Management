import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import AdmZip from "adm-zip";
import { buildPlan, stripWrapper, shouldSkip } from "../../../lib/plan.mjs";
import { ROOT, cleanOld } from "../../../lib/store.mjs";

export const runtime = "nodejs";

const MAX_ZIP = 100 * 1024 * 1024; // 100 MB
const MAX_FILES = 3000;
const MAX_TOTAL = 300 * 1024 * 1024; // 300 MB unpacked

export async function POST(req) {
  try {
    const form = await req.formData();
    const file = form.get("zip");
    if (!file || typeof file === "string") return Response.json({ error: "Please upload a .zip file." }, { status: 400 });
    if (!file.name.toLowerCase().endsWith(".zip")) return Response.json({ error: "Only .zip files are supported." }, { status: 400 });
    if (file.size > MAX_ZIP) return Response.json({ error: "Zip is too big (max 100 MB)." }, { status: 400 });

    const zip = new AdmZip(Buffer.from(await file.arrayBuffer()));
    const entries = zip.getEntries().filter((e) => !e.isDirectory);
    if (entries.length > MAX_FILES) return Response.json({ error: `Too many files (max ${MAX_FILES}).` }, { status: 400 });

    // normalise names and block zip-slip (../ and absolute paths)
    const cleaned = [];
    let total = 0;
    for (const e of entries) {
      const name = e.entryName.replace(/\\/g, "/");
      if (name.startsWith("/") || name.split("/").includes("..") || name.startsWith("__MACOSX/")) continue;
      total += e.header.size;
      if (total > MAX_TOTAL) return Response.json({ error: "Unpacked size is too big (max 300 MB)." }, { status: 400 });
      cleaned.push({ name, entry: e });
    }

    const { paths, prefix } = stripWrapper(cleaned.map((c) => c.name));
    const keep = new Map();
    cleaned.forEach((c, i) => {
      const rel = paths[i];
      if (!shouldSkip(rel)) keep.set(rel, c.entry);
    });
    if (keep.size === 0) return Response.json({ error: "No usable files found in the zip." }, { status: 400 });

    await cleanOld();
    const id = crypto.randomUUID();
    const dir = path.join(ROOT, id);
    for (const [rel, entry] of keep) {
      const dest = path.join(dir, rel);
      if (!dest.startsWith(dir + path.sep)) continue;
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, entry.getData());
    }

    const { commits, notes } = buildPlan([...keep.keys()], (rel) => {
      const e = keep.get(rel);
      return e && e.header.size < 400 * 1024 ? e.getData().toString("utf8") : null;
    });
    const skipped = cleaned.length - keep.size;
    return Response.json({
      id,
      projectName: (prefix || file.name.replace(/\.zip$/i, "")).replace(/\/$/, ""),
      fileCount: keep.size,
      skipped,
      notes,
      commits,
    });
  } catch (err) {
    return Response.json({ error: "Could not read that zip: " + err.message }, { status: 400 });
  }
}
