/**
 * kit-integrations as a unit of the app's `kit.units` (`@rocketflare/kit-core/units/units`): the
 * nightly re-seal of integration secrets under the current encryption key, and the rule that a
 * person's connections end with their membership (or everywhere, with a block), in the
 * transaction that ended it. An optional unit like knowledge: the line in `src/kit.ts`, and the
 * schema line in `db/schema/index.ts`, are all it takes to have it or not.
 *
 * The integrations themselves are declared by plugins and domains (`integrations: [...]`,
 * `./define.ts`); this unit declares none.
 */
import { iterateTenants } from '@rocketflare/kit-core/jobs/internal/tenant-tasks'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { endConnectionsOf } from './lifecycle'
import { rotateSecrets } from './rotation'

/**
 * Re-seal each organisation's integration secrets under the current key. Per organisation, behind
 * the `integrations` flag, so an organisation without it is never read. Runs on the nightly cron
 * the kit already has; a row that cannot be opened is counted and logged, never fatal.
 */
const rotateIntegrationSecrets = iterateTenants(
  'rotateIntegrationSecrets',
  async ({ db, config, logger, tenantId }) => {
    const report = await rotateSecrets(db, config, tenantId)
    if (report.resealed > 0 || report.failed > 0) {
      logger.info(
        { tenantId, ...report },
        'rotateIntegrationSecrets: re-sealed integration secrets'
      )
    }
    if (report.failed > 0) {
      logger.warn(
        { tenantId, failed: report.failed },
        'rotateIntegrationSecrets: secrets that neither encryption key opens; keep OAUTH_ENCRYPTION_KEY_PREVIOUS until they are reconnected'
      )
    }
  },
  { feature: 'integrations' }
)

export const kitIntegrationsUnit = {
  id: KIT_UNIT_IDS.integrations,
  kind: 'kit',
  scheduledTasks: { '0 4 * * *': [rotateIntegrationSecrets] },
  hooks: {
    async onMembershipEnded(tx, event) {
      await endConnectionsOf(tx, event)
    },
  },
} as const satisfies CoreUnit
