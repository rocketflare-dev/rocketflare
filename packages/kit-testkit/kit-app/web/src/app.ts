// The test kit's fixture app: a snapshot of the kit's `apps/web/src/app.ts`. Do not edit: it is written from the kit's own file.

import { exampleHr } from '@rocketflare/kit-examples/example-hr/web'
import { exampleSales } from '@rocketflare/kit-examples/example-sales/web'
import type { AnyServerDomain } from '@rocketflare/kit-sdk/plugin-types'

/** The fixture app's domains: the kit's examples, from `@rocketflare/kit-examples`, so their tests run over it. */
export const APP_DOMAINS = [exampleHr, exampleSales] as const satisfies readonly AnyServerDomain[]
