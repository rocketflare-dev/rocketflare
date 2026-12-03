/**
 * `scripts/upgrade.mjs` against what a real 0.36.1 → 0.51.0 upgrade needed by hand (#273):
 *
 *   - a translated kit file is compared and merged as the copy's Biome would leave it, so a
 *     shorter name that let Biome join a wrapped import is no longer a reject;
 *   - `merged/` never brings in the kit's maintainer hooks, and never offers a merge of a
 *     migration journal;
 *   - a move into a kit-only path is not something to "carry across", and a deletion is listed by
 *     name;
 *   - the stamp adds the manifest keys a copy older than them lacks (`guard`, `localEdits`);
 *   - `--continue` finishes a copy whose `kit.commit` is null;
 *   - the pure halves: the stops on the way up, the app's own look kept whole through a merge,
 *     and a vendored file matched to its release through the formatter.
 *
 * Real git, local repositories only; the copy uses this checkout's own Biome.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { formatText } from '../../../../scripts/lib/biome-run.mjs'
import { KIT } from '../../../../scripts/lib/rename-lib.mjs'
import {
  exampleRecipes,
  keepOwnLookTokens,
  lookOf,
  manifestDefaults,
  matchingRelease,
  ownLookForAddedFile,
  stopBefore,
  withOwnLook,
} from '../../../../scripts/lib/upgrade-lib.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const MANIFEST =
  readdirSync(REPO).find(f => /^\.[a-z0-9-]+\.json$/.test(f) && !f.includes('local')) ?? ''
const FILE = 'apps/web/src/api/wrapped.ts'
const SETTINGS = '.claude/settings.json'
const JOURNAL = 'apps/web/migrations/meta/_journal.json'
const MOVED_FROM = 'apps/web/tests/api/moved.test.ts'
const MOVED_TO = 'apps/web/tests/kit-only/moved.test.ts'
const TOKENS = 'apps/web/src/shared/theme-tokens.css'
const THEME = 'apps/web/src/ui/theme.css'

const note = (version: string, previous: string) => `---
version: ${version}
previous: ${previous}
date: 2026-01-01
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Release ${version}.

## How to apply

1. Nothing.

## Conflicts to expect

None.

## Verify

1. Nothing.
`

function git(cwd: string, args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function writeAt(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

// Over 100 columns with the kit's package scope, under it with the app's: the kit's file wraps the
// import, and the copy's Biome joined it at the rename. The changed line sits right under it, so
// the patch's context and a merge of the unformatted texts both run into the join.
const pkg = `@${KIT.slug}/shared/somemodule`
const kitSource = (v: string) =>
  `import {\n  alphaThing,\n  betaThingy,\n  deltaThing,\n  epsilon,\n  gammaThing,\n} from '${pkg}'\n` +
  `export const v = ${v}\n` +
  'export const all = [alphaThing, betaThingy, deltaThing, epsilon, gammaThing]\n'

const settings = (extra: object[]) =>
  `${JSON.stringify(
    {
      hooks: {
        SessionStart: [
          { hooks: [{ type: 'command', command: 'node scripts/kit-update-check.mjs' }] },
        ],
        ...(extra.length > 0 ? { PreToolUse: extra } : {}),
      },
    },
    null,
    2
  )}\n`

let tmp = ''
let kitManifest: Record<string, any> = {}

/** A kit at 0.1.0 and 0.2.0: `before` in both, `after` (a path → text, or null to delete) in 0.2.0. */
function makeKit(
  name: string,
  before: Record<string, string>,
  after: Record<string, string | null>
) {
  const kit = path.join(tmp, name)
  mkdirSync(kit)
  git(kit, ['init', '-q', '-b', 'main'])
  writeAt(kit, MANIFEST, `${JSON.stringify({ ...kitManifest, app: null }, null, 2)}\n`)
  writeAt(kit, 'docs/upgrades/0.1.0.md', note('0.1.0', 'null'))
  for (const [rel, text] of Object.entries(before)) writeAt(kit, rel, text)
  git(kit, ['add', '-A'])
  git(kit, ['commit', '-q', '-m', '0.1.0'])
  git(kit, ['tag', '0.1.0'])
  const from = git(kit, ['rev-parse', 'HEAD'])
  writeAt(kit, 'docs/upgrades/0.2.0.md', note('0.2.0', '0.1.0'))
  for (const [rel, text] of Object.entries(after)) {
    if (text === null) git(kit, ['rm', '-q', rel])
    else writeAt(kit, rel, text)
  }
  git(kit, ['add', '-A'])
  git(kit, ['commit', '-q', '-m', '0.2.0'])
  git(kit, ['tag', '0.2.0'])
  return { kit, from }
}

