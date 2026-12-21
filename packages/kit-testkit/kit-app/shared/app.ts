// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/app.ts`. Do not edit: it is written from the kit's own file.
import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'
import { exampleAgentsShared } from '@rocketflare/kit-examples/example-agents/shared'
import { exampleHrShared } from '@rocketflare/kit-examples/example-hr/shared'
import { exampleSalesShared } from '@rocketflare/kit-examples/example-sales/shared'

/** The fixture app's domains, shared halves: the kit's examples. */
export const SHARED_DOMAINS = [
  exampleHrShared,
  exampleSalesShared,
  exampleAgentsShared,
] as const satisfies readonly SharedDomain[]

export const sharedDomains: readonly SharedDomain[] = SHARED_DOMAINS
