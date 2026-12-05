---
breaking: false
migrations: []
areas: [tests, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The Node-API guard (`apps/web/tests/config/node-apis.test.ts`) accepts `node:buffer` and `node:crypto`, which Workers provide under `nodejs_compat`, so a plugin package that uses them (the `sso` plugin's SAML verifier) no longer fails an app's gate.

- A plugin package's `src/` is scanned like the kit's; a tree plugin's files under `src/plugins/` were too. `sso` imports `Buffer`, `createHash`, `createVerify` and `X509Certificate`, proved in workerd by its own spike.
- workerd's `node:crypto` is partial: a new use is still proved in a Worker, not only in a test.

## How to apply

- Take `apps/web/tests/config/node-apis.test.ts`, or add `'node:buffer'` and `'node:crypto'` to `WORKER_NODE_MODULES` in your copy of it.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/node-apis.test.ts` passes.
