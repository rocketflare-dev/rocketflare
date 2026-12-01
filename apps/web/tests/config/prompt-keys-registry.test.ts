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
    expectTypeOf<RegistryPromptKey>().toEqualTypeOf<Before>()
    // A plugin's declared key is in it (a degraded registry would leave only the kit's).
    expectTypeOf<'example-feature-note-stats'>().toExtend<RegistryPromptKey>()
  })
})
