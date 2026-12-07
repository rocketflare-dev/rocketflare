---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm dev` listens on `127.0.0.1` unless `DEV_HOST` opts in to the network, and the dev server never serves `.dev.vars*` or `.provision.env*`, `/@fs/` requests included.

- `apps/web/vite.config.ts`: `server.host` comes from `devHost()` (`packages/kit-tools/src/setup/dev-ports.mjs`, new `resolveDevHost` / `devHost`), and `server.fs.deny` writes Vite's defaults out and adds `.dev.vars`, `.dev.vars.*`, `.provision.env` and `.provision.env.*`.
- `DEV_HOST=true` (every interface) or an address puts the server on the network; the ready banner of `pnpm dev` then says so and shows Vite's `Network:` addresses. The banner's URL is always `http://localhost:<DEV_PORT>`.
- New `apps/web/tests/config/dev-server-files.test.ts` checks the resolved Vite config.

## How to apply

- Take `packages/kit-tools` (the package carries `devHost` and the banner).
- If the app has not edited `apps/web/vite.config.ts`, the upgrade replaces it. If it has, in `server`: replace `host: true` with `host` from `const { host } = devHost()` (imported from `@rocketflare/kit-tools/setup/dev-ports` beside `devPort`), and add `fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '.dev.vars', '.dev.vars.*', '.provision.env', '.provision.env.*'] }`, keeping any entries the app added.
- Take `apps/web/tests/config/dev-server-files.test.ts`.
- A machine that reached the dev server from another device or from outside a sandbox's container sets `DEV_HOST=true` in `apps/web/.dev.vars`.

## Conflicts to expect

`apps/web/vite.config.ts`, where the app edited the `server` block.

## Verify

- `pnpm test config apps/web/tests/config/dev-server-files.test.ts` passes.
- `pnpm dev` binds `127.0.0.1:<DEV_PORT>` only (`lsof -nP -iTCP:<DEV_PORT> -sTCP:LISTEN`).
- `pnpm gate` passes.
