/**
 * `rocketflare features list` — `GET /api/features`, any member.
 *
 * The EFFECTIVE flags for the key's organisation, not the platform rollout state. Administering a
 * flag is a global-admin act and `/api/admin/*` resolves the session cookie only, so a tenant API
 * key cannot reach it — by design, and not something to work around here. The answer's keys are
 * a closed set, parsed with the app's flags from the context.
 */
import type { KitContractsSlice } from '@rocketflare/shared/kit/contracts'
import { type CommandContext, requireClient } from '../context'
import { renderTable } from '../utils/output'

/** The feature contracts the command parses with: the app's, so every unit's flag is known. */
const featureContracts = ({ features }: KitContractsSlice<'features'>) => features

export async function runFeaturesList(ctx: CommandContext): Promise<void> {
  const { data, raw } = await requireClient(ctx).request('GET', '/api/features', {
    schema: featureContracts(ctx.contracts).effectiveFeaturesResponseSchema,
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Feature', value: f => f.key },
      { header: 'Name', value: f => f.label },
      { header: 'Enabled', value: f => (f.enabled ? 'yes' : 'no') },
    ])
  )
}
