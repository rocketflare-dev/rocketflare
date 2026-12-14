// The test kit's fixture app: a snapshot of the kit's `apps/web/src/app-prompts.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's own prompt text, handed to kit-ai's base unit in `src/kit.ts`
 * (`createKitAiUnit(appPrompts)`), as the role matrix is handed to kit-core's. The app's to change;
 * empty, every prompt is the kit's or its unit's.
 *
 * - `defaults`: the app's default text for a KIT prompt (`chat`, …). The prompt stays the kit's
 *   (core), and Settings → Prompts shows this as its default; a tenant's override still wins.
 * - `appendix`: text appended to a prompt whenever it runs, after a tenant's override too, by key,
 *   or `'*'` for every prompt not named; shown read-only beside the prompt (`appendedText`).
 *
 * A unit's own prompt is its unit's to write, in its `prompts`.
 */
import type { AppPrompts } from '@rocketflare/kit-contracts/ai/prompts'

export const appPrompts: AppPrompts = {}
