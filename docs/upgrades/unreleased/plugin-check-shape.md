---
breaking: false
migrations: []
areas: [plugins, scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` now warns when a plugin's routes or pages are fat, it reads a kit binding off env, names roles, records activity without an actor, or uses a deprecated member.

- Six rules, each a warning under `<id>:shape:<rule>:<file>`; the exit code is unchanged:
  - `fat-route`: the thin-route rule (`.claude/rules/api.md` "Routes are thin") over every plugin file that makes a router. A handler that queries, guards (`ctx.guard`, `ctx.can`) or decides by role itself, keeps 25+ lines of helpers, or runs 40+ lines;
  - `fat-page`: the thin-pages rule (`pnpm kit:thin-pages`) over the plugin's lazily loaded pages and `ui/pages/`;
  - `platform`: a binding the kit declares read off env (the plugin's own `plugin.json` bindings are its to read), a `cloudflare:*` import, or the cache API;
  - `role-name`: a role compared or listed by name;
  - `actorless`: a call with an `…As` form taking the actor (`recordActivity`), where the ledger does not already report it as deprecated. This is the form it takes in a copy;
  - `deprecated-member`: `showSuccessToast` and `successMessage` (`uploadPaths`, `uploadLimits` and both `postForm`s are removed: `upload-legacy-removed`).
- The rules live in three new shipped libraries: `packages/kit-tools/src/plugins/thin-rules.mjs` (the thin-route and thin-page rules), `packages/kit-tools/src/plugins/binding-reads.mjs` (the binding-read rule) and `packages/kit-tools/src/plugins/plugin-shape.mjs`. `kit-thin-pages.mjs` and `kit-boundaries.mjs` re-export what moved and report the same.
- Test files are never judged. A copy's own plugin gets the same warnings.

## How to apply

Take `packages/kit-tools/bin/plugin.mjs` and the three new libraries (`packages/kit-tools/src/plugins/thin-rules.mjs`, `packages/kit-tools/src/plugins/binding-reads.mjs`, `packages/kit-tools/src/plugins/plugin-shape.mjs` with its `.d.mts`). Then run `pnpm plugin check` and read the `shape:` warnings. Fix routes and pages first: move each query, access check and helper into a service of the plugin that the route calls with the request context whole. Leave any warning whose fix names a context member your kit lacks until a later upgrade brings it.

## Conflicts to expect

- `packages/kit-tools/bin/plugin.mjs` → a copy that edited `cmdCheck` → keep its edits, add the `checkShape` call after `checkUses` and the `kitBindings` reader.

## Verify

- `pnpm plugin check` exits as before. Each installed plugin with a fat route lists `<id>:shape:fat-route:<file>` among its warnings.
- `pnpm plugin check --json | jq '[.warnings[] | select(.id | contains(":shape:"))] | length'` prints a number, not an error.
