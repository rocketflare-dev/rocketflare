/** Every file a `pnpm map` brief tells an agent to read is there. */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { KINDS } from '../../../../packages/kit-tools/src/map/map-briefs.mjs'

const REPO = path.resolve(import.meta.dirname, '../../../..')

it('names files that exist, the guides to an integration and a plugin among them', () => {
  const named = Object.values(KINDS).flatMap(kind =>
    kind.read.flatMap(line => [...line.matchAll(/`([^`*<]+\/[^`*<]*)`/g)].map(m => m[1] as string))
  )
  expect(named).toContain('.claude/skills/rf-integrate/SKILL.md')
  expect(named.filter(file => !existsSync(path.join(REPO, file)))).toEqual([])
})
