---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The kit's UI no longer reads `import.meta.env.DEV`: `App.tsx` passes `dev` to `<KitUiProvider>`, and `ErrorBoundary` and `ProtectedRoute` show a caught error's message only when it is true.

- `KitUiProvider` takes an optional `dev` (default false), and `useDevBuild()` (`ui/lib/kit-ui.tsx`) reads it; with no provider it answers false.
- Production output is unchanged. A copy that does not pass `dev` shows the production text in development too.

## How to apply

- Take the kit's `packages/kit-ui/src/kit-ui.tsx`, `ui/components/ErrorBoundary.tsx` and `ui/components/ProtectedRoute.tsx`.
- In the copy's `apps/web/src/ui/App.tsx`, mount the assembly as `<KitUiProvider value={kitUi} dev={import.meta.env.DEV}>`.

## Conflicts to expect

None expected.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/error-boundary.test.tsx` passes, and in `pnpm dev` a page that throws shows its error message.
