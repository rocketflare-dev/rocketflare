---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#PluginHomeCard
    change: compatible
  - row: kit-sdk/./plugin-types#PluginHeaderItem
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#PluginHomeCard
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#PluginHeaderItem
    change: compatible
  - row: kit-ui/./components/plugins/PluginHomeCards#pluginHomeCards
    change: compatible
  - row: kit-ui/./components/plugins/PluginHeaderSlot#pluginHeaderItems
    change: compatible
---

## What changed

A Home card or header item may give its code as `load: () => import(...)` in place of `Component: lazy(...)`, so Home starts every card's module together and shows each as soon as it is in, never held behind another card's chunk.

- `PluginHomeCard` and `PluginHeaderItem` take exactly one of `Component` (a `lazy()`, unchanged) or `load` (`SlotLoader`: `() => Promise<{ default: ComponentType }>`); the two forms are `SlotCode` (`@rocketflare/kit-ui/components/plugins/plugin-slots`).
- `PluginHomeCards` starts every visible card's `load` at once, as soon as it knows the cards and their guards, and renders a card whose module is still loading as nothing, without suspending, so React's Suspense reveal throttle (about 300 ms) no longer holds one card's render, or its data requests, behind another card's chunk. A module already loaded renders on the first pass. `PluginHeaderSlot` does the same for header items.
- A `load` that rejects, throws or has no default export is that entry's error: its error boundary renders nothing and logs it, and a chunk a deploy removed reloads the page once, as a rejected `lazy()` does.
- A `Component: lazy(...)` entry renders as before, in its own `Suspense`.
- A plugin's UI entry may hold `load: () => import(...)` beside `lazy(() => import(...))` (`uiEntryIssues`, `pnpm plugin check`).
- Thanks to the downstream report that measured the waterfall and the throttle on a production build (#461).

## How to apply

- Move each Home card from `Component: lazy(() => import('./ui/home/X'))` to `load: () => import('./ui/home/X')`, and each header item the same way; a card or item left on `Component` still works. <!-- applies: grep apps/web/src/** (homeCards|header)\s*: -->
- Code that reads a card's or item's `Component` (an app test rendering `<card.Component />`) now sees it as optional: render it through `PluginHomeCards` or `PluginHeaderSlot`, or check `load` first. <!-- applies: grep apps/web/** \.Component\s*/>|card\.Component|item\.Component -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/plugin-slot-loader.test.tsx` passes.
- `pnpm gate` passes.
