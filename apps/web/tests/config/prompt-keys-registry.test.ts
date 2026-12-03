/**
 * The prompt keys the registry can hold are the kit's own plus every installed unit's declared
 * ones — the same union whether read off the shared unit list or the kit's type registry. The
 * `expectTypeOf` lines are checked by `pnpm typecheck`.
 */
import type { PromptKeyOf } from '@rocketflare/shared/plugins'
import type { SHARED_UNITS } from '@rocketflare/shared/units'
import { describe, expectTypeOf, it } from 'vitest'
import type { CORE_PROMPT_REGISTRY, RegistryPromptKey } from '@/api/services/prompts'

type Before = keyof typeof CORE_PROMPT_REGISTRY | PromptKeyOf<(typeof SHARED_UNITS)[number]>

describe('RegistryPromptKey', () => {
  it('is the kit’s keys plus every installed unit’s declared keys', () => {
    // Equal, not merely wider: a degraded registry holding only the kit's keys fails it whenever
    // an installed unit declares one (no particular plugin is named, so an app without the
    // reference plugin runs it too).
    expectTypeOf<RegistryPromptKey>().toEqualTypeOf<Before>()
  })
})
