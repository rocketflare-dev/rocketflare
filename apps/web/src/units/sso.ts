/**
 * The "SSO required" check bound to THIS app's unit list: `evaluateSsoPolicyForAll`
 * (`api/auth/sso-policy.ts`, pure over the list) over `serverUnits`. The identity layer never
 * imports the unit list; a sign-in route hands its flow an `SsoCheck` built from this
 * (`emails => ssoDecisionFor(db, cfg, emails, logger)`), and the plugin barrel
 * (`plugins/api/index.ts`) hands `identityFor` the same, reaching this module through a
 * function-scope `await import(...)`, because naming it statically closes the cycle
 * `plugins/api → plugins/server → <plugin>/index → plugins/api`.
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
