/**
 * One kit/app switch: `isKitRepository` (and `checkSeverity` beside it) in
 * `packages/kit-tools/src/repository/kit-repository.mjs`. Before it, "is this the kit?" was
 * answered four ways (two predicates, inline `app == null` reads, a folder's presence), and a check
 * that read it inline could not be told which severity it took in an app
 * (`.claude/rules/kit-maintainer.md`, "What the kit may assert in an app").
 *
 * The check: every tracked source file outside the tests, read line by line (comments aside), for
 * a read of `.rocketflare.json`'s `app` as a kit test — compared with null, negated, or tested for
 * truth. The lines that stand today are ALLOWED below, each with its reason; a new one fails, and
 * so does a count that fell (lower the entry). Reading the app's identity (`manifest.app.slug`)
 * is not a kit test and is not matched.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')

const INLINE_KIT_TEST = new RegExp(
  [
    String.raw`\bapp\s*[!=]==?\s*(?:null|undefined)\b`,
    String.raw`\b(?:null|undefined)\s*[!=]==?\s*[\w$?.]*\.app\b`,
    String.raw`!\s*(?:[\w$?.]|\(\))*\.app\b(?![\w.?])`,
    String.raw`\.app\s*(?:\?(?![.?])|&&|\|\|)`,
  ].join('|')
)
const COMMENT = /^\s*(?:\*|\/\/|\/\*)/

/** `file → lines` that may read `app` inline, each with why it cannot import the switch. */
const ALLOWED: Record<string, number> = {
  // The switch itself.
  'packages/kit-tools/src/repository/kit-repository.mjs': 1,
  // Its one-line copy: the script takes no dependencies (it runs in any checkout, a copy too).
  '.claude/skills/rf-agent-docs/check.mjs': 1,
  // Standalone hooks: `nudge-hooks.test.ts` runs each copied alone into a throwaway repository.
  'scripts/changelog-nudge.mjs': 1,
  'scripts/release-site-nudge.mjs': 1,
  // Self-contained: a 0.x copy's upgrade extracts `scripts/lib/` and nothing else.
  'scripts/lib/replant.mjs': 1,
  // Not the manifest: `app` there is the app's release, `d.app` its version.
  'scripts/replant/carry-release.mjs': 2,
  'scripts/replant/auto-close.mjs': 1,
}

/** The lines of `text` that read `app` inline as a kit test. */
function inlineKitTests(text: string): number[] {
  return text
    .split('\n')
    .flatMap((line, i) => (!COMMENT.test(line) && INLINE_KIT_TEST.test(line) ? [i + 1] : []))
}

const sources = execFileSync(
  'git',
  ['ls-files', '-co', '--exclude-standard', '*.mjs', '*.js', '*.cjs', '*.ts', '*.mts', '*.tsx'],
  { cwd: REPO, encoding: 'utf8' }
)
  .trim()
  .split('\n')
  .filter(
    f =>
      f !== '' &&
      !/(^|\/)tests\//.test(f) &&
      !/\.d\.m?ts$/.test(f) &&
      existsSync(path.join(REPO, f))
  )

describe('the kit/app switch', () => {
  it('recognises an inline kit test however it is spelled, and not an identity read', () => {
    for (const line of [
      'if (manifest.app == null) return',
      'const copy = manifest != null && manifest.app != null',
      'if (kitManifest?.app !== null) {',
      'if (null === m.app) {',
      'if (!readKitManifest()?.app) {',
      'const label = manifest.app ? a : b',
      'return new Set(m.app && x)',
    ])
      expect(inlineKitTests(line), line).toEqual([1])
    for (const line of [
      'const slug = manifest.app.slug',
      'if (!state.copy.app?.slug) {',
      '// a comment about `app == null`',
      ' * `app === null` means the kit',
      'if (isKitRepository(manifest)) {',
      'if (!sameMajor(d.app, d.ten)) return null',
    ])
      expect(inlineKitTests(line), line).toEqual([])
  })

  it('is asked through `isKitRepository`: no new inline read of `app`', () => {
    const found: Record<string, number> = {}
    for (const f of sources) {
      const lines = inlineKitTests(readFileSync(path.join(REPO, f), 'utf8'))
      if (lines.length > 0) found[f] = lines.length
    }
    expect(found).toEqual(ALLOWED)
  })
})
