/**
 * The CLI's `features list` — `listFeaturesRoute`, any member.
 *
 * The EFFECTIVE flags for the key's organisation, not the platform rollout state. Administering a
 * flag is a global-admin act and `/api/admin/*` resolves the session cookie only, so a tenant API
 * key cannot reach it — by design, and not something to work around here. The answer's keys are
 * a closed set, parsed with the app's flags from the context.
 */
import { listFeaturesRoute } from '@rocketflare/kit-contracts/routes/features'
import { type CommandContext, requireClient } from '../context'
import { callRoute } from '../routes'
import { renderTable } from '../output'

export async function runFeaturesList(ctx: CommandContext): Promise<void> {
  // Parsed with the app's feature contracts, so every unit's flag is known.
  const { data, raw } = await callRoute(requireClient(ctx), listFeaturesRoute, {
    contracts: ctx.contracts,
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Feature', value: f => f.key },
      { header: 'Name', value: f => f.label },
      { header: 'Enabled', value: f => (f.enabled ? 'yes' : 'no') },
    ])
  )
}
