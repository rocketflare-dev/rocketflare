/**
 * The kit's type registry: ONE interface the app fills by module augmentation, so generic code
 * sees the app's closed unions (agent keys, job types and envelopes, feature names, subjects)
 * without importing the app.
 *
 * It holds TYPES only. Nothing reads it at runtime: a composed schema reaches generic code as an
 * argument (the host slice it is handed), never through this module.
 *
 * The app fills two keys, each where every program that needs it already looks:
 *
 * - `units`, in the module every composer imports (`packages/shared/src/units.ts`):
 *
 *       declare module '@rocketflare/kit-contracts/registry/registry' {
 *         interface KitRegistry { units: typeof CONTRACT_UNITS }
 *       }
 *
 * - `bindings`, the app's runtime bindings; `emailMessage`, the runtime's inbound email message;
 *   and `objectBucket`, its raw object-store bucket — all from the web app's own `src/env.ts`
 *   (this package never names a platform type, so the app's side supplies them):
 *
 *       declare module '@rocketflare/kit-contracts/registry/registry' {
 *         interface KitRegistry {
 *           bindings: AppBindings
 *           emailMessage: ForwardableEmailMessage
 *           objectBucket: R2Bucket
 *         }
 *       }
 *
 * Augment THIS module, the one that declares the interface: augmenting a module that only
 * re-exports it is an error (TS2664). Every closed union the generic side exposes is derived from
 * that tuple by the same `…From<U>` type functions the builders' return types are computed with,
 * so a union and the schema the app builds cannot disagree.
 *
 * With nothing registered (the generic files compiled alone) `RegisteredUnits` is the empty tuple
 * and each union degrades to the kit's own members: core job types, core feature names, core
 * subjects — and no agent key at all, because every agent the kit ships is an example the app owns.
 * `RegisteredBindings` degrades to a read-only record of unknowns: a package compiled alone may
 * pass a bindings object along, but any binding it reads is `unknown` until it narrows it.
 *
 * **A unit's contract literal never mentions a type derived from here** (`AgentKey`, `JobType`,
 * `FeatureName`, `Subjects`… as exported by `src/kit/`). The unit tuple would then refer to itself,
 * which is TS2456 or a list that silently widens to `any`. `shared-imports.test.ts` checks it.
 */
import type { BuiltInRole } from './roles'
import type { ContractUnit } from './units'

// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in the app
export interface KitRegistry {}

/** The app's unit tuple, or the empty tuple when nothing is registered. */
export type RegisteredUnits = KitRegistry extends { units: infer U extends readonly ContractUnit[] }
  ? U
  : readonly []

/**
 * The app's tenant roles: the kit's four (`owner`, `admin`, `member`, `support`) and the ones it
 * adds. The app registers the union its role declaration gives, beside `units`
 * (`packages/shared/src/units.ts`):
 *
 *     declare module '@rocketflare/kit-contracts/registry/registry' {
 *       interface KitRegistry { roles: RoleKeyFrom<typeof APP_ROLES> }
 *     }
 *
 * With nothing registered it is the kit's four. The role matrix (`kit.roles`) and the role
 * contracts (`contracts.roles`) are keyed by it.
 */
export type RegisteredRole = KitRegistry extends { roles: infer R extends string } ? R : BuiltInRole

/**
 * The app's runtime bindings (on Cloudflare, `Cloudflare.Env` plus what the app adds), or a
 * read-only record of unknowns when nothing is registered. Kit code types `env` with this and
 * passes it along; a binding is READ only by the app's shell, the platform adapter, or a plugin
 * reading its own (the kit repository's `binding-read` ratchet holds the rest to that).
 */
export type RegisteredBindings = KitRegistry extends { bindings: infer B extends object }
  ? B
  : Readonly<Record<string, unknown>>

/**
 * The runtime's inbound email message as a plugin's email handler receives it (on Cloudflare,
 * `ForwardableEmailMessage`, handed over as it arrived), or `Fallback` — the kit's neutral message
 * type, which the caller names because this package cannot — when nothing is registered.
 */
export type RegisteredEmailMessage<Fallback> = KitRegistry extends {
  emailMessage: infer M extends object
}
  ? M
  : Fallback

/**
 * The runtime's raw object-store bucket (on Cloudflare, `R2Bucket`), for the one plugin-facing
 * member that still hands it over (a plugin upload target's deprecated `bucket`); `unknown` when
 * nothing is registered.
 */
export type RegisteredObjectBucket = KitRegistry extends { objectBucket: infer B extends object }
  ? B
  : unknown
