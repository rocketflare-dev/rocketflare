---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-ui publishes four modules an app's own top bar or chat needs (`UnitChatCards`, `EnvironmentBadge`, `useEnvironmentTitle`, `useNavBadges`), and `PageHeader` carries two class hooks, `page-header` and `page-header-title`.

- New public subpaths of `@rocketflare/kit-ui`: `./components/chat/UnitChatCards`, `./components/shell/EnvironmentBadge`, `./hooks/useEnvironmentTitle`, `./hooks/useNavBadges`.
- `PageHeader`'s block has the class `page-header` and its `h1` the class `page-header-title`; neither has rules in the kit.
- Found in an app's replant, which rebuilt its top bar as app files and had added the exports and the classes to kit files.

## How to apply

- Nothing to do: nothing an app already imports moved.
- An app that added any of these four entries to kit-ui's `package.json`, or the two classes to `PageHeader.tsx`, takes the kit's files and drops its edit.
- To restyle every page title, style `.page-header-title` at the end of the app's `ui/index.css`.

## Conflicts to expect

- kit-ui `package.json` and `components/shared/PageHeader.tsx`, where an app carried the same edit: take the kit's.

## Verify

- `pnpm gate` passes.
