---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

On a phone the drawer shows the brand wherever the top bar's brand gives way to `headerStart`, the top bar's brand link keeps a 44 px touch width, and a user's avatar falls back to initials and sends no referrer.

- `SideNav`'s brand row (`.app-nav-brand`) shows again below `sm` under `brandBesideHeaderStart="from-sm"` (the default) and below `lg` under `"never"`, while `headerStart` renders something; `Layout` sets `data-brand-beside` on the drawer for `kit.css` to read. Before, a phone showing the organisation switcher had no brand anywhere.
- The top bar's brand link takes `pointer-coarse:min-w-11` as well as `min-h-11`, so it stays a 44 px target when it shrinks to the mark.
- `UserMenu` shows the initials when the avatar image fails to load; it and `AvatarStack` fetch avatars with `referrerPolicy="no-referrer"`, which a Google avatar requires.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `Layout.tsx`, `SideNav.tsx`, `UserMenu.tsx`, `AvatarStack.tsx` and `kit.css`.
- If the app patched its own brand into the drawer for phones, remove the patch.

## Conflicts to expect

An app that edited `UserMenu.tsx` or `AvatarStack.tsx` for the same avatar fallback or referrer policy gets a three-way merge; keep the kit's version.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/layout.test.tsx packages/kit-ui/tests/ui/user-avatar.test.tsx` passes.
- At 360 px wide with the organisation switcher showing, the open drawer shows the brand at its top.
- `pnpm gate` passes.
