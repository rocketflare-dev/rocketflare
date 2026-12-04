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

- 0.52.3's `kit:upgrade` refuses a jump from 0.x to 1.0.0 or later, `--force` included, and names the newest 0.x release. With no `--to`, a 0.x copy is aimed at that release.
- An older copy's upgrader reaches the refusal too: from 0.44.0 on it hands each run to the target release's `scripts/upgrade.mjs`. In 1.0 that file is a permanent refuser over one self-contained library, `scripts/lib/replant.mjs`: whatever the flags, it prints the replant guide, exits 1 and writes nothing.
- The 0.x upgrader itself is gone from 1.0: its code, the 38 `scripts/lib/` files that duplicated kit-tools modules, and `scripts/upgrade-drift.mjs`. The refuser and its library stay in the kit repository only, for 0.x upgraders to find at the tag; a copy made from 1.0 has neither, and its `pnpm kit:upgrade` is the 1.x upgrader (`packages/kit-tools/bin/upgrade.mjs`).
- `pnpm kit:release` exempts the replant release, and only it, from the rule that a `breaking: true` change names `app_steps`. A fragment field, `replant: true`, marks it, and the release opens its note with the notice above.

## How to apply

- A copy on 0.x replants onto 1.0 (the replant guide is not shipped yet). A copy on 1.x has nothing to run for this: its `pnpm kit:upgrade` takes later 1.x releases.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/upgrade-replant.test.ts` passes (kit repository).
- `pnpm gate` passes.
