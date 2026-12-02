/**
 * `example-hr` — an example APP DOMAIN's server half (docs/CONCEPTS.md §20).
 *
 * Read with `example-sales`, which depends on it. Everything here is one `defineDomain` call: the
 * same slots a plugin's `ServerPlugin` fills, with no manifest and no barrels — one line in
 * `apps/web/src/app.ts` wires it. Its directories: `db/` (its table), `server/` (private),
 * `ui/` (its page), and `public.ts`, the one file another domain may import.
 *
 * Delete it with `example-sales` (which depends on it): the three trees, its tests in
 * `apps/web/tests/example-hr/`, the lines in the five `app*.ts` files and its surface in
 * `.rocketflare.json` (with no domain left, `app-schema.ts` keeps `export {}`, as a fresh copy's
 * does); then `node scripts/unit-doors.mjs` (the unit inventory's public functions,
 * `units/public-functions.json`, still name it until regenerated), `pnpm lint:fix` (an emptied
 * list re-wraps) and `pnpm db:generate`. docs/ADAPTING.md §2 has the steps.
 */
import {
  EXAMPLE_HR_FLAG,
  EXAMPLE_HR_ID,
  EXAMPLE_LEAVE_SUBJECT,
  exampleHrShared,
} from '@rocketflare/shared/example-hr/index'
import { defineDomain, requireFeature, toolCtx } from '@/plugins/api'
import { exampleHrRouter } from './server/routes'
import { seed, seedDemo } from './server/seed'
import { exampleHrTools } from './server/tools'

export const exampleHr = defineDomain({
  id: EXAMPLE_HR_ID,
  shared: exampleHrShared,
  mounts: [['/api/example-hr', exampleHrRouter, requireFeature(EXAMPLE_HR_FLAG)]],
  tools: ctx => exampleHrTools(toolCtx(ctx)),
  // HR's policies are tenant documents in this unit's own knowledge collection, written by
  // `POST /api/example-hr/policies` (`ingestDocument({ domain })`): the kit's search, document list
  // and knowledge tools show them only to people who may open `example-hr` — no slot needed here.
  grants: {
    owner: can => can('manage', EXAMPLE_LEAVE_SUBJECT),
    admin: can => can('manage', EXAMPLE_LEAVE_SUBJECT),
    support: can => can('read', EXAMPLE_LEAVE_SUBJECT),
    member: can => {
      can('read', EXAMPLE_LEAVE_SUBJECT)
      can('create', EXAMPLE_LEAVE_SUBJECT)
    },
  },
  hooks: {
    seed: (db, ctx) => seed({ db, ...ctx }),
    seedDemo: (db, ctx) => seedDemo({ db, ...ctx }),
  },
})
