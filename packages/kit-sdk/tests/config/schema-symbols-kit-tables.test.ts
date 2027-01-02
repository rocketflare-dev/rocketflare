/**
 * `@rocketflare/kit-sdk/schema-symbols` names the kit tables a unit's own table may hold a foreign
 * key to at MODULE scope: `files` (a stored document) and `agentRuns` (the run that read it), beside
 * `tenants` and `users`. A unit's `.references()` to them must point at the very table objects the
 * app's schema holds, so drizzle-kit generates the same constraint it would for a kit table.
 */

import * as appSchema from '@kit-app/db/schema'
import { agentRuns, files } from '@rocketflare/kit-sdk/schema-symbols'
import { describe, expect, it } from 'vitest'

describe('schema-symbols: the kit tables a unit table may reference', () => {
  it('are the app schema’s own table objects', () => {
    expect(files).toBe(appSchema.files)
    expect(agentRuns).toBe(appSchema.agentRuns)
  })
})
