/**
 * `packages/kit-tools/bin/rename.mjs` turns every bare kit word into the app's slug, and a slug may be hyphenated
 * (`my-app`). In prose and strings that is harmless; as an identifier it is not — `report.my-app =`
 * does not parse, and `report.my-app ?? x` parses as a subtraction and throws at run time. So no
 * kit code may use the kit's name as a property after a dot or as a declared name: use the bracket
 * form (`report['rocketflare']`), which the rename turns into a valid string key.
 *
 * The same trap in a string: the bare kit name becomes the HYPHENATED slug, so a literal that is
 * really a snake-case prefix (the API-key prefix, once `'rocketflare'` + `_`) silently turns into
 * `my-app_…` while everything else expects `my_app_…`. A literal whose `_` is part of the string
 * (`'rocketflare_'`) is renamed as the snake form; a bare one must be on the list below, where the
 * slug form (`my-app`) is the right value.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { isExcluded, KIT } from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const CODE = /\.(?:[cm]?[jt]s|tsx)$/

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => CODE.test(f))

describe('the kit name is never an identifier in code (a hyphenated slug would not parse)', () => {
  it('reads the app and every kit package', () => {
    // A floor: a listing that lost the packages would pass with their code unread.
    expect(files.filter(f => f.startsWith('apps/web/src/')).length).toBeGreaterThan(100)
    expect(files.filter(f => /^packages\/kit-[a-z-]+\/src\//.test(f)).length).toBeGreaterThan(600)
  })

  it('no `x.<kit>` member access and no `const <kit>`-style declaration', () => {
    const kit = KIT.slug
    // A dot right after an identifier character, `)` or `]` (a member access — not `'.kit'` or
    // `~/.kit`), with no `-` `.` `/` `_` after the name (not `.kit.json`, `.kit-x`, `.kit/`).
    const member = new RegExp(`[\\w)\\]]\\.${kit}\\b(?![-./_])`)
    const declared = new RegExp(`\\b(?:const|let|var|function|class)\\s+${kit}\\b`)
    const offenders: string[] = []
    for (const file of files) {
      let text: string
      try {
        text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      } catch {
        continue // listed by the index but deleted on disk
      }
      text.split('\n').forEach((line, i) => {
        if (member.test(line) || declared.test(line))
          offenders.push(`${file}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })
})

/**
 * Source files where a bare kit-name literal is right — renamed to the slug, or kept as the kit's
 * own name — and why. A moving kit package's file is named by package and subpath
 * (`packages/kit-tools/src/repository/kit-files.mjs`).
 */
const BARE_LITERAL_ALLOWED: Record<string, string> = {
  'apps/cli/src/cli.ts': 'the CLI’s command name (`NAMES.bin`) — a bin may be `my-app`',
  'apps/evals/scripts/eval.mjs': 'a bracket-access report key (`report[HEADER_KEY]`)',
  'apps/web/src/brand.ts': 'the app’s slug (`BRAND.slug`, `APP_SLUG`) — `my-app` by design',
  [kitFile('kit-contracts/registry/internal/name')]:
    'the kit’s own name, fixed in every app (`KIT.fixed`): never renamed',
  'packages/kit-tools/bin/plugin.mjs':
    "the diff translator's fallback names, passed to deriveNames(slug)",
}

describe('a bare kit-name string literal in source is a slug, never a snake prefix', () => {
  it('appears only in the files that want the hyphenated slug', () => {
    const literal = new RegExp(`(['"\`])${KIT.slug}\\1`)
    const offenders: string[] = []
    for (const file of files) {
      if (isExcluded(file) || /(^|\/)tests?\//.test(file) || file in BARE_LITERAL_ALLOWED) continue
      let text: string
      try {
        text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      } catch {
        continue
      }
      text.split('\n').forEach((line, i) => {
        if (/^\s*(?:\*|\/\/|\/\*)/.test(line)) return // a comment: `kit` there is prose
        if (literal.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })
})
