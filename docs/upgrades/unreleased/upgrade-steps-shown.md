---
breaking: false
migrations: []
areas: [upgrade, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An upgrade no longer hides steps that apply to the app: some in the notes of 1.15.1, 1.15.2 and 1.16.0 were listed as "Not applicable".

- A step's condition that named a folder (`grep apps/web/src …`) matched no file. It now covers every file in the folder.
- A new condition, `present`, also counts a line the kit shipped and the app never changed, such as
  `TENANT_SCOPE_MODE = "off"`.

## How to apply

- Decide whether to turn row-level security on, following `docs/RLS.md` "Turning it on in an app that has `off`": staging
  first. An app under `TENANCY_MODE = "single"` may leave it off, the kit's default there.
  <!-- applies: present apps/web/wrangler*.toml ^TENANT_SCOPE_MODE\s*=\s*"off" -->
- If the app was already past 1.15.0, check each `allTenants` cron task of its own that works for one organisation at a
  time: it skips the ids in `ctx.tenantsOff`, which since 1.15.1 also holds suspended organisations.
  <!-- applies: grep apps/web/src/** allTenants: true -->
- If the app was already past 1.15.1, check that each app test passing a `declared` list to `eventDeclarationIssues` names
  the events of every unit's integrations, as `<integration id>.<name>`.
  <!-- applies: grep apps/web/tests/** eventDeclarationIssues\( -->

## Conflicts to expect

None.

## Verify

- `pnpm kit:upgrade --to <version>` lists the row-level security step for an app whose tomls say `off`.
