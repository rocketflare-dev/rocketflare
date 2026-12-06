/**
 * `example-feature` — the reference PLUGIN, shared half.
 *
 * It exists to be deleted, and to be read first. Between the three entries it exercises every slot
 * the seam has: a feature flag, a job type, a CASL subject and grants, a tenant-scoped table with
 * an RLS policy, a CRUD route, an agent tool, a declared event with a handler and an agent it
 * triggers, `onTenantCreated`, `seedDemo`, a lazy page with a nav item, and two CLI commands. Delete it with `pnpm plugin remove example-feature` (or by hand: its
 * three directories, the five barrel lines and its surface in `.rocketflare.json`) and the app is
 * bare again.
 *
 * **Everything it keys carries the plugin's id**, which is the rule that lets two plugins live in
 * one app: the table is `example_notes`, the job type `example-feature.ping`, the API prefix
 * `/api/example-feature`, the query-key roots `example-feature:…`, the CLI command
 * `rocketflare example-feature`. The flag key is the bare `example-feature` because the flag IS the
 * plugin — there is nothing to distinguish it from.
 *
 * **It imports the host only through the plugin contract entry** (`../api`, published as
 * `@rocketflare/kit-contracts/plugins/api`), never one of the app's composers (`permissions.ts`,
 * `features.ts`, `jobs.ts`, `ai/agents.ts`, `realtime.ts`): those five read the plugin barrel, so
 * importing one back at runtime closes a cycle that crashes at module evaluation rather than
 * failing to compile. `features` is typed against the ONE `FeatureDefinition` that entry re-exports
 * rather than a restatement that drifts.
 */

import type { FeatureDefinition, SharedPlugin } from '@rocketflare/kit-contracts/plugins/api'
import { paginatedResponse, paginationQuerySchema } from '@rocketflare/kit-contracts/plugins/api'
import { z } from 'zod'

/** The plugin's id — and the namespace for every key below. */
export const EXAMPLE_FEATURE_ID = 'example-feature'

/**
 * The flag that gates the nav item, the page and the `/api/example-feature` mount. It is one
 * key, not one per surface: a feature is a surface, and gating its doors separately is how a nav
 * item and its routes come to disagree.
 */
export const EXAMPLE_FEATURE_FLAG = 'example-feature'

/** The smoke job's type. `<id>.<verb>`, so it cannot collide with a core type or another plugin's. */
export const EXAMPLE_PING_JOB = 'example-feature.ping'

/** The CASL subject the plugin's rows are governed by. */
export const EXAMPLE_NOTE_SUBJECT = 'ExampleNote'

/**
 * The event a new note emits. `<id>.<name>`, declared below in `events` and listed in
 * `plugin.json` `"events"`; the route emits it once per note (`idempotencyKey: note:<id>`), the
 * plugin's own handler records it in the audit log, and `EXAMPLE_NOTE_STATS_AGENT` is triggered by
 * it.
 */
export const EXAMPLE_NOTE_CREATED_EVENT = 'example-feature.note.created'

/** The agent the event starts — and that an editor could also BIND to it (`bindable`). */
export const EXAMPLE_NOTE_STATS_AGENT = 'example-feature.note-stats'
/** Its prompt key: kebab-case, carrying the plugin's id. The agent calls no model. */
export const EXAMPLE_NOTE_STATS_PROMPT = 'example-feature-note-stats'

export const EXAMPLE_NOTE_TITLE_MAX = 200
export const EXAMPLE_NOTE_BODY_MAX = 4_000

// ---- Contracts ---------------------------------------------------------------------------------

