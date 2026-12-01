---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade --apply` no longer records the new kit version in `.rocketflare.json`, even with no reject; `--continue` is always the last step, and it finishes a hop an older apply already stamped instead of refusing it.

- Before, an apply with no reject and no conflict stamped `kit.version`, `kit.commit` and `history` while the manual files (`package.json`, `launch.kit.json`, the tomls) were still to do. The `--continue` those steps end with then refused: "already stamped, or the plan is from another run".
- `--apply` still regenerates the generated files after a clean apply. It prints the `--continue` command that finishes the release.
- `--continue` marks the plan `continued`. When `.rocketflare.json` already records the plan's target, `history` ends with exactly this hop and the plan is not `continued`, it finishes that hop without a second history entry. A second `--continue` says the plan is already recorded and writes nothing.
- `/rf-upgrade` and `docs/CONCEPTS.md` §13 describe the new last step.

## How to apply

- Take `scripts/upgrade.mjs`, `scripts/design-docs.mjs` (a comment) and `.claude/skills/rf-upgrade/SKILL.md`.
- The target release's upgrader applies this jump, so this release's own `--apply` already leaves the stamp alone: after the manual files, run `pnpm kit:upgrade --to <this release> --continue`, then commit. Without it `.rocketflare.json` stays on the old version and the next upgrade plans from there.
- A copy whose 0.51.3 `--continue` refused with "already stamped" has nothing to do: its apply wrote the right stamp and regenerated the generated files.
- To take the tokens a release adds with `pnpm design:docs --add-missing-tokens` before `--continue`, pass `--kit-ref <this release>`: until `--continue`, `.rocketflare.json` still records the old one.

## Conflicts to expect

A copy that edited its `/rf-upgrade` skill sees a conflict in `.claude/skills/rf-upgrade/SKILL.md`: keep your lines and take the kit's `--continue` wording.

## Verify

- After `pnpm kit:upgrade --to <this release> --apply`, `git diff --cached .rocketflare.json` shows no `kit` change; after `--continue` it shows the new version and one new `history` entry.
- `pnpm gate` passes.
