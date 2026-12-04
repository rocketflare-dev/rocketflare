/**
 * The guidance split (`docs/CONCEPTS.md` §13): every `KIT.md` is the kit's text for its directory
 * and reaches an agent only through the `@KIT.md` import on the first line of the app's
 * `CLAUDE.md` beside it. Claude Code loads a nested `CLAUDE.md` and its imports on demand and cuts
 * each file at 40,000 characters (code.claude.com/docs/en/memory), so a kit file over that loses
 * its tail. True of the kit and of every copy, so it runs in `config`; `.claude/skills/rf-agent-docs/check.mjs`
 * reports the same, with every other check, when asked.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUARD_RULES } from '../../../../packages/kit-tools/src/guard/kit-guard-rules.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const ON_DEMAND_CAP = 40_000

const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .split('\n')
  .filter(f => f && existsSync(path.join(REPO_ROOT, f)))
const read = (f: string) => readFileSync(path.join(REPO_ROOT, f), 'utf8')
const kitFiles = tracked.filter(f => /(^|\/)KIT\.md$/.test(f))

describe('the guidance split', () => {
  it('has a KIT.md at the root and imports each one from the CLAUDE.md beside it', () => {
    expect(kitFiles).toContain('KIT.md')
    for (const kit of kitFiles) {
      const claude = path.posix.join(path.posix.dirname(kit), 'CLAUDE.md')
      expect(tracked, `${kit} has no CLAUDE.md beside it, so it never loads`).toContain(claude)
      expect(read(claude).split('\n')[0]?.trim(), `${claude} line 1`).toBe('@KIT.md')
    }
  })

  it('keeps every on-demand kit file under the per-file cap', () => {
    const onDemand = [
      ...kitFiles.filter(f => f !== 'KIT.md'),
      ...tracked.filter(f => f.startsWith('.claude/rules/kit/') && f.endsWith('.md')),
    ]
    expect(onDemand.length).toBeGreaterThan(0)
    for (const f of onDemand) expect(read(f).length, f).toBeLessThanOrEqual(ON_DEMAND_CAP)
  })

  it('steers and opens exactly the paths the manifest says are the kit’s and the app’s', () => {
    const manifest = JSON.parse(read('.rocketflare.json'))
    if (!manifest.guidance) return // a copy whose upgrades have not reached the split
    const paths = (id: string) => GUARD_RULES.find(r => r.id === id)?.paths
    expect(paths('kit-guidance')).toEqual(manifest.guidance.kit)
    expect(paths('app-guidance')).toEqual(manifest.guidance.app)
  })
})
