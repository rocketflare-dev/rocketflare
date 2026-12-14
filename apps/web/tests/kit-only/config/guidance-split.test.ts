/**
 * The guidance split (`docs/CONCEPTS.md` §13): every `KIT.md` is the kit's text for its directory
 * and reaches an agent through the `@KIT.md` import in the app's `CLAUDE.md` beside it (where the
 * kit's stubs put it on line 1: kit-only, `tests/kit-only/guidance-stubs.test.ts`; an app's
 * `CLAUDE.md` is its own). Claude Code loads a nested `CLAUDE.md` and its imports on demand and cuts
 * each file at 40,000 characters (code.claude.com/docs/en/memory), so a kit file over that loses
 * its tail. True of the kit and of every copy, so it runs in `config`; `.claude/skills/rf-agent-docs/check.mjs`
 * reports the same, with every other check, when asked. That the guard steers exactly the paths
 * `.rocketflare.json` `guidance` names is kit-tools' own test (`guard-guidance-paths.test.ts`).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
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
  it('keeps every on-demand kit file under the per-file cap', () => {
    const onDemand = [
      ...kitFiles.filter(f => f !== 'KIT.md'),
      ...tracked.filter(f => f.startsWith('.claude/rules/kit/') && f.endsWith('.md')),
    ]
    expect(onDemand.length).toBeGreaterThan(0)
    for (const f of onDemand) expect(read(f).length, f).toBeLessThanOrEqual(ON_DEMAND_CAP)
  })
})
