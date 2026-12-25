---
breaking: false
migrations: []
areas: [plugins, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

The app's own code in a plugin's `app/` folder may import the app's domains, through each domain's `public.ts` or blocks entry.

- It covers `apps/web/src/plugins/<id>/app/` and the `support/` folders of the plugin's scaffold tests. A domain's blocks
  entry is `apps/web/src/<domain>/blocks/index.ts` or `blocks.tsx`. `apps/web/src/plugins/KIT.md`, "Boundaries"
- The plugin's own code still imports no domain, and anything deeper in a domain is refused, in the gate and in
  `pnpm plugin check`
- The gate fails when browser code reaches a domain's server code through a blocks entry (`browser-imports-server`)

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
