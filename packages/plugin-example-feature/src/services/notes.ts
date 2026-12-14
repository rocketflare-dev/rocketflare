/**
 * The notes service: everything `/api/example-feature` does, so its routes stay thin.
 *
 * Two shapes, and the line between them is the one every plugin copies:
 *
 * - **`…As(ctx, …)` — what a route calls.** It takes the request context WHOLE (`RequestCtx`, never
 *   a `Pick` of it) and asserts its own action before it touches a row, so a route rewritten in an
 *   app cannot drop the check: the route reads the request, calls one of these, and answers. The
 *   order inside is the kit's (`.claude/rules/kit/api.md`, "Routes are thin"): the role first, then
 *   the id's shape, then the row, then the own-row rule — a 403 before a 404 never says a row
 *   exists. It takes a RAW path id and checks its shape after the role, as the kit's services do.
 * - **`(db, tenantId, …)` — the queries.** Plain functions a route's service, a job, a hook and an
 *   agent tool call alike, importing no binding and reading no config global. `Database` is one of
 *   the handful of types a plugin NAMES rather than receives, because such a function cannot take
 *   "whichever context this is".
 *
 * **The tenant predicate is on every statement**, taken from the caller's auth context and never
 * from anything a client sent. `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts` scans `src/**`, which
 * includes this file, so a query that forgot one fails the host's suite like a core one.
 *
 * **Two authorisation facts, kept apart.** `ctx.guard` answers "may this ROLE do this KIND of
 * thing"; "is this row yours" is the own-row rule below, on the plugin's own rows. A plugin's
 * grants carry no CASL conditions (the only ones are the role matrix's own, on the kit's runs,
 * documents and files).
 *
 * The error helpers THROW and return `never`, which is why `if (!row) ctx.notFound(...)` leaves
 * `row` non-null on the next line — **but only because `ctx` carries an explicit `: RequestCtx`
 * annotation** (here, the parameter's). TypeScript applies never-return narrowing only when every
 * name in the call target is explicitly annotated.
 */

import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { PUBLIC_MOUNT_ROOT } from '@rocketflare/kit-sdk/public'
import { signState } from '@rocketflare/kit-sdk/secrets'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, desc, eq } from 'drizzle-orm'
import {
  type CreateExampleNoteRequest,
  EXAMPLE_NOTE_CREATED_EVENT,
  EXAMPLE_NOTE_SUBJECT,
  EXAMPLE_PING_JOB,
  type UpdateExampleNoteRequest,
} from '../contracts/index'
import { type ExampleNoteRow, exampleNotes } from '../schema'
import {
  EXAMPLE_NOTES_ENTITY,
  EXAMPLE_PING_LINK_PURPOSE,
  EXAMPLE_PING_LINK_TTL_SECONDS,
} from '../shared'

// ---- What a route calls -------------------------------------------------------------------

/**
 * Prove the producer → Queues → consumer path end to end without leaving the app. **Work is
 * enqueued, never run here**: `ctx.enqueue` already has the binding, and a missing one throws
 * rather than running the job inline — which is how a 30-second route ships.
 */
export async function pingExampleQueueAs(ctx: RequestCtx) {
  ctx.guard('read', EXAMPLE_NOTE_SUBJECT)
  return ctx.enqueue({
    type: EXAMPLE_PING_JOB,
    payload: { tenantId: ctx.tenantId, note: 'from /api/example-feature/ping' },
  })
}

/**
 * Mint the link `../api/public.ts` answers. The signed state carries the TENANT, because the
 * public route has no session to read one from — this is the half of a consent round-trip that
 * runs while somebody IS signed in, and the token is the only thing that crosses to the other half.
 */
export async function mintExamplePingLinkAs(
  ctx: RequestCtx
): Promise<{ url: string; expiresInSeconds: number }> {
  ctx.guard('read', EXAMPLE_NOTE_SUBJECT)
  const state = await signState(
    ctx.config,
    EXAMPLE_PING_LINK_PURPOSE,
    { tenantId: ctx.tenantId, userId: ctx.userId },
    { ttlSeconds: EXAMPLE_PING_LINK_TTL_SECONDS }
  )
  const url = new URL(`${PUBLIC_MOUNT_ROOT}/example-feature/ping`, ctx.config.APP_URL)
  url.searchParams.set('state', state)
  return { url: url.toString(), expiresInSeconds: EXAMPLE_PING_LINK_TTL_SECONDS }
}

