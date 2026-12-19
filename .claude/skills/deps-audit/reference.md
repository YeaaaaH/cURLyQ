# Dependency audit reference

## What counts as shipped

- **npm:** a package is shipped when it is reachable from a JS import in `src/` (`import`, `from`, dynamic `import("...")`), following its dependencies. A CSS `@import` (e.g. `shadcn/tailwind.css`) marks only that package as shipped, since only the stylesheet is bundled. Everything else (CLIs like `shadcn`, `vite`, `typescript`, PostCSS tooling) is dev-only: it runs on the developer's machine and never reaches users. An `import()` of a computed string isn't detected.
- **Rust:** every crate in `Cargo.lock` is treated as shipped. RustSec's JSON carries no severity score, so any Rust vulnerability blocks until it's fixed or explicitly ignored.

## Fix paths

- **npm, shipped:** `npm update <pkg>`, or update the direct dependency that pulls it in (`npm ls <pkg>` shows the chain). Use an `overrides` entry in `package.json` only as a last resort, with the advisory id in the commit message.
- **npm, dev-only:** same commands, but it doesn't block a release.
- **Rust:** `cargo update -p <crate>` from `src-tauri/`. If the patched version needs a semver-major bump of a direct dependency (e.g. `reqwest`), plan that upgrade as its own task.
- **No fix available:** ignoring an advisory needs the user's approval. For Rust, add it to `src-tauri/.cargo/audit.toml` under `[advisories] ignore = ["RUSTSEC-..."]` with a comment saying why.
- **Rust warnings** (unmaintained, unsound, yanked): reported, never blocking. The GTK3 crates Tauri uses on Linux are flagged unmaintained upstream and can't be fixed from this repo.

## Tauri pairs

Each JS package must share major.minor with its crate, or `tauri build` fails or misbehaves at runtime:

| npm | crate |
|---|---|
| `@tauri-apps/api` | `tauri` |
| `@tauri-apps/plugin-dialog` | `tauri-plugin-dialog` |
| `@tauri-apps/plugin-opener` | `tauri-plugin-opener` |

To align a pair, move the lagging side: `npm install <pkg>@~X.Y` or `cargo update -p <crate> --precise X.Y.Z`. Keep the `TAURI_PAIRS` list in `scripts/audit.mjs` in sync when a plugin is added.
