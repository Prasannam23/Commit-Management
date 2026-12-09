
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

export const ROOT = path.join(os.tmpdir(), "commit-studio");

const SESSION_TTL = 2 * 60 * 60 * 1000;

export function sessionDir(id) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(id)
  ) {
    throw new Error("Bad session id.");
  }

  return path.join(ROOT, id);
}

// Remove sessions older than 2 hours.
export async function cleanOld() {
  let items;

  try {
    items = await fs.readdir(ROOT);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }

  const now = Date.now();

  for (const item of items) {
    // Only process valid session directory names.
    if (!/^[a-f0-9-]{36}$/i.test(item)) continue;

    const sessionPath = path.join(ROOT, item);

    try {
      const stats = await fs.lstat(sessionPath);

      // Don't follow or remove symbolic links.
      if (!stats.isDirectory()) continue;

      if (now - stats.mtimeMs > SESSION_TTL) {
        await fs.rm(sessionPath, {
          recursive: true,
          force: true,
        });
      }
    } catch (err) {
      // Ignore sessions that disappear during cleanup.
      if (err.code !== "ENOENT") {
        console.error(`Failed to clean session ${item}:`, err);
      }
    }
  }
}
