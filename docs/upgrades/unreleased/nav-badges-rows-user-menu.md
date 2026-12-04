---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Units and the app can now give the side nav live counts, section headings, a group action, data rows and active-path rules, and add links to the account menu, all as data.

- `NavItem` gains `badgeTone` (`warning` | `accent`), `activeOn` and `notActiveOn`; `badgeKey` is any string.
- `NavGroup` gains `section` (a heading over its run of groups), `action` (`NavGroupAction`: a link `to`, or a window `CustomEvent` named by `event`) and `rows` (`NavRowsSource`: a GET path, a query key, `select`, `icon`, `max` (5), `empty`, `more`).
- `UiPlugin` and `defineDomainUi` gain `navBadges` (`NavBadgeSource` by key) and `userMenu` (`UserMenuLink[]`); `createKitUi` takes both for the app's own. A unit's badge key and its badge and rows query-key roots must start with its id; the kit's own two badge keys and a duplicate key are refused at start (`NavSourceError`).
- `activeNavTarget` accepts items with `activeOn` / `notActiveOn` as well as paths.
- Every nav group renders as a `role="group"` labelled by its label.
- New public types in `@rocketflare/kit-sdk/ui-wiring` and `@/plugins/api/ui-wiring`: `NavBadgeTone`, `NavGroupAction`, `NavRow`, `NavRowsSource`, `NavBadgeSource`, `UserMenuLink`.
- `example-hr` shows a section heading, a pending count on Leave and a "My leave" account-menu link; `example-sales` a "New lead" action and its latest leads as rows.

## How to apply

- Take the kit packages (`packages/kit-ui`, `packages/kit-sdk`): sealed, replaced whole.
- An app that edited `SideNav.tsx`, `UserMenu.tsx` or `useNavBadges` to add a count, a heading, rows or a menu link: give the package edit back (`pnpm kit:own kit-ui release`) and declare the same as data — `navBadges` + `badgeKey` on the unit, `section` / `action` / `rows` on the group, `userMenu` on the unit or `createKitUi({ userMenu })` in `apps/web/src/ui/kit.ts`.
- Take `apps/web/src/example-hr/ui/index.ts`, `apps/web/src/example-sales/ui/index.ts`, `apps/web/src/example-sales/ui/pages/LeadsPage.tsx` and the example tests only if the copy keeps the examples.

## Conflicts to expect

- `apps/web/src/ui/kit.ts` → none from the kit; an app adding `userMenu` writes it there.
- A copy's own test asserting the side nav's exact markup → each group is now wrapped in a labelled `role="group"` → query by role and name.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/nav-model.test.tsx` passes.
- `pnpm test ui apps/web/tests/example-hr/ui/leave-nav.test.tsx apps/web/tests/example-sales/ui/leads-nav.test.tsx` passes while the examples are kept.
- `pnpm design:lint` and `pnpm gate` pass.
