/**
 * What a site says of itself (`publicSites.visitors.page`), asked one way by the kit's pages under
 * `/__auth/` and by the mail that leads to them, so both call the site the same thing.
 */
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import {
  asAppDatabase,
  type KitDatabase,
  ownerDatabase,
  pgErrorCode,
  tenantDatabase,
} from '../../db/client'
import type { Logger } from '../../observability/logger'
import type { PublicSiteBinding } from '../internal/public-site-hosts'
import type { PublicSitesDeclaration, VisitorPageContent } from './internal/public-types'
import { checkedLook, KIT_LOOK, type Look, VisitorPageError } from './public-site-page'

interface SiteAsked {
  id: string
  declaration: PublicSitesDeclaration
  binding: PublicSiteBinding
}

/** The site's own look for this page, or the kit's: with no renderer, or none that works. */
export async function siteLook(
  deps: { db: KitDatabase; config: CoreConfig; logger: Pick<Logger, 'error'> },
  site: SiteAsked,
  tenant: { id: string; name: string },
  kind: VisitorPageContent['kind']
): Promise<Look> {
  const { visitors } = site.declaration
  if (typeof visitors !== 'object' || !visitors.page) return KIT_LOOK
  const { host, siteKey } = site.binding
  try {
    return checkedLook(
      await visitors.page(
        { kind, org: tenant.name },
        {
          host,
          ...(siteKey === undefined ? {} : { siteKey }),
          config: asAppConfig(deps.config),
          tenantId: tenant.id,
          db: asAppDatabase(tenantDatabase(ownerDatabase(deps.db), tenant.id)),
        }
      )
    )
  } catch (err) {
    // A thrown error may quote rows. The kit's own names the value it refused, and no more.
    const error = err instanceof VisitorPageError ? err.message : (err as Error)?.name
    const what = { plugin: site.id, host, error, pg: pgErrorCode(err) }
    deps.logger.error(what, "visitor page: the kit's own shown")
    return KIT_LOOK
  }
}
