/**
 * The kit's type registry: ONE interface the app fills by module augmentation, so generic code
 * sees the app's closed unions (agent keys, job types and envelopes, feature names, subjects)
 * without importing the app.
 *
 * It holds TYPES only. Nothing reads it at runtime: a composed schema reaches generic code as an
 * argument (the host slice it is handed), never through this module.
 *
 * The app writes exactly one entry, in the module every composer imports (`../units.ts`):
 *
 *     declare module './kit/registry' {
 *       interface KitRegistry { units: typeof CONTRACT_UNITS }
 *     }
 *
 * Augment THIS module, the one that declares the interface: augmenting a module that only
 * re-exports it is an error (TS2664). Every closed union the generic side exposes is derived from
 * that tuple by the same `…From<U>` type functions the builders' return types are computed with,
 * so a union and the schema the app builds cannot disagree.
 *
 * With nothing registered (the generic files compiled alone) `RegisteredUnits` is the empty tuple
 * and each union degrades to the kit's own members: core job types, core feature names, core
 * subjects — and no agent key at all, because every agent the kit ships is an example the app owns.
 *
 * **A unit's contract literal never mentions a type derived from here** (`AgentKey`, `JobType`,
 * `FeatureName`, `Subjects`… as exported by `src/kit/`). The unit tuple would then refer to itself,
 * which is TS2456 or a list that silently widens to `any`. `shared-imports.test.ts` checks it.
 */
import type { ContractUnit } from './units'

// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in the app
export interface KitRegistry {}

/** The app's unit tuple, or the empty tuple when nothing is registered. */
export type RegisteredUnits = KitRegistry extends { units: infer U extends readonly ContractUnit[] }
  ? U
  : readonly []
