/**
 * The tenancy mode as a check a service or a route makes for itself, with no Hono context. What
 * only makes sense with several organisations — create or delete one, the issuer-org link, a
 * per-organisation flag override — answers 404 `tenancy_mode_single` in `single` mode, wherever it
 * is asked. Its one public home.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { CoreConfig } from '../config'
import { NotFoundError } from '../http/errors'

/** 404 `tenancy_mode_single` unless `TENANCY_MODE` is `multi`. */
export function requireMultiTenant(cfg: Pick<CoreConfig, 'TENANCY_MODE'>): void {
  if (cfg.TENANCY_MODE === 'single') {
    throw new NotFoundError('Not available in single-tenant mode', ERROR_CODES.tenancyModeSingle)
  }
}
