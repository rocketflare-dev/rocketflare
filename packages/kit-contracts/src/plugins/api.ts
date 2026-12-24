/**
 * The shared plugin API — what a plugin's CONTRACT module imports from the host.
 *
 * A plugin's shared entry is the one of its four published files that all three consumers read, so
 * it is also the one with the strictest rule about what IT may read. Two constraints shape this
 * file:
 *
 * 1. **`packages/shared` may import only zod, its own siblings and two justified type-only
 *    dependencies.** It bundles into the browser AND loads in the CLI, so anything carrying a
 *    platform API breaks one of the two consumers.
 * 2. **Nothing under `src/plugins/**` may import one of the five composers AT RUNTIME** —
 *    `ai/agents.ts`, `jobs.ts`, `permissions.ts`, `features.ts`, `realtime.ts`. Those five read the
 *    plugin barrel to open their closed sets, so importing one back closes a cycle through
 *    `plugins/index.ts` — and two zod modules in a cycle do not fail to compile, they crash at
 *    module evaluation with one side holding `undefined`.
 *
 * So nothing below is drawn from a composer: the closed types come from the kit's generic modules
 * (`src/kit/`), over the registry, and are whole-declaration `export type`s, erased before anything
 * evaluates. That is not a workaround: it is how `SharedPlugin.features` is typed
 * against the ONE `FeatureDefinition` rather than a restatement that drifts. `export { type X }`
 * would NOT do — eliding every specifier leaves an empty clause whose fate is the bundler's — and
 * `packages/kit-testkit/checks/config/shared-imports.test.ts` checks all three spellings.
 */

export type { ApiErrorBody, ErrorCode } from '../errors'
/** The error envelope every failure uses, including validation. Success bodies are bare. */
export { apiErrorSchema, ERROR_CODES } from '../errors'
export type { GroupRef, ResourceVisibility } from '../org/groups'
export type { MembershipRole } from '../org/tenants'
export type { PaginationMeta, PaginationQuery } from '../pagination'
// ---- contracts a plugin builds its own schemas out of -------------------------------------------
//
// Not composers, so these are ordinary runtime imports. `paginatedResponse(itemSchema)` is the one
// list shape every consumer parses, and a plugin using anything else makes its CLI and its UI each
// write a parser the server never validated against.
export {
  paginatedResponse,
  paginationMeta,
  paginationMetaSchema,
  paginationQuerySchema,
} from '../pagination'
/** The rule a return path must pass — the one `redirectToSchema` and the SPA use. */
export { isSameOriginPath } from '../paths'
// ---- from the kit's generic contracts (`src/kit/`) — types, and a few constants -----------------
//
// The kit's modules import no composer, so runtime imports are safe; only what a plugin's contract
// module names at runtime (the settled event's name, the entity-name rule) is one. `JobType` / `Subjects` here are
// the REGISTERED unions (the app's, through `KitRegistry`) — the same types the composers export.
export type { RunSettledPayload, RunSubject } from '../registry/agents'
/** The kit's own run-settled event, to subscribe to (a handler, or an agent trigger) — never to emit. */
export { KIT_RUN_SETTLED_EVENT, RUN_FOLLOW_UP_MAX_DEPTH } from '../registry/agents'
export type { FeatureDefinition, FeatureFlagState, FeatureRolloutUnit } from '../registry/features'
export type { JobInput, JobOf, JobType } from '../registry/jobs'
export type { Actions, Subjects } from '../registry/permissions'
export type { RealtimeEvent, RealtimeEventType } from '../registry/realtime'
/** The rule a unit's entity names follow: its query-key roots, nudges and run subject types. */
export { UNIT_ENTITY_RE, unitEntityProblem } from '../registry/realtime'
export type { AddedRole, AddedRoles } from '../registry/roles'
/** Types the roles a plugin offers in its shared entry's `roles` (the app registers them). */
export { defineRoles } from '../registry/roles'
// ---- the plugin interface itself ---------------------------------------------------------------
export type {
  AgentKeyOf,
  DeclaredBy,
  EventNameOf,
  EventPayloadOf,
  EventsOf,
  FeatureKeyOf,
  JobTypeOf,
  JobVariant,
  PromptKeyOf,
  SharedDomain,
  SharedPlugin,
  SubjectOf,
  UnitKind,
} from './types'
export {
  EVENT_NAME_RE,
  eventNameProblem,
  isPluginId,
  offeredRoleProblem,
  PLUGIN_ID_RE,
  pluginNamespace,
  RESERVED_UNIT_IDS,
} from './types'
