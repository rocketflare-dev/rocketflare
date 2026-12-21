/**
 * Path-scoped rules load only for the files their `paths:` globs match. A glob that matches no
 * file is a rule that never loads for what it was written for, and nothing reports it: the
 * classic failure after files move (the kit packages' move left four such globs). So every glob
 * of every rule under `.claude/rules/` must match at least one file in the checkout, and every
 * source file of a kit package must load at least one rule beyond the repository-wide
 * code-quality one (an example's file counts where it lands in an app). Kit-only: a copy's own
 * rules and removed examples are its business.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { globToRegExp } from '../../../../packages/kit-tools/src/gate/gate-changed.mjs'
import {
  EXAMPLES_DIR,
  exampleRootOf,
} from '../../../../packages/kit-tools/src/plugins/examples-copy.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: REPO,
  encoding: 'utf8',
})
  .split('\n')
  .filter(f => f && existsSync(path.join(REPO, f)))
/**
 * Where `pnpm examples add` lands each file of `packages/kit-examples` in an app: a rule written
 * for an app domain's folder (`apps/web/src/<id>/server/`) loads for the copy, and the kit's own
 * app has no domain to match it.
 */
const landed = files
  .filter(f => f.startsWith(`${EXAMPLES_DIR}/`))
  .flatMap(f => exampleRootOf(f.slice(EXAMPLES_DIR.length + 1))?.destination ?? [])

/** A rule's `paths:` globs, unquoted; [] for a rule with no `paths:` (always loaded). */
function pathsOf(text: string): string[] {
  if (!text.startsWith('---\n')) return []
  const front = text.slice(4, text.indexOf('\n---', 4))
  return [...front.matchAll(/^\s+-\s+(.+)$/gm)].map(m => m[1].trim().replace(/^["']|["']$/g, ''))
}

const rules = files.filter(f => f.startsWith('.claude/rules/') && f.endsWith('.md'))
const scoped = rules.map(f => ({
  rule: f,
  globs: pathsOf(readFileSync(path.join(REPO, f), 'utf8')),
}))

describe('path-scoped rules', () => {
  it('finds the kit’s rules', () => {
    expect(scoped.filter(r => r.globs.length > 0).length).toBeGreaterThan(5)
  })

  it('matches at least one file with every glob', () => {
    const dead = scoped.flatMap(({ rule, globs }) =>
      globs
        .filter(g => ![...files, ...landed].some(f => globToRegExp(g).test(f)))
        .map(g => `${rule}: ${g}`)
    )
    expect(dead).toEqual([])
  })

  it('loads a rule beyond code quality for every kit package source file', () => {
    const specific = scoped.filter(r => !r.rule.endsWith('/code-quality.md'))
    const bare = files.filter(
      f =>
        /^packages\/kit-[a-z-]+\/src\/.+\.tsx?$/.test(f) &&
        !specific.some(r => r.globs.some(g => globToRegExp(g).test(f)))
    )
    expect(bare).toEqual([])
  })
})
