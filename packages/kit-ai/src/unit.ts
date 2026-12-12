/**
 * kit-ai's base unit (`kit:ai`), always registered when the app has AI at all: models and their
 * resolution, prompts, decisions, the tool loop and spend. It carries the spend part of Home; its
 * tables are `./models/schema.ts`. Chat and knowledge are units of their own (`./chat/unit.ts`,
 * `./knowledge/unit.ts`), each one line beside this one in the app's `src/kit.ts`, so a copy
 * removes either by leaving its line out.
 */
import type { AppPrompts } from '@rocketflare/kit-contracts/ai/prompts'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { homeSpend } from './spend/home-spend'

/**
 * The base unit, carrying the app's own prompt text: its defaults for the kit's prompts and what it
 * appends to any prompt (`AppPrompts`), from an app-owned file handed in by `src/kit.ts`, as the
 * role matrix is to kit-core's unit. `resolvePrompt` and Settings → Prompts read it from the unit
 * list; with none, every prompt is the kit's or its unit's alone.
 */
export function createKitAiUnit(appPrompts: AppPrompts = {}) {
  return {
    id: KIT_UNIT_IDS.ai,
    kind: 'kit',
    homeSections: { spend: homeSpend },
    appPrompts,
  } as const satisfies CoreUnit & { readonly appPrompts: AppPrompts }
}

/** The base unit with no app prompt text. */
export const kitAiUnit = createKitAiUnit()
