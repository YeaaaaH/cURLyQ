---
name: verify
description: Verify a finished code change before calling it done: runs the CI gates locally, reads the diff for weakened tests or silenced checks, and reports pass/fail with evidence. Use after finishing any change under src/ or src-tauri/ (feature, fix, refactor), before telling the user it is done, and before /commit.
---

# Verify

Done means the gates were run and their output observed, not that the diff looks right.

## Steps

1. Run `node .claude/skills/verify/scripts/check.mjs`. It picks gates from the paths changed since `origin/master` (committed, uncommitted and untracked): the frontend build for `src/` and frontend config, `cargo fmt`/`clippy`/`test` for `src-tauri/`, the `guard-git` tests for `.claude/hooks/`. Pass `--all` to run every gate. The `pre-push` git hook (`.githooks/pre-push`) runs the same script.
2. If a gate fails, fix the code and rerun. Don't change a test, an assertion, a lint level or a CI step to make a gate pass unless the user asked for that change.
3. Check scope first: list the changed files with `git diff --stat origin/master` and `git status --short`, and mark each one planned or unplanned. Explain or revert every unplanned file. Then read the diff itself, not your own summary of it. If it touches tests, `tsconfig*.json`, `#[allow(...)]` or lint config, `.github/workflows/`, `.githooks/` or this skill's script, go through [reference.md](reference.md).
4. Report in this shape, starting with the changed files (planned / unplanned), then the gates:

   | Gate | Result | Evidence |
   |---|---|---|
   | cargo test | PASS | `test result: ok. 12 passed` |

   Then list test-weakening findings (or "none"). For a change that affects the UI, add "Manual UI check: pending (user)": green gates don't replace the user's manual test.
