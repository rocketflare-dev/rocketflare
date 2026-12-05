---
breaking: false
migrations: []
areas: [plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin tooling calls the names the kit exports its public API, never its surface, which means a replaceable part in `.rocketflare.json`.

- `plugin add` and `plugin check` now say `<entry> :: <name> is not in this kit's public API`, not `… is not in this kit's surface`.
- The fix `plugin check` prints for a name the kit no longer provides now says `<name> is gone from the kit's public API`.
- `docs/KIT-API.md` quotes the new message.

## How to apply

- Take the kit's `packages/kit-tools/bin/plugin.mjs` and `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`.
- A script or CI step of the copy's own that matches the old text: match `is not in this kit's public API` instead.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only packages/kit-tools/tests/config/plugin-lib.test.ts` passes.
- `pnpm gate` passes.
