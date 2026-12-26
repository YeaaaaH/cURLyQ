import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ZERO_SHA = /^0+$/;
const FRONTEND_PATH = /^(src\/|public\/|index\.html$|package(-lock)?\.json$|tsconfig[^/]*\.json$|vite\.config\.)/;
const RUST_PATH = /^src-tauri\//;
const HOOKS_PATH = /^\.claude\/hooks\//;
const EVERY_PATH = "*";

// Mirrors the hooks, frontend and rust jobs in .github/workflows/ci.yml; keep both in sync.
const GATES = [
  { area: "hooks", name: "guard-git tests", cmd: "node --test .claude/hooks/guard-git.test.mjs", dir: "." },
  { area: "frontend", name: "npm run build", cmd: "npm run build", dir: "." },
  { area: "rust", name: "cargo fmt --check", cmd: "cargo fmt --check", dir: "src-tauri" },
  { area: "rust", name: "cargo clippy", cmd: "cargo clippy --all-targets --all-features -- -D warnings", dir: "src-tauri" },
  { area: "rust", name: "cargo test", cmd: "cargo test --all-features", dir: "src-tauri" },
];

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

function git(args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

const nonEmptyLines = (text) =>
  text
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    .filter((line) => line.trim());

function changedInWorkingTree() {
  const base = git(["merge-base", "HEAD", "origin/master"]) || "master";
  return [
    ...nonEmptyLines(git(["diff", "--name-only", base])),
    ...nonEmptyLines(git(["ls-files", "--others", "--exclude-standard"])),
  ];
}

// git feeds pre-push one line per ref: <local ref> <local sha> <remote ref> <remote sha>
function changedInPush(stdin) {
  return nonEmptyLines(stdin).flatMap((line) => {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO_SHA.test(localSha)) return [];
    // An unfetched remote tip can't be diffed against; fall back to origin/master, or run every gate.
    const remoteKnown = !ZERO_SHA.test(remoteSha) && spawnSync("git", ["cat-file", "-e", remoteSha + "^{commit}"], { cwd: root }).status === 0;
    const base = remoteKnown ? remoteSha : git(["merge-base", localSha, "origin/master"]);
    return base ? nonEmptyLines(git(["diff", "--name-only", base, localSha])) : [EVERY_PATH];
  });
}

const args = process.argv.slice(2);
const runAll = args.includes("--all");
const prePush = args.includes("--pre-push");
const changed = runAll ? [] : prePush ? changedInPush(readFileSync(0, "utf8")) : changedInWorkingTree();

const everything = runAll || changed.includes(EVERY_PATH);
const areas = new Set();
if (everything || changed.some((path) => HOOKS_PATH.test(path))) areas.add("hooks");
if (everything || changed.some((path) => FRONTEND_PATH.test(path))) areas.add("frontend");
if (everything || changed.some((path) => RUST_PATH.test(path))) areas.add("rust");

if (prePush && areas.size && git(["status", "--porcelain", "--untracked-files=no"])) {
  console.log("warning: gates check the files on disk, so uncommitted changes are included, not just the pushed commits");
}

let failed = false;
for (const gate of GATES) {
  if (!areas.has(gate.area)) {
    console.log("SKIP  " + gate.name + " (no " + gate.area + " changes)");
    continue;
  }
  const started = Date.now();
  const result = spawnSync(gate.cmd, {
    cwd: join(root, gate.dir),
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const output = nonEmptyLines((result.stdout || "") + (result.stderr || ""));
  if (result.status === 0) {
    console.log("PASS  " + gate.name + " (" + seconds + "s)");
    const evidence = output.filter((line) => /^(test result:|Finished |. pass [0-9]+$|.*built in [0-9.]+m?s)/.test(line.trim()));
    for (const line of evidence.length ? evidence : output.slice(-1)) console.log("      " + line.trim());
  } else {
    failed = true;
    console.log("FAIL  " + gate.name + " (" + seconds + "s, exit " + result.status + ")");
    for (const line of output.slice(-40)) console.log("      " + line);
  }
}

if (!areas.size) console.log("nothing to verify: no hook, frontend or Rust changes");
process.exit(failed ? 1 : 0);
