import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const RELEASE_SUBJECT = /^Bump version to [0-9]+\.[0-9]+\.[0-9]+$/;
const RELEASE_SOURCES = new Set(["HEAD", "master", "refs/heads/master"]);
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "cmd"]);
const SHELL_SCRIPT_FLAGS = new Set(["-c", "-command", "/c"]);
const PUSH_VALUE_OPTIONS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const COMMIT_VALUE_OPTIONS = new Set(["--message", "--file", "--reuse-message", "--reedit-message", "--template", "--author", "--date", "--fixup", "--squash", "--trailer"]);
const BACKTICK = String.fromCharCode(96);

function block(reason) {
  process.stderr.write(reason + "\n");
  process.exit(2);
}

function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

const currentBranch = (cwd) => git(["branch", "--show-current"], cwd);
const baseName = (word) => word.split(/[\\/]/).pop().toLowerCase();
const isShortFlagWith = (arg, letter) => /^-[a-zA-Z]+$/.test(arg) && arg.includes(letter);

// /release pushes its version bump straight to master; allow exactly that one commit.
function isReleaseBump(cwd) {
  const subject = git(["log", "-1", "--format=%s"], cwd);
  const ahead = git(["rev-list", "--count", "origin/master..HEAD"], cwd);
  return RELEASE_SUBJECT.test(subject) && ahead === "1";
}

// Heredoc bodies are data (commit messages, PR bodies), not commands.
function stripHeredocBodies(text) {
  const kept = [];
  let delimiter = null;
  for (const line of text.split("\n")) {
    if (delimiter !== null) {
      if (line.trim() === delimiter) {
        delimiter = null;
        kept.push(line);
      }
      continue;
    }
    kept.push(line);
    const opener = line.includes("<<<") ? null : line.match(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/);
    if (opener) delimiter = opener[2];
  }
  return kept.join("\n");
}

// Splits shell text into commands of words: quoted text stays one word, redirections and their targets are dropped.
function parseCommands(text) {
  const commands = [];
  let words = [];
  let word = "";
  let inWord = false;
  let dropNextWord = false;
  const endWord = () => {
    if (!inWord) return;
    if (dropNextWord) dropNextWord = false;
    else words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      word += text.slice(i + 1, stop);
      inWord = true;
      i = stop;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        if (text[j] === "\\" && j + 1 < text.length) j++;
        word += text[j];
        j++;
      }
      inWord = true;
      i = j;
    } else if (c === "\\" && i + 1 < text.length) {
      word += text[i + 1];
      inWord = true;
      i++;
    } else if (c === ">" || c === "<" || (c === "&" && text[i + 1] === ">")) {
      if (inWord && /^[0-9]+$/.test(word)) {
        word = "";
        inWord = false;
      } else {
        endWord();
      }
      let j = i + 1;
      while (text[j] === ">" || text[j] === "<") j++;
      if (text[j] === "&") {
        j++;
        while (/[0-9-]/.test(text[j] || "")) j++;
      } else {
        dropNextWord = true;
      }
      i = j - 1;
    } else if (" \t\r".includes(c)) {
      endWord();
    } else if (";|&()\n".includes(c)) {
      endCommand();
    } else {
      word += c;
      inWord = true;
    }
  }
  endCommand();
  return commands;
}

function nestedScripts(word) {
  const scripts = [];
  const at = word.indexOf("$(");
  if (at !== -1) scripts.push(word.slice(at + 2));
  const parts = word.split(BACKTICK);
  for (let k = 1; k < parts.length; k += 2) scripts.push(parts[k]);
  return scripts;
}

function gitInvocations(text, cwd, depth = 0) {
  if (depth > 3) return [];
  return parseCommands(stripHeredocBodies(text)).flatMap((words) => {
    const nested = words.flatMap(nestedScripts).flatMap((script) => gitInvocations(script, cwd, depth + 1));
    if (SHELLS.has(baseName(words[0]).replace(/\.exe$/, ""))) {
      const flagAt = words.findIndex((w) => SHELL_SCRIPT_FLAGS.has(w.toLowerCase()));
      if (flagAt !== -1) nested.push(...gitInvocations(words.slice(flagAt + 1).join(" "), cwd, depth + 1));
    }
    if (words[0] === "eval") nested.push(...gitInvocations(words.slice(1).join(" "), cwd, depth + 1));
    const gitAt = words.findIndex((w) => /^git(\.exe)?$/.test(baseName(w)));
    if (gitAt === -1) return nested;
    let i = gitAt + 1;
    let dir = cwd;
    const configs = [];
    while (i < words.length && words[i].startsWith("-")) {
      if (words[i] === "-C") {
        dir = resolve(dir || ".", words[i + 1] || "");
        i += 2;
      } else if (["--git-dir", "--work-tree", "--namespace"].includes(words[i])) {
        i += 2;
      } else if (words[i] === "-c") {
        configs.push(words[i + 1] || "");
        i += 2;
      } else {
        i += 1;
      }
    }
    return [...nested, { subcommand: words[i], args: words.slice(i + 1), cwd: dir, configs }];
  });
}

