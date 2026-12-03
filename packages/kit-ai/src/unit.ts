/**
 * kit-ai's base unit (`kit:ai`), always registered when the app has AI at all: models and their
 * resolution, prompts, decisions, the tool loop and spend. It carries the spend part of Home; its
 * tables are `./models/schema.ts`. Chat and knowledge are units of their own (`./chat/unit.ts`,
 * `./knowledge/unit.ts`), each one line beside this one in the app's `src/kit.ts`, so a copy
 * removes either by leaving its line out.
 */
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { homeSpend } from './spend/home-spend'

export const kitAiUnit = {
  id: KIT_UNIT_IDS.ai,
  kind: 'kit',
  homeSections: { spend: homeSpend },
} as const satisfies CoreUnit
