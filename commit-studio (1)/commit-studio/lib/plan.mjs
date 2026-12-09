// Builds a commit plan that follows how a real project grows:
//   repo basics -> dependencies -> tooling config -> code (in dependency order) -> tests -> CI/Docker -> docs
// Code order comes from reading the imports, so a file is never committed before the
// files it imports. No Node imports, so it can be tested anywhere.

export { localDateString, validateSchedule } from "./schedule.mjs";

const SKIP_DIRS = new Set([
  ".git", "node_modules", ".next", "dist", "build", "out", "coverage",
  "__pycache__", ".venv", "venv", "env", ".idea", ".vscode", ".turbo", ".cache", ".pytest_cache", ".mypy_cache",
]);
const SKIP_FILES = [/^\.DS_Store$/, /^Thumbs\.db$/i, /^\.env(\..*)?$/i, /\.pem$/i, /\.key$/i, /\.log$/i, /\.pyc$/i, /\.tsbuildinfo$/i];
const ALLOW_FILES = [/^\.env\.(example|sample|template)$/i];

export function shouldSkip(relPath) {
  const parts = relPath.split("/");
  const name = parts[parts.length - 1];
  if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p))) return true;
  if (ALLOW_FILES.some((r) => r.test(name))) return false;
  return SKIP_FILES.some((r) => r.test(name));
}

// ---------- categories (rank = order of work in a normal project) ----------
const RANK = {
  init: 0, manifest: 1, config: 2, utils: 3, db: 4, middleware: 5, services: 6,
  routes: 7, ui: 8, pages: 9, assets: 9.5, other: 10, styles: 11, tests: 12, infra: 13, docs: 14,
};
const PREFIX = {
  init: "chore", manifest: "chore", config: "chore", utils: "feat", db: "feat", middleware: "feat",
  services: "feat", routes: "feat", ui: "feat", pages: "feat", assets: "chore", other: "feat",
  styles: "style", tests: "test", infra: "chore", docs: "docs",
};
const VERB = {
  config: "configure", utils: "add", db: "define", middleware: "add", services: "implement",
  routes: "implement", ui: "build", pages: "build", assets: "add", styles: "add", other: "add",
};

const SEG_RULES = [
  ["config", /^(config|configs|conf|settings|constants)$/],
  ["utils", /^(utils|util|lib|helpers|common|shared|core|types|typings)$/],
  ["db", /^(models?|schemas?|db|database|entities|migrations|prisma|repositories|repository|dao)$/],
  ["middleware", /^(middlewares?|guards|interceptors|auth)$/],
  ["services", /^(services?|controllers?|handlers?|usecases?|logic|workers?|jobs|tasks|store|stores|redux|state)$/],
  ["routes", /^(routes?|routers?|api|endpoints|graphql)$/],
  ["ui", /^(components?|ui|widgets|layouts?|hooks|context|contexts)$/],
  ["pages", /^(pages?|views?|screens?|app|templates)$/],
  ["assets", /^(public|static|assets|images|img|media|fonts|icons)$/],
  ["styles", /^(styles?|css|scss|sass|themes?)$/],
  ["tests", /^(tests?|__tests__|spec|specs|e2e|cypress)$/],
  ["docs", /^(docs?|documentation)$/],
];
const TEST_DIR = /^(tests?|__tests__|specs?|e2e|cypress)$/i;

const INIT = [/^readme(\..*)?$/i, /^license(\..*)?$/i, /^\.gitignore$/, /^\.gitattributes$/, /^\.editorconfig$/, /^\.nvmrc$/, /^\.node-version$/, /^\.python-version$/, /^code_of_conduct\.md$/i, /^contributing\.md$/i];
const MANIFEST = [
  /^package(-lock)?\.json$/, /^npm-shrinkwrap\.json$/, /^yarn\.lock$/, /^pnpm-lock\.yaml$/, /^pnpm-workspace\.yaml$/, /^bun\.lockb?$/,
  /^requirements.*\.txt$/, /^pyproject\.toml$/, /^poetry\.lock$/, /^pipfile(\.lock)?$/i, /^setup\.(py|cfg)$/,
  /^go\.(mod|sum)$/, /^cargo\.(toml|lock)$/i, /^pom\.xml$/, /^build\.gradle(\.kts)?$/, /^settings\.gradle(\.kts)?$/,
  /^gemfile(\.lock)?$/i, /^composer\.(json|lock)$/,
];
const TOOLING = [
  /^tsconfig.*\.json$/, /^jsconfig\.json$/, /^\.?eslint.*$/, /^\.prettier.*$/, /^prettier\.config\..*$/, /^next\.config\..*$/,
  /^vite\.config\..*$/, /^webpack\.config\..*$/, /^rollup\.config\..*$/, /^tailwind\.config\..*$/, /^postcss\.config\..*$/,
  /^babel\.config\..*$/, /^\.babelrc.*$/, /^jest\.config\..*$/, /^vitest\.config\..*$/, /^nodemon\.json$/, /^\.env\.(example|sample|template)$/i,
  /^tox\.ini$/, /^setup\.cfg$/, /^\.flake8$/, /^mypy\.ini$/, /^pytest\.ini$/, /^\.pre-commit-config\.yaml$/, /^\.npmrc$/, /^next-env\.d\.ts$/,
];
const INFRA = [/^dockerfile.*$/i, /^docker-compose.*$/i, /^\.dockerignore$/, /^makefile$/i, /^procfile$/i, /^vercel\.json$/, /^netlify\.toml$/, /^fly\.toml$/, /^render\.yaml$/, /^app\.yaml$/];
const ENTRY_NAMES = /^(index|main|server|app|manage|wsgi|asgi)\.(m?[jt]sx?|py|go)$/i;
const WS_DIRS = new Set(["packages", "apps", "services", "libs", "modules"]);
const WRAPPERS = new Set(["src", "source", "server", "backend", "frontend", "client"]);

