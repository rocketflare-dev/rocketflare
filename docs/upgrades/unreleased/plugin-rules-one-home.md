---
breaking: false
migrations: []
areas: [testing, cli]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The gate now holds what an app can break about its installed plugins, so a script needs no `pnpm plugin check` beside `pnpm gate`. The command stays and prints the same findings, with the ones only a plugin's author can act on.

- **`pnpm gate` fails**, in the `plugins` kit check, on: a plugin copied in and not finished; a missing `schema` or `worker` barrel line; a requirement the app no longer meets; a plugin's folder or `plugin.json` gone or unreadable; two plugins with a tool of one name; a route outside a plugin's own paths, or overlapping another plugin's; a `.claude/settings.json` that does not parse.
- **It warns** on any other missing barrel line, a plugin still copied into the app tree, and an offered role the app does not register.
- **`pnpm plugin add` and `upgrade` refuse**, before writing, a release whose table or id a domain or another plugin already has; `upgrade` also refuses an unmet requirement or a reserved secret name, as `add` did.

## How to apply

- Before the upgrade, run `pnpm plugin check` and fix what fails: every new gate failure was already a failure there. An app that never ran it may meet one. <!-- applies: info -->
- A plugin of your own that mounts a route outside `/api/<id>` declares it in `outsideMounts`, with its reason. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
