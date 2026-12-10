---
breaking: false
migrations: []
areas: [config, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/public/`, the plugin API's home for a plugin's browser-fetched host files, is now served in dev and copied into `dist/ui` by the build, so `/<id>/…` answers the file instead of the SPA shell (#401).

- New Vite plugin `serveHostPublic` in `@rocketflare/kit-tools/setup/dev-worker` (with `HOST_PUBLIC_DIR`, `hostPublicPathAllowed`, `hostPublicFile`, `hostPublicFiles`), listed in `apps/web/vite.config.ts` before `servePluginBuilds`.
- Dev answers a GET or HEAD for a file under `apps/web/public/` with its content type and falls through otherwise; dotfiles, dot-segments, symbolic links and what `server.fs.deny` names are refused.
- The client build emits every file there into `dist/ui` at the same path; a symbolic link, or a path `apps/web/src/ui/public/` holds too, fails the build. A missing folder is nothing to do.
- `servePluginBuilds` no longer serves a `dist/ui` directory that `apps/web/public/` holds (a stale build copy).

## How to apply

- Take the release: `pnpm kit:upgrade` replaces `packages/kit-tools/src/setup/dev-worker.mjs` and its types.
- In `apps/web/vite.config.ts`, import `serveHostPublic` from `@rocketflare/kit-tools/setup/dev-worker` and list `serveHostPublic({ webDir })` just before `servePluginBuilds({ webDir })`.
- If the app added its own Vite plugin to serve or copy `apps/web/public/` (a workaround for the guide plugin's images), remove it.
- Move a file that both `apps/web/public/` and `apps/web/src/ui/public/` hold to one of them: the build now refuses the clash.

## Conflicts to expect

`apps/web/vite.config.ts`, where the app changed its plugin list: keep the app's plugins and add `serveHostPublic({ webDir })` before `servePluginBuilds`.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/dev-worker.test.ts` passes.
- With a file at `apps/web/public/<id>/x.txt`, `curl -i localhost:3000/<id>/x.txt` under `pnpm dev` answers it as `text/plain`, and `pnpm web build` writes `apps/web/dist/ui/<id>/x.txt`.
- `pnpm gate` passes.
