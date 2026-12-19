import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const RELEASE_SUBJECT = /^Bump version to [0-9]+\.[0-9]+\.[0-9]+$/;

function block(reason) {
  process.stderr.write(reason + "\n");
  process.exit(2);
}

function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

// /release pushes its version bump straight to master; allow exactly that one commit.
function isReleaseBump(cwd) {
  const subject = git(["log", "-1", "--format=%s"], cwd);
  const ahead = git(["rev-list", "--count", "origin/master..HEAD"], cwd);
  return RELEASE_SUBJECT.test(subject) && ahead === "1";
}

function gitInvocations(command) {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((segment) => segment.trim().split(/\s+/).map((t) => t.replace(/^['"]+|['"]+$/g, "")))
    .flatMap((tokens) => {
      let i = tokens.findIndex((t) => t === "git" || t === "git.exe" || t.endsWith("/git"));
      if (i === -1) return [];
      i += 1;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        i += tokens[i] === "-C" || tokens[i] === "-c" ? 2 : 1;
      }
      return [{ subcommand: tokens[i], args: tokens.slice(i + 1) }];
    });
}

const isShortFlagWith = (arg, letter) => /^-[a-zA-Z]+$/.test(arg) && arg.includes(letter);

function refspecDestination(spec, cwd) {
  const dst = (spec.includes(":") ? spec.split(":")[1] : spec).replace(/^refs\/heads\//, "");
  return dst === "HEAD" ? git(["branch", "--show-current"], cwd) : dst;
}

function checkPush(args, cwd) {
  const positional = args.filter((a) => !a.startsWith("-"));
  const refspecs = positional.slice(1);
  if (
    args.some((a) => a === "--force" || a.startsWith("--force-with-lease") || isShortFlagWith(a, "f")) ||
    refspecs.some((spec) => spec.startsWith("+"))
  ) {
    block("Blocked: force-push. Push a new commit on top instead.");
  }
  if (args.includes("--no-verify")) {
    block("Blocked: --no-verify. Fix what the git hook reports and push again.");
  }
  if (args.includes("--all") || args.includes("--mirror")) {
    block("Blocked: git push --all/--mirror. Push the one branch by name: git push -u origin <branch>.");
  }
  const targetsMaster = refspecs.length
    ? refspecs.some((spec) => refspecDestination(spec, cwd) === "master")
    : git(["branch", "--show-current"], cwd) === "master";
  if (targetsMaster && !isReleaseBump(cwd)) {
    block(
      "Blocked: pushing to master. Use /commit, which pushes a feature/bug/task branch and opens a PR into master. " +
        "Only the /release commit (subject 'Bump version to X.Y.Z', one commit ahead of origin/master) may be pushed to master.",
    );
  }
}

function checkAdd(args) {
  if (args.some((a) => a === "." || a === "--all" || a === ":/" || a === "*" || isShortFlagWith(a, "A"))) {
    block("Blocked: bulk staging (git add -A / --all / .). Stage files by name: git add <file> <file>...");
  }
}

function checkCommit(args) {
  if (args.includes("--no-verify") || args.some((a) => isShortFlagWith(a, "n"))) {
    block("Blocked: git commit --no-verify. Fix what the pre-commit hook reports and commit again.");
  }
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const command = input?.tool_input?.command;
if (typeof command !== "string") process.exit(0);

// A crashing hook exits 1, which lets the command run unchecked; block git commands instead.
try {
  for (const { subcommand, args } of gitInvocations(command)) {
    if (subcommand === "push") checkPush(args, input.cwd);
    if (subcommand === "add") checkAdd(args);
    if (subcommand === "commit") checkCommit(args);
  }
} catch (error) {
  if (/\bgit\b/.test(command)) {
    block("Blocked: guard-git.mjs crashed (" + error.message + "), so this git command was not checked. Fix .claude/hooks/guard-git.mjs first.");
  }
}
