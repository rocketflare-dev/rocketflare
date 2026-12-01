---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` no longer writes back the `example-hr` and `example-sales` entries a copy removed from `.rocketflare.json`: an example counts as new only when the release the copy upgrades from did not have it.

- `arrivingExamples` (`scripts/lib/upgrade-lib.mjs`) reads the kit's manifest at the copy's starting release as well as the target's. An example that release already listed, and the copy's manifest lacks, is one the copy deleted: it is not reported "available, not applied" and not recorded at the stamp.
- An example a release really adds is still reported and recorded absent, as before.
- The target release's upgrader plans each jump, so this fix applies to the jump to this release itself.

## How to apply

- Take `scripts/upgrade.mjs`, `scripts/lib/upgrade-lib.mjs` and `scripts/lib/upgrade-lib.d.mts`.
- A copy whose previous upgrade wrote the two entries back after it had removed them (its `kit-manifest` test then fails "reports nothing absent (this app)"): delete the `example-hr` and `example-sales` objects from `surfaces` in `.rocketflare.json` again, in this upgrade's commit. From this release on they stay deleted.
- A copy that keeps the two entries, recorded absent, changes nothing.

## Conflicts to expect

None.

## Verify

- `pnpm kit:upgrade --to <this release>` does not list `example-hr` or `example-sales` under "Available, not applied" in a copy whose manifest no longer names them.
- `pnpm gate` passes.
