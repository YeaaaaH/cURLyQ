---
name: analyse
description: Planning and investigation session — turn an idea, symptom, area or backlog review into well-formed GitHub issues, or reshape existing ones. Read-only on the repo; creates or edits issues only after the user confirms the drafts. Invoked as /analyse <topic | #N | backlog>.
disable-model-invocation: true
argument-hint: <topic | #N | backlog>
---

# Analyse

Investigation and planning happen here; `/solve` only executes issues. This
session never edits code or repo files.

## Modes (from `$ARGUMENTS`)

- **Topic, idea or symptom**: investigate, then draft new issue(s).
- **`#N`**: re-examine one issue: refine its body, split it, or close it.
- **`backlog`**: `gh issue list --state open --limit 200 --json number,title,labels`;
  flag stale, duplicate, oversized or blocked issues, propose the `next` set.

## Steps

1. **Check for duplicates**: `gh issue list --state all --search "<keywords>"`
   before drafting anything new.
2. **Investigate** with the `investigation` skill: find the code involved and
   confirm what's actually true today. For a bug, reproduce or locate the cause
   only as far as it takes to write the issue; the fix is `/solve`'s job.
3. **Draft** each issue with this body:

       **Problem**: what's wrong or missing, and why it matters.
       **Proposal**: the intended approach, with decisions already made.
       **Acceptance**: how the user will check it by hand in the running app.
       **Files**: entry points (`path:line` or symbol names).
       **Blocked by**: #N (omit if none)

   Labels: one type (`bug` | `enhancement` | `task`), one `area:*`, one
   `size:S|M|L`. An L item becomes an epic holding the design, with S/M
   sub-issues that link back to it; no sub-issue should itself be L.
4. **Present all drafts and changes as one list** (title, labels, body) and
   wait for the user's go-ahead. Apply only what they approve.
5. **Apply**: `gh issue create --title ... --label ... --body-file <tmp>`
   (body through a temp file in the scratchpad, never inline shell quoting).
   Edits via `gh issue edit`, closes via `gh issue close --reason "not planned"`
   with a one-line comment saying why.
6. **Report** the created or changed issue links.

## Labels

Create a missing label on first use with `gh label create`:
`area:security|workflows|variables|scripting|http|testing|tooling`,
`size:S|M|L`, `next`, `task`.