function parseRefspec(spec, cwd) {
  const force = spec.startsWith("+");
  const bare = force ? spec.slice(1) : spec;
  const [source, destination] = bare.includes(":") ? bare.split(":", 2) : [bare, bare];
  const name = destination.replace(/^(refs\/)?heads\//, "");
  return { force, source, destination: name === "HEAD" || name === "@" ? currentBranch(cwd) : name };
}

function canReachMaster(destination) {
  if (destination === "") return true;
  const pattern = destination.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return ["master", "refs/heads/master"].some((ref) => new RegExp("^" + pattern + "$").test(ref));
}

const workTree = (cwd) => git(["rev-parse", "--show-toplevel"], cwd) || resolve(cwd || ".");

// `git checkout` also restores files, which leaves the branch alone.
function switchesBranch({ subcommand, args, cwd }) {
  if (subcommand === "switch") return true;
  if (subcommand !== "checkout") return false;
  const separator = args.indexOf("--");
  if (separator !== -1 && separator < args.length - 1) return false;
  const target = args.find((a) => !a.startsWith("-"));
  const isFile = target !== undefined && existsSync(resolve(cwd || ".", target));
  return !isFile || git(["rev-parse", "--verify", "--quiet", target], cwd) !== "";
}

function checkPush(args, { cwd, configs }, afterSwitch) {
  if (configs.some((c) => /^((push|remote|branch)\.|core\.hookspath)/i.test(c))) {
    block("Blocked: git -c push./remote./branch./core.hooksPath override on a push. Push without it.");
  }
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (PUSH_VALUE_OPTIONS.has(args[i])) i++;
    else if (!args[i].startsWith("-")) positional.push(args[i]);
  }
  const refspecs = positional.slice(1).map((spec) => parseRefspec(spec, cwd));
  // The hook runs before the command, so it can't see which branch a switch in the same command lands on.
  const namesBranch = refspecs.length > 0 && !positional.slice(1).some((spec) => /(^\+?|:)(HEAD|@)$/.test(spec));
  if (afterSwitch && !namesBranch) {
    block("Blocked: a branch switch and a push without a branch name in one command. Run the push as its own command.");
  }
  const forceFlag = args.some((a) => a === "--force" || a.startsWith("--force-with-lease") || isShortFlagWith(a, "f"));
  if (forceFlag || refspecs.some((r) => r.force)) {
    block("Blocked: force-push. Push a new commit on top instead.");
  }
  if (args.includes("--no-verify")) {
    block("Blocked: --no-verify. Fix what the git hook reports and push again.");
  }
  if (args.includes("--all") || args.includes("--branches") || args.includes("--mirror")) {
    block("Blocked: git push --all/--branches/--mirror. Push the one branch by name: git push -u origin <branch>.");
  }
  const branch = currentBranch(cwd);
  const deleting = args.includes("--delete") || args.includes("-d");
  let releasable = !deleting && branch === "master";
  let targetsMaster;
  if (refspecs.length) {
    const toMaster = refspecs.filter((r) => canReachMaster(r.destination));
    targetsMaster = toMaster.length > 0;
    releasable = releasable && toMaster.every((r) => RELEASE_SOURCES.has(r.source));
  } else {
    const pushTarget = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"], cwd);
    targetsMaster = branch === "master" || pushTarget.endsWith("/master");
  }
  if (targetsMaster && !(releasable && isReleaseBump(cwd))) {
    block(
      "Blocked: pushing to master. Use /commit, which pushes a feature/bug/task branch and opens a PR into master. " +
        "Only the /release commit (subject 'Bump version to X.Y.Z', one commit ahead of origin/master, pushed from master) may go to master.",
    );
  }
}

function checkAdd(args) {
  if (args.some((a) => /^\.\/?$/.test(a) || a === "--all" || a === ":/" || a === "*" || isShortFlagWith(a, "A"))) {
    block("Blocked: bulk staging (git add -A / --all / .). Stage files by name: git add <file> <file>...");
  }
}

function checkCommit(args) {
  const noVerify = "Blocked: git commit --no-verify. Fix what the pre-commit hook reports and commit again.";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") break;
    if (arg === "--no-verify") block(noVerify);
    if (/^-[a-zA-Z]+$/.test(arg)) {
      const letters = arg.slice(1);
      const valueAt = letters.search(/[mFCct]/);
      if ((valueAt === -1 ? letters : letters.slice(0, valueAt + 1)).includes("n")) block(noVerify);
      if (valueAt === letters.length - 1) i++;
    } else if (COMMIT_VALUE_OPTIONS.has(arg)) {
      i++;
    }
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
  const switchedTrees = new Set();
  for (const call of gitInvocations(command, input.cwd)) {
    if (switchesBranch(call)) switchedTrees.add(workTree(call.cwd));
    if (call.subcommand === "push") checkPush(call.args, call, switchedTrees.has(workTree(call.cwd)));
    if (call.subcommand === "add") checkAdd(call.args);
    if (call.subcommand === "commit") checkCommit(call.args);
  }
} catch (error) {
  if (/\bgit\b/.test(command)) {
    block("Blocked: guard-git.mjs crashed (" + error.message + "), so this git command was not checked. Fix .claude/hooks/guard-git.mjs first.");
  }
}
