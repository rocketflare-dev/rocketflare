/**
 * kit-integrations' config slice: how long a token refresh claim holds.
 *
 * The app composes it in its `src/config.ts`. `IntegrationsConfig` is this slice's keys and those
 * of the packages below it: what a kit-integrations function reads. The encryption keys it seals
 * with (`OAUTH_ENCRYPTION_KEY` and `OAUTH_ENCRYPTION_KEY_PREVIOUS`) are kit-core's slice.
 */

import type { CoreConfig } from '@rocketflare/kit-core/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import { optionalPositiveInt } from '@rocketflare/kit-core/config/internal/vars'

export const integrationsConfig = configSlice({
  /**
   * How long one caller's claim on refreshing a connection's token holds, in seconds. The claim
   * makes a refresh single-flight (the rest wait and read the new token); a caller that died holding
   * it stops blocking the others after this long. Longer than a vendor's token endpoint takes to
   * answer, short enough that a dead holder is not waited on.
   */
  INTEGRATIONS_REFRESH_CLAIM_SECONDS: optionalPositiveInt(30),
})

/** This slice's keys alone, as they parse. */
export type IntegrationsSliceConfig = SliceConfig<typeof integrationsConfig>

/** What a kit-integrations function reads: this slice and the slices of the packages below it. */
export type IntegrationsConfig = CoreConfig & IntegrationsSliceConfig