const any = (list, s) => list.some((r) => r.test(s));
const isTestName = (name) => /\.(test|spec)\.[a-z]+$/i.test(name) || /^test_.*\.py$/.test(name) || /_test\.(py|go)$/.test(name);

function classify(rel) {
  const parts = rel.split("/");
  let ws = ".";
  let rest = parts;
  if (parts.length > 2 && WS_DIRS.has(parts[0].toLowerCase())) {
    ws = parts[0] + "/" + parts[1];
    rest = parts.slice(2);
  }
  const name = rest[rest.length - 1];
  const dirs = rest.slice(0, -1);
  const at = (local) => (ws === "." ? local || "." : local ? ws + "/" + local : ws);

  // tests first, wherever they live
  const tIdx = dirs.findIndex((d) => TEST_DIR.test(d));
  if (tIdx >= 0) return { cat: "tests", bucket: at(dirs.slice(0, tIdx + 1).join("/")), ws };
  if (isTestName(name)) return { cat: "tests", bucket: at(""), ws };

  if (dirs.length === 0) {
    if (ws === "." && any(INIT, name)) return { cat: "init", bucket: at(""), ws };
    if (any(MANIFEST, name)) return { cat: "manifest", bucket: at(""), ws };
    if (any(TOOLING, name)) return { cat: "config", bucket: at(""), ws };
    if (any(INFRA, name)) return { cat: "infra", bucket: at(""), ws };
    if (/\.(md|txt|rst)$/i.test(name)) return { cat: "docs", bucket: at(""), ws };
    return { cat: "other", bucket: at(""), ws };
  }

  const first = dirs[0].toLowerCase();
  if (first === ".github" || first === ".circleci" || first === ".gitlab") return { cat: "infra", bucket: at(dirs[0]), ws };
  if (first === ".husky") return { cat: "config", bucket: at(dirs[0]), ws };

  // the deepest folder that tells us what it is wins (app/api/x -> routes, not pages)
  for (let i = dirs.length - 1; i >= 0; i--) {
    for (const [cat, re] of SEG_RULES) {
      if (!re.test(dirs[i].toLowerCase())) continue;
      let end = i + 1;
      if (cat === "pages" && dirs.length > i + 1) end = i + 2; // app/dashboard, app/settings: one feature each
      return { cat, bucket: at(dirs.slice(0, end).join("/")), ws };
    }
  }
  if (/\.(css|scss|sass|less)$/i.test(name)) return { cat: "styles", bucket: at(dirs[0]), ws };
  const depth = WRAPPERS.has(first) && dirs.length > 1 ? 2 : 1;
  return { cat: "other", bucket: at(dirs.slice(0, depth).join("/")), ws };
}

// ---------- reading imports ----------
const dirname = (p) => (p.lastIndexOf("/") < 0 ? "" : p.slice(0, p.lastIndexOf("/")));
function norm(p) {
  const out = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") { if (!out.length) return null; out.pop(); } else out.push(s);
  }
  return out.join("/");
}
const join = (a, b) => norm(a ? a + "/" + b : b);

