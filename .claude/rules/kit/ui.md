---
paths:
  - apps/web/src/ui/**
  - apps/web/vite.config.ts
  - apps/web/postcss.config.js
  - packages/kit-ui/src/**
  - apps/web/src/*/ui/**
  - apps/web/src/plugins/*/ui/**
  - apps/web/src/plugins/*/ui.ts
  - packages/plugin-*/src/ui/**
  - packages/plugin-*/scaffold/**/ui/**
---

# UI Patterns

React 19, Vite, DaisyUI 5 on Tailwind v4, React Router 7, TanStack Query 5, Heroicons only. The kit's
blocks and hooks: `packages/kit-ui/README.md`. The side nav: `.claude/rules/kit/nav.md`. A plugin's
UI: `.claude/rules/kit/plugin-ui.md`.

## Look

**Before UI work, read `docs/design/DESIGN.md` if it exists**: the app's own visual system wins over
the defaults below.

- **No colour literal and no palette utility** (`bg-blue-50`). Use DaisyUI's semantic classes or the
  kit's tokens (`--surface-*`, `--border-*`, `--text-*`, `--tone-*`; `.surface-panel`, `.data-table`,
  `.status-badge`, `.text-muted`). Values live only in `src/shared/theme-tokens.css` and
  `ui/theme.css`
- Add or rename a theme in `ui/themes.ts`, `theme-tokens.css` and `theme.css` together. After a colour
  change run `pnpm test config contrast`
- Rebrand through `src/brand.ts`, `ui/brand/` and `createKitUi({ brand })`, never by editing `kit.css`.
  A component reads `useBrand()` and `useThemes()` and names neither. Style a configured logo through
  `[data-brand-logo]`
- An app's own CSS goes at the end of `ui/index.css`. Tailwind scans only the `@source` folders, so a
  class written elsewhere is never generated. Safelist prop-built classes only
- No new UI library without a stated reason

## Visual quality

`pnpm design:lint` checks this list. An earned exception is `// ui-allow <rule>: <reason>` on the line
above. In an app a ban is a warning: new UI follows the rules, and a style the app chose stays.

**The craft floor**, for every screen:

- Text at 4.5:1, control edges and focus at 3:1
- One type scale; prose at 65–75ch
- Every state: hover, focus, disabled, loading (a skeleton shaped like the content), error, empty (an
  `EmptyState` that says what to do next)
- Selection, caret, scrollbars and focus ring themed; tabular numerals where numbers line up
- Copy in the person's words, never the kit's internals or a raw event code
- **Use the kit's controls before building one**: a search or filter field is `SearchInput`, a page head
  `PageHeader`, a box of work `SectionPanel` (`@rocketflare/kit-sdk/ui-kit`; every name: `docs/kit-sdk/ui-kit.md`)
- One authored motion moment per screen at most

**Bans**, and what to do instead:

- `gradient-text`: solid `--text-primary`
- `eyebrow-label` (a small uppercase kicker above a heading): context goes under the title
- `glow-shadow`, `hard-shadow`: `--shadow-panel` / `--shadow-popover`
- `side-stripe` (a thick border on one side of a box): a tone, or the icon and the words
- `emoji-icon`: Heroicons, or the word
- `border-and-shadow`: one or the other; `.surface-panel` already chose
- `raw-colour`, `palette-utility`: tokens
- `tiny-type`: 12px (`text-xs`) is the floor; quieten with `.text-muted`
- `nested-card`: group with space, a `--border-subtle` divider or `.surface-inset`
- `decorative-background`: flat `--surface-app` / `--surface-panel`

**Reflexes**, usually wrong: `identical-card-grid` (use a list, a table or the nav), `hero-metric`,
`decorative-chart`, `decorative-mono`, `reflex-modal` (three or more fields is usually a page),
`section-numbers`.

## Pages and components

- **A page is layout and choices.** A server call goes in a resource hook, a permission rule beyond one
  `can()` in a hook over a pure function, a form's rules in a hook beside it, a reused part in
  `components/<area>/`. A component never imports a page
- Check `components/shared/` before writing a modal, empty state, toast, pagination or section panel.
  Import a block from its public subpath; its parts do not resolve
- **A surface somebody acts on is a page, not a modal**: the decision above the content, focus on its
  heading and never on the destructive button, one sentence for a person who may not decide, and a
  409 shown as `alert-info` with a refetch
- `Modal` asks to close through `onClose` and stays until `open` is false, so a form can confirm first
- **A settings section is visible under a clear heading**, never behind a disclosure; a long list in one
  shows its first few items and `ShowMore`
- Every list renders `PaginationControls`. A form validates with the server's schema and shows
  `FieldError` per field
- **An autosaving form never loses a keystroke**: one save in flight at a time, and the form is clean
  only when what was saved equals what it holds now. Clearing a dirty flag when a save returns drops
  what was typed during it
- A long, growing list windows. Auto-scroll only when the reader is at the bottom and the last row's
  id changed
- Never close the shell's drawer from a link: `Layout` does. Code that sets `#drawer-toggle` itself
  dispatches `change`
- A control on a phone takes a 44px target: `pointer-coarse:min-h-11`, or `.touch-target` where the
  drawn size must stay. The top bar fits 360px
- Dates come from kit-ui's `display/format.ts`; the app's wording is `setDateWording()` in `ui/kit.ts`
- Model output renders through `Markdown`, never `dangerouslySetInnerHTML`; a person's text is
  verbatim (`whitespace-pre-wrap`). Never load an image that a model or a document names
- Anything that says where an answer came from renders through `<Provenance>`
- **A return address passes `safeReturnUrl`** before `navigate` or `location.assign`, or the sign-in page
  becomes an open redirect
- Only `AccessPicker`, `AccessBadge` and `VisibilityModal` word "who can see this". Show them only
  where the save would succeed. Warn on an empty selection, never block it

## Data

- Never import `src/api`, `src/db` or `src/permissions`. All HTTP goes through kit-ui's
  `api/api-client.ts` with a `schema` from the contracts
- A schema that embeds an agent or flag key is the app's: kit code reads it from `useContracts()`
- Server data lives only in the query cache: no store for it. One `hooks/use<Resource>.ts` per resource
  holds its query options, hooks and mutations; keys come from `queryKeys` or the unit's
  `query-keys.ts`, never inline
- **Toasts are for errors**, which the API client shows by itself. Success shows in the UI. The one
  exception carries an action whose result is off screen: `showToast(message, type, { action })`
- **Poll only while the server owes an answer**, decided by a pure function on the cached row
  (`runPollInterval`). Use `runOwesAnswer`, not `isRunActive`, which includes a run parked on a person
- A file goes through `api.upload(target, file, { fields, schema })`, never in a body to the Worker.
  Check type and size first
- A third-party provider with its own `QueryClient` maps 401 to `notifyUnauthorized` and sends
  `credentials` and `X-Requested-With`
- Change identity (switch, accept, log out) through `replaceSession()`, never `queryClient.clear()`

## Realtime and streams

- The socket is a nudge and the database the truth: events invalidate query roots and never become
  state. Never subscribe from a hook or a component
- **The `entity` of an `entity.changed` nudge is the query-key root.** A new event type adds its roots to
  `REALTIME_INVALIDATIONS`
- An event sent while the socket was down is lost. A query with no poll that only a nudge refreshes carries
  `meta: { refetchOnSocketOpen: true }`: it is asked again when the socket comes back
- Read SSE with `fetch` through kit-ui's `streams/sse.ts`, never `EventSource`. The event type is in
  the JSON, not the SSE event field. An app's CUSTOM events use its own prefix, never `kit.`
- `useRunStream` is the only writer of `['agent-run-agui', id]`; keep it out of
  `REALTIME_INVALIDATIONS`, or a nudge wipes the live timeline
- A read stream that closes with no terminal event means reconnect. In chat's write stream it is an
  error

## Guards

- A route's `RequireGuard` and its nav item share one const. All guards are cosmetic: the server
  enforces
- `'admin'`, `'globalAdmin'`, or `{ action, subject }` with `<IfCan>`. An owner-only action checks
  `tenant.role === 'owner'`, because support and global admins also hold `manage Tenant`
- **Gate a feature with `{ feature: 'x' }` or `useFeature('x')`, never `{ action: 'access', subject:
  'Feature:x' }`**, which a global admin's `manage all` satisfies. A list means AND, `{ any: [...] }` OR
- Show a role with `useRoleLabel()` or `RoleBadge`; offer roles from `useMemberAccess().offeredRoles`.
  Creating, switching or deleting an organisation also checks `useTenancyMode()`

## Bundle

- A lazy page is `lazyPage(() => import(…))` in `APP_ROUTES` or `SHELL_ROUTES`, never a bare `lazy()` or
  a second `<Routes>`: the preloader reads those values
- A heavy library stays in a lazy chunk, never reached from `components/shared`, `App.tsx`, `SideNav`
  or an eager hook. Kit-ui's `components/chat/` carries the markdown renderer: import it by path from
  lazy pages only. `pnpm build` checks every start-up file for the kit's list; add your own libraries with
  `uiBuildReport({ eagerForbidden: ['<package>'] })` in `apps/web/vite.config.ts`
- `pnpm build` warns when a start-up ceiling is crossed: find what reached start-up before raising it.
  It fails on a second copy of a shared library, which is a UI package's `peerDependency`

## The app's extension points

Edit data, not the shell: `ui/nav.ts`, `pages/home-links.ts`, and a unit's `header` and `homeCards`.
**A domain's Home card is its `homeCards`** (`defineDomainUi`), never an entry in `pages/home-sections.ts`:
that file holds the kit's own features and may not import a unit. UI tests: `.claude/rules/kit/testing.md`.
