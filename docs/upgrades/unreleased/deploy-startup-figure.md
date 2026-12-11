---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

A deploy now reads Cloudflare's "Worker Startup Time": it keeps a local history per Worker, warns when recent uploads come near the 1 s limit, and explains a 10021 refusal, without changing the deploy's exit code.

- New `packages/kit-tools/bin/wrangler-deploy.mjs`: runs `wrangler deploy` with the same arguments, passes its output through as it comes, keeps its exit code, then prints one line from `packages/kit-tools/src/deploy/deploy-startup.mjs`.
- A successful upload's figure joins `apps/web/.wrangler/startup-history.json` (gitignored; per Worker name; the last 20). The line warns when the maximum of the last 5 uploads is above 500 ms, naming `pnpm startup --cloud` and `.claude/rules/kit/worker-startup.md`.
- In CI (`CI` set) nothing persists: the one figure is read and labelled one sample; under GitHub Actions a warning is a `::warning` annotation, a refusal an `::error` one.
- An upload refused for 10021 gets a note that a retry may pass but the margin is the real problem.
- `apps/web/package.json`'s `deploy` and `deploy:staging`, so `pnpm provision`'s deploy phase, and both jobs of `.github/workflows/deploy.yml` upload through it. The external deployer path is unchanged and reads no figure.
- `docs/DEPLOY.md` gains "Worker startup"; `docs/CONCEPTS.md` §10 and `.claude/rules/kit/worker-startup.md` describe it.

## How to apply

- Take the release: `pnpm kit:upgrade` brings the package files, the rule and the docs.
- If the upgrade left `apps/web/package.json` alone (the app changed it), edit its `deploy` and `deploy:staging` scripts by hand: replace `wrangler deploy -c dist/api/wrangler.json` with `node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json`, keeping everything before and after it (`pnpm build[:staging] &&`, the `--var` arguments). The kit's are `"deploy": "pnpm build && node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json --var DEPLOYMENT_ID:$(date -u +%Y%m%d%H%M%S)"` and the same with `pnpm build:staging` for `deploy:staging`.
- If the upgrade left `.github/workflows/deploy.yml` alone, in both "Deploy with wrangler (no deployer)" steps replace `pnpm --filter @rocketflare/web exec wrangler deploy -c dist/api/wrangler.json` with `pnpm --filter @rocketflare/web exec node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json`, keeping the `--var` arguments. Do the same in any deploy script or workflow of the app's own that runs `wrangler deploy` from `apps/web`.
- Check that `.gitignore` ignores `.wrangler/` (the kit's has `**/.wrangler/`), so the history is never committed.

## Conflicts to expect

`apps/web/package.json` and `.github/workflows/deploy.yml` are the app's: an app that edited them takes the lines above by hand.

## Verify

- `node -e "console.log(require('./apps/web/package.json').scripts.deploy)"` names `wrangler-deploy.mjs`.
- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/deploy-startup.test.ts` passes.
- The next `pnpm run deploy:staging` ends with a `Worker startup:` line.
- `pnpm gate` passes.
