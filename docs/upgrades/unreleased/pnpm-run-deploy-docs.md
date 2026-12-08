---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's guidance names the root deploy scripts as `pnpm run deploy[:staging]`, never a bare `pnpm deploy`, which runs pnpm's own command and deploys nothing.

- `README.md`, `SETUP.md`, `.claude/skills/rf-provision/reference.md` and `.claude/rules/kit/cloudflare.md` say `pnpm run deploy[:staging]`.
- `pnpm provision --help` and the header of `packages/kit-tools/bin/provision.ts` say the same; the command itself already ran `pnpm run deploy`.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces these files.
- If the upgrade report lists `README.md` or `SETUP.md` as left alone (the app changed it), replace `pnpm deploy[:staging]` with `pnpm run deploy[:staging]` there.
- In the app's own docs and CI, replace any bare `pnpm deploy` meant as the root script with `pnpm run deploy`.

## Conflicts to expect

None.

## Verify

- `git grep -n "pnpm deploy" -- README.md SETUP.md .claude docs/app` prints no line meant as the root script.
- `pnpm gate` passes.
