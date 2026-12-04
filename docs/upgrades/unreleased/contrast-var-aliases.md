---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The contrast checks now follow a token written as a `var()` alias of another token, per theme, instead of failing with "not a colour: var(...)".

- `packages/kit-tools/src/design/internal/contrast.mjs` gains `resolveToken(name, tokens, root)`: it replaces each `var(--x)` with that token's value, the theme's own declaration first and then the `:root` one, through any number of aliases, and inside `color-mix()` too. A `var()` fallback is used when the target is undeclared.
- A cycle (`--a → --b → --a is a cycle`) or an undefined target (`--a refers to --b, which is not defined`) is reported as the pair's problem.
- `themeTokens()` returns each theme's `root` (the `:root` declarations); `checkPair` and `checkTheme` take it as a last argument.
- `apps/web/tests/ui/contrast.test.ts` and `pnpm design:docs --contrast` both use it, so they judge the colour an alias lands on.

## How to apply

- Take `packages/kit-tools/src/design/internal/contrast.mjs`, `packages/kit-tools/bin/design-docs.mjs` and `apps/web/tests/ui/contrast.test.ts`.
- A copy that replaced aliases with literals to get past the check can write the aliases again (`--rail-surface: var(--brand-navy)`).

## Conflicts to expect

A copy that edited `contrast.test.ts` sees a conflict where it calls `checkPair`: pass `themes[kind].root` as the fifth argument.

## Verify

- `pnpm test ui apps/web/tests/ui/contrast.test.ts` passes.
- `pnpm design:docs --contrast` passes on a palette written with aliases.
