/**
 * `example-sales` — an example APP DOMAIN's server half, the one that depends on `example-hr`
 * (docs/CONCEPTS.md §20). Between them, three couplings and the rule for each:
 *
 * - a synchronous read across domains — `server/routes.ts` calls `example-hr`'s `public.ts`, which
 *   is allowed because `dependsOn` below names `example-hr`;
 * - "something happened" — `example-hr.leave.approved`, handled by `server/leave-approved.ts`;
 * - an agent using both domains' tools in one run — `server/qualify-agent.ts`;
 * - "after this run, run that one" — `server/lead-follow-up-agent.ts`, a trigger on the kit's
 *   `kit.agent-run.settled`.
 *
 * Delete it on its own (nothing depends on it) or with `example-hr`: `pnpm examples remove
 * example-sales` prints the plan, `--apply` carries it out, then the migration it names
 * (`docs/ADAPTING.md` §2).
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { requireFeature } from '@rocketflare/kit-sdk/auth'
import { defineDomain } from '@rocketflare/kit-sdk/domain'
import {
  EXAMPLE_LEAD_FOLLOW_UP_AGENT,
  EXAMPLE_LEAD_FOLLOW_UP_PROMPT,
  EXAMPLE_LEAD_SUBJECT,
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_QUALIFY_LEAD_PROMPT,
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_ID,
  exampleSalesShared,
} from '@rocketflare/shared/example-sales/index'
import { leadFollowUpAgent, leadFollowUpPrompt } from './server/lead-follow-up-agent'
import { releaseLeadsOnLeave } from './server/leave-approved'
import { qualifyLeadAgent, qualifyLeadPrompt } from './server/qualify-agent'
import { exampleSalesRouter } from './server/routes'
import { seed, seedDemo } from './server/seed'

export const exampleSales = defineDomain({
  id: EXAMPLE_SALES_ID,
  shared: exampleSalesShared,
  dependsOn: ['example-hr'],
  mounts: [['/api/example-sales', exampleSalesRouter, requireFeature(EXAMPLE_SALES_FLAG)]],
  // A slot that is a function of its context loads its module inside: the tool's definition and
  // schema load with the first run, chat or MCP call that lists tools, not at Worker startup.
  tools: async ctx => (await import('./server/tools')).exampleSalesTools(toolCtx(ctx)),
  agents: {
    [EXAMPLE_QUALIFY_LEAD_AGENT]: qualifyLeadAgent,
    [EXAMPLE_LEAD_FOLLOW_UP_AGENT]: leadFollowUpAgent,
  },
  prompts: {
    [EXAMPLE_QUALIFY_LEAD_PROMPT]: qualifyLeadPrompt,
    [EXAMPLE_LEAD_FOLLOW_UP_PROMPT]: leadFollowUpPrompt,
  },
  eventHandlers: [releaseLeadsOnLeave],
  grants: {
    owner: can => can('manage', EXAMPLE_LEAD_SUBJECT),
    admin: can => can('manage', EXAMPLE_LEAD_SUBJECT),
    support: can => can('read', EXAMPLE_LEAD_SUBJECT),
    member: can => {
      can('read', EXAMPLE_LEAD_SUBJECT)
      can('create', EXAMPLE_LEAD_SUBJECT)
      can('update', EXAMPLE_LEAD_SUBJECT)
    },
  },
  hooks: {
    seed: (db, ctx) => seed({ db, ...ctx }),
    seedDemo: (db, ctx) => seedDemo({ db, ...ctx }),
  },
})
