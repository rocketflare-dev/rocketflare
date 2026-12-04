/**
 * The server assembly (`../../../server.ts`): the unit the barrel lists is the engine with the
 * scaffold's two routers attached, under the plugin's own prefixes. A scaffold test, because it
 * reads the scaffold: an app that moves or drops a router edits this file with it. That the engine
 * itself imports no route is the boundary check's (`pnpm plugin check`, `units.test.ts`).
 */
import {
  EXAMPLE_FEATURE_ID,
  EXAMPLE_PING_JOB,
} from '@rocketflare/shared/plugins/example-feature/index'
import { describe, expect, it } from 'vitest'
import { exampleFeatureServer } from '../../../server'

describe('the server assembly', () => {
  it('attaches the routers under the plugin’s own prefixes', () => {
    expect(exampleFeatureServer.mounts?.map(m => m[0])).toEqual([`/api/${EXAMPLE_FEATURE_ID}`])
    expect(exampleFeatureServer.publicMounts?.map(m => m[0])).toEqual([
      `/api/hooks/${EXAMPLE_FEATURE_ID}`,
    ])
  })

  it('keeps every slot the engine declared', () => {
    expect(Object.keys(exampleFeatureServer.jobHandlers)).toEqual([EXAMPLE_PING_JOB])
    expect(exampleFeatureServer.shared.id).toBe(EXAMPLE_FEATURE_ID)
    expect(exampleFeatureServer.tools).toBeTypeOf('function')
  })
})