/** A page of this organisation's notes, newest first, in the one paginated shape. */
export async function listExampleNotesAs(ctx: RequestCtx, query: PaginationQuery) {
  ctx.guard('read', EXAMPLE_NOTE_SUBJECT)
  const { items, total } = await listExampleNotes(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/**
 * Write a note owned by the caller, then tell the organisation's open tabs and emit the declared
 * event. The nudge's entity IS the plugin's query-key family root, so everyone in the tenant
 * re-queries with no hook-side code. The event is recorded and fanned out to its subscribers
 * (the audit handler, the note-stats agent's trigger) as queued jobs — never run here. Awaited,
 * because the row is the durable half; the key names the NOTE, so a retried request emits once.
 */
export async function createExampleNoteAs(
  ctx: RequestCtx,
  input: CreateExampleNoteRequest
): Promise<ExampleNoteRow> {
  ctx.guard('create', EXAMPLE_NOTE_SUBJECT)
  const row = await createExampleNote(ctx.db, ctx.tenantId, ctx.userId, input)
  ctx.nudge(EXAMPLE_NOTES_ENTITY, row.id)
  await ctx.emit(EXAMPLE_NOTE_CREATED_EVENT, {
    payload: { noteId: row.id, title: row.title, ownerUserId: row.ownerUserId },
    idempotencyKey: `note:${row.id}`,
  })
  return row
}

/** One note. Another tenant's id answers the same 404 as an unknown one. */
export async function getExampleNoteAs(ctx: RequestCtx, rawId: string): Promise<ExampleNoteRow> {
  ctx.guard('read', EXAMPLE_NOTE_SUBJECT)
  const row = await getExampleNote(ctx.db, ctx.tenantId, noteId(ctx, rawId))
  if (!row) ctx.notFound('Note not found')
  return row
}

/** Your own note, or any note with `update` on `ExampleNote` (admin-level). */
export async function updateExampleNoteAs(
  ctx: RequestCtx,
  rawId: string,
  patch: UpdateExampleNoteRequest
): Promise<ExampleNoteRow> {
  const existing = await getExampleNoteAs(ctx, rawId)
  guardOwnRow(ctx, existing.ownerUserId, 'update')
  const row = await updateExampleNote(ctx.db, ctx.tenantId, existing.id, patch)
  if (!row) ctx.notFound('Note not found')
  ctx.nudge(EXAMPLE_NOTES_ENTITY, existing.id)
  return row
}

/** Your own note, or any note with `delete` on `ExampleNote` (admin-level). */
export async function deleteExampleNoteAs(ctx: RequestCtx, rawId: string): Promise<void> {
  const existing = await getExampleNoteAs(ctx, rawId)
  guardOwnRow(ctx, existing.ownerUserId, 'delete')
  await deleteExampleNote(ctx.db, ctx.tenantId, existing.id)
  ctx.nudge(EXAMPLE_NOTES_ENTITY, existing.id)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A raw path id that must be a UUID: anything else is the kit's own 404 for a `:id` (what
 * `ctx.uuid('id')` answers), never a database error — and checked AFTER the role, so a caller
 * who may not read notes learns nothing from the shape of an id.
 */
function noteId(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}

/** The own-row rule, in one place so the two writes cannot drift apart. */
function guardOwnRow(
  ctx: RequestCtx,
  ownerUserId: string | null,
  action: 'update' | 'delete'
): void {
  if (ownerUserId !== null && ownerUserId === ctx.userId) return
  if (!ctx.can(action, EXAMPLE_NOTE_SUBJECT)) {
    ctx.forbidden(`You do not have permission to ${action} this note`)
  }
}

// ---- The queries ----------------------------------------------------------------------------

export async function listExampleNotes(
  db: Database,
  tenantId: string,
  { page, pageSize }: PaginationQuery
): Promise<{ items: ExampleNoteRow[]; total: number }> {
  const where = eq(exampleNotes.tenantId, tenantId)
  const [items, total] = await Promise.all([
    db
      .select()
      .from(exampleNotes)
      .where(where)
      .orderBy(desc(exampleNotes.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(exampleNotes, where),
  ])
  return { items, total }
}

/** One note, or undefined. Another tenant's id answers the same "not found" as an unknown one. */
export async function getExampleNote(
  db: Database,
  tenantId: string,
  id: string
): Promise<ExampleNoteRow | undefined> {
  const [row] = await db
    .select()
    .from(exampleNotes)
    .where(and(eq(exampleNotes.tenantId, tenantId), eq(exampleNotes.id, id)))
    .limit(1)
  return row
}

export async function createExampleNote(
  db: Database,
  tenantId: string,
  ownerUserId: string,
  input: CreateExampleNoteRequest
): Promise<ExampleNoteRow> {
  const [row] = await db
    .insert(exampleNotes)
    .values({ tenantId, ownerUserId, title: input.title, body: input.body })
    .returning()
  if (!row) throw new Error('example-feature: insert returned no row')
  return row
}

export async function updateExampleNote(
  db: Database,
  tenantId: string,
  id: string,
  patch: Partial<CreateExampleNoteRequest>
): Promise<ExampleNoteRow | undefined> {
  const [row] = await db
    .update(exampleNotes)
    .set(patch)
    .where(and(eq(exampleNotes.tenantId, tenantId), eq(exampleNotes.id, id)))
    .returning()
  return row
}

export async function deleteExampleNote(
  db: Database,
  tenantId: string,
  id: string
): Promise<boolean> {
  const rows = await db
    .delete(exampleNotes)
    .where(and(eq(exampleNotes.tenantId, tenantId), eq(exampleNotes.id, id)))
    .returning({ id: exampleNotes.id })
  return rows.length > 0
}
