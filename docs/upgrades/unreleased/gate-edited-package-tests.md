---
breaking: false
migrations: []
areas: [tools, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./gate/test-tiers#TestTiers
    change: compatible
---

## What changed

An app's gate runs the tests of every kit package it edits, so its own cases for an edit to kit code run in CI instead of only when somebody sets `TEST_KIT_PACKAGES`.

- `testTiers` reads `kit:verify`'s report in an app: a package with a file edited, added, removed or held is collected; a Markdown file alone (a README) pulls in nothing. It adds `edited` to its answer.
- `TEST_KIT_PACKAGES` still adds packages for one run; a package both edited and named is collected once. The kit repository collects every package, as before.
- `pnpm test`, `pnpm gate` and `pnpm gate --list` say which packages were collected because the app edits them; `--list --json` carries `edited` in `packageTests`.
- `kit:verify`'s report says the gate runs the edited packages' tests, instead of naming the `TEST_KIT_PACKAGES` command.
- `docs/CONCEPTS.md` §13.6, `.claude/rules/kit/testing.md`, `KIT.md`, `SETUP.md` and every package README say when a package's tests run in an app.

## How to apply

- Take the release: `pnpm kit:upgrade` merges the kit-tools and kit-contracts files and replaces the guidance.
- Run `pnpm gate --list` and read its `package tests:` line: the packages it names as edited now run in the gate and in CI.
- Run `pnpm gate`. A package test that fails there tests the app's edit, or a unit the app removed: fix the edit, or move a test the app wrote into the package beside the code it proves.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/test-tiers.test.ts` passes (`TEST_KIT_PACKAGES=kit-tools` in an app).
- `pnpm gate --list` names each package `pnpm kit:verify` lists an edit to as collected.
- `pnpm gate` passes.
