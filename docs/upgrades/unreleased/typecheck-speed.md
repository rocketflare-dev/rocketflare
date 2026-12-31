---
breaking: false
migrations: []
areas: [ci, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app's typecheck is faster and needs far less memory: each project uses one type checker, and the gate skips kit packages the app has not changed.

- `tsconfig.base.json` sets `"checkers": 1`. TypeScript 7 starts four per project, each with its own copy of the types, which could run a 2-core, 8 GB CI runner out of memory. Every file is still checked.
- In an app, `pnpm gate`'s typecheck step leaves out each kit package whose files and direct dependency versions are the release's, and says so in one line. A package with an edited file or another dependency version is checked, with every kit package that depends on it. The app's own projects and its plugins always are.
- `pnpm typecheck` still checks every project. A gate whose root `typecheck` script is the app's own runs that script as written.

## How to apply

- Keep one `"checkers"` line in `tsconfig.base.json`: an app that already set it can take the kit's. <!-- applies: edited tsconfig.base.json -->

## Conflicts to expect

- `tsconfig.base.json` → `"checkers": 1` added → keep the app's options and take the line.

## Verify

- `pnpm gate typecheck` passes and prints which kit packages it skipped.
- `pnpm typecheck` passes.
