// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/app.ts`. Do not edit: it is written from the kit's own file.
import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'

/** The fixture app has no domains of its own. */
export const SHARED_DOMAINS = [] as const satisfies readonly SharedDomain[]

export const sharedDomains: readonly SharedDomain[] = SHARED_DOMAINS