/** A copy named `acme` at 0.1.0 with `files`; `biome` links this checkout's, as a copy has its own. */
function makeApp(
  name: string,
  kit: { kit: string; from: string },
  files: Record<string, string>,
  { commit = kit.from as string | null, biome = false, drop = [] as string[] } = {}
) {
  const app = path.join(tmp, name)
  mkdirSync(app)
  for (const f of ['scripts/upgrade.mjs', 'scripts/lib']) {
    cpSync(path.join(REPO, f), path.join(app, f), { recursive: true })
  }
  if (biome) {
    symlinkSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'))
    cpSync(path.join(REPO, 'biome.json'), path.join(app, 'biome.json'))
  }
  const manifest: Record<string, any> = {
    ...kitManifest,
    kit: { ...kitManifest.kit, repo: kit.kit, version: '0.1.0', commit },
    app: { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
    surfaces: (kitManifest.surfaces as Record<string, any>[]).filter(s => s.kind !== 'plugin'),
    history: [],
  }
  for (const k of drop) delete manifest[k]
  writeAt(app, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
  writeAt(app, 'docs/upgrades/0.1.0.md', note('0.1.0', 'null'))
  writeAt(app, '.gitignore', '.upgrade/\nnode_modules\n')
  for (const [rel, text] of Object.entries(files)) writeAt(app, rel, text)
  git(app, ['init', '-q', '-b', 'main'])
  git(app, ['add', '-A'])
  git(app, ['commit', '-q', '-m', 'Start'])
  return app
}

const run = (app: string, args: string[]) =>
  spawnSync(process.execPath, ['scripts/upgrade.mjs', '--to', '0.2.0', ...args], {
    cwd: app,
    encoding: 'utf8',
  })

const read = (app: string, rel: string) => readFileSync(path.join(app, rel), 'utf8')
const translated = (text: string) => text.replaceAll(`@${KIT.slug}/`, '@acme/')

beforeAll(() => {
  if (!MANIFEST) throw new Error('no provenance manifest at the repo root')
  tmp = mkdtempSync(path.join(tmpdir(), 'upgrade-field-report-'))
  kitManifest = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8'))
})

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

describe('an upgrade of a copy the rename formatted', () => {
  let app = ''
  let r: ReturnType<typeof run>
  let continued: ReturnType<typeof run>

  beforeAll(() => {
    const nudge = {
      matcher: 'Bash',
      hooks: [
        { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/changelog-nudge.mjs"' },
      ],
    }
    const own = { matcher: 'Edit', hooks: [{ type: 'command', command: 'node scripts/own.mjs' }] }
    const kit = makeKit(
      'kit-formatted',
      {
        [FILE]: kitSource('1'),
        [SETTINGS]: settings([]),
        [JOURNAL]: '{ "entries": [{ "tag": "0000_kit" }] }\n',
        [MOVED_FROM]: "it('moves', () => {})\n",
      },
      {
        [FILE]: kitSource('2'),
        [SETTINGS]: settings([nudge, own]),
        [JOURNAL]: '{ "entries": [{ "tag": "0000_kit" }, { "tag": "0001_kit" }] }\n',
        [MOVED_FROM]: null,
        [MOVED_TO]: "it('moves', () => {})\n",
      }
    )
    // The copy as the rename left it: translated, then formatted by its own Biome.
    const copyFile = formatText(REPO, FILE, translated(kitSource('1')))
    app = makeApp(
      'app-formatted',
      kit,
      {
        [FILE]: copyFile,
        [SETTINGS]: settings([]),
        [JOURNAL]: '{ "entries": [{ "tag": "0000_acme" }] }\n',
        [MOVED_FROM]: "it('moves', () => {})\n",
      },
      { biome: true, drop: ['$guard', 'guard', '$localEdits', 'localEdits'] }
    )
    r = run(app, ['--apply'])
    continued = run(app, ['--continue'])
  })

  it('starts from a copy whose file is NOT the translated kit file byte for byte', () => {
    expect(read(app, FILE)).not.toBe(translated(kitSource('1')))
  })

  it('lands the change with no reject, and stamps on --continue', () => {
    expect(r.stderr).not.toContain('.rej')
    expect(r.status).toBe(0)
    expect(continued.status, continued.stderr).toBe(0)
    expect(existsSync(path.join(app, `${FILE}.rej`))).toBe(false)
    expect(read(app, FILE)).toContain('export const v = 2')
    expect(read(app, FILE)).toContain("} from '@acme/shared/somemodule'")
    expect(JSON.parse(read(app, MANIFEST)).kit.version).toBe('0.2.0')
  })

  it("adds the manifest keys a copy older than them lacks, with the kit's defaults", () => {
    const stamped = JSON.parse(read(app, MANIFEST))
    expect(stamped.guard).toEqual(kitManifest.guard)
    expect(stamped.localEdits).toEqual([])
    expect(typeof stamped.$guard).toBe('string')
  })

  it("merges .claude/settings.json without the kit's maintainer hooks", () => {
    const merged = read(app, `.upgrade/work/0.2.0/merged/${SETTINGS}`)
    expect(merged).toContain('scripts/own.mjs')
    expect(merged).not.toContain('changelog-nudge')
  })

  it('never offers a merge of a migration journal', () => {
    expect(existsSync(path.join(app, `.upgrade/work/0.2.0/merged/${JOURNAL}`))).toBe(false)
    expect(existsSync(path.join(app, `.upgrade/work/0.2.0/reference/${JOURNAL}`))).toBe(true)
  })

  it('names each deleted file, and does not ask to carry a move into a kit-only path', () => {
    expect(r.stdout).toMatch(/The kit deleted 1 file\(s\) still in this tree;[^\n]*:\n {2}apps/)
    expect(r.stdout).toContain(`  ${MOVED_FROM}`)
    expect(r.stdout).not.toContain('Moved in the kit')
    const plan = JSON.parse(read(app, '.upgrade/work/0.2.0/plan.json'))
    expect(plan.renames).toEqual([])
  })
})

describe('--continue on a copy whose kit.commit is null', () => {
  it('resolves kit.version as the plan did, and stamps once the reject is resolved', () => {
    const kit = makeKit(
      'kit-null-commit',
      { 'apps/web/src/api/greeting.ts': "export const greeting = 'hello'\n" },
      { 'apps/web/src/api/greeting.ts': "export const greeting = 'hello, world'\n" }
    )
    const app = makeApp(
      'app-null-commit',
      kit,
      { 'apps/web/src/api/greeting.ts': "export const greeting = 'hi there'\n" },
      { commit: null }
    )
    expect(run(app, ['--apply']).status).toBe(4)
    writeAt(app, 'apps/web/src/api/greeting.ts', "export const greeting = 'hi there, world'\n")
    rmSync(path.join(app, 'apps/web/src/api/greeting.ts.rej'))
    const r = run(app, ['--continue'])
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    const stamped = JSON.parse(read(app, MANIFEST))
    expect(stamped.kit.version).toBe('0.2.0')
    expect(stamped.kit.commit).toMatch(/^[0-9a-f]{40}$/)
  })
})

/**
 * A copy that never took a release's kit-only line (its hunk rejected and the person dropped it)
 * and rewrote the lines around it: the next release removes the line, and that removal can neither
 * apply nor merge, because the copy changed its neighbours. It is already applied — no reject.
 */
describe('a kit removal of text the copy never took', () => {
  it('drops the hunk instead of rejecting it, and applies the rest of the file', () => {
    const doc = (lines: string[]) => `${lines.join('\n')}\n`
    // Ten untouched lines between the two changes, so the kit's diff has two hunks.
    const middle = Array.from({ length: 10 }, (_, i) => `line ${i}`)
    const kit = makeKit(
      'kit-removal',
      {
        'docs/GUIDE.md': doc([
          '# Guide',
          'pnpm lint',
          'pnpm kit:only-tool  # kit only',
          '```',
          ...middle,
          'tail',
        ]),
      },
      { 'docs/GUIDE.md': doc(['# Guide', 'pnpm lint', '```', ...middle, 'tail, changed']) }
    )
    const app = makeApp('app-removal', kit, {
      'docs/GUIDE.md': doc([
        '# Guide',
        'pnpm lint  # our own wording',
        'pnpm dev',
        '```',
        ...middle,
        'tail',
      ]),
    })
    const r = run(app, ['--apply'])
    expect(r.status, r.stderr + r.stdout).toBe(0)
    expect(existsSync(path.join(app, 'docs/GUIDE.md.rej'))).toBe(false)
    expect(read(app, 'docs/GUIDE.md')).toContain('tail, changed')
    expect(read(app, 'docs/GUIDE.md')).toContain('our own wording')
    expect(r.stdout).toContain('already     docs/GUIDE.md')
  })
})

describe('stopBefore', () => {
  it('stops a copy below 0.44.0 at 0.44.1, and nothing else', () => {
    expect(stopBefore('0.36.1', '0.51.0')?.at).toBe('0.44.1')
    expect(stopBefore('0.36.1', null)?.at).toBe('0.44.1')
    expect(stopBefore('0.36.1', '0.44.1')).toBeNull()
    expect(stopBefore('0.36.1', '0.40.0')).toBeNull()
    expect(stopBefore('0.44.0', '0.51.0')).toBeNull()
    expect(stopBefore(null, '0.51.0')).toBeNull()
  })
})

describe('exampleRecipes', () => {
  const recipe = (file: string) => ({ edits: [{ file, lines: ['x'] }] })
  it('takes the target’s removal recipe for each example surface both carry, when it differs', () => {
    const local = {
      surfaces: [
        { id: 'a', kind: 'example' },
        { id: 'b', kind: 'example', remove: recipe('b.ts') },
        { id: 'c', kind: 'example', remove: recipe('old.ts') },
        { id: 'p', kind: 'plugin' },
        { id: 'gone-upstream', kind: 'example' },
      ],
    }
    const target = {
      surfaces: [
        { id: 'a', kind: 'example', remove: recipe('a.ts') },
        { id: 'b', kind: 'example', remove: recipe('b.ts') },
        { id: 'c', kind: 'example', remove: recipe('new.ts') },
        { id: 'p', kind: 'plugin', remove: recipe('p.ts') },
        { id: 'new-upstream', kind: 'example', remove: recipe('n.ts') },
      ],
    }
    expect(exampleRecipes(local, target)).toEqual({ a: recipe('a.ts'), c: recipe('new.ts') })
    expect(exampleRecipes(local, { surfaces: [] })).toEqual({})
  })
})

describe('manifestDefaults', () => {
  it("takes only the keys the copy lacks, and never the kit's localEdits", () => {
    const target = { guard: { enabled: true }, localEdits: [{ path: 'x' }], $guard: 'why' }
    expect(manifestDefaults({ guard: { enabled: false } }, target)).toEqual({
      localEdits: [],
      $guard: 'why',
    })
    expect(manifestDefaults({ guard: {}, localEdits: [], $guard: '' }, target)).toEqual({})
  })
})

describe('matchingRelease', () => {
  it('matches a release through the normaliser when no text is identical', () => {
    const candidates = [
      { ref: '0.3.0', text: 'C' },
      { ref: '0.2.0', text: 'b ' },
    ]
    expect(matchingRelease('b', candidates)).toBeNull()
    expect(matchingRelease('b', candidates, { normalise: t => t.trim() })).toBe('0.2.0')
  })
})

describe("an app's own look through a merge", () => {
  const kitTokens = readFileSync(path.join(REPO, TOKENS), 'utf8')
  const kitTheme = readFileSync(path.join(REPO, THEME), 'utf8')
  // The app's look: the kit's with every `--rail-active` moved to its own value.
  const ownTheme = kitTheme.replace(/(--rail-active:\s*)[^;]+;/g, '$1oklch(50% 0.2 250);')
  // The release: a restyled primary, a component rule outside the look, and one new token.
  const nextTheme = kitTheme
    .replace(/(--rail-active:\s*)[^;]+;/g, '$1oklch(55% 0.1 35);')
    .replace(/(\[data-theme="[\w-]+-light"\]\s*\{)/, '$1\n  --color-brand-new: oklch(60% 0.1 35);')
    .concat('\n.release-rule {\n  display: block;\n}\n')

  it('replaces the kit look with the app look on a kit side, and leaves the rest', () => {
    const t = withOwnLook(THEME, nextTheme, ownTheme)
    expect(t).toContain('oklch(50% 0.2 250)')
    expect(t).not.toContain('oklch(55% 0.1 35)')
    expect(t).toContain('.release-rule')
    expect(withOwnLook(TOKENS, 'anything', kitTokens)).toBe(kitTokens)
  })

  it("moves the app's token blocks out of its index.css into the theme.css a release adds", () => {
    // Before the split, index.css held the token blocks theme.css holds now.
    const legacyIndex = `@import "tailwindcss";\n${ownTheme}\n.app-rule {\n  color: red;\n}\n`
    const moved = ownLookForAddedFile(THEME, kitTheme, { 'apps/web/src/ui/index.css': legacyIndex })
    expect(moved).toContain('oklch(50% 0.2 250)')
    expect(moved).not.toContain('.app-rule')
    expect(lookOf(THEME, moved)).toBe(lookOf(THEME, ownTheme))
    // Nothing to move: a copy whose index.css holds no token blocks, or another file.
    expect(
      ownLookForAddedFile(THEME, kitTheme, { 'apps/web/src/ui/index.css': '.x { margin: 0; }' })
    ).toBeNull()
    expect(
      ownLookForAddedFile(TOKENS, kitTokens, { 'apps/web/src/ui/index.css': legacyIndex })
    ).toBeNull()
  })

  it('keeps the theme-color and font imports the app chose', () => {
    const html = '<meta name="theme-color" content="#123456" />'
    expect(
      withOwnLook('apps/web/src/ui/index.html', '<meta name="theme-color" content="#abc" />', html)
    ).toBe(html)
    const main = "import '@fontsource/inter'\nimport './x'\n"
    expect(
      withOwnLook(
        'apps/web/src/ui/main.tsx',
        "import '@fontsource-variable/ibm-plex-sans'\nimport '@fontsource/jetbrains'\nimport './x'\n",
        main
      )
    ).toBe(main)
  })

  it("adds only the release's new token, from the app's palette", () => {
    const r = keepOwnLookTokens(
      { tokensCss: kitTokens, themeCss: ownTheme },
      { tokensCss: kitTokens, themeCss: nextTheme }
    )
    expect(r.failing).toEqual([])
    expect(r.added.map(a => a.prop)).toContain('--color-brand-new')
    expect(r.themeCss).toContain('--color-brand-new')
    expect(r.themeCss).toContain('oklch(50% 0.2 250)')
    expect(r.themeCss).not.toContain('oklch(55% 0.1 35)')
  })
})
