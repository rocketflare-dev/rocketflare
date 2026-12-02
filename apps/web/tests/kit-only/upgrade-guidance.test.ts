/**
 * `scripts/upgrade.mjs` and the guidance split (docs/CONCEPTS.md §13), end to end over a local kit
 * and a local copy. Real git, local repositories only.
 *
 * The kit goes 0.0.9 → 0.1.0 (before the split) → 0.2.0 (the split: each `CLAUDE.md`'s text moves
 * to `KIT.md`, the rules into `.claude/rules/kit/`, `guidance` in the manifest) → 0.3.0 (the kit
 * changes its guidance again, and the app stub too). The copy starts at 0.1.0 having written its
 * own text into every kind of guidance file, kept one line of 0.0.9's wording, and edited one kit
 * line. The promises:
 *   - kit-owned guidance is replaced WHOLE (no patch, no reject), translated into the app's names;
 *   - the copy's own text is never lost: it moves to the app's file beside the kit's (own text
 *     loaded, edited kit text in a comment), and text of an older kit release is the kit's;
 *   - app-owned guidance is never touched by a later upgrade, even when the kit's stub changes.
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
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const MANIFEST =
  readdirSync(REPO).find(f => /^\.[a-z0-9-]+\.json$/.test(f) && !f.includes('local')) ?? ''
const UI = 'apps/web/src/ui'
const RULE_OLD = '.claude/rules/ui.md'
const RULE_KIT = '.claude/rules/kit/ui.md'
const RULE_APP = '.claude/rules/app/ui.md'
const FRONTMATTER = '---\npaths:\n  - "apps/web/src/ui/**"\n---\n'

const note = (version: string, previous: string) => `---
version: ${version}
previous: ${previous}
date: 2026-01-01
breaking: false
migrations: []
areas: [docs]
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

const STUB = '@KIT.md\n\n<!-- The app’s. -->\n'
const ROOT_STUB = '@KIT.md\n\n## This app\n\n<!-- The app’s. -->\n'

/** The kit's guidance at each release: path → text (null = absent). */
const KIT: Record<string, Record<string, string | null>> = {
  '0.0.9': {
    'CLAUDE.md':
      '# Rocketflare\n\nThe kit root text.\n\n- Rule zero.\n- Rule one: scope every query to the tenant.\n',
    [`${UI}/CLAUDE.md`]: '# UI\n\nUse the kit chrome.\n',
    [RULE_OLD]: `${FRONTMATTER}\n# UI rule\n\nKit rule text.\n`,
    'docs/CONCEPTS.md': '# CONCEPTS\n\n## 1. Tenancy\n\nKit tenancy text.\n',
  },
  '0.1.0': {
    'CLAUDE.md':
      '# Rocketflare\n\nThe kit root text.\n\n- Rule one: scope every query to the tenant.\n- Rule two.\n',
    [`${UI}/CLAUDE.md`]: '# UI\n\nUse the kit chrome.\n\n| a | b |\n|---|---|\n| x | 1 |\n',
    [RULE_OLD]: `${FRONTMATTER}\n# UI rule\n\nKit rule text.\n`,
    'docs/CONCEPTS.md': '# CONCEPTS\n\n## 1. Tenancy\n\nKit tenancy text.\n',
  },
  '0.2.0': {
    'CLAUDE.md': ROOT_STUB,
    'KIT.md':
      '# Rocketflare\n\nThe kit root text.\n\n- Rule one: scope every query to the tenant.\n- Rule two.\n- Rule three.\n',
    [`${UI}/CLAUDE.md`]: STUB,
    [`${UI}/KIT.md`]: '# UI\n\nUse the kit chrome.\n\n| a | b |\n|---|---|\n| x | 1 |\n',
    [RULE_OLD]: null,
    [RULE_KIT]: `${FRONTMATTER}\n# UI rule\n\nKit rule text.\n`,
    'docs/CONCEPTS.md':
      '# CONCEPTS\n\n## 1. Tenancy\n\nKit tenancy text.\n\n## 2. Auth\n\nKit auth text.\n',
  },
  '0.3.0': {
    'CLAUDE.md': ROOT_STUB,
    'KIT.md':
      '# Rocketflare\n\nThe kit root text, revised.\n\n- Rule one: scope every query to the tenant.\n- Rule two.\n',
    [`${UI}/CLAUDE.md`]: '@KIT.md\n\n<!-- The app’s, reworded by the kit. -->\n',
    [`${UI}/KIT.md`]: '# UI\n\nUse the kit chrome and its tokens.\n',
    [RULE_KIT]: `${FRONTMATTER}\n# UI rule\n\nKit rule text, revised.\n`,
    'docs/CONCEPTS.md': '# CONCEPTS\n\n## 1. Tenancy\n\nKit tenancy text.\n',
  },
}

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
const readAt = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8')