/** One note, as every consumer sees it. `ownerUserId` is what the route's own-row check reads. */
export const exampleNoteSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  ownerUserId: z.string().uuid().nullable(),
  title: z.string(),
  body: z.string(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type ExampleNote = z.infer<typeof exampleNoteSchema>

export const exampleNoteListResponseSchema = paginatedResponse(exampleNoteSchema)
export type ExampleNoteListResponse = z.infer<typeof exampleNoteListResponseSchema>

export const exampleNoteListQuerySchema = paginationQuerySchema
export type ExampleNoteListQuery = z.infer<typeof exampleNoteListQuerySchema>

export const createExampleNoteRequestSchema = z.object({
  title: z.string().trim().min(1).max(EXAMPLE_NOTE_TITLE_MAX),
  body: z.string().trim().max(EXAMPLE_NOTE_BODY_MAX).default(''),
})
export type CreateExampleNoteRequest = z.infer<typeof createExampleNoteRequestSchema>

// Not `.partial()` of the create schema: zod 4 still applies `body`'s default to an omitted field.
export const updateExampleNoteRequestSchema = z
  .object({
    title: createExampleNoteRequestSchema.shape.title.optional(),
    body: createExampleNoteRequestSchema.shape.body.unwrap().optional(),
  })
  .refine(body => Object.keys(body).length > 0, { message: 'Nothing to update' })
export type UpdateExampleNoteRequest = z.infer<typeof updateExampleNoteRequestSchema>

/** `POST /api/example-feature/ping` — the envelope the route enqueued, so a caller can find it. */
export const examplePingResponseSchema = z.object({
  jobId: z.string().uuid(),
  type: z.literal(EXAMPLE_PING_JOB),
  enqueuedAt: z.string().datetime(),
})
export type ExamplePingResponse = z.infer<typeof examplePingResponseSchema>

/**
 * `POST /api/example-feature/ping-link` — a signed, expiring URL that anybody holding it can
 * open WITHOUT a session, and that pings this organisation's queue. The worked example of a public
 * mount: the shape an admin-consent callback or a webhook takes, with the proof of who is calling
 * carried in the token rather than a cookie.
 */
export const examplePingLinkResponseSchema = z.object({
  url: z.string().url(),
  expiresInSeconds: z.number().int().positive(),
})
export type ExamplePingLinkResponse = z.infer<typeof examplePingLinkResponseSchema>

/** The job's payload. Ids and a note only — a handler recomputes everything else from the DB. */
export const examplePingPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  note: z.string().max(200).optional(),
})
export type ExamplePingPayload = z.infer<typeof examplePingPayloadSchema>

/**
 * The event's payload. IDS and the title only — not the body: an event payload is stored for the
 * retention window and read by every subscriber, so it carries what they need and no more. A
 * subscriber that wants the body reads the note under its own tenant predicate.
 */
export const exampleNoteCreatedPayloadSchema = z.object({
  noteId: z.string().uuid(),
  title: z.string().max(EXAMPLE_NOTE_TITLE_MAX),
  ownerUserId: z.string().uuid().nullable(),
})
export type ExampleNoteCreatedPayload = z.infer<typeof exampleNoteCreatedPayloadSchema>

/** The note-stats agent's input and output. */
export const exampleNoteStatsInputSchema = z.object({ noteId: z.string().uuid() })
export const exampleNoteStatsOutputSchema = z.object({
  noteId: z.string().uuid(),
  words: z.number().int().nonnegative(),
  characters: z.number().int().nonnegative(),
})
export type ExampleNoteStatsOutput = z.infer<typeof exampleNoteStatsOutputSchema>

// ---- The plugin ---------------------------------------------------------------------------------

/**
 * `as const satisfies SharedPlugin` is load-bearing on both halves: `satisfies` checks the shape
 * here, where the author is looking, and `as const` keeps `subjects` a tuple of literals so
 * `PluginSubject` names `'ExampleNote'` rather than widening to `string`.
 */
export const exampleFeatureShared = {
  id: EXAMPLE_FEATURE_ID,
  label: 'Example feature',
  version: '0.1.0',
  subjects: [EXAMPLE_NOTE_SUBJECT],
  agentKeys: [EXAMPLE_NOTE_STATS_AGENT],
  promptKeys: [EXAMPLE_NOTE_STATS_PROMPT],
  events: { [EXAMPLE_NOTE_CREATED_EVENT]: exampleNoteCreatedPayloadSchema },
  jobs: [z.object({ type: z.literal(EXAMPLE_PING_JOB), payload: examplePingPayloadSchema })],
  features: {
    [EXAMPLE_FEATURE_FLAG]: {
      label: 'Example feature',
      description:
        'A demonstration flag, shipped as a plugin. Gates one nav item, one page and the ' +
        '/api/example-feature mount, so the whole path — environment, rollout, override, session, ' +
        'nav, server — can be seen working. Safe to delete.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    } satisfies FeatureDefinition,
  },
} as const satisfies SharedPlugin
