/**
 * WHO a piece of work acts for: one type, three kinds.
 *
 * - **person**: somebody signed in, by the credential `via` names. Built only where an ability is
 *   built (the cookie session and `tenantAuthContext` in `http/middleware/auth.ts`; a run's
 *   requester, a plugin callback and a queued job's re-derived enqueuer in
 *   `permissions/internal/member-ability.ts`). It is what the role matrix's conditions name ("the
 *   runs THEY requested"): `ACTOR_FIELDS` reads it.
 * - **system**: work with no person behind it, done by a unit — a queued job, a cron task, an event
 *   delivery, an inbound email, an agent run nobody requested. Built ONLY by the kit's dispatchers,
 *   through `systemActor(unit)` (`./system-actor.ts`, an internal entry neither an app's shell nor
 *   a plugin may import); the type carries a brand no other module can write, so an object literal
 *   is not one. It has no `userId`: every condition on the asking person matches nothing for it.
 * - **public**: a request nobody has proved — a plugin's public mount, a public site. No `userId`
 *   either.
 *
 * Pure: types, two constructors, the two adapters' fallbacks and the record's columns. No
 * database, no logger.
 */
import type { Role } from '@rocketflare/kit-contracts/registry/permissions'

/** Which of the three an actor is: the `actor_kind` column. */
export type ActorKind = 'person' | 'system' | 'public'

/** How a person reached the app: the credential the ability was built for (`actor_via`). */
export type ActorVia = 'session' | 'apiKey' | 'mcp' | 'runRequester' | 'callback'

/** Somebody signed in. Its fields are the facts a condition may name and the record shows. */
export interface PersonActor {
  readonly kind: 'person'
  readonly via: ActorVia
  readonly userId: string
  /** The tenant the ability is for; null for a session with none selected. */
  readonly tenantId: string | null
  /** The membership role in that tenant (null: none — a global admin visiting, or no tenant). */
  readonly role: Role | null
  /** The person's groups in that tenant. */
  readonly groupIds: readonly string[]
}

/** The brand only `systemActor` writes: an object literal of the right shape is not a system actor. */
declare const SYSTEM_ACTOR: unique symbol

/** A unit doing its own work. Its ability is its unit's, never a role's. */
export interface SystemActor {
  readonly kind: 'system'
  /** The unit whose work this is (`kit:core`, a plugin's id, a domain's id): `actor_unit`. */
  readonly unit: string
  /**
   * The person a system actor stands in for, when the kit runs a person's queued job as its unit's
   * (the lost-access policy's alternative). Absent for work nobody asked for.
   */
  readonly onBehalfOf?: string
  readonly [SYSTEM_ACTOR]: true
}

/** A request nobody has proved. */
export interface PublicActor {
  readonly kind: 'public'
}

/** Who a piece of work acts for. */
export type Actor = PersonActor | SystemActor | PublicActor

/** The one public actor: a request with no credential. */
export const PUBLIC_ACTOR: PublicActor = Object.freeze({ kind: 'public' })

/** The person facts an ability build site states, and the credential it holds. */
export function personActor(via: ActorVia, facts: Omit<PersonActor, 'kind' | 'via'>): PersonActor {
  return Object.freeze({
    kind: 'person',
    via,
    userId: facts.userId,
    tenantId: facts.tenantId,
    role: facts.role,
    groupIds: Object.freeze([...facts.groupIds]),
  })
}

/**
 * The person an auth context acts as. Every kit build site stamps `actor` on it (the cookie
 * session, an API key, an MCP token), so this is that stamp. A context assembled by hand without
 * one (a test's) gets the facts the session middleware would have stamped: its user, tenant, role
 * and groups, by `session`. What an adapter hands on, so a context built from a request always
 * carries an actor.
 */
export function actorOfAuth(auth: {
  readonly actor?: PersonActor
  readonly user: { readonly id: string }
  readonly tenantId: string | null
  readonly tenantUser: { readonly role: Role } | null
  readonly groups: readonly { readonly id: string }[]
}): PersonActor {
  return (
    auth.actor ??
    personActor('session', {
      userId: auth.user.id,
      tenantId: auth.tenantId,
      role: auth.tenantUser?.role ?? null,
      groupIds: auth.groups.map(g => g.id),
    })
  )
}

/**
 * The actor a context carries, or the public actor when it carries none: what an adapter hands on
 * for a context assembled by hand (a test's) that names nobody, so the least authority stands in.
 * Every context the kit builds carries its own.
 */
export function actorOrPublic(actor: Actor | undefined): Actor {
  return actor ?? PUBLIC_ACTOR
}

/** What the audit record and the activity log keep of an actor (all null for none). */
export interface ActorColumns {
  actorKind: ActorKind | null
  actorUnit: string | null
  actorVia: ActorVia | null
}

/** The three record columns for `actor`; null in each when no actor is at hand. */
export function actorColumns(actor: Actor | null | undefined): ActorColumns {
  if (!actor) return { actorKind: null, actorUnit: null, actorVia: null }
  switch (actor.kind) {
    case 'person':
      return { actorKind: 'person', actorUnit: null, actorVia: actor.via }
    case 'system':
      return { actorKind: 'system', actorUnit: actor.unit, actorVia: null }
    case 'public':
      return { actorKind: 'public', actorUnit: null, actorVia: null }
  }
}

/** The person behind an actor (a system actor's `onBehalfOf`), or null. */
export function actorUserId(actor: Actor | null | undefined): string | null {
  if (!actor) return null
  if (actor.kind === 'person') return actor.userId
  if (actor.kind === 'system') return actor.onBehalfOf ?? null
  return null
}
