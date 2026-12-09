import path from "node:path";
import fs from "node:fs/promises";
import { validateSchedule } from "../../../lib/schedule.mjs";
import { sessionDir } from "../../../lib/store.mjs";
import { git, authArgs, redact, applyCommits } from "../../../lib/history.mjs";

export const runtime = "nodejs";

async function gh(token, url, options = {}) {
  const res = await fetch("https://api.github.com" + url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "commit-studio",
      "Content-Type": "application/json",
    },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

const bad = (error, status = 400) => Response.json({ error }, { status });

export async function POST(req) {
  let work;
  let token = "";
  try {
    const body = await req.json();
    const { id, mode, repoName, isPrivate, repoFull, branch, overwrite, commits, tzOffset } = body;
    token = body.token;

    if (!token || typeof token !== "string") return bad("GitHub token is missing.");
    if (!Array.isArray(commits) || commits.length === 0) return bad("No commits to push.");
    if (mode !== "new" && mode !== "existing") return bad("Choose a new or an existing repository.");

    // The rule: no date before today, and the order must hold. Checked again here on the server.
    const problem = validateSchedule(commits, Number(tzOffset) || 0);
    if (problem) return bad(problem);

    const src = sessionDir(id);
    await fs.access(src).catch(() => { throw new Error("Upload expired. Please upload the zip again."); });

    const me = await gh(token, "/user");
    if (!me.res.ok) return bad("GitHub rejected the token. Check it and its permissions.", 401);
    const login = me.data.login;
    const name = me.data.name || login;
    // the noreply address links commits to your profile without exposing your real email
    const email = `${me.data.id}+${login}@users.noreply.github.com`;

    work = path.join(path.dirname(src), "work-" + id);
    await fs.rm(work, { recursive: true, force: true });

    let target; // owner/repo
    let targetBranch;

    if (mode === "new") {
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(repoName || "")) return bad("Repository name can only use letters, numbers, dot, dash and underscore.");
      const created = await gh(token, "/user/repos", { method: "POST", body: JSON.stringify({ name: repoName, private: !!isPrivate, auto_init: false }) });
      if (!created.res.ok) {
        return bad(created.res.status === 422
          ? `A repository named "${repoName}" already exists (or the name is not allowed). Choose another name or pick it as an existing repository.`
          : "Could not create the repository: " + (created.data.message || created.res.status));
      }
      target = `${login}/${repoName}`;
      targetBranch = "main";
      await fs.mkdir(work, { recursive: true });
      await git(["init", "-b", "main"], work);
    } else {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repoFull || "")) return bad("Pick a repository from the list.");
      const info = await gh(token, `/repos/${repoFull}`);
      if (!info.res.ok) return bad("Could not open that repository with this token.");
      if (!info.data.permissions?.push) return bad("This token cannot push to that repository.");
      target = info.data.full_name;
      targetBranch = (branch || "").trim() || info.data.default_branch || "main";
      if (!/^[\w./-]{1,100}$/.test(targetBranch) || targetBranch.includes("..")) return bad("Branch name is not valid.");

      const url = `https://github.com/${target}.git`;
      const isEmpty = (await gh(token, `/repos/${target}/commits?per_page=1`)).res.status === 409;
      if (isEmpty) {
        await fs.mkdir(work, { recursive: true });
        await git(["init", "-b", targetBranch], work);
      } else {
        const exists = (await gh(token, `/repos/${target}/branches/${encodeURIComponent(targetBranch)}`)).res.ok;
        const cloneBranch = exists ? targetBranch : info.data.default_branch;
        await git([...authArgs(token), "clone", "--depth", "1", "--branch", cloneBranch, url, work], path.dirname(src));
        if (!exists) await git(["checkout", "-b", targetBranch], work); // new branch from the default branch
      }
    }

    await git(["config", "user.name", name], work);
    await git(["config", "user.email", email], work);

    const { applied, skipped } = await applyCommits({ src, work, commits, overwrite: !!overwrite });
    if (applied === 0) {
      return bad("Nothing to push: every file already exists in that repository" + (skipped.length ? " with different content. Tick \"overwrite\" if you want to replace them." : "."));
    }

    // normal push only, never --force, so existing history is safe
    await git([...authArgs(token), "push", `https://github.com/${target}.git`, `HEAD:refs/heads/${targetBranch}`], work);

    return Response.json({ url: `https://github.com/${target}/tree/${targetBranch}`, count: applied, skipped, repo: target, branch: targetBranch });
  } catch (err) {
    let msg = redact(err.stderr || err.message || err, token);
    if (/non-fast-forward|fetch first|rejected/i.test(msg)) msg = "GitHub rejected the push because the branch changed meanwhile. Try again.";
    return bad(msg, 500);
  } finally {
    if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
