---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Biome's `complexity/useMathMinMax` rule is now off, because its fix rewrites `a < b ? a : b` over strings, such as ISO dates, into `Math.min(a, b)`, which returns `NaN`.

- In Biome 2.6.4, the version the kit pins, the rule is in the recommended set as a warning, and `pnpm lint` fails on any warning. It fires on string comparisons too: on any untyped value, and on a typed `string` property such as `r.at < s.at ? r.at : s.at`. Its fix is marked unsafe, but an editor's fix-all or `biome check --write --unsafe` applies it.
- `biome.json` sets `"useMathMinMax": "off"` under `linter.rules.complexity`. `.claude/rules/kit/code-quality.md` says why.

## How to apply

- In `biome.json`, add `"useMathMinMax": "off"` to `linter.rules.complexity`.
- Optionally, remove `// biome-ignore lint/complexity/useMathMinMax` comments your code carries for this. Search for any `Math.min` / `Math.max` the fix already wrote over strings and put the ternary back.

## Conflicts to expect

A copy that changed `linter.rules.complexity` sees a one-line conflict: keep both.

## Verify

- `pnpm lint` passes.
