/**
 * The AI base unit's schema slice (`../unit.ts`, `kit:ai`): model configuration, per-prompt models,
 * prompt overrides, the usage ledger and the organisation's autonomy limits — the tables the
 * inference context's database view types (`./internal/database.ts`). The app's schema barrel
 * lists it beside the chat and knowledge slices, one line per registered unit; `../schema.ts` is
 * the whole package.
 */

export * from '../prompts/tables/prompt-overrides'
export * from '../spend/tables/ai-usage'
export * from '../tool-loop/tables/autonomy-limits'
export * from './tables/agent-models'
export * from './tables/ai-configs'
