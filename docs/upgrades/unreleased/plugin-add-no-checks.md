---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Several plugins are added in one go: `pnpm plugin add <id> --apply --no-checks` only copies each, and one `pnpm plugin finish` installs and generates for all of them.

- `pnpm plugin check` fails, naming the plugin, while one is copied in and not finished.
- `pnpm plugin check <id>`, and the check an add or an upgrade ends with, typechecks that plugin alone and says which it left out. `pnpm plugin check` and `pnpm gate` still typecheck every one.

## How to apply

- A script that installs several plugins may add each with `--no-checks` and end with `pnpm plugin finish`, one `pnpm db:generate`, `pnpm plugin check` and `pnpm gate`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
