/**
 * `example-hr.leave.approved` → hand the person's open leads back to the pool. An EVENT is how one
 * domain reacts to "something happened" in another: HR emits it and never learns who listens, so
 * the coupling is a name and a payload schema, not an import. Idempotent on the event — releasing
 * already-released leads changes nothing.
 */

import { EXAMPLE_LEAVE_APPROVED_EVENT } from '@rocketflare/kit-examples/example-hr/shared'
import { EXAMPLE_SALES_LEADS_ENTITY } from '@rocketflare/kit-examples/example-sales/shared'
import type { EventHandler } from '@rocketflare/kit-sdk/emit'
import { eventCtx } from '@rocketflare/kit-sdk/emit'
import { releaseLeadsOf } from './leads'

export const releaseLeadsOnLeave: EventHandler<typeof EXAMPLE_LEAVE_APPROVED_EVENT> = {
  event: EXAMPLE_LEAVE_APPROVED_EVENT,
  name: 'release-leads',
  handle: async (event, raw) => {
    const ctx = eventCtx(raw)
    const released = await releaseLeadsOf(ctx.db, ctx.tenantId, event.payload.userId)
    if (released > 0) await ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY)
  },
}
