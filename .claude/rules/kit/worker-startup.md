---
paths:
  - apps/web/src/**/api/**
  - apps/web/src/**/server.ts
  - apps/web/src/*/server/**
  - apps/web/src/*/index.ts
  - apps/web/src/*/public.ts
  - apps/web/src/worker.ts
  - apps/web/src/kit.ts
  - apps/web/vite.config.ts
  - packages/shared/src/**
  - packages/plugin-*/src/**
---

# Worker startup

Every isolate compiles and runs the code `worker.js` imports statically before it answers;
Cloudflare refuses a deploy whose startup goes over its limit (10021). `pnpm build` names any
library on the never-at-startup list in that graph with the chain of imports (reported only until
`banMode` is `'fail'`, `workerBuildReport()` in `apps/web/vite.config.ts`), and prints each unit's
code bytes as information: no byte figure is a limit, Cloudflare's is. A plugin the app owns
(`appOwned` in `.rocketflare.json`) counts as the app's.
`pnpm startup` profiles the build locally, for diagnosis only. `pnpm startup --cloud` uploads it to a
throwaway Worker and prints Cloudflare's own median and maximum: one upload is a noisy sample, so judge the
maximum.

- **Nothing heavy or computed at module scope.** A schema built from others, an `Intl` formatter,
  parsed data: build it in the handler, or behind a memoised getter, or at build time.
- **A library one route or job uses is loaded with `import()` inside it**, never imported at the
  top of a module the routes, jobs or agents reach (`react-dom/server`, an XML or PDF library).
- **A mount whose routes pull heavy code takes a loader**: `() => import('./api/routes').then(m =>
  m.router)` in place of the router, in `mounts`, `publicMounts` or `publicSites.router`; it answers
  as an eager mount does. It moves only what nothing else at startup imports, so a service the
  unit's jobs, agents or tools also reach stays (`plugins/example-feature/server.ts`). Data an outer
  middleware validated (`c.req.valid`) does not reach a router given as a loader.
- **A handler whose code is heavy loads on its first call**: `lazyHandler(() =>
  import('./jobs/sync'), 'handleSync')` (`@rocketflare/kit-sdk/units`) in a job, agent `run`,
  event or email `handle`, task `run` or hook; `await import()` inside `tools(ctx)`. Keys and
  metadata (job types, agent `meta` and `triggers`, event names) stay eager (the ping job in
  `packages/plugin-example-feature/src/server.ts`).
- **Large static data goes in static assets** (`env.ASSETS.fetch()`), KV or R2, not the bundle.
- **A shared module does not import the heavy module beside it**: split the light part out
  (constants, escaping, a path helper) so its importers stop pulling the heavy one in.
- A library the build names goes on the app's own list with `neverAtStartup`.
- A deploy that warns on its startup figure (the maximum of recent uploads above half the limit)
  or is refused for 10021 is fixed here, not retried: `pnpm startup --cloud` first.
