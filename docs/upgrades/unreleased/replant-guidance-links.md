---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's guidance step rebases the relative markdown links of text it moves to another folder (an app's README section into `docs/app/`), so each still names the same file.

- Inline links, images and reference definitions are rebased from the source file's folder to the target's, after the 0.x paths are rewritten.
- URLs, anchors, `mailto:`, root-absolute paths, targets in inline code and ones that climb out of the repository are left as they are.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-sort.test.ts` passes in the kit repository.
