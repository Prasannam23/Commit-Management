
// Checks for the planner (ordering + edge cases), date rules,
// and the git history writer.

import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

import { buildPlan, stripWrapper, shouldSkip } from "./plan.mjs";
import { validateSchedule } from "./schedule.mjs";
import { applyCommits, git } from "./history.mjs";

const order = (r) => r.commits.map((c) => c.message);

const posOf = (r, needle) =>
  r.commits.findIndex((c) => c.files.some((f) => f.includes(needle)));

// ---------- 1. Basic project: setup before code ----------
{
  const files = [
    "README.md", "package.json", "package-lock.json", ".gitignore",
    ".env", ".env.example", "tsconfig.json",
    "node_modules/x/index.js", "src/routes/users.js",
    "src/middleware/auth.js", "src/models/user.js",
    "src/utils/hash.js", "src/config/db.js",
    "src/components/Button.jsx", "public/logo.png",
    "tests/users.test.js", "server.js", "Dockerfile",
    ".github/workflows/ci.yml", "docs/guide.md",
  ];

  const r = buildPlan(files);

  console.log(order(r).join("\n"), "\n");

  assert.equal(r.commits[0].message, "chore: initialize repository");

  assert.ok(
    r.commits[0].files.includes("README.md") &&
    r.commits[0].files.includes(".gitignore")
  );

  assert.equal(
    r.commits[1].message,
    "chore: add package.json and dependencies"
  );

  assert.deepEqual(
    r.commits[1].files.sort(),
    ["package-lock.json", "package.json"],
    "lockfile travels with package.json"
  );

  const all = r.commits.flatMap((c) => c.files);

  assert.ok(!all.includes(".env"));
  assert.ok(!all.some((f) => f.startsWith("node_modules")));
  assert.ok(all.includes(".env.example"));

  assert.equal(
    new Set(all).size,
    all.length,
    "each file should appear in exactly one commit"
  );

  assert.ok(
    posOf(r, "package.json") < posOf(r, "middleware/") &&
    posOf(r, "package.json") < posOf(r, "server.js")
  );

  assert.ok(posOf(r, "middleware/") < posOf(r, "routes/"));

  assert.ok(
    posOf(r, "routes/") < posOf(r, "tests/") &&
    posOf(r, "tests/") < posOf(r, "Dockerfile")
  );

  assert.ok(posOf(r, "Dockerfile") < posOf(r, "docs/"), "docs last");

  assert.ok(
    posOf(r, "server.js") < posOf(r, "tests/"),
    "entry point before tests"
  );
}

// ---------- 2. Imports beat folder type ----------
{
  const f2 = {
    "package.json": "{}",
    "src/routes/users.js": "import x from '../zzz/thing.js'",
    "src/zzz/thing.js": "export default 1",
  };

  const r = buildPlan(Object.keys(f2), (f) => f2[f]);

  assert.ok(
    posOf(r, "zzz/thing.js") < posOf(r, "routes/users.js"),
    "imported file comes first even if its folder is 'other'"
  );

  assert.ok(r.notes.length > 0);
}

// ---------- 3. Circular imports do not hang ----------
{
  const f = {
    "package.json": "{}",
    "src/routes/a.js": "import '../zzz/b.js'",
    "src/zzz/b.js": "import '../routes/a.js'",
  };

  const r = buildPlan(Object.keys(f), (x) => f[x]);

  assert.equal(r.commits.flatMap((c) => c.files).length, 3);
}

// ---------- 4. Next.js app: CSS and lib before layout ----------
{
  const f = {
    "package.json": "{}",
    "next.config.mjs": "",
    "app/layout.js": "import './globals.css'; import { db } from '../lib/db.js'",
    "app/globals.css": "",
    "app/page.js": "",
    "app/dashboard/page.js": "",
    "app/api/users/route.js": "import { db } from '../../../lib/db.js'",
    "lib/db.js": "export const db=1",
  };

  const r = buildPlan(Object.keys(f), (x) => f[x]);

  console.log(order(r).join("\n"), "\n");

  assert.ok(posOf(r, "lib/db.js") < posOf(r, "app/layout.js"));

  assert.ok(
    posOf(r, "globals.css") <= posOf(r, "app/layout.js"),
    "stylesheet is never committed after the layout that imports it"
  );

  assert.ok(
    posOf(r, "next.config.mjs") < posOf(r, "lib/db.js"),
    "tooling config before code"
  );

  assert.notEqual(
    posOf(r, "app/api/users/route.js"),
    posOf(r, "app/dashboard/page.js")
  );
}

