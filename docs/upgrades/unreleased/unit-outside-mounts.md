---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./http/middleware/public-mounts#mountPublicRoutes
    change: compatible
  - row: kit-core/./http/middleware/public-mounts#publicBodyLimitOverrides
    change: compatible
  - row: kit-sdk/./assembly#PluginRoutes
    change: compatible
  - row: kit-sdk/./assembly#withRoutes
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-agents/./governance/inventory#InventorySourceUnit
    change: compatible
---

## What changed

A domain or a plugin may now mount a route at an exact path below `/api` outside its own prefix, such as a vendor's webhook whose URL is fixed in the vendor's console, by declaring it with a reason (`docs/CONCEPTS.md` §16, "Outside mounts").

- New slot `outsideMounts: [{ path, router, access: 'public' | 'authed', reason }]` on `ServerPlugin`, on `withRoutes(engine, { outsideMounts })` and on `defineDomain`. New types `UnitOutsideMount`, `PublicOutsideMount` and `AuthedOutsideMount` (`@rocketflare/kit-sdk/plugin-types`). New public module `@rocketflare/kit-core/http/outside-mounts` with `outsideMountTables`, `assertOutsideMounts` and `outsideMountProblems`.
- A public outside mount joins the public mounts. It gets the same per-IP rate limit and body cap (`rateLimit`, `bodyLimitBytes` on the entry), is mounted before the authed table, and is stamped with its unit so `publicCtx(c).requireOn` reads that unit's kill switch. `mountPublicRoutes` and `publicBodyLimitOverrides` take an optional fourth tuple element, the unit's id (`PublicMountEntry`).
- An authed outside mount joins the authed table: `authMiddleware`, the unit's stamp and door (who may open it, its kill switch), then its optional `gate`.
- `createApp` refuses, naming the unit and the path, any outside mount that:
  - has a path that is not exact and safe;
  - has no reason;
  - sits inside the unit's own prefix or under `/api/hooks`;
  - overlaps a kit route below `/api`, another unit's `/api/<id>` or mounts, or another outside path.
- The kit's authed mount table in `api/index.ts` moved out of `createApp` into a module constant `CORE_MOUNTS`, and `KIT_API_PATHS` lists every kit route below `/api` for that check.
- `pnpm plugin check` and `tests/config/units.test.ts` list each outside mount as a `warn` (`unit-outside-mount`) naming the unit, the path, its access and the reason, and never fail on one. `tests/config/plugins.test.ts` still refuses an undeclared public mount outside `/api/hooks/<id>`. `withRoutes` still throws on an undeclared mount outside the namespace, and its message now points at `outsideMounts`.

## How to apply

- In `apps/web/src/api/index.ts`, take the kit's version. If you edited it, port these parts by hand:
  - move the authed mount table's core entries (`['/api/me', meRouter]` … `['/api/evals', evalsRouter]`, with your own additions) into a module constant `CORE_MOUNTS`, and add `KIT_API_PATHS` beside it;
  - in `createApp`, add `const outside = outsideMountTables(units)`, append `...outside.public` to `publicMounts`, and call `assertOutsideMounts(units, KIT_API_PATHS)` after `assertNoReservedPluginPaths(units)`;
  - build the authed table as `[...CORE_MOUNTS, ...units' mounts, ...outside.authed]`.
- In `.rocketflare.json`, an example's removal edit on `apps/web/src/api/index.ts` with `"in": "mounts"` (`feature-chat`, `feature-knowledge`) now names the list `"in": "CORE_MOUNTS"`.
- If the app hand-mounts a unit's router in `api/index.ts` to keep a path that someone else fixes (`app.route('/api/<vendor>/webhook', …)` before or after the table), move it to the unit's declaration:
  - a plugin: an `outsideMounts` entry in its `server.ts` `withRoutes(…)`;
  - a domain: an `outsideMounts` entry in its `defineDomain({ … })`;
  - give it `access: 'public'` for a webhook (and keep its HMAC check first in the handler) or `access: 'authed'`, and a `reason`;
  - then delete the hand-mounted line.
- Take the updated `tests/config/plugins.test.ts`, `tests/config/units.test.ts` and `tests/api/mount-middleware-once.test.ts`. If you edited one, keep your own cases and take the kit's assertions.

## Conflicts to expect

`apps/web/src/api/index.ts`, if the app added routes to the mount table: keep your entries, inside `CORE_MOUNTS`.

## Verify

- `pnpm plugin check` lists each outside mount as a warning with its reason, and nothing fails on it.
- `pnpm test api tests/api/mount-middleware-once.test.ts` and `pnpm test config tests/config/plugins.test.ts tests/config/units.test.ts` pass.
- `pnpm gate` passes.
