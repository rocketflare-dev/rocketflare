---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The browser no longer sends `GET /api/groups/mine` for a person whose role lacks `read Group`, which the server answered with 403 on the documents page and on the person's profile.

- Only what is requested changes. The page looks the same, and the server's check is as before
- The rule is in `useMyGroups`, so a plugin's or the app's own page that calls it follows it too. For such a person the hook gives no data, as before, and now no error either

## How to apply

None.

## Conflicts to expect

- `packages/kit-ui/src/hooks/useGroups.ts` → `useMyGroups` is enabled by `read Group` → take the kit's side

## Verify

- `pnpm gate` passes
