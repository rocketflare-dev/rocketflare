/**
 * The app's own domains, UI half — ONE line per domain that has a UI, written by hand. Each entry is
 * a domain's `ui/index.ts` (`defineDomainUi`); its pages are `lazy(() => import(...))`, so this file
 * costs the main bundle the nav and route vocabulary and nothing else. App-owned, like `app.ts`.
 */

import type { AnyUiDomain } from '@rocketflare/kit-sdk/plugin-types'
import { exampleHrUi } from './example-hr/ui'
import { exampleSalesUi } from './example-sales/ui'

export const APP_DOMAIN_UIS = [
  exampleHrUi,
  exampleSalesUi,
] as const satisfies readonly AnyUiDomain[]
