---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` takes a release from another repository for one run (`--repo`), compares the commit as well as the version, shows git's own words when a fetch fails, passes a flag it does not know to the release's upgrader, and its report asks a person only for what is left to do.

- `pnpm kit:upgrade --repo <path|url>`: the releases come from that repository for this run only, in a mirror of their own (`.upgrade/kit-repo-<hash>.git`); `.rocketflare.json` `kit.repo` is never changed, and the report names the source.
- "Already on X.Y.Z" only when the release's tag names the commit the app records. A tag that moved (git's `would clobber existing tag`, now printed) is refused as moved, the app's own version included; the same version at another commit is refused naming both, and taken with `--to X.Y.Z`, the base's tree in `.upgrade/X.Y.Z-<commit>/tree/`.
- The hand-over contract: the installed upgrader reads `--to`, `--repo`, `--no-fetch`, `--apply`, `--no-gate` and `--help`, and hands every other argument to the target release's upgrader, which refuses one it does not know.
- The report's "What a person must do" leaves out the steps that ask for nothing or only to take what the upgrade took, lists apart as done the steps naming only files it replaced whole, and numbers the rest; a file the app changed whose only kit change is the version line is no longer listed with an empty diff.
- A patch that no longer applies names the porting note that names it, and offers `pnpm kit:own <package> release --discard --apply` first.

## How to apply

- Nothing is required: `kit:upgrade` arrives with `packages/kit-tools`, and the report reads as before where none of this applies.

## Conflicts to expect

None.

## Verify

1. `pnpm kit:upgrade --help` lists `--repo`.
2. `pnpm gate` passes.
