/**
 * `@rocketflare/kit-sdk/schema-symbols` also names `documents` (the knowledge base's document
 * row) as a table a unit's own table may hold a foreign key to at MODULE scope, beside `files` and
 * `agentRuns` (`schema-symbols-kit-tables.test.ts` beside this). A unit's
 * `.references()` must point at the very table object the app's schema holds, so drizzle-kit
 * generates the same constraint it would for a kit table.
 */

import * as appSchema from '@kit-app/db/schema'
import { documents } from '@rocketflare/kit-sdk/schema-symbols'
import { describe, expect, it } from 'vitest'

describe('schema-symbols: documents as a table a unit table may reference', () => {
  it('is the app schema’s own table object', () => {
    expect(documents).toBe(appSchema.documents)
  })
})
