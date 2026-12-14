/**
 * An app extends a kit skill in `docs/app/skills/<skill>.md` (docs/CONCEPTS.md §13.9): the kit's
 * `rf-*` skills are replaced whole by an upgrade, so an app's addition lives in a file the app owns
 * and every kit skill tells the agent to read it before it starts, and that it may add to and
 * narrow the skill but never relax its non-negotiables. Kit-only: it judges the kit's
 * skills as shipped. A kit-only skill (`kitOnly` in `packages/kit-tools/kit.json`) never reaches an app, so
 * nothing extends it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
// The kit's lists (`packages/kit-tools/kit.json`).
const manifest = JSON.parse(
  readFileSync(path.join(REPO, 'packages/kit-tools/kit.json'), 'utf8')
) as {
  kitOnly: string[]
  guidance: { app: string[] }
}
const kitSkills = readdirSync(path.join(REPO, '.claude/skills'))
  .filter(d => d.startsWith('rf-'))
  .filter(d => !manifest.kitOnly.includes(`.claude/skills/${d}/**`))

describe("an app's additions to a kit skill", () => {
  it('finds the kit skills', () => {
    expect(kitSkills.length).toBeGreaterThan(10)
  })

  it.each(kitSkills)('%s reads docs/app/skills/<itself>.md before it starts', skill => {
    const text = readFileSync(path.join(REPO, `.claude/skills/${skill}/SKILL.md`), 'utf8')
    const body = text.slice(text.indexOf('\n# '))
    const pointer = body.split('\n').find(l => l.includes('docs/app/skills/'))
    expect(pointer).toContain(`\`docs/app/skills/${skill}.md\``)
    // Right under the title: read before the first step, not after it.
    expect(body.split('\n').slice(0, 4)).toContain(pointer)
  })

  // The app's file adds and narrows; it never relaxes what keeps the skill safe.
  const NON_NEGOTIABLE: Record<string, RegExp[]> = {
    'rf-provision': [/user-invoked only/, /secret/],
    'rf-security': [/only when asked/, /budget/, /outside the repository/],
    'rf-plugin': [/plan/, /--apply/],
    'rf-upgrade': [/plan/, /--apply/],
    'rf-setup': [/first failed step/],
    'rf-start': [/one question at a time/],
  }

  it.each(kitSkills)("%s: the app's addition can never relax its non-negotiables", skill => {
    const text = readFileSync(path.join(REPO, `.claude/skills/${skill}/SKILL.md`), 'utf8')
    const pointer = text.split('\n').find(l => l.includes('docs/app/skills/')) ?? ''
    expect(pointer).not.toMatch(/the two differ it wins/)
    expect(pointer).toMatch(/never relax/)
    expect(pointer).toMatch(/this skill wins/)
    for (const rule of NON_NEGOTIABLE[skill] ?? []) expect(pointer).toMatch(rule)
  })

  it('is a file the app owns, which no upgrade replaces', () => {
    expect(manifest.guidance.app).toContain('docs/app/**')
  })
})
