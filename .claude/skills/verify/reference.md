# Weakened-test and silenced-gate checklist

Report each hit with `file:line` and whether the user asked for it. A hit isn't automatically wrong (a test can change along with intended behavior), but it needs a stated reason.

## Rust (`src-tauri/`)

- A `#[test]` fn or `#[cfg(test)]` module removed, or renamed so it stops running.
- `#[ignore]` or `#[should_panic]` added.
- An `assert!`/`assert_eq!` removed, or its expected value changed to match new output with no intended behavior change behind it.
- An exact check replaced by a weaker one: `assert_eq!(x, y)` becoming `assert!(x.is_ok())`, `.is_some()`, or a `contains`.
- `#[allow(...)]`, `#![allow(...)]` or `#[expect(...)]` added to silence clippy or rustc.
- An error path hidden: `?` or `.unwrap()` swapped for `.unwrap_or_default()` or `let _ =` where a test relied on the error.
- `[lints]` levels lowered in `Cargo.toml`.

## TypeScript (`src/`)

- `// @ts-ignore`, `// @ts-expect-error` or `// @ts-nocheck` added.
- `as any`, `as unknown as T`, or a non-null `!` added only to make an error go away.
- `tsconfig*.json`: `strict`, `noUnused*`, `noFallthroughCasesInSwitch` or similar turned off, or files added to `exclude`.

## CI and hooks

- `.github/workflows/ci.yml`: a step removed, `-D warnings` or `--check` dropped, `continue-on-error` added, or triggers narrowed.
- `.githooks/pre-push` or `scripts/check.mjs`: a gate removed or made non-fatal.
- `.claude/hooks/guard-git.mjs` or `.claude/settings.json`: a block removed.