let tmp = ''
let kit = ''
let app = ''
let kitManifest: Record<string, any> = {}
const commits: Record<string, string> = {}
let split: ReturnType<typeof spawnSync>
let later: ReturnType<typeof spawnSync>

const run = (args: string[], fetch = false) =>
  spawnSync(process.execPath, ['scripts/upgrade.mjs', ...(fetch ? [] : ['--no-fetch']), ...args], {
    cwd: app,
    encoding: 'utf8',
  })

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'upgrade-guidance-'))
  kitManifest = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8'))
  const { guidance, $guidance, ...preSplit } = kitManifest
  kit = path.join(tmp, 'kit')
  mkdirSync(kit)
  git(kit, ['init', '-q', '-b', 'main'])
  let previous = 'null'
  for (const [version, files] of Object.entries(KIT)) {
    const manifest = version >= '0.2.0' ? { ...preSplit, $guidance, guidance } : preSplit
    writeAt(kit, MANIFEST, `${JSON.stringify({ ...manifest, app: null }, null, 2)}\n`)
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) rmSync(path.join(kit, rel), { force: true })
      else writeAt(kit, rel, text)
    }
    writeAt(kit, `docs/upgrades/${version}.md`, note(version, previous))
    git(kit, ['add', '-A'])
    git(kit, ['commit', '-q', '-m', version])
    git(kit, ['tag', version])
    commits[version] = git(kit, ['rev-parse', 'HEAD'])
    previous = version
  }

  // The copy: kit 0.1.0, renamed `acme`, with its own text in every kind of guidance file.
  app = path.join(tmp, 'app')
  mkdirSync(app)
  for (const f of ['scripts/upgrade.mjs', 'scripts/lib']) {
    cpSync(path.join(REPO, f), path.join(app, f), { recursive: true })
  }
  const { guidance: _g, $guidance: _d, ...copyManifest } = kitManifest
  writeAt(
    app,
    MANIFEST,
    `${JSON.stringify(
      {
        ...copyManifest,
        kit: { ...kitManifest.kit, repo: kit, version: '0.1.0', commit: commits['0.1.0'] },
        app: { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
        surfaces: [],
        history: [],
      },
      null,
      2
    )}\n`
  )
  writeAt(
    app,
    'CLAUDE.md',
    '# Acme\n\nThe kit root text.\n\n- Rule zero.\n- Rule one: scope every query to the tenant and region.\n- Rule two.\n\n## Our app\n\nAcme sells widgets.\n'
  )
  writeAt(
    app,
    `${UI}/CLAUDE.md`,
    '# UI\n\nUse the kit chrome.\n\nOur own UI rule: tables use the widget grid.\n\n| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |\n'
  )
  writeAt(
    app,
    RULE_OLD,
    `${FRONTMATTER}\n# UI rule\n\nKit rule text.\n\nAcme rule: never use modals.\n`
  )
  writeAt(
    app,
    'docs/CONCEPTS.md',
    "# CONCEPTS\n\n## 1. Tenancy\n\nKit tenancy text.\n\n## 21. Widgets\n\nAcme's widget pipeline.\n"
  )
  writeAt(app, 'docs/upgrades/0.1.0.md', note('0.1.0', 'null'))
  writeAt(app, '.gitignore', '.upgrade/\n')
  git(app, ['init', '-q', '-b', 'main'])
  git(app, ['add', '-A'])
  git(app, ['commit', '-q', '-m', 'Start'])

  const plan = run(['--to', '0.2.0'], true)
  if (plan.status !== 0) throw new Error(`plan run exit ${plan.status}: ${plan.stderr}`)
  split = run(['--to', '0.2.0', '--apply'])
}, 60_000)

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

