---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Settings gains a Domains tab where admins give groups a member or admin role inside each domain or plugin, and see each unit's declared data flows.

- New tab `?tab=domains` (`manage Group`), `apps/web/src/ui/pages/settings/DomainAccess.tsx`: a left sub-nav (`DomainNav.tsx`; a select below `lg`) with an Overview (the data-flow diagram and a summary) and one entry per unit, the selected one in `&unit=<id>`; each unit's view holds its grants by group (add, change role, remove) and its `dependsOn` in words, both directions, each unit named a link to its own.
- With no grants the tab says everyone keeps their organisation role; changes save at once, with no success toast.
- New hook `apps/web/src/ui/hooks/useDomainGrants.ts`; query key `queryKeys.groups.domainGrants` (`['groups', 'domain-grants']`).

## How to apply

- Take `apps/web/src/ui/pages/settings/DomainAccess.tsx`, `apps/web/src/ui/pages/settings/DomainNav.tsx`, `apps/web/src/ui/hooks/useDomainGrants.ts` and `apps/web/tests/ui/domain-access.test.tsx` as they are.
- In `apps/web/src/ui/lib/query-keys.ts`, add `domainGrants: ['groups', 'domain-grants'] as const` to the `groups` family.
- In `apps/web/src/ui/pages/settings/tabs.ts`, add `'domains'` to `CoreSettingsTabId` and the `domains` entry after `groups`; in `SettingsLayout.tsx`, map `domains` to `<DomainAccessSettings />`.
- Take the "Domains" section of `apps/web/src/ui/pages/settings/CLAUDE.md` and the Settings → Domains sentence in `docs/CONCEPTS.md` §1 ("Domain grants").

## Conflicts to expect

- A copy that already has its own settings tab with the id `domains`: rename one of them.

## Verify

- `pnpm test ui apps/web/tests/ui/domain-access.test.tsx` passes.
- `pnpm design:lint` passes.
- `pnpm gate` passes.
