/**
 * The kit's data steps are its own migrations' statements, and each does a step of a released
 * porting note: an app that upgrades gets what the kit's own database got.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DATA_STEPS } from '../../../../packages/kit-tools/src/database/data-steps.mjs'
import {
  parseNote,
  sectionOf,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import { stepTexts } from '../../../../packages/kit-tools/src/upgrade/step-conditions.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const MIGRATIONS = path.join(REPO, 'apps/web/migrations')
const migrations = readdirSync(MIGRATIONS)
  .filter(f => f.endsWith('.sql'))
  .map(f => readFileSync(path.join(MIGRATIONS, f), 'utf8'))

describe.each(DATA_STEPS.map(s => ({ ...s })))(
  'data step $id',
  ({ version, after, step, statements }) => {
    it('is the kit’s own migration’s, after the change it belongs to', () => {
      const own = migrations.filter(m => after.test(m))
      expect(own).toHaveLength(1)
      const held = (own[0] as string).split('--> statement-breakpoint').map(s => s.trim())
      for (const statement of statements) expect(held).toContain(statement)
    })

    it('does one step of its release’s note', () => {
      const note = parseNote(readFileSync(path.join(REPO, `docs/upgrades/${version}.md`), 'utf8'))
      const steps = stepTexts(sectionOf(note?.body ?? '', '## How to apply') ?? '')
      expect(steps.filter(text => step.test(text))).toHaveLength(1)
    })
  }
)
