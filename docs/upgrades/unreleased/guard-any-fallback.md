---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./hooks/useNavGuard#NavGuard
    change: compatible
  - row: kit-ui/./components/guards/RequireGuard#RequireGuard
    change: compatible
---

## What changed

A `NavGuard` may be `{ any: NavGuard[] }`, which passes when any of its guards passes, and `RequireGuard` takes a `fallback` to render instead of redirecting a reader who fails its guard.

- `{ any: [...] }` is OR, nestable with a list (AND) either way; an empty `any` passes nothing. `useNavGuard` decides it, so nav items, routes, tabs, Home links and cards, header items and user-menu links all accept it.
- `RequireGuard`'s `fallback?: ReactNode` replaces the redirect; without it the reader is sent to `redirectTo` (home) as before.
- Every existing guard decides exactly as before.

## How to apply

- Nothing is required. A pair of nav items or routes duplicated to express "admin, or the feature" may become one guard, `{ any: ['admin', { feature: 'x' }] }`.
- Code of the app's own that walks a `NavGuard` value by its shape (not through `useNavGuard`) should handle `{ any }`.

## Conflicts to expect

None.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/guard-any-fallback.test.tsx packages/kit-ui/tests/ui/nav-guard.test.tsx packages/kit-ui/tests/ui/protected-route.test.tsx` passes.
- `pnpm gate` passes.
