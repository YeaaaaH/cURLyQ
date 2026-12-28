import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./guard-git.mjs", import.meta.url));
// Git sets GIT_* for its own hooks; inherited from pre-push, they would point these tests at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

let repo;
const git = (...args) => execFileSync("git", args, { cwd: repo, env, stdio: "pipe" });
const commit = (subject) =>
  git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", subject);

function runHook(input) {
  return spawnSync(process.execPath, [HOOK], { cwd: repo, env, input, encoding: "utf8" }).status;
}
const check = (command) => runHook(JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: repo }));

function blocks(commands) {
  for (const command of commands) it("blocks: " + command, () => assert.equal(check(command), 2));
}
function allows(commands) {
  for (const command of commands) it("allows: " + command, () => assert.equal(check(command), 0));
}

before(() => {
  repo = mkdtempSync(join(tmpdir(), "guard-git-"));
  git("init", "-q", "-b", "master");
  git("remote", "add", "origin", "https://example.invalid/none.git");
  commit("Initial commit");
  git("update-ref", "refs/remotes/origin/master", "HEAD");
  git("config", "branch.master.remote", "origin");
  git("config", "branch.master.merge", "refs/heads/master");
  git("branch", "feature/x");
  git("worktree", "add", "-q", "-b", "task/other", "other");
  mkdirSync(join(repo, "sub"));
  writeFileSync(join(repo, "a.txt"), "a");
});
after(() => rmSync(repo, { recursive: true, force: true }));

describe("on a feature branch", () => {
  before(() => git("checkout", "-q", "feature/x"));

  blocks([
    "git push origin master",
    "git push origin HEAD:master",
    "git push origin HEAD:refs/heads/master",
    "git push origin HEAD:heads/master",
    "git push origin :master",
    "git push -f",
    "git push --force-with-lease",
    "git push origin +feature/x",
    "git push --no-verify",
    "git push --all origin",
    "git push --branches origin",
    "git push --mirror origin",
    "git push origin :",
    "git push origin 'refs/heads/*:refs/heads/*'",
    "git push origin 'refs/*:refs/*'",
    "git push origin 'm*'",
    "git checkout master && git merge feature/x && git push",
    "git checkout master -- && git push",
    "git checkout - && git push",
    "git checkout master && git -C sub push",
    "git switch master && git push",
    "git checkout master; git push origin HEAD",
    "git --git-dir .git push origin master",
    "git --git-dir=.git push origin master",
    "git --work-tree . push origin master",
    "git -c core.hooksPath=/dev/null push origin feature/x",
    "git -c push.default=matching push",
    "cmd /c git push origin master",
    "bash -c 'git push origin master'",
    "git add -A",
    "git add .",
    "git add ./",
    "git add -- .",
    "git commit --no-verify -m x",
    "git commit -nm x",
  ]);
  allows([
    "git status",
    "git push origin feature/x",
    "git push -u origin feature/x",
    "git checkout -b task/y && git push -u origin task/y",
    "git pull && git checkout -b task/y",
    "git checkout -- a.txt && git push",
    "git checkout a.txt && git push",
    "git checkout -b task/y; git -C other push",
    "git push origin 'refs/tags/*'",
    "git push origin 'feature/*'",
    "git add src/App.tsx",
    "git commit -m 'Explain why git push origin master is blocked'",
  ]);
});

describe("on master", () => {
  before(() => git("checkout", "-q", "master"));

  it("blocks an ordinary commit", () => {
    commit("Add a feature");
    assert.equal(check("git push"), 2);
    assert.equal(check("git push origin @"), 2);
    assert.equal(check("git push origin heads/master"), 2);
    git("reset", "-q", "--hard", "origin/master");
  });
  it("allows a single release bump and its tag", () => {
    commit("Bump version to 1.2.3");
    assert.equal(check("git push && git push origin v1.2.3"), 0);
    git("reset", "-q", "--hard", "origin/master");
  });
  it("blocks a release bump on top of another unpushed commit", () => {
    commit("Add a feature");
    commit("Bump version to 1.2.3");
    assert.equal(check("git push"), 2);
    git("reset", "-q", "--hard", "origin/master");
  });
});

it("ignores input that isn't JSON", () => assert.equal(runHook("not json"), 0));
