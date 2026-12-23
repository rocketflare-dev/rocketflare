/**
 * kit-integrations' config slice: the AI tool connections policy an organisation starts with,
 * how long a token refresh claim holds, and how long its operational tables are kept.
 *
 * The app composes it in its `src/config.ts`: `integrationsConfig`, or
 * `createIntegrationsConfig(defaults)` for its own defaults. `IntegrationsConfig` is this slice's
 * keys and those of the packages below it: what a kit-integrations function reads. The encryption keys it seals
 * with (`OAUTH_ENCRYPTION_KEY` and `OAUTH_ENCRYPTION_KEY_PREVIOUS`) are kit-core's slice.
 */

import {
  INTEGRATION_MCP_SERVER_POLICIES,
  type IntegrationMcpServerPolicy,
} from '@rocketflare/kit-contracts/integrations'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import { optionalPositiveInt } from '@rocketflare/kit-core/config/internal/vars'
import { z } from 'zod'

/** The app's own defaults for kit-integrations' keys; a deployment's `[vars]` still override them. */
export interface IntegrationsConfigDefaults {
  /** `INTEGRATIONS_MCP_SERVERS_DEFAULT` when the env sets none. Absent, `off`. */
  readonly INTEGRATIONS_MCP_SERVERS_DEFAULT?: IntegrationMcpServerPolicy
}

/**
 * kit-integrations' slice with the app's defaults, in place of `integrationsConfig` in the app's
 * `src/config.ts`.
 */
export function createIntegrationsConfig(defaults: IntegrationsConfigDefaults = {}) {
  return configSlice({
    /**
     * The AI tool connections policy (`off`, `trusted_only` or `any`) of an organisation whose admins
     * have never saved it in Settings → Integrations. Once they save, their choice holds; until then,
     * changing this changes theirs.
     */
    INTEGRATIONS_MCP_SERVERS_DEFAULT: z.preprocess(
      value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .enum(INTEGRATION_MCP_SERVER_POLICIES)
        .default(defaults.INTEGRATIONS_MCP_SERVERS_DEFAULT ?? 'off')
    ),
    /**
     * How long one caller's claim on refreshing a connection's token holds, in seconds. The claim
     * makes a refresh single-flight (the rest wait and read the new token); a caller that died holding
     * it stops blocking the others after this long. Longer than a vendor's token endpoint takes to
     * answer, short enough that a dead holder is not waited on.
     */
    INTEGRATIONS_REFRESH_CLAIM_SECONDS: optionalPositiveInt(30),
    /**
     * How many days the operational tables are kept: each connection's daily call counters, and
     * (as later tickets add them) the webhook inbox and the delivery log. The nightly task deletes
     * what is older. Health reads only the last day, so a short value loses nothing it needs.
     */
    INTEGRATIONS_RETENTION_DAYS: optionalPositiveInt(30),
    /**
     * How many deliveries of an outbound webhook may fail in a row (each after its retries) before the
     * kit turns that webhook off for the organisation and tells its admins. A delivery that goes
     * through starts the count again, and an admin turning the webhook on clears it.
     */
    INTEGRATIONS_OUTBOUND_MAX_FAILURES: optionalPositiveInt(10),
  })
}

/** kit-integrations' slice with the kit's defaults: AI tool connections off until an organisation allows them. */
export const integrationsConfig = createIntegrationsConfig()

/** This slice's keys alone, as they parse. */
export type IntegrationsSliceConfig = SliceConfig<typeof integrationsConfig>

/** What a kit-integrations function reads: this slice and the slices of the packages below it. */
export type IntegrationsConfig = CoreConfig & IntegrationsSliceConfig

/** What the AI tool connections policy reads from the config: an organisation with no row's. */
export type McpPolicyDefaults = Pick<IntegrationsSliceConfig, 'INTEGRATIONS_MCP_SERVERS_DEFAULT'>
