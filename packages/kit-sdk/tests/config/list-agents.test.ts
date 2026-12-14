/**
 * `listAgents(ctx)` from `@rocketflare/kit-sdk/ai`: the agent catalogue a plugin may list or search — every
 * registered agent as `{ key, title, description }`, the same set `GET /api/agents` serves, and
 * nothing more (no schemas, no prompt keys).
 */

import { listAgentInfo } from '@kit-app/api/services/agents/registry'
import { listAgents } from '@rocketflare/kit-sdk/ai'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, it } from 'vitest'

describe('listAgents', () => {
  it('lists every registered agent by key, title and description only', async () => {
    const agents = await listAgents(testHost)
    expect(agents.map(a => a.key).sort()).toEqual(
      listAgentInfo()
        .map(a => a.key)
        .sort()
    )
    for (const a of agents) {
      expect(Object.keys(a).sort()).toEqual(['description', 'key', 'title'])
    }
  })
})
