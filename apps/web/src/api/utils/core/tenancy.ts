/**
 * The tenancy mode as a check a SERVICE makes for itself, with no Hono context. What only makes
 * sense with several organisations — create or delete one, the admin list, a per-organisation
 * flag override — answers 404 `tenancy_mode_single` in `single` mode, wherever it is asked.
 */
import { ERROR_CODES } from '@rocketflare/shared/errors'
import type { AppConfig } from '../../../kit-config/registry'
import { NotFoundError } from './errors'

/** 404 `tenancy_mode_single` unless `TENANCY_MODE` is `multi`. */
export function requireMultiTenant(cfg: Pick<AppConfig, 'TENANCY_MODE'>): void {
  if (cfg.TENANCY_MODE === 'single') {
    throw new NotFoundError('Not available in single-tenant mode', ERROR_CODES.tenancyModeSingle)
  }
}
