---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shell/ThemeToggle#default
    change: compatible
  - row: kit-ui/./components/shell/ThemeToggle#THEMES
    change: compatible
  - row: kit-ui/./components/shell/ThemeToggle#Theme
    change: compatible
  - row: kit-ui/./components/shell/ThemeToggle#getInitialTheme
    change: compatible
  - row: kit-ui/./hooks/useAppInfo#useAppInfo
    change: compatible
  - row: kit-ui/./hooks/useAppInfo#appInfoQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAppInfo#appInfoSchema
    change: compatible
  - row: kit-ui/./hooks/useAppInfo#AppInfo
    change: compatible
---

## What changed

kit-ui makes `./components/shell/ThemeToggle` and `./hooks/useAppInfo` public, so an app's own `brand.AuthFrame` can rebuild the sign-in header (the deployment's name and the theme switch) without editing kit-ui's `AuthCard`.

- `@rocketflare/kit-ui/components/shell/ThemeToggle`: the light/dark switch the kit frame's header draws (default export), with `THEMES`, `Theme` and `getInitialTheme`.
- `@rocketflare/kit-ui/hooks/useAppInfo`: `useAppInfo()`, the deployment's name, tagline, panel art, version and environment from `GET /api/health`, with `appInfoQueryOptions`, `appInfoSchema` and `AppInfo`.

## How to apply

- Nothing to do. An app that edited `AuthCard` (or another kit-ui file) only to reach these two may move that header into its own `brand.AuthFrame` in `apps/web/src/ui/brand/index.ts`, importing them by these subpaths, and undo the edit.

## Conflicts to expect

None.

## Verify

- `pnpm test ui apps/web/tests/ui/auth-frame.test.tsx` passes, and `pnpm typecheck` resolves both subpaths.
