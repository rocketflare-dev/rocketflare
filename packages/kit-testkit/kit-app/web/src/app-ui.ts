// The test kit's fixture app: a snapshot of the kit's `apps/web/src/app-ui.ts`. Do not edit: it is written from the kit's own file.

import { exampleAgentsUi } from '@rocketflare/kit-examples/example-agents/web/ui'
import { exampleHrUi } from '@rocketflare/kit-examples/example-hr/web/ui'
import { exampleSalesUi } from '@rocketflare/kit-examples/example-sales/web/ui'
import type { AnyUiDomain } from '@rocketflare/kit-sdk/plugin-types'

/** The fixture app's domains, UI halves: the kit's examples. */
export const APP_DOMAIN_UIS = [
  exampleHrUi,
  exampleSalesUi,
  exampleAgentsUi,
] as const satisfies readonly AnyUiDomain[]