// ---------- 5. Python: relative + absolute imports, __init__ ----------
{
  const f = {
    "requirements.txt": "flask",
    "README.md": "",
    "app/__init__.py": "from .routes import bp",
    "app/routes.py": "from app.models import User\nfrom . import utils",
    "app/models.py": "",
    "app/utils.py": "",
    "main.py": "from app import bp",
    "tests/test_app.py": "from app import bp",
  };

  const r = buildPlan(Object.keys(f), (x) => f[x]);

  console.log(order(r).join("\n"), "\n");

  assert.equal(r.commits[0].message, "chore: initialize repository");
  assert.equal(r.commits[1].message, "chore: add Python dependencies");

  assert.ok(
    posOf(r, "app/models.py") < posOf(r, "app/routes.py") ||
    posOf(r, "app/models.py") === posOf(r, "app/routes.py")
  );

  assert.ok(posOf(r, "main.py") < posOf(r, "test_app.py"));
}

// ---------- 6. Monorepo ----------
{
  const f = {
    "README.md": "",
    "package.json": "{}",
    "apps/web/package.json": "{}",
    "apps/web/src/components/A.jsx": "",
    "packages/ui/package.json": "{}",
    "packages/ui/src/index.js": "",
  };

  const r = buildPlan(Object.keys(f));

  console.log(order(r).join("\n"), "\n");

  assert.ok(posOf(r, "apps/web/package.json") < posOf(r, "A.jsx"));

  assert.ok(
    posOf(r, "packages/ui/package.json") <
    posOf(r, "packages/ui/src/index.js")
  );
}

// ---------- 7. Odd inputs ----------
{
  assert.deepEqual(buildPlan([]).commits, []);

  const only = buildPlan(["index.html"]);

  assert.equal(only.commits.length, 1);

  const big = Array.from(
    { length: 60 },
    (_, i) => `src/components/C${i}.jsx`
  );

  const r = buildPlan(big);

  assert.equal(r.commits.length, 3);
  assert.match(r.commits[0].message, /part 1\/3/);

  assert.ok(
    r.commits.every((c) => c.files.length <= 25)
  );

  const colocated = buildPlan([
    "package.json",
    "src/utils/a.js",
    "src/utils/a.test.js",
  ]);

  assert.ok(
    posOf(colocated, "a.test.js") > posOf(colocated, "a.js"),
    "co-located tests come after the code"
  );

  assert.deepEqual(
    stripWrapper(["app/a.js", "app/b/c.js"]).paths,
    ["a.js", "b/c.js"]
  );

  assert.ok(
    shouldSkip(".env") &&
    !shouldSkip(".env.example") &&
    shouldSkip("a/__pycache__/x.pyc") &&
    shouldSkip("key.pem")
  );
}

// ---------- 8. Date rules: past, present and future dates allowed ----------
{
  const at = (s) => ({ epochMs: Date.parse(s) });

  // Past dates are allowed.
  assert.equal(
    validateSchedule([
      at("2026-12-09T09:00:00+05:30"),
    ]),
    null,
    "past dates should be allowed"
  );

  // Today's dates are allowed.
  assert.equal(
    validateSchedule([
      at("2026-12-10T11:00:00+05:30"),
    ]),
    null,
    "today's dates should be allowed"
  );

  // Future dates are allowed.
  assert.equal(
    validateSchedule([
      at("2026-12-11T09:00:00+05:30"),
    ]),
    null,
    "future dates should be allowed"
  );

  // Past, present and future dates together are allowed.
  assert.equal(
    validateSchedule([
      at("2026-12-09T09:00:00+05:30"),
      at("2026-12-10T11:00:00+05:30"),
      at("2026-12-11T09:00:00+05:30"),
    ]),
    null,
    "all date ranges should be allowed in chronological order"
  );

  // Chronological ordering is still enforced.
  assert.match(
    validateSchedule([
      at("2026-12-11T09:00:00+05:30"),
      at("2026-12-10T11:00:00+05:30"),
    ]),
    /earlier than commit/,
    "commits must remain in chronological order"
  );

  // Equal timestamps are allowed.
  assert.equal(
    validateSchedule([
      at("2026-12-10T11:00:00+05:30"),
      at("2026-12-10T11:00:00+05:30"),
    ]),
    null,
    "equal timestamps should be allowed"
  );

  // Invalid dates are rejected.
  assert.match(
    validateSchedule([{ epochMs: NaN }]),
    /pick a date/
  );

  assert.match(
    validateSchedule([{ epochMs: Infinity }]),
    /pick a date/
  );
}

