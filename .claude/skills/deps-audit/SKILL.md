---
name: deps-audit
description: Audit cURLyQ's npm and Rust dependencies for security advisories, pending updates and Tauri JS/Rust version drift, and refresh them with semver-compatible updates. Use when the user asks to audit, check or update dependencies, when /release runs its dependency gate, or when a security advisory comes up.
---

# Dependency audit

Two modes: **audit** is read-only and gates every release; **refresh** applies semver-compatible updates in their own PR before a release.

## Audit

1. Run `node .claude/skills/deps-audit/scripts/audit.mjs`. Add `--record` to update the `Last dependency audit` line in `docs/releasing.md`. Exit code 1 means a blocking finding.
2. Relay the script's sections. For each blocking finding, give the fix path from [reference.md](reference.md).

Blocking: high/critical advisories in npm packages that ship in the app, any RustSec vulnerability, or Rust advisories that couldn't be checked. Everything else is reported but doesn't block.

## Refresh

1. Run `npm update` at the repo root and `cargo update` in `src-tauri/`. Both stay inside semver ranges. Don't bump a major version here; list the majors from the audit for the user instead.
2. Rerun the audit. If it reports a Tauri pair mismatch, align both sides as described in [reference.md](reference.md).
3. Run the `verify` skill's script with `--all`, then hand off for the user's manual test of the app.
4. Run `node .claude/skills/deps-audit/scripts/audit.mjs --record --refreshed` and commit the refresh as its own PR, not mixed with feature work.
