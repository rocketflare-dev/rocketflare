---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The side nav footer shows the build a deploy dispatched from a branch is running, `<branch>-<sha7>` as `deploy.yml` names it, where it used to show nothing.

- `SideNav` shows any version `/api/health` reports except an empty one and the dev placeholder `dev`; a release number keeps its `v` prefix, any other version shows as it is.
- `docs/DEPLOY.md` says what the footer shows for a tag, a branch dispatch and `pnpm dev`.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `packages/kit-ui/src/components/shell/SideNav.tsx` and replaces `docs/DEPLOY.md`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/sidenav.test.tsx` passes.
- `pnpm gate` passes.
