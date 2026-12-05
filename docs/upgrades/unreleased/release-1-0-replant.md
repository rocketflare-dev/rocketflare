---
order: first
breaking: false
migrations: []
areas: [scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
replant: true
---

## What changed

1.0.0 is the replant release: `kit:upgrade` never carries a 0.x copy across it, and from 1.0 on the update check offers a 0.x copy only the newest 0.x release.

- `kit:upgrade` refuses a jump from 0.x to 1.0.0 or later, `--force` included, and names the newest 0.x release. With no `--to`, a 0.x copy is aimed at that release. Within 1.x it upgrades as before.
- An older copy's upgrader reaches the refusal too: from 0.44.0 on it hands each run to the target release's `scripts/upgrade.mjs`.
- `pnpm kit:release` exempts the replant release, and only it, from the rule that a `breaking: true` change names `app_steps`. A fragment field, `replant: true`, marks it, and the release opens its note with the notice above.

## How to apply

- Nothing to run in a copy on 1.x.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/upgrade-replant.test.ts` passes (kit repository).
- `pnpm gate` passes.