describe('the release that splits guidance', () => {
  it('applies with no reject and no conflict, and says what it moved', () => {
    expect(split.status, String(split.stderr)).toBe(0)
    expect(String(split.stdout)).not.toMatch(/reject|conflict/)
    expect(String(split.stdout)).toContain('moved       ')
    const status = git(app, ['status', '--porcelain']).split('\n').filter(Boolean)
    for (const line of status) expect(line, line).toMatch(/^[AMDR] {2}/)
  })

  it('writes the kit’s text whole into KIT.md, translated', () => {
    expect(readAt(app, 'KIT.md')).toBe(
      '# Acme\n\nThe kit root text.\n\n- Rule one: scope every query to the tenant.\n- Rule two.\n- Rule three.\n'
    )
    expect(readAt(app, `${UI}/KIT.md`)).toBe(KIT['0.2.0'][`${UI}/KIT.md`])
    expect(readAt(app, RULE_KIT)).toBe(KIT['0.2.0'][RULE_KIT])
    expect(readAt(app, 'docs/CONCEPTS.md')).toBe(KIT['0.2.0']['docs/CONCEPTS.md'])
  })

  it('keeps the copy’s own root text in CLAUDE.md, below the import', () => {
    const root = readAt(app, 'CLAUDE.md')
    expect(root.startsWith(ROOT_STUB.trimEnd())).toBe(true)
    expect(root).toContain('## Our app\n\nAcme sells widgets.')
    // The edited kit line is kept for a person, in a comment (not loaded).
    expect(root).toMatch(
      /<!-- kit:upgrade 0\.2\.0: text in `CLAUDE\.md`[\s\S]*and region\.[\s\S]*-->/
    )
    // Kit text — 0.1.0's and the older release's line alike — is not repeated.
    expect(root).not.toContain('The kit root text.')
    expect(root).not.toContain('Rule zero')
    expect(root).not.toMatch(/^- Rule two\.$/m)
  })

  it('keeps a directory’s own text, a table row included', () => {
    const ui = readAt(app, `${UI}/CLAUDE.md`)
    expect(ui.startsWith('@KIT.md\n')).toBe(true)
    expect(ui).toContain('Our own UI rule: tables use the widget grid.')
    expect(ui).toContain('| y | 2 |')
    expect(ui).not.toContain('Use the kit chrome.')
    expect(ui).not.toContain('| x | 1 |')
  })

  it('moves a rule’s own text to its namesake under .claude/rules/app/, with the same paths', () => {
    expect(existsSync(path.join(app, RULE_OLD))).toBe(false)
    const rule = readAt(app, RULE_APP)
    expect(rule.startsWith(FRONTMATTER)).toBe(true)
    expect(rule).toContain('Acme rule: never use modals.')
    expect(rule).not.toContain('Kit rule text.')
  })

  it('moves a kit document’s own sections to docs/app/', () => {
    const own = readAt(app, 'docs/app/CONCEPTS.md')
    expect(own).toContain("## 21. Widgets\n\nAcme's widget pipeline.")
    expect(own).not.toContain('Kit tenancy text.')
  })

  it('--continue records the target’s guidance lists in the copy’s manifest', () => {
    const c = run(['--to', '0.2.0', '--continue'])
    expect(c.status, String(c.stderr)).toBe(0)
    const m = JSON.parse(readAt(app, MANIFEST))
    expect(m.kit.version).toBe('0.2.0')
    expect(m.guidance).toEqual(kitManifest.guidance)
  })
})

describe('a later release', () => {
  beforeAll(() => {
    git(app, ['commit', '-q', '-m', 'Kit 0.2.0'])
    // After the split: the app adds to its own file, and (against the guard's advice) to a KIT.md.
    writeAt(app, `${UI}/CLAUDE.md`, `${readAt(app, `${UI}/CLAUDE.md`)}\nWidgets come first.\n`)
    writeAt(app, `${UI}/KIT.md`, `${readAt(app, `${UI}/KIT.md`)}\nA line the app put in KIT.md.\n`)
    git(app, ['add', '-A'])
    git(app, ['commit', '-q', '-m', 'Own guidance'])
    const plan = run(['--to', '0.3.0'], true)
    if (plan.status !== 0) throw new Error(`plan run exit ${plan.status}: ${plan.stderr}`)
    later = run(['--to', '0.3.0', '--apply'])
  }, 60_000)

  it('replaces every kit-owned file whole', () => {
    expect(later.status, String(later.stderr)).toBe(0)
    expect(readAt(app, 'KIT.md')).toBe(
      '# Acme\n\nThe kit root text, revised.\n\n- Rule one: scope every query to the tenant.\n- Rule two.\n'
    )
    expect(readAt(app, `${UI}/KIT.md`)).toBe(KIT['0.3.0'][`${UI}/KIT.md`])
    expect(readAt(app, RULE_KIT)).toBe(KIT['0.3.0'][RULE_KIT])
    expect(readAt(app, 'docs/CONCEPTS.md')).toBe(KIT['0.3.0']['docs/CONCEPTS.md'])
  })

  it('never touches an app-owned file, though the kit changed its stub', () => {
    expect(git(app, ['diff', '--cached', '--name-only'])).not.toContain('docs/app/CONCEPTS.md')
    const root = readAt(app, 'CLAUDE.md')
    expect(root).toContain('Acme sells widgets.')
    expect(readAt(app, RULE_APP)).toContain('Acme rule: never use modals.')
    const ui = readAt(app, `${UI}/CLAUDE.md`)
    expect(ui).not.toContain('reworded by the kit')
    expect(ui).toContain('Widgets come first.')
  })

  it('moves text the app put in a KIT.md to the CLAUDE.md beside it', () => {
    const ui = readAt(app, `${UI}/CLAUDE.md`)
    expect(ui).toContain('A line the app put in KIT.md.')
    expect(ui.match(/Our own UI rule/g)).toHaveLength(1)
  })
})
