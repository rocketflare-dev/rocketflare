/**
 * The kit ships the knowledge-chat starter dataset (`apps/evals/datasets/`); the example agents' travel
 * with their example (`packages/kit-examples/src/example-agents/evals/`).
 * A kit fact, not an app's: an app that removed knowledge, or writes its own datasets, deletes it,
 * so the pin lives here and `apps/evals/tests/datasets.test.ts` checks only that what is there parses.
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const DATASETS = path.resolve(__dirname, '../../../evals/datasets')

describe("the kit's eval datasets", () => {
  it('ship the knowledge-chat starter dataset', () => {
    expect(readdirSync(DATASETS)).toContain('knowledge-chat.jsonl')
  })
})
