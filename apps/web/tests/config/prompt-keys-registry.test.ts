/**
 * The prompt keys the registry can hold are the kit's own plus every contract unit's declared
 * ones (the app's own agents' unit, then every installed plugin and domain) — the same union
 * whether read off the shared unit list or the kit's type registry. The `expectTypeOf` lines are
 * checked by `pnpm typecheck`.
 */

import type {
  CORE_PROMPT_REGISTRY,
  RegistryPromptKey,
} from '@rocketflare/kit-ai/prompts/internal/registry'
import type { DeclaredBy } from '@rocketflare/kit-contracts/registry/units'
import type { CONTRACT_UNITS } from '@rocketflare/shared/units'
import { describe, expectTypeOf, it } from 'vitest'

type Before =
  | keyof typeof CORE_PROMPT_REGISTRY
  | NonNullable<DeclaredBy<(typeof CONTRACT_UNITS)[number], 'promptKeys'>>[number]

describe('RegistryPromptKey', () => {
  it('is the kit’s keys plus every contract unit’s declared keys', () => {
    // Equal, not merely wider: a degraded registry holding only the kit's keys fails it whenever
    // an installed unit declares one (no particular plugin is named, so an app without the
    // reference plugin runs it too).
    expectTypeOf<RegistryPromptKey>().toEqualTypeOf<Before>()
  })
})
