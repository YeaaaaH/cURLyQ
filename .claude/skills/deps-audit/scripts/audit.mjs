import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const RECORD_FILE = join(root, "docs", "releasing.md");
const RECORD_LINE = /^Last dependency audit: .*$/m;
const BLOCKING_NPM_SEVERITIES = new Set(["high", "critical"]);
const STALE_REFRESH_DAYS = 30;
const TAURI_PAIRS = [
  ["@tauri-apps/api", "tauri"],
  ["@tauri-apps/plugin-dialog", "tauri-plugin-dialog"],
  ["@tauri-apps/plugin-opener", "tauri-plugin-opener"],
];

// JSON is read from stdout only: npm and cargo print warnings to stderr that would break parsing.
function run(cmd, dir, { withStderr = false } = {}) {
  const result = spawnSync(cmd, { cwd: join(root, dir), shell: true, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return (result.stdout || "") + (withStderr ? result.stderr || "" : "");
}

function parseJson(text) {
  try {
    return JSON.parse(text.slice(text.indexOf("{")));
  } catch {
    return null;
  }
}

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(entry.name) ? [path] : [];
  });
}

// A CSS @import ships only that stylesheet, so its package's own dependencies aren't followed.
function runtimeImports() {
  const specifier = /(?:from|import|@import)\s*\(?\s*["']([^"'.][^"']*)["']/g;
  const imports = { js: new Set(), css: new Set() };
  for (const path of sourceFiles(join(root, "src"))) {
    const kind = path.endsWith(".css") ? imports.css : imports.js;
    for (const [, spec] of readFileSync(path, "utf8").matchAll(specifier)) {
      if (spec.startsWith("@/")) continue;
      kind.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
    }
  }
  return imports;
}

// npm ls prints a deduped package's dependencies only once, so walk a name-level graph built from every occurrence.
function shippedPackages(tree) {
  const graph = new Map();
  const collect = (deps) => {
    for (const [name, node] of Object.entries(deps || {})) {
      const edges = graph.get(name) || new Set();
      for (const child of Object.keys(node.dependencies || {})) edges.add(child);
      graph.set(name, edges);
      collect(node.dependencies);
    }
  };
  collect(tree.dependencies);
  const { js, css } = runtimeImports();
  const shipped = new Set(css);
  const queue = [...js];
  while (queue.length) {
    const name = queue.pop();
    if (shipped.has(name)) continue;
    shipped.add(name);
    queue.push(...(graph.get(name) || []));
  }
  return shipped;
}

function npmFindings(shipped) {
  const report = parseJson(run("npm audit --json", "."));
  if (!report?.vulnerabilities) return null;
  return Object.values(report.vulnerabilities).map((v) => ({
    name: v.name,
    severity: v.severity,
    shipped: shipped.has(v.name),
    // A via list of plain names means the severity is inherited; the vulnerable dependency is its own finding.
    inherited: v.via.every((source) => typeof source === "string"),
    fix: v.fixAvailable ? "fix available" : "no fix yet",
  }));
}

function cargoAudit() {
  const report = parseJson(run("cargo audit --json", "src-tauri"));
  if (!report?.vulnerabilities) return { error: "cargo audit unavailable: run cargo install cargo-audit --locked" };
  return {
    vulnerabilities: report.vulnerabilities.list.map((v) => ({
      id: v.advisory.id,
      crate: v.package.name + " " + v.package.version,
      title: v.advisory.title,
      patched: (v.versions?.patched || []).join(", ") || "none",
    })),
    warnings: Object.entries(report.warnings || {}).flatMap(([kind, list]) =>
      list.map((w) => kind + ": " + w.package.name + " " + w.package.version),
    ),
  };
}

function pendingUpdates() {
  const outdated = Object.entries(parseJson(run("npm outdated --json", ".")) || {});
  const locking = run("cargo update --dry-run", "src-tauri", { withStderr: true }).match(/Locking ([0-9]+) packages?/);
  return {
    npmInRange: outdated.filter(([, v]) => v.current !== v.wanted).length,
    npmMajors: outdated.filter(([, v]) => v.wanted !== v.latest).map(([name, v]) => name + " " + v.current + " -> " + v.latest),
    cargoInRange: locking ? Number(locking[1]) : 0,
  };
}

function tauriMismatches(tree) {
  const lock = readFileSync(join(root, "src-tauri", "Cargo.lock"), "utf8");
  const crates = new Map([...lock.matchAll(/name = "([^"]+)"\r?\nversion = "([^"]+)"/g)].map(([, n, v]) => [n, v]));
  const minor = (version) => version.split(".").slice(0, 2).join(".");
  return TAURI_PAIRS.flatMap(([pkg, crate]) => {
    const js = tree.dependencies?.[pkg]?.version;
    const rs = crates.get(crate);
    return js && rs && minor(js) !== minor(rs) ? [pkg + " " + js + " vs " + crate + " " + rs] : [];
  });
}

const args = process.argv.slice(2);
const today = new Date().toISOString().slice(0, 10);
const recordText = readFileSync(RECORD_FILE, "utf8");
const refreshed = args.includes("--refreshed") ? today : (recordText.match(/last refresh: ([0-9-]+|never)/) || [])[1] || "never";

const tree = parseJson(run("npm ls --all --json", "."));
const npm = tree?.dependencies ? npmFindings(shippedPackages(tree)) : null;
const cargo = cargoAudit();
const updates = pendingUpdates();
const mismatches = tauriMismatches(tree || {});

const npmBlocking = (npm || []).filter((f) => f.shipped && !f.inherited && BLOCKING_NPM_SEVERITIES.has(f.severity));
const npmOther = (npm || []).filter((f) => !npmBlocking.includes(f));
const blocking = [
  ...npmBlocking.map((f) => "npm   " + f.name + " " + f.severity + " (" + f.fix + ")"),
  ...(cargo.vulnerabilities || []).map((v) => "rust  " + v.id + " " + v.crate + ": " + v.title + " (patched: " + v.patched + ")"),
  ...(cargo.error ? ["rust  advisories not checked: " + cargo.error] : []),
  ...(npm ? [] : ["npm   advisories not checked: npm audit or npm ls returned no readable JSON"]),
];
const refreshAge = refreshed === "never" ? Infinity : Math.round((Date.parse(today) - Date.parse(refreshed)) / 86400000);

console.log("Dependency audit " + today);
console.log("\nBLOCKING: " + blocking.length);
for (const line of blocking) console.log("  " + line);
console.log("\nNot blocking: " + npmOther.length + " npm findings, " + (cargo.warnings || []).length + " Rust warnings");
for (const f of npmOther) console.log("  npm   " + f.name + " " + f.severity + " " + (f.shipped ? "shipped" : "dev-only") + (f.inherited ? ", via deps" : "") + " (" + f.fix + ")");
for (const w of cargo.warnings || []) console.log("  rust  " + w);
console.log("\nTauri JS/Rust pairs: " + (mismatches.length ? "MISMATCH" : "aligned"));
for (const m of mismatches) console.log("  " + m);
console.log("\nPending updates: npm " + updates.npmInRange + " in range, cargo " + updates.cargoInRange + " in range");
for (const m of updates.npmMajors) console.log("  major: " + m);
console.log("\nLast refresh: " + refreshed + (refreshAge > STALE_REFRESH_DAYS ? "  (stale: run a refresh before releasing)" : ""));

if (args.includes("--record")) {
  if (!RECORD_LINE.test(recordText)) throw new Error("no 'Last dependency audit:' line in docs/releasing.md");
  const line = "Last dependency audit: " + today + " · blocking: " + blocking.length + " · non-blocking: " + (npmOther.length + (cargo.warnings || []).length) + " · last refresh: " + refreshed;
  writeFileSync(RECORD_FILE, recordText.replace(RECORD_LINE, line));
  console.log("\nRecorded in docs/releasing.md");
}
process.exit(blocking.length ? 1 : 0);