const JS_EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const JS_RE = /(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

function tryJs(base, set) {
  if (base == null) return null;
  if (set.has(base)) return base;
  const noExt = base.replace(/\.(m?js|cjs|jsx)$/, ""); // TS code often imports './x.js' meaning x.ts
  for (const e of JS_EXT) if (set.has(noExt + e)) return noExt + e;
  for (const e of JS_EXT) if (set.has(base + "/index" + e)) return base + "/index" + e;
  return null;
}

function jsDeps(rel, src, set) {
  const out = new Set();
  for (const m of src.matchAll(JS_RE)) {
    const spec = m[1] || m[2] || m[3] || m[4];
    if (!spec) continue;
    let hit = null;
    if (spec.startsWith(".")) hit = tryJs(join(dirname(rel), spec), set);
    else if (/^(@|~|#)\//.test(spec)) {
      const tail = spec.slice(2);
      for (const root of ["", "src", "app"]) { hit = tryJs(join(root, tail), set); if (hit) break; }
    }
    if (hit && hit !== rel) out.add(hit);
  }
  return out;
}

const PY_RE = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+([\w, *()]+)|^[ \t]*import[ \t]+([\w.]+(?:[ \t]*,[ \t]*[\w.]+)*)/gm;

function pyModule(path, set) {
  if (set.has(path + ".py")) return path + ".py";
  if (set.has(path + "/__init__.py")) return path + "/__init__.py";
  return null;
}

function pyDeps(rel, src, set) {
  const out = new Set();
  const add = (h) => { if (h && h !== rel) out.add(h); };
  for (const m of src.matchAll(PY_RE)) {
    if (m[3] !== undefined) {
      const dots = m[1].length;
      const modPath = m[2].replace(/\./g, "/");
      const names = m[3].replace(/[()]/g, "").split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      const bases = [];
      if (dots > 0) {
        let d = dirname(rel);
        for (let i = 1; i < dots; i++) d = dirname(d);
        bases.push(d);
      } else {
        bases.push("", "src");
      }
      for (const b of bases) {
        const target = modPath ? join(b, modPath) : b;
        if (target == null) continue;
        if (modPath) add(pyModule(target, set));
        for (const n of names) add(pyModule(join(target, n), set));
        if (!modPath && dots > 0 && set.has(join(b, "__init__.py"))) add(join(b, "__init__.py"));
      }
    } else if (m[4]) {
      for (const mod of m[4].split(",").map((s) => s.trim())) {
        const parts = mod.split(".");
        for (let n = parts.length; n >= 1; n--) {
          let found = null;
          for (const b of ["", "src"]) { found = pyModule(join(b, parts.slice(0, n).join("/")), set); if (found) break; }
          if (found) { add(found); break; }
        }
      }
    }
  }
  return out;
}

// css/scss @import and url() are rare enough to skip; JS imports of css are covered by tryJs exact match.

// ---------- messages ----------
const pretty = (s) => s.replace(/[-_]+/g, " ");

function manifestLabel(files) {
  const names = files.map((f) => f.split("/").pop());
  if (names.includes("package.json")) return "add package.json and dependencies";
  if (names.some((n) => /^(requirements.*\.txt|pyproject\.toml|pipfile|setup\.py)$/i.test(n))) return "add Python dependencies";
  if (names.includes("go.mod")) return "initialize Go module";
  if (names.includes("Cargo.toml")) return "initialize Cargo project";
  if (names.includes("pom.xml") || names.some((n) => /^build\.gradle/.test(n))) return "add build configuration";
  return "add project manifest";
}

function messageFor(g, files) {
  const { cat, bucket, ws } = g;
  const local = bucket === "." ? "" : ws === "." ? bucket : bucket === ws ? "" : bucket.slice(ws.length + 1);
  const name = pretty(local.split("/").pop() || "");
  const where = ws === "." ? "" : ` in ${ws}`;
  const p = PREFIX[cat];
  switch (cat) {
    case "init": return `${p}: initialize repository`;
    case "manifest": return `${p}: ${manifestLabel(files)}${where}`;
    case "config":
      if (!local || name.startsWith(".")) return `${p}: add tooling configuration${where}`;
      return /^(config|configs|conf|settings)$/.test(name) ? `${p}: add app configuration${where}` : `${p}: configure ${name}${where}`;
    case "assets": return `${p}: add static assets${where}`;
    case "routes": return /^(api|routes?|routers?)$/.test(name) ? `${p}: implement ${name === "api" ? "API endpoints" : "routes"}${where}` : `${p}: implement ${name}${where}`;
    case "pages":
      if (files.every((f) => f.endsWith(".py"))) return `${p}: add ${name || "app"} package${where}`;
      return /^(app|pages?|views?)$/.test(name) ? `${p}: build app layout and pages${where}` : `${p}: build ${name} page${where}`;
    case "infra":
      if (local.startsWith(".github")) return `ci: add GitHub workflows${where}`;
      if (local) return `${p}: add ${name}${where}`;
      return `${p}: add Docker and deployment setup${where}`;
    case "docs": return `${p}: add documentation${where}`;
    case "tests": return local && local !== "tests" ? `${p}: add ${name} tests${where}` : `${p}: add tests${where}`;
    case "other":
      if (!local) return files.some((f) => ENTRY_NAMES.test(f.split("/").pop())) ? `${p}: add application entry point${where}` : `${p}: add root files${where}`;
      return `${p}: add ${name}${where}`;
    default: return `${p}: ${VERB[cat]} ${name || "files"}${where}`;
  }
}

// ---------- the planner ----------
const MAX_FILES_PER_COMMIT = 25;
const MAX_READ = 400 * 1024;

// read(rel) -> string | null. Optional: without it the plan still works, just by folder type.
export function buildPlan(paths, read = () => null) {
  const files = paths.filter((p) => !shouldSkip(p)).sort();
  const set = new Set(files);
  const info = new Map(files.map((f) => [f, classify(f)]));

  // 1. which file needs which file
  const deps = new Map();
  let links = 0;
  for (const f of files) {
    if (info.get(f).cat === "tests") { deps.set(f, new Set()); continue; } // tests follow by rank
    let found = new Set();
    if (/\.(?:[cm]?[jt]sx?|py)$/i.test(f)) {
      let src = null;
      try { src = read(f); } catch {}
      if (typeof src === "string" && src.length < MAX_READ) {
        found = /\.py$/i.test(f) ? pyDeps(f, src, set) : jsDeps(f, src, set);
      }
    }
    deps.set(f, found);
    links += found.size;
  }

  // 2. group files into buckets (one commit each, big ones split)
  const buckets = new Map();
  for (const f of files) {
    const { cat, bucket, ws } = info.get(f);
    const key = cat + "|" + bucket;
    if (!buckets.has(key)) buckets.set(key, { key, cat, bucket, ws, files: [] });
    buckets.get(key).files.push(f);
  }
  const nodes = [...buckets.values()];
  const bucketOf = new Map();
  for (const b of nodes) for (const f of b.files) bucketOf.set(f, b.key);

  // 3. bucket A before bucket B if a file in B imports a file in A
  const after = new Map(nodes.map((b) => [b.key, new Set()]));
  const indeg = new Map(nodes.map((b) => [b.key, 0]));
  for (const b of nodes) {
    for (const f of b.files) {
      for (const d of deps.get(f) || []) {
        const a = bucketOf.get(d);
        if (!a || a === b.key || after.get(a).has(b.key)) continue;
        after.get(a).add(b.key);
        indeg.set(b.key, indeg.get(b.key) + 1);
      }
    }
  }

  // 4. order: lowest rank first among buckets whose needs are already committed.
  //    If imports form a loop, break it by rank so it never hangs.
  const byKey = new Map(nodes.map((b) => [b.key, b]));
  const cmp = (x, y) => RANK[x.cat] - RANK[y.cat] || x.bucket.localeCompare(y.bucket);
  const remaining = new Set(nodes.map((b) => b.key));
  const ordered = [];
  let loops = 0;
  while (remaining.size) {
    let pool = [...remaining].map((k) => byKey.get(k)).filter((b) => indeg.get(b.key) <= 0);
    if (!pool.length) { pool = [...remaining].map((k) => byKey.get(k)); loops++; }
    pool.sort(cmp);
    const pick = pool[0];
    remaining.delete(pick.key);
    ordered.push(pick);
    for (const nxt of after.get(pick.key)) indeg.set(nxt, indeg.get(nxt) - 1);
  }

  // 5. inside a bucket, imported files first, then split into commits of sane size
  const commits = [];
  for (const g of ordered) {
    const inB = new Set(g.files);
    const seen = new Set();
    const list = [];
    const visit = (f, stack = new Set()) => {
      if (seen.has(f) || stack.has(f)) return;
      stack.add(f);
      for (const d of [...(deps.get(f) || [])].sort()) if (inB.has(d)) visit(d, stack);
      stack.delete(f);
      seen.add(f);
      list.push(f);
    };
    for (const f of g.files) visit(f);

    const parts = Math.ceil(list.length / MAX_FILES_PER_COMMIT);
    for (let i = 0; i < parts; i++) {
      const chunk = list.slice(i * MAX_FILES_PER_COMMIT, (i + 1) * MAX_FILES_PER_COMMIT);
      let message = messageFor(g, chunk);
      if (parts > 1) message += ` (part ${i + 1}/${parts})`;
      commits.push({ message, files: chunk });
    }
  }

  const notes = [];
  if (links > 0) notes.push(`Read ${links} import link${links > 1 ? "s" : ""} so no file comes before the files it needs.`);
  if (loops > 0) notes.push("Some folders import each other. Those were ordered by normal project order.");
  return { commits, notes };
}

export function stripWrapper(paths) {
  // zips usually contain one top folder (my-app/...). Remove it.
  if (paths.length === 0) return { paths, prefix: "" };
  const first = paths[0].split("/")[0];
  const allSame = paths.every((p) => p.includes("/") && p.split("/")[0] === first);
  if (!allSame) return { paths, prefix: "" };
  return { paths: paths.map((p) => p.slice(first.length + 1)), prefix: first + "/" };
}
