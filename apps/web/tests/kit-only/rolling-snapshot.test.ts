/**
 * The kit commits one drizzle snapshot, the newest migration's: each is the whole schema, about
 * 13,000 lines. `pnpm db:generate` removes the older ones; a raw `drizzle-kit generate` or a merge of
 * two branches that both added a migration leaves another. Kit-only: an app may keep its history.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const META = path.resolve(import.meta.dirname, '../../migrations/meta')

it('migrations/meta holds one snapshot, the last journal entry’s', () => {
  const journal = JSON.parse(readFileSync(path.join(META, '_journal.json'), 'utf8')) as {
    entries: { tag: string }[]
  }
  const newest = journal.entries.at(-1)?.tag.split('_')[0]
  expect(readdirSync(META).filter(f => f.endsWith('_snapshot.json'))).toEqual([
    `${newest}_snapshot.json`,
  ])
})
