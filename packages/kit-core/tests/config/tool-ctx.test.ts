/**
 * `toolCtx` — what a plugin's tool builder is handed — answers from what the caller already
 * resolved: the requester as given (null for a run nobody started), and the caller's flags
 * without a query when it has them. `db` here is an empty object, so any query would throw.
 */

import { loadConfig } from '@kit-app/config'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, it } from 'vitest'
import type { Database } from '../../src/db/client'
import { personActor } from '../../src/permissions/internal'

const env = createTestEnv()
const cfg = loadConfig(env)
const db = {} as Database
const scope = { tenantId: 't-1', userId: 'u-1', groupIds: ['g-1'], bypass: false }
/** What every context the kit builds carries: the platform, the app's units and contracts. */
const host = () => ({
  platform: testPlatform(env),
  units: testHost.units,
  contracts: testHost.contracts,
})

describe('toolCtx', () => {
  it("answers the caller's own flags without reading the tenant's", async () => {
    const ctx = toolCtx({
      actor: PUBLIC_ACTOR,
      db,
      cfg,
      env,
      ...host(),
      scope,
      features: ['knowledge-facts'],
    })
    expect(await ctx.features()).toEqual(['knowledge-facts'])
  })

  it('passes the requester through, and is null without one', () => {
    const requester = {
      userId: 'u-1',
      role: 'member' as const,
      isAdmin: false,
      groups: [{ id: 'g-1', name: 'Finance', typeName: 'Department' }],
    }
    expect(
      toolCtx({ actor: PUBLIC_ACTOR, db, cfg, env, ...host(), scope, requester }).requester
    ).toEqual(requester)
    expect(toolCtx({ actor: PUBLIC_ACTOR, db, cfg, env, ...host(), scope }).requester).toBeNull()
  })

  it("hands the tools the context's actor, as given", () => {
    const actor = personActor('session', {
      userId: 'u-1',
      tenantId: 't-1',
      role: 'member',
      groupIds: ['g-1'],
    })
    expect(toolCtx({ db, cfg, env, ...host(), scope, actor }).actor).toBe(actor)
  })

  it('a context assembled with no actor gives tools the public actor: a tool always has one', () => {
    // @ts-expect-error `actor` is required: only a context that slips through has none
    expect(toolCtx({ db, cfg, env, ...host(), scope }).actor).toEqual({ kind: 'public' })
  })
})
