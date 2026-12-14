// The test kit's fixture app: a snapshot of the kit's `apps/web/src/units/sso.ts`. Do not edit: it is written from the kit's own file.
/**
 * The "SSO required" check bound to THIS app's unit list: `evaluateSsoPolicyForAll`
 * (`api/auth/sso-policy.ts`, pure over the list) over `serverUnits`. The identity layer never
 * imports the unit list; a sign-in route hands its flow an `SsoCheck` built from this
 * (`emails => ssoDecisionFor(db, cfg, emails, logger)`). A plugin's `identityFor`
 * (`@rocketflare/kit-sdk/identity`) asks the same policy over the request's own unit list.
 * Tests replace this module (`vi.mock('@/units/sso')`) to run the policy over fixtures.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import {
  evaluateSsoPolicyForAll,
  type SsoDecision,
} from '@rocketflare/kit-core/identity/sign-in/sso-policy'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { AppConfig } from '../config'
import { serverUnits } from './server'

export function ssoDecisionFor(
  db: Database,
  cfg: AppConfig,
  emails: readonly (string | null | undefined)[],
  logger?: Pick<Logger, 'warn' | 'error'>
): Promise<SsoDecision> {
  return evaluateSsoPolicyForAll(serverUnits, db, cfg, emails, logger)
}
