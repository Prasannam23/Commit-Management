
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function git(args, cwd, env = {}) {
  return exec("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      ...env,
    },
    maxBuffer: 20 * 1024 * 1024,
  });
}

export function authArgs(token) {
  if (!token) throw new Error("Missing Git authentication token.");

  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");

  return [
    "-c",
    `http.extraheader=AUTHORIZATION: basic ${basic}`,
  ];
}

export function redact(msg, token) {
  let out = String(msg);

  if (token) {
    const encoded = Buffer.from(
      `x-access-token:${token}`
    ).toString("base64");

    out = out
      .split(token).join("***")
      .split(encoded).join("***");
  }

  return out.replace(
    /AUTHORIZATION:\s*basic\s+\S+/gi,
    "AUTHORIZATION: basic ***"
  );
}

function safePath(root, relativePath) {
  if (
    typeof relativePath !== "string" ||
    !relativePath ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error("Bad file path in plan.");
  }

  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relativePath);
  const relative = path.relative(resolvedRoot, resolved);

  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("Bad file path in plan.");
  }

  return resolved;
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
}

// Copies planned files and creates commits with the chosen dates.
export async function applyCommits({
  src,
  work,
  commits,
  overwrite = false,
}) {
  const skipped = [];
  let applied = 0;

  const sourceRoot = path.resolve(src);
  const workRoot = path.resolve(work);

  // Ensure the working directory is a Git repository.
  await git(["rev-parse", "--is-inside-work-tree"], workRoot);

  // Avoid accidentally including previously staged changes.
  const { stdout: initialStatus } = await git(
    ["diff", "--cached", "--quiet"],
    workRoot
  ).catch(async (err) => {
    if (err.code === 1) {
      throw new Error("Working repository has staged changes.");
    }
    throw err;
  });

  for (const c of commits) {
    if (!Number.isFinite(c.epochMs)) {
      throw new Error("Invalid commit timestamp.");
    }

    const message = String(c.message ?? "").trim().slice(0, 200);

    if (!message) {
      throw new Error("Commit message cannot be empty.");
    }

    let changed = 0;
    const stagedFiles = [];

    for (const rel of c.files) {
      const from = safePath(sourceRoot, rel);
      const to = safePath(workRoot, rel);

      const sourceExists = await exists(from);

      if (!sourceExists) {
        throw new Error(`Source file does not exist: ${rel}`);
      }

      const there = await exists(to);

      if (there) {
        const [a, b] = await Promise.all([
          fs.readFile(from),
          fs.readFile(to),
        ]);

        if (a.equals(b)) continue;

        if (!overwrite) {
          skipped.push(rel);
          continue;
        }
      }

      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to);

      stagedFiles.push(rel);
      changed++;
    }

    if (!changed) continue;

    // Stage only files belonging to this planned commit.
    await git(["add", "--", ...stagedFiles], workRoot);

    const stamp = `${Math.floor(c.epochMs / 1000)} +0000`;

    await git(
      ["commit", "-m", message],
      workRoot,
      {
        GIT_AUTHOR_DATE: stamp,
        GIT_COMMITTER_DATE: stamp,
      }
    );

    applied++;
  }

  return { applied, skipped };
}
