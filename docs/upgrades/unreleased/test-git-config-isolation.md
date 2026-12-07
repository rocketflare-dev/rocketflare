---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Five test files that build a git fixture repository no longer read the developer's global git config, so a global gitignore that excludes `.claude` (`core.excludesFile`, or `~/.config/git/ignore`) no longer fails them.

- `apps/web/tests/config/agent-docs-rule-globs.test.ts` and two `packages/kit-tools/tests/config/` files (`plugin-package-commands`, `upgrade-runs-code`) stub `GIT_CONFIG_GLOBAL` and `XDG_CONFIG_HOME` to `/dev/null`; `fixtures/upgrade-kit.ts` sets `XDG_CONFIG_HOME` too.
- Two kit-only test files do the same; a copy does not have them.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces these files. Nothing to do by hand.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/agent-docs-rule-globs.test.ts` passes.
- `pnpm gate` passes.
