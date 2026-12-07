---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant now raises an item for app code that 1.0 reads the same but draws or counts differently. It also marks an item whose text runs into a known 1.0 change.

- Once every step has run, `next` scans the replanted tree once (`scripts/replant/behaviour.mjs`). It reads the app's own code and the packages of the plugins carried as the app's own:
  - `behaviour-nav-badge`: a `navBadges` source with no `count` reader whose path asks for no page. 1.0's badge reads `pagination.total` unless the source declares `count`. A 0.x route answering `{ count }` then showed no badge, and no item said so. The item names the route and the fix: declare `count` from the route's zod contract.
  - `behaviour-nav-root`: a unit's badge or rows source keyed under a root that is not the unit's own, such as the kit's `agent-run`. 1.0 refuses it with `NavSourceError` when the UI assembles.
  - A badge or rows source held in a variable is scanned too: `const navBadges = {…}` passed by shorthand, or a variable passed by name (`navBadges: badges`, `rows`).
  - `behaviour-side-nav`: the app's nav groups with an `action` or a `section`. The item says how 1.0 draws them (the action under its label as `btn-primary`, a heading over every group naming a section) and points at the `side-nav-group-action-and-section` note. The owner chose 1.0's look.
- `KNOWN_CHANGES` (`scripts/replant/known-obsolete.mjs`): an item whose copy text refuses `domain_not_allowed` or reads Google's `hd` shows "1.0 changed: …". The line says that 1.0's reason is `email_domain_not_allowed`, that the fence also checks the `hd` claim, and points at the `email-domain-admission` note.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
