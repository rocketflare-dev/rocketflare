/**
 * What a realtime nudge refreshes, end to end through `WebSocketProvider`: the cache holds a query
 * under every kit family a nudge could reach, keyed the way its hook keys it, and each event must
 * invalidate exactly the families it names and nothing else. `entity.changed { entity }` reaches
 * the family whose root IS the entity string, with no hook-side socket code; an entity Home
 * summarises also refreshes Home. Every installed unit's family is checked the same way, from the
 * app's merged `kitUi.queryKeys`; a unit's own test pins its family by name.
 */
import type { QueryKey } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { kitUi } from '@/ui/kit'
import { queryKeys } from '../../../../packages/kit-ui/src/api/query-keys'
import { entityChanged, mountRealtime, nudge, resetRealtime } from './helpers/realtime-nudge'

/** One query per kit family, keyed as the family's own hook keys it. */
const KIT_CACHED: Record<string, QueryKey> = {
  members: queryKeys.members.list({ page: 1 }),
  invitations: queryKeys.invitations.list({}),
  pendingInvitations: queryKeys.pendingInvitations.all,
  notifications: queryKeys.notifications.unreadCount,
  home: queryKeys.home.summary,
  agentRuns: queryKeys.agentRuns.list({}),
  agentRun: queryKeys.agentRuns.detail('run-1'),
  agentRunAgui: queryKeys.agentRunAgui.detail('run-1'),
  agents: queryKeys.agents.list,
  documents: queryKeys.documents.list({}),
  knowledge: queryKeys.knowledge.review({}),
  activity: queryKeys.activity.list({}),
  groups: queryKeys.groups.mine,
}

/** Every installed unit's family roots, from the app's merge. */
const unitRoots = Object.keys(kitUi.queryKeys).filter(root => !Object.hasOwn(queryKeys, root))
/** The kit's queries, and one query under each unit root (named by its root). */
const CACHED: Record<string, QueryKey> = {
  ...KIT_CACHED,
  ...Object.fromEntries(unitRoots.map(root => [root, [root, 'list', 1]])),
}

describe('what a realtime nudge invalidates', () => {
  afterEach(resetRealtime)

  it('a kit entity: its family and Home, never the run stream it would wipe', async () => {
    const client = await mountRealtime()
    expect(nudge(client, CACHED, entityChanged('agent-run'))).toEqual([
      'agentRun',
      'agentRuns',
      'home',
    ])
    expect(nudge(client, CACHED, entityChanged('activity'))).toEqual(['activity'])
    expect(nudge(client, CACHED, entityChanged('groups'))).toEqual(['groups'])
  })

  it('each installed unit’s entity: its own family only', async () => {
    const client = await mountRealtime()
    for (const root of unitRoots) expect(nudge(client, CACHED, entityChanged(root))).toEqual([root])
  })

  it('a typed event: the families its table names', async () => {
    const client = await mountRealtime()
    expect(nudge(client, CACHED, { type: 'member.changed' })).toEqual(['home', 'members'])
    expect(nudge(client, CACHED, { type: 'invitation.changed' })).toEqual([
      'home',
      'invitations',
      'pendingInvitations',
    ])
    expect(nudge(client, CACHED, { type: 'access.changed' })).toEqual(
      ['documents', 'groups', 'home', 'knowledge', ...realtimeRootsOfUnits()].sort()
    )
  })
})

/** The unit roots `access.changed` also names (a unit's `realtimeRoots`), among the cached ones. */
function realtimeRootsOfUnits(): string[] {
  return kitUi.units.flatMap(unit => {
    const roots = (unit.shared as { realtimeRoots?: readonly string[] }).realtimeRoots ?? []
    return roots.filter(root => unitRoots.includes(root))
  })
}