// ---------- 9. Git writer: new history + existing repo ----------
{
  const base = await fs.mkdtemp(
    path.join(os.tmpdir(), "cs-test-")
  );

  try {
    const src = path.join(base, "src");

    await fs.mkdir(path.join(src, "lib"), { recursive: true });

    await fs.writeFile(path.join(src, "package.json"), "{}");
    await fs.writeFile(path.join(src, "lib/a.js"), "new a");
    await fs.writeFile(path.join(src, "lib/b.js"), "b");

    // Remote with one existing commit.
    const remote = path.join(base, "remote.git");

    await git(["init", "--bare", "-b", "main", remote], base);

    const seed = path.join(base, "seed");

    await git(["clone", remote, seed], base);

    await git(["config", "user.name", "x"], seed);
    await git(["config", "user.email", "x@x"], seed);

    await fs.mkdir(path.join(seed, "lib"));

    await fs.writeFile(
      path.join(seed, "lib/a.js"),
      "old a"
    );

    await git(["add", "-A"], seed);
    await git(["commit", "-m", "seed"], seed);
    await git(["push", "origin", "HEAD:main"], seed);

    const day = (n) => Date.now() + n * 86400000;

    const commits = [
      {
        message: "chore: add package.json",
        files: ["package.json"],
        epochMs: day(1),
      },
      {
        message: "feat: add lib",
        files: ["lib/a.js", "lib/b.js"],
        epochMs: day(2),
      },
    ];

    const work = path.join(base, "work");

    await git(["clone", remote, work], base);

    await git(["config", "user.name", "t"], work);
    await git(["config", "user.email", "t@x"], work);

    const res = await applyCommits({
      src,
      work,
      commits,
      overwrite: false,
    });

    assert.equal(res.applied, 2);

    assert.deepEqual(
      res.skipped,
      ["lib/a.js"],
      "existing file with different content is skipped by default"
    );

    assert.equal(
      await fs.readFile(path.join(work, "lib/a.js"), "utf8"),
      "old a"
    );

    const log = (
      await git(
        ["log", "--format=%s|%ad", "--date=short"],
        work
      )
    ).stdout.trim().split("\n");

    assert.equal(log.length, 3, "seed commit kept, two new on top");

    const dateOf = (n) => new Date(n).toISOString().slice(0, 10);

    assert.ok(
      log[0].endsWith(dateOf(day(2))) &&
      log[1].endsWith(dateOf(day(1))),
      "commits carry the chosen dates"
    );

    await git(["push", "origin", "HEAD:main"], work);

    // Second run: existing files should be skipped.
    const work2 = path.join(base, "work2");

    await git(["clone", remote, work2], base);

    await git(["config", "user.name", "t"], work2);
    await git(["config", "user.email", "t@x"], work2);

    const res2 = await applyCommits({
      src,
      work: work2,
      commits,
      overwrite: false,
    });

    assert.equal(
      res2.applied,
      0,
      "second run: everything already there, nothing to add"
    );

    // Overwrite enabled: changed file should be replaced.
    const res3 = await applyCommits({
      src,
      work: work2,
      commits,
      overwrite: true,
    });

    assert.equal(
      res3.applied,
      1,
      "overwrite on: the one changed file is replaced"
    );

    assert.equal(
      await fs.readFile(path.join(work2, "lib/a.js"), "utf8"),
      "new a"
    );
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

console.log("All checks passed.");
