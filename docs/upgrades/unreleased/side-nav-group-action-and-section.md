---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

1.0's side nav has group actions and section headings of its own (`NavGroup.action`, `NavGroup.section`); an app that added them to its 0.x side nav sees two differences: the action sits under the group's label as a primary button, and every group naming a section gets a heading.

- A `NavGroup.action` renders after the group's label, above its rows and items, styled `btn btn-primary btn-sm` (an app's 0.x action often sat above the label in the app's own style, such as a gradient button).
- A heading is drawn over every group that names a `section`: two groups naming the same section show it twice, where an app's 0.x nav commonly drew one heading over a run of groups. A section heading covers its group and the unlabelled groups after it, up to the next group with a `section` or a `label`.

## How to apply

- An app whose 0.x side nav had no group actions or section headings of its own: nothing to do.
- Otherwise open the app's side nav and compare it with 0.x.
- A group repeating the section of the group before it (as 0.x allowed, to head a run once): name the `section` on the first group of the run only.
- An app that wants the action above the label, or its own button style, changes its nav layout in the app (`apps/web/src/ui/`); kit-ui's `SideNav` has no seam for either. A test that asserts the 0.x order or class reads 1.0's markup (`role="group"`, the action after the label).

## Conflicts to expect

None.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/nav-model.test.tsx` passes.
- The side nav shows each section heading once, over the groups it covers.
