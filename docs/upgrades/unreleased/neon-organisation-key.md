---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision preflight` and `pnpm provision tokens` now accept a Neon organisation API key, which Neon refuses on `GET /users/me`, by checking it with `GET /projects?limit=1` instead.

- `NeonClient.identify()` (`apps/web/scripts/provision/neon.ts`) returns the user's email, or `organisation API key` when `/users/me` answers 404 "not allowed for organization API keys" and the projects check passes.
- Only that answer falls back. Every other error, including a failed projects check, still throws.
- `scripts/provision.ts` (preflight) and `scripts/provision/tokens.ts` call `identify()` in place of `me()`.

## How to apply

- Take `apps/web/scripts/provision/neon.ts`, `apps/web/scripts/provision.ts` and `apps/web/scripts/provision/tokens.ts`.
- A copy that patched `me()` by hand for this: drop the patch and take the kit's `identify()`.

## Conflicts to expect

A copy that already caught the 404 in `me()` sees a conflict in `neon.ts`: take the kit's version.

## Verify

- `pnpm provision preflight` with an organisation key in `NEON_API_KEY` logs `neon: organisation API key`.
- `pnpm gate` passes.
