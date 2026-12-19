---
name: solve
description: Solve one GitHub issue end to end — load it, branch, investigate, implement, verify, then stop for the user's manual test before review and commit. Invoked as /solve <issue#>.
disable-model-invocation: true
argument-hint: <issue#>
---

# Solve an issue

A task session works on exactly one issue. It doesn't read or edit the rest of
the backlog; planning happens in `/analyse`.

## Steps

1. **Load the issue**: `gh issue view $ARGUMENTS --comments`. If it's closed,
   or has no clear Acceptance, stop and say so; suggest `/analyse #N`.
   If it's blocked by an open issue, stop and name the blocker.
2. **Branch** from a fresh `master` (`git pull` first). If `git status` shows
   uncommitted changes or the current branch isn't `master`, stop and name the
   leftover branch or files; don't branch on top of them. The prefix comes from
   the issue's type label: `bug` → `bug/`, `enhancement` → `feature/`,
   `task` → `task/`. Name: `<prefix>/<N>-<short-slug>`, e.g. `bug/12-tab-close-crash`.
3. **Investigate before editing.** `bug`: follow the `debugging` skill
   (reproduce, find the root cause). Otherwise follow the `investigation` skill.
   Report the root cause or approach in 2–4 lines before writing code.
4. **Check scope.** If the work turns out clearly bigger than the issue
   (another size class, or touches an area the issue didn't name), stop and
   propose a split via `/analyse` rather than growing the change.
5. **Implement** the issue's Proposal so it meets its Acceptance. Update
   `docs/architecture.md` / `docs/scripting.md` in the same change if they
   become inaccurate.
6. **Run `/verify`.** Then stop: report the change and ask the user to test it
   against the issue's Acceptance in the running app. Don't continue until they
   confirm.
7. **After confirmation:** `/code-review`, fix or dismiss each finding, re-run
   `/verify` if anything changed, then `/commit`. Tell it the issue number so the PR body gets `Closes #N`.
8. **Report** the PR link, plus a short "possible new issues" list for anything
   out of scope noticed along the way. Don't file them; that's `/analyse`'s job.
