/**
 * The app's own prompt text (`src/app-prompts.ts`) reaches the kit: `src/kit.ts` hands it to
 * kit-ai's base unit (`createKitAiUnit(appPrompts)`), which is where `resolvePrompt` and Settings →
 * Prompts read it. Whatever the file holds, and an empty one, the unit carries that object; what
 * the text does is kit-ai's `app-prompts` test.
 */
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { describe, expect, it } from 'vitest'
import { appPrompts } from '@/app-prompts'
import { kit } from '@/kit'

describe('src/app-prompts.ts', () => {
  it('is the prompt text kit-ai’s base unit carries', () => {
    const ai = kit.units.find(u => u.id === KIT_UNIT_IDS.ai) as
      | { readonly appPrompts?: unknown }
      | undefined
    expect(ai?.appPrompts).toBe(appPrompts)
  })
})
