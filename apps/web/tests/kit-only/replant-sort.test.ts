// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's sorting of guidance and tests (`node scripts/replant.mjs guidance|tests`) on git fixtures built in a temporary
 * directory: the replant kit (`fixtures/replant-kit.ts`) given a 0.51 release with guidance, test
 * helpers and kit tests, and a 1.0 release where they moved into packages; a copy of 0.51 edited
 * with one case of each kind; its inventory; the plant. Then `guidance --apply` and
 * `tests --apply`: the files written are asserted exactly, the items exactly, a second run writes
 * and commits nothing, and the copy's checkout is byte-for-byte untouched.
 *
 * Nothing here reads the live tree's guidance, tests or plugins: a host with other plugins
 * installed runs it the same. The path map reads the workbench's layout (`kitLayoutHome`), which
 * names the kit's packages only.
 *
 * Kit-only: the replant is kit tooling.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { itemId } from '../../../../scripts/replant/classify.mjs'
import { pluginGuidanceNote } from '../../../../scripts/replant/guidance.mjs'
import {
  compareDomains,
  pathLookup,
  rebaseLinks,
  renderAppFile,
  rewritePaths,
  ruleGlob,
  rulePaths,
  separateNormalised,
  sizeProposal,
  sizeReport,
  withTableSeparators,
} from '../../../../scripts/replant/guidance-lib.mjs'
import {
  type TestHomeRow,
  takeInventory,
  writeReport,
} from '../../../../scripts/replant/inventory.mjs'
import { GUIDE_MOVES, pathMap } from '../../../../scripts/replant/sort-context.mjs'
import {
  extractAddedBlocks,
  extractedPathOf,
  mechanicalOnly,
} from '../../../../scripts/replant/tests-sort-lib.mjs'
import { git, replant, replantWorld, snapshot } from './fixtures/replant-kit'

const TINY_RENAME = `export function deriveNames(slug, display) {
  return { slug, display: display || slug, domain: slug + '.example.com' }
}
export function applyReplacements(text, names) {
  const out = text.replaceAll('Rocketflare', names.display).replaceAll('rocketflare', names.slug)
  return { text: out, total: out === text ? 0 : 1 }
}
export function isExcluded(rel) {
  return rel === 'CHANGELOG.md' || rel === 'LICENSE'
}
export function isBinary(buffer) {
  return buffer.includes(0)
}
`

const UI_KIT = `# UI

Pages live in \`apps/web/src/ui/pages/\`. Use the kit's page components.

Rocketflare screens use DaisyUI tokens, never raw colours.

Keep each page under 300 lines.
`
const OWN_PARAGRAPH =
  'Acme Desk invoices render through `apps/web/src/billing/`; read money with `apps/web/src/db/client.ts`, never `apps/web/src/api/legacy.ts`.'
const UI_COPY = `# UI

Pages live in \`apps/web/src/ui/pages/\`. Use the kit's page components.

${OWN_PARAGRAPH}

Acme Desk screens use DaisyUI tokens, never raw colours or gradients.

Keep each page under 300 lines.
`
const RULE_KIT = `---
paths:
  - apps/web/src/api/**
---

# API rules

Routes are thin.
`
const SKILL_KIT = `---
name: rf-demo
description: A kit skill.
---

# Demo

Run the demo.
`

const TEST = (title: string, body: string) =>
  `import { describe, expect, it } from 'vitest'\n\ndescribe('${title}', () => {\n${body}})\n`
const MEMBERS_KIT = TEST('members', "  it('counts', () => {\n    expect(1 + 1).toBe(2)\n  })\n")
const ACTIVITY_KIT = TEST(
  'activity',
  "  it('lists', () => {\n    expect([1].length).toBe(1)\n  })\n"
)
const MAILBOX_KIT = `import { describe, expect, it } from 'vitest'\nimport { mailbox } from '@/api/services/mailbox'\n\ndescribe('mailbox', () => {\n  it('opens', () => {\n    expect(mailbox).toBe('inbox')\n  })\n})\n`
const MAILER_KIT = `import { describe, expect, it } from 'vitest'\nimport { mailbox } from '@/api/services/mailbox'\n\ndescribe('mailer', () => {\n  it('sends', () => {\n    expect(mailbox.length).toBeGreaterThan(0)\n  })\n})\n`
/** The kit's mailer test, formatted otherwise and its imports moved: nothing of the app's in it. */
const MAILER_COPY = `import { mailbox } from "../../src/api/services/mailbox";\nimport {\n  it,\n  describe,\n  expect,\n} from "vitest";\ndescribe("mailer", () => {\n  it("sends", () => { expect(mailbox.length).toBeGreaterThan(0) });\n});\n`
const HEALTH_KIT = TEST('health', "  it('is ok', () => {\n    expect(true).toBe(true)\n  })\n")
const PERMISSIONS_KIT = TEST(
  'permissions',
  "  it('members read', () => {\n    expect('member').toBe('member')\n  })\n"
)
const SIDENAV_KIT = TEST('sidenav', "  it('lists', () => {\n    expect(2).toBe(2)\n  })\n")
/** The copy's own block in a nav pin (rule 4): the app's, and it names a helper 1.x moved. */
const ACME_NAV_BLOCK =
  "describe('the Acme nav', () => {\n  it('has invoices', () => {\n    expect(testDb).toBeTruthy()\n  })\n})\n"
const SIDENAV_COPY = SIDENAV_KIT.replace(
  "from 'vitest'\n",
  "from 'vitest'\nimport { testDb } from '../helpers/db'\n"
).concat(`\n${ACME_NAV_BLOCK}`)
const UNCHANGED_KIT = TEST('unchanged', "  it('runs', () => {\n    expect(0).toBe(0)\n  })\n")

/** Two sections of own text in the root CLAUDE.md, about 21,000 characters each. */
const BIG_PAGES = `## Billing pages\n\n${'The billing pages extend `apps/web/src/ui/pages/Home.tsx` with the invoice list and its filters. '.repeat(220).trim()}`
const BIG_INVOICES = `## Invoices\n\n${'Invoice numbers are issued by `apps/web/src/billing/invoice.ts` and never reused or reordered. '.repeat(220).trim()}`

const OLD = {
  'scripts/lib/rename-lib.mjs': TINY_RENAME,
  'CLAUDE.md': '# Rocketflare\n\nThe agent guide.\n',
  'apps/web/src/ui/CLAUDE.md': UI_KIT,
  'apps/web/src/ui/pages/Home.tsx': 'export const Home = () => null\n',
  'apps/web/src/db/CLAUDE.md': '# Database\n\nEvery query filters by tenant.\n',
  'apps/web/src/db/client.ts': "export const client = 'the database client'\n",
  'apps/web/src/api/routes/health.ts': "export const health = 'the health route'\n",
  'apps/web/src/api/services/mailbox.ts': "export const mailbox = 'inbox'\n",
  'apps/web/src/api/legacy.ts': "export const legacy = 'retired in 1.x'\n",
  '.claude/rules/api.md': RULE_KIT,
  '.claude/skills/rf-demo/SKILL.md': SKILL_KIT,
  'apps/web/tests/helpers/db.ts': "export const testDb = 'the test database helper'\n",
  'apps/web/tests/helpers/sweeps.ts': "export const sweep = 'the sweeps helper'\n",
  'apps/web/tests/helpers/agent-runs.ts': "export const startRun = 'the agent runs helper'\n",
  'apps/web/tests/api/unchanged.test.ts': UNCHANGED_KIT,
  'apps/web/tests/api/health.test.ts': HEALTH_KIT,
  'apps/web/tests/api/members.test.ts': MEMBERS_KIT,
  'apps/web/tests/api/activity.test.ts': ACTIVITY_KIT,
  'apps/web/tests/api/mailbox.test.ts': MAILBOX_KIT,
  'apps/web/tests/api/mailer.test.ts': MAILER_KIT,
  'apps/web/tests/config/permissions.test.ts': PERMISSIONS_KIT,
  'apps/web/tests/ui/sidenav.test.tsx': SIDENAV_KIT,
}

const MOVED: Record<string, string> = {
  'apps/web/src/db/client.ts': 'packages/kit-core/src/db/client.ts',
  'apps/web/src/api/routes/health.ts': 'packages/kit-core/src/http/routes/health.ts',
  'apps/web/src/api/services/mailbox.ts': 'packages/kit-core/src/email/mailbox.ts',
  'apps/web/tests/helpers/db.ts': 'packages/kit-testkit/src/fixtures/db.ts',
  'apps/web/tests/helpers/sweeps.ts': 'packages/kit-testkit/src/internal/sweeps.ts',
  'apps/web/tests/helpers/agent-runs.ts': 'packages/kit-testkit/src/internal/agent-runs.ts',
  'apps/web/tests/api/unchanged.test.ts': 'packages/kit-core/tests/api/unchanged.test.ts',
  'apps/web/tests/api/members.test.ts': 'packages/kit-core/tests/api/members.test.ts',
  'apps/web/tests/api/activity.test.ts': 'packages/kit-core/tests/api/activity.test.ts',
  'apps/web/tests/api/mailbox.test.ts': 'packages/kit-core/tests/api/mailbox.test.ts',
  'apps/web/tests/api/mailer.test.ts': 'packages/kit-core/tests/api/mailer.test.ts',
  'apps/web/tests/config/permissions.test.ts': 'packages/kit-core/tests/config/permissions.test.ts',
  'apps/web/tests/ui/sidenav.test.tsx': 'packages/kit-core/tests/ui/sidenav.test.tsx',
}

const NEXT: Record<string, string | null> = {
  'apps/web/src/ui/KIT.md': UI_KIT,
  'apps/web/src/ui/CLAUDE.md': "@KIT.md\n\n<!-- This directory's guidance for this app. -->\n",
  'apps/web/src/db/CLAUDE.md': null,
  'apps/web/src/api/legacy.ts': null,
  '.claude/rules/api.md': null,
  '.claude/rules/kit/api.md': RULE_KIT.replace('apps/web/src/api/**', 'packages/kit-core/src/**'),
  'packages/kit-core/package.json': '{ "name": "@rocketflare/kit-core", "version": "1.0.0" }\n',
  'packages/kit-testkit/package.json': `${JSON.stringify({
    name: '@rocketflare/kit-testkit',
    version: '1.0.0',
    exports: {
      './fixtures/db': './src/fixtures/db.ts',
      './internal/sweeps': './src/internal/sweeps.ts',
      './internal/agent-runs': './src/internal/agent-runs.ts',
    },
  })}\n`,
  ...Object.fromEntries(Object.keys(MOVED).map(old => [old, null])),
  ...Object.fromEntries(
    Object.entries(MOVED).map(([old, to]) => [to, OLD[old as keyof typeof OLD]])
  ),
}

const HOMES: Record<string, TestHomeRow[]> = {
  'apps/web/tests/api/health.test.ts': [
    {
      from: 'apps/web/tests/api/health.test.ts',
      home: 'app',
      kind: 'scaffold',
      to: 'apps/web/tests/api/health.test.ts',
      rule: 'named',
    },
  ],
  ...Object.fromEntries(
    Object.entries(MOVED)
      .filter(([old]) => /\.test\.tsx?$/.test(old))
      .map(([old, to]) => [
        old,
        [{ from: old, home: 'kit-core', kind: 'host', to, rule: 'subject' }],
      ])
  ),
}

// ---- the copy's edits -----------------------------------------------------------------------

const MEMBERS_COPY = MEMBERS_KIT.replace('toBe(2)', 'toBe(3)')
const INVOICES_BLOCK =
  "describe('invoices', () => {\n  it('rounds to the cent', () => {\n    expect(Math.round(1.005 * 100)).toBe(100)\n  })\n})\n"
const ACTIVITY_COPY = `${ACTIVITY_KIT}\n${INVOICES_BLOCK}`
const OWN_TEST = `import { describe, expect, it } from 'vitest'\nimport { startRun } from '../helpers/agent-runs'\nimport { testDb } from '../helpers/db'\nimport { sweep } from '../helpers/sweeps'\n\ndescribe('invoices', () => {\n  it('sweeps', () => {\n    expect([testDb, sweep, startRun]).toHaveLength(3)\n  })\n})\n`
const OWN_RULE =
  '---\npaths:\n  - apps/web/src/billing/**\n---\n\n# Billing\n\nMoney is in cents.\n'
const OWN_SKILL =
  '---\nname: billing-runbook\ndescription: Close the month.\n---\n\n# Close the month\n'

let world: ReturnType<typeof replantWorld>
let copyRoot = ''
let wt = ''
let inventory = ''
let reportDir = ''
let before = ''
let guidanceOut = ''
let testsOut = ''
let planOut = ''

beforeAll(async () => {
  world = replantWorld({ old: OLD, next: NEXT })
  const { copy, wt: w } = world.freshCopy()
  copyRoot = copy.root
  wt = w
  const edits: Record<string, string> = {
    'apps/web/src/ui/CLAUDE.md': UI_COPY,
    'apps/web/src/db/CLAUDE.md':
      '# Database\n\nEvery query filters by tenant.\n\nAcme Desk money columns are numeric(12,2).\n',
    '.claude/rules/api.md': `${RULE_KIT}\nAcme Desk routes log the invoice id.\n`,
    '.claude/rules/billing.md': OWN_RULE,
    '.claude/skills/rf-demo/SKILL.md': `${SKILL_KIT}\nAcme Desk runs it against the staging tenant first.\n`,
    '.claude/skills/billing-runbook/SKILL.md': OWN_SKILL,
    'CLAUDE.md': `# Acme Desk\n\nThe agent guide.\n\n${BIG_PAGES}\n\n${BIG_INVOICES}\n`,
    'apps/web/src/billing/invoice.ts': 'export const invoice = 1\n',
    'apps/web/src/api/services/mailbox.ts': "export const mailbox = 'outbox'\n",
    'apps/web/tests/api/health.test.ts': HEALTH_KIT.replace('is ok', 'is ok for Acme Desk'),
    'apps/web/tests/api/members.test.ts': MEMBERS_COPY,
    'apps/web/tests/api/activity.test.ts': ACTIVITY_COPY,
    'apps/web/tests/api/mailbox.test.ts': MAILBOX_KIT.replace("'inbox'", "'outbox'"),
    'apps/web/tests/api/mailer.test.ts': MAILER_COPY,
    'apps/web/tests/config/permissions.test.ts': PERMISSIONS_KIT.replace(
      'members read',
      'managers read'
    ),
    'apps/web/tests/ui/sidenav.test.tsx': SIDENAV_COPY,
    'apps/web/tests/api/invoices.test.ts': OWN_TEST,
    'apps/web/tests/fixtures/invoices.json': '{ "invoices": [] }\n',
  }
  for (const [rel, text] of Object.entries(edits)) copy.write(rel, text)
  copy.commit('the app')
  reportDir = mkdtempSync(path.join(tmpdir(), 'replant-sort-report-'))
  const report = await takeInventory({
    copy: copyRoot,
    kitDir: world.kit.dir,
    to: '1.0.0',
    testHomes: new Map(Object.entries(HOMES)),
  })
  writeReport(report, reportDir)
  inventory = path.join(reportDir, 'inventory.json')
  const planted = world.planted(copy, wt)
  if (planted.code !== 0) throw new Error(planted.out)
  before = snapshot(copyRoot)
  const planned = git(wt, 'rev-parse', 'HEAD')
  const p = replant(['guidance', wt, '--inventory', inventory])
  planOut = p.out
  if (p.code !== 0 || git(wt, 'rev-parse', 'HEAD') !== planned) throw new Error(p.out)
  const g = replant(['guidance', wt, '--inventory', inventory, '--apply'])
  guidanceOut = g.out
  if (g.code !== 0) throw new Error(g.out)
  const t = replant(['tests', wt, '--inventory', inventory, '--apply'])
  testsOut = t.out
  if (t.code !== 0) throw new Error(t.out)
})

afterAll(() => {
  world?.cleanup()
  if (reportDir) rmSync(reportDir, { recursive: true, force: true })
})

const read = (rel: string) => readFileSync(path.join(wt, rel), 'utf8')

const id = (cls: string, p: string) => itemId(cls, p)
const ITEMS = {
  rule: id('guidance', '.claude/rules/api.md'),
  ui: id('guidance', 'apps/web/src/ui/CLAUDE.md'),
  db: id('guidance', 'apps/web/src/db/CLAUDE.md'),
  root: id('guidance', 'CLAUDE.md'),
  skill: id('regenerated', '.claude/skills/rf-demo/SKILL.md'),
  ownRule: id('own', '.claude/rules/billing.md'),
  ownSkill: id('own', '.claude/skills/billing-runbook/SKILL.md'),
  health: id('test', 'apps/web/tests/api/health.test.ts'),
  members: id('test', 'apps/web/tests/api/members.test.ts'),
  activity: id('test', 'apps/web/tests/api/activity.test.ts'),
  sidenav: id('test', 'apps/web/tests/ui/sidenav.test.tsx'),
  mailbox: id('test', 'apps/web/tests/api/mailbox.test.ts'),
  mailer: id('test', 'apps/web/tests/api/mailer.test.ts'),
  ownTest: id('own', 'apps/web/tests/api/invoices.test.ts'),
  ownFixture: id('own', 'apps/web/tests/fixtures/invoices.json'),
  mailboxEdit: id('edited', 'apps/web/src/api/services/mailbox.ts'),
}

const stateItems = () =>
  (
    JSON.parse(readFileSync(path.join(wt, '.upgrade/replant-1.0.0/state.json'), 'utf8')) as {
      items: { id: string; kind: string; state: string; source?: Record<string, unknown> }[]
    }
  ).items
    .map(i => `${i.id} ${i.kind} ${i.state}`)
    .sort()

const CARRIED = (source: string) =>
  `<!-- replant 1.0.0: this app's own text from ${source} (kit 0.51.0), carried here. The kit's text for it comes with the release. -->`

describe('replant guidance', () => {
  it("writes the copy's own text below @KIT.md, a moved path rewritten, a kit-like line in a comment", () => {
    expect(read('apps/web/src/ui/CLAUDE.md')).toBe(
      `${[
        '@KIT.md',
        "<!-- This directory's guidance for this app. -->",
        CARRIED('apps/web/src/ui/CLAUDE.md'),
        '<!-- under the kit\'s "UI" -->',
        OWN_PARAGRAPH.replace('apps/web/src/db/client.ts', 'packages/kit-core/src/db/client.ts'),
        [
          "<!-- replant 1.0.0: text in apps/web/src/ui/CLAUDE.md that resembles the kit's but differs: an edit",
          "of the kit's text, or an older release's wording. Not loaded. If a line still matters, write it",
          "above as this app's own; then delete this comment.",
          '',
          "The copy's text:",
          'Acme Desk screens use DaisyUI tokens, never raw colours or gradients.',
          '',
          "resembles the kit's (kit 0.40.0 and 0.51.0, 82% of words shared):",
          'Acme Desk screens use DaisyUI tokens, never raw colours.',
          '-->',
        ].join('\n'),
      ].join('\n\n')}\n`
    )
    // The kit's import resolves: KIT.md sits beside it.
    expect(read('apps/web/src/ui/KIT.md')).toBe(UI_KIT.replace('Rocketflare', 'Acme Desk'))
  })

  it("writes an edited rule's own text to .claude/rules/app/ with its paths", () => {
    expect(read('.claude/rules/app/api.md')).toBe(
      `---\npaths:\n  - apps/web/src/api/**\n---\n\n${CARRIED('.claude/rules/api.md')}\n\n<!-- under the kit's "API rules" -->\n\nAcme Desk routes log the invoice id.\n`
    )
  })

  it('parks a CLAUDE.md whose folder 1.x moved into a package, unloaded', () => {
    expect(read('docs/app/guidance/apps/web/src/db/CLAUDE.parked.md')).toBe(
      `${CARRIED('apps/web/src/db/CLAUDE.md')}\n\n<!-- under the kit's "Database" -->\n\nAcme Desk money columns are numeric(12,2).\n`
    )
  })

  it("carries an edited rf-* skill's own text to docs/app/skills/, and own rules and skills whole", () => {
    expect(read('docs/app/skills/rf-demo.md')).toBe(
      `${CARRIED('.claude/skills/rf-demo/SKILL.md')}\n\n<!-- under the kit's "Demo" -->\n\nAcme Desk runs it against the staging tenant first.\n`
    )
    expect(read('.claude/skills/rf-demo/SKILL.md')).toBe(SKILL_KIT)
    // The app's additions to the skill, which the 1.0 skill reads: the item says so.
    const state = JSON.parse(
      readFileSync(path.join(wt, '.upgrade/replant-1.0.0/state.json'), 'utf8')
    ) as { items: { id: string; reason?: string }[] }
    const reason = state.items.find(i => i.id === ITEMS.skill)?.reason ?? ''
    expect(reason).toContain('carried to docs/app/skills/rf-demo.md')
    expect(reason).toContain('the 1.x skill tells the agent to read that file before it starts')
    expect(read('.claude/rules/billing.md')).toBe(OWN_RULE)
    expect(read('.claude/skills/billing-runbook/SKILL.md')).toBe(OWN_SKILL)
  })

  it('reports the file left over 40,000 characters with its sections and a split by folder', () => {
    const root = read('CLAUDE.md')
    expect(root.length).toBeGreaterThan(40_000)
    expect(root.startsWith(`# Acme Desk\n\nThe agent guide.\n\n${CARRIED('CLAUDE.md')}\n\n`)).toBe(
      true
    )
    expect(guidanceOut).toContain('"Billing pages" → move to apps/web/src/ui/pages/CLAUDE.md')
    expect(guidanceOut).toContain('"Invoices" → move to apps/web/src/billing/CLAUDE.md')
  })

  it('records exactly these items, done ones in the commit trailers', () => {
    const log = git(wt, 'log', '-1', '--format=%(trailers:only,unfold)', 'HEAD~1')
    expect(log.split('\n').filter(Boolean).sort()).toEqual(
      [
        'Replant-Phase: guidance',
        ...[ITEMS.rule, ITEMS.ownRule, ITEMS.ownSkill, ITEMS.root].map(i => `Replant-Item: ${i}`),
      ].sort()
    )
    expect(stateItems().filter(l => !/ test-/.test(l))).toEqual(
      [
        `${ITEMS.rule} guidance done`,
        `${ITEMS.rule}:paths guidance-rule-paths todo`,
        `${ITEMS.ownRule} guidance-own done`,
        `${ITEMS.ownSkill} guidance-own done`,
        `${ITEMS.skill} guidance-skill-edit todo`,
        `${ITEMS.root} guidance done`,
        `${id('guidance-size', 'CLAUDE.md')} guidance-size todo`,
        `${ITEMS.db} guidance-parked todo`,
        `${ITEMS.ui} guidance-review todo`,
        `${ITEMS.ui}:stale-paths guidance-stale-paths todo`,
      ].sort()
    )
    expect(guidanceOut).toContain(
      '`apps/web/src/api/**` matches nothing in 1.x (it matched 3 file(s) in the copy, now in packages/kit-core (2), (gone in 1.x) (1))'
    )
    expect(guidanceOut).toContain(
      '0.x path(s) left in apps/web/src/ui/CLAUDE.md with no single 1.x path: `apps/web/src/api/legacy.ts`'
    )
  })
})

describe('replant tests', () => {
  it("carries a changed app test as the copy's, with the three texts beside the state", () => {
    expect(read('apps/web/tests/api/health.test.ts')).toBe(
      HEALTH_KIT.replace('is ok', 'is ok for Acme Desk')
    )
    const dir = path.join(wt, '.upgrade/replant-1.0.0/tests', ITEMS.members)
    expect(readFileSync(path.join(dir, 'kit-at-pin.ts'), 'utf8')).toBe(MEMBERS_KIT)
    expect(readFileSync(path.join(dir, 'copy.ts'), 'utf8')).toBe(MEMBERS_COPY)
    expect(readFileSync(path.join(dir, 'kit-at-1.0.0.ts'), 'utf8')).toBe(MEMBERS_KIT)
  })

  it("extracts the copy's whole describe block from a package's test into an own file", () => {
    expect(read('apps/web/tests/api/activity.app.test.ts')).toBe(
      `import { describe, expect, it } from 'vitest'\n\n${INVOICES_BLOCK}`
    )
    expect(testsOut).toContain('apps/web/tests/config/permissions.test.ts (rule 4)')
  })

  it("keeps the copy's own block from a kit makeup pin it drops, and lists the moved helper it names", () => {
    expect(read('apps/web/tests/ui/sidenav.app.test.tsx')).toBe(
      `import { describe, expect, it } from 'vitest'\nimport { testDb } from '../helpers/db'\n\n${ACME_NAV_BLOCK}`
    )
    expect(testsOut).toContain('apps/web/tests/ui/sidenav.test.tsx (rule 4)')
    expect(testsOut).toContain('--also apps/web/tests/ui/sidenav.app.test.tsx --apply')
  })

  it('carries own tests and fixtures whole, and lists helpers 1.x does not offer an app test', () => {
    expect(read('apps/web/tests/api/invoices.test.ts')).toBe(OWN_TEST)
    expect(read('apps/web/tests/fixtures/invoices.json')).toBe('{ "invoices": [] }\n')
    expect(testsOut).toContain(
      "`../helpers/agent-runs` (apps/web/tests/helpers/agent-runs.ts → packages/kit-testkit/src/internal/agent-runs.ts): now kit-internal: an app's test may import only the test kit's public entries; use `@testkit/fixtures/agent-runs`"
    )
    expect(testsOut).toContain(
      '`../helpers/sweeps` (apps/web/tests/helpers/sweeps.ts → packages/kit-testkit/src/internal/sweeps.ts): now kit-internal'
    )
    expect(testsOut).not.toContain('`../helpers/db`')
  })

  it('records exactly these items, done ones in the commit trailers', () => {
    const log = git(wt, 'log', '-1', '--format=%(trailers:only,unfold)', 'HEAD')
    expect(log.split('\n').filter(Boolean).sort()).toEqual(
      [
        'Replant-Phase: tests',
        ...[ITEMS.activity, ITEMS.sidenav, ITEMS.ownTest, ITEMS.ownFixture].map(
          i => `Replant-Item: ${i}`
        ),
      ].sort()
    )
    expect(stateItems().filter(l => / test-/.test(l))).toEqual(
      [
        `${ITEMS.health} test-reconcile todo`,
        `${ITEMS.members} test-decide todo`,
        `${ITEMS.activity} test-extracted done`,
        `${ITEMS.sidenav} test-extracted done`,
        `${ITEMS.sidenav}:helpers test-helpers todo`,
        `${ITEMS.mailbox} test-with-edit todo`,
        `${ITEMS.mailer} test-with-edit done`,
        `${ITEMS.ownTest} test-own done`,
        `${ITEMS.ownTest}:helpers test-helpers todo`,
        `${ITEMS.ownFixture} test-own done`,
      ].sort()
    )
    expect(testsOut).toContain(`which the copy edited (${ITEMS.mailboxEdit})`)
    expect(testsOut).toMatch(
      /^Tests: 4 kit test file\(s\) \(tests, helpers, fixtures\) the copy left alone, dropped/m
    )
  })
})

describe('replant tests: a copy changed only mechanically', () => {
  it('closes a formatting-and-import-move copy at rung obsolete, plants nothing and commits nothing', () => {
    const item = (
      JSON.parse(readFileSync(path.join(wt, '.upgrade/replant-1.0.0/state.json'), 'utf8')) as {
        items: { id: string; state: string; rung?: string; auto?: string; commit?: string }[]
      }
    ).items.find(i => i.id === ITEMS.mailer)
    expect(item).toMatchObject({ state: 'done', rung: 'obsolete', auto: 'test-mechanical' })
    expect(item?.commit).toBeUndefined()
    // Not planted at its 0.x path, and not in the tests step's commit.
    expect(() => read('apps/web/tests/api/mailer.test.ts')).toThrow()
    expect(git(wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)')).not.toContain(
      ITEMS.mailer
    )
    // A record the loop's next commit carries.
    const closed = JSON.parse(
      readFileSync(path.join(wt, '.upgrade/replant-1.0.0/closed.json'), 'utf8')
    ) as { records: { id: string; rung: string; auto: string }[] }
    expect(closed.records).toEqual([
      expect.objectContaining({ id: ITEMS.mailer, rung: 'obsolete', auto: 'test-mechanical' }),
    ])
    expect(testsOut).toContain(
      `done      ${ITEMS.mailer}  test-with-edit (rule 5): only formatting`
    )
    // The mailbox copy changed a value: still an item, linked to its edit.
    expect(stateItems()).toContain(`${ITEMS.mailbox} test-with-edit todo`)
  })

  it('folds import moves and formatting, and nothing else', () => {
    const fold = (t: string) => t.replace(/[\s;,]+/g, '')
    const kit = "import { a } from '@/x'\nimport { b } from '@/y'\n\nit('t', () => a(b))\n"
    const moved = "import { a, b } from '../../src/z'\n\nit('t', () => a(b))\n"
    expect(mechanicalOnly(moved, kit, 'x.test.ts', fold)).toBe(true)
    expect(mechanicalOnly(moved.replace('a(b)', 'a(b, 1)'), kit, 'x.test.ts', fold)).toBe(false)
    expect(mechanicalOnly(`import { c } from '@/c'\n${moved}`, kit, 'x.test.ts', fold)).toBe(false)
    expect(
      mechanicalOnly(
        "vi.mock('../../src/q')\nit('t', () => 1)\n",
        "vi.mock('@/q')\nit('t', () => 1)\n",
        'x.test.ts',
        fold
      )
    ).toBe(true)
  })
})

describe('the runs', () => {
  it('wrote nothing in plan mode, and a second run writes and commits nothing', () => {
    expect(planOut).toContain('Nothing was written. --apply writes and commits.')
    const head = git(wt, 'rev-parse', 'HEAD')
    const items = stateItems()
    const g = replant(['guidance', wt, '--inventory', inventory, '--apply'])
    const t = replant(['tests', wt, '--inventory', inventory, '--apply'])
    expect([g.code, t.code]).toEqual([0, 0])
    expect(g.out).toContain('Nothing to commit: every file is already as it would be written.')
    expect(t.out).toContain('Nothing to commit: every file is already as it would be written.')
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(stateItems()).toEqual(items)
  })

  it("never touches the copy's checkout", () => {
    expect(snapshot(copyRoot)).toBe(before)
  })
})

describe('the rules, alone', () => {
  it("rebases a moved text's relative links to its new folder, and leaves the rest", () => {
    const text = [
      'Proprietary ([LICENSE](LICENSE)); the kit notice is [`LICENSES/kit-MIT.txt`](LICENSES/kit-MIT.txt).',
      'See [the setup](docs/SETUP.md#part-1) and ![logo](apps/web/public/logo.svg "Logo").',
      '[ref]: ./CONTRIBUTING.md',
      'Not touched: [site](https://acme.example/x), [top](#usage), [mail](mailto:a@acme.example), [abs](/docs/x.md), `[code](LICENSE)`.',
    ].join('\n')
    expect(rebaseLinks(text, 'README.md', 'docs/app/README.md')).toBe(
      [
        'Proprietary ([LICENSE](../../LICENSE)); the kit notice is [`LICENSES/kit-MIT.txt`](../../LICENSES/kit-MIT.txt).',
        'See [the setup](../SETUP.md#part-1) and ![logo](../../apps/web/public/logo.svg "Logo").',
        '[ref]: ../../CONTRIBUTING.md',
        'Not touched: [site](https://acme.example/x), [top](#usage), [mail](mailto:a@acme.example), [abs](/docs/x.md), `[code](LICENSE)`.',
      ].join('\n')
    )
    // A sibling path from a nested file, moved to another folder.
    expect(
      rebaseLinks(
        '[db](../db/CLAUDE.md), [here](./KIT.md)',
        'apps/web/src/ui/CLAUDE.md',
        'docs/app/ui.md'
      )
    ).toBe('[db](../../apps/web/src/db/CLAUDE.md), [here](../../apps/web/src/ui/KIT.md)')
    // Same folder: unchanged.
    expect(rebaseLinks('[x](LICENSE)', 'README.md', 'CLAUDE.md')).toBe('[x](LICENSE)')
  })

  it('extracts added blocks and names every other change as the remainder', () => {
    const kitText = TEST('members', "  it('counts', () => {\n    expect(2).toBe(2)\n  })\n")
    const copyText = `${kitText.replace('toBe(2)', 'toBe(3)')}\n${INVOICES_BLOCK}`
    const e = extractAddedBlocks(copyText, kitText, 'a.test.ts')
    expect(e.added).toEqual(['invoices'])
    expect(e.other).toEqual(['changed: members › counts'])
    expect(e.text).toBe(`import { describe, expect, it } from 'vitest'\n\n${INVOICES_BLOCK}`)
    expect(extractedPathOf('apps/web/tests/ui/x.test.tsx')).toBe('apps/web/tests/ui/x.app.test.tsx')
  })

  it("counts a block that differs from the kit's only by a port as the kit's, never a host", () => {
    const kit =
      'Tests run on **real Postgres** on 5433, shared at :5433.\n\nMail goes from no-reply@acme.example.\n'
    const copy =
      'Tests run on **real Postgres** on 5633, shared at :5633.\n\nMail goes from no-reply@mail.acme.example.\n\nAcme bills in GBP.\n'
    const s = separateNormalised(copy, [kit], { domains: ['acme.example'] })
    expect(s.kit).toBe(1)
    // A host under the app's domain is the app's choice: an edit, not the kit's text.
    expect(s.edited.map(b => b.text)).toEqual(['Mail goes from no-reply@mail.acme.example.'])
    expect(s.app.map(b => b.text)).toEqual(['Acme bills in GBP.'])
  })

  it('counts a block differing only by the rename’s domain swap in kit text as the kit’s', () => {
    // The rename put the app's domain where the kit's prose named the kit's own; the kit's
    // releases are read with the kit's.
    const kit = "The kit has one more step after the tag: updating rocketflare.dev's changelog.\n"
    const copy = "The kit has one more step after the tag: updating acme.example's changelog.\n"
    expect(separateNormalised(copy, [kit], { domains: ['acme.example'] }).edited).toHaveLength(1)
    const s = separateNormalised(copy, [kit], { domains: compareDomains('acme.example') })
    expect([s.kit, s.edited.length, s.app.length]).toEqual([1, 0, 0])
    expect(compareDomains(null)).toEqual(['rocketflare.dev', 'rocketflare.local'])
  })

  it('keeps a line naming a host of the app’s own where the kit named one of its own', () => {
    const kit = '# Deploy\n\nProduction is served from app.rocketflare.dev behind the WAF.\n'
    const copy = '# Deploy\n\nProduction is served from crm.acme.example behind the WAF.\n'
    const s = separateNormalised(copy, [kit], { domains: compareDomains('acme.example') })
    expect([...s.app, ...s.edited].map(b => b.text).join('\n')).toContain('crm.acme.example')
    // The exact swap still reads as the kit's.
    const swapped = '# Deploy\n\nProduction is served from app.acme.example behind the WAF.\n'
    expect(
      separateNormalised(swapped, [kit], { domains: compareDomains('acme.example') }).kit
    ).toBe(2)
  })

  it('carries an own table whole: its rows together and its separator row under the header', () => {
    const kit = '## Setup\n\nRun it.\n'
    const copy =
      '## Setup\n\nRun it.\n\nAcme runs as one tenant:\n\n| Var | Value |\n|---|---|\n| `TENANCY_MODE` | `single` |\n| `SIGNUP_MODE` | `open` |\n\nThen deploy.\n'
    const s = separateNormalised(copy, [kit], {})
    const own = withTableSeparators(s.app, copy)
    const text = renderAppFile(
      '',
      { own, resembled: [] },
      { source: 'SETUP.md', pin: '0.51.4', release: '1.0.0' }
    )
    expect(text).toContain(
      'Acme runs as one tenant:\n\n| Var | Value |\n|---|---|\n| `TENANCY_MODE` | `single` |\n| `SIGNUP_MODE` | `open` |\n\nThen deploy.'
    )
  })

  it('keeps own rows of two tables apart, each under the header it had', () => {
    const kit =
      '# Ports\n\n| Service | Port |\n|---|---|\n| web | 3000 |\n\n| Queue | Consumer | Batch |\n|---|---|---|\n| jobs | worker | 10 |\n'
    const copy =
      '# Ports\n\n| Service | Port |\n|---|---|\n| web | 3000 |\n| crm-sync | 4100 |\n\n| Queue | Consumer | Batch |\n|---|---|---|\n| jobs | worker | 10 |\n| crm-events | crm | 5 |\n'
    const s = separateNormalised(copy, [kit], {})
    const own = withTableSeparators(s.app, copy)
    const text = renderAppFile(
      '',
      { own, resembled: [] },
      { source: 'CLAUDE.md', pin: '0.51.4', release: '1.0.0' }
    )
    expect(text).toContain('| Service | Port |\n|---|---|\n| crm-sync | 4100 |\n\n')
    expect(text).toContain('| Queue | Consumer | Batch |\n|---|---|---|\n| crm-events | crm | 5 |')
  })

  it("says that installed plugins' guidance is written before the plugins step", () => {
    expect(pluginGuidanceNote([{ kind: 'rule' }])).toBeNull()
    expect(
      pluginGuidanceNote([
        { kind: 'plugin', plugin: 'inbox' },
        { kind: 'plugin', plugin: 'analytics' },
        { kind: 'plugin', plugin: 'inbox' },
      ])
    ).toContain(
      '3 file(s) of analytics, inbox written here as the copy had them, BEFORE the plugins step'
    )
    expect(pluginGuidanceNote([{ kind: 'plugin', plugin: 'inbox' }])).toContain(
      "drops its docs/plugins/<id>/ again: a published plugin's docs are its repository's"
    )
  })

  it("proposes a section's home only where its CLAUDE.md loads: a subfolder, never docs/", () => {
    const file = 'apps/web/src/plugins/receipts/CLAUDE.md'
    const text = `# Receipts\n\n${'See docs/plugins/receipts/upgrades/unreleased.md and docs/plugins/receipts/guide.md. '.repeat(3)}Matching lives in apps/web/src/plugins/receipts/services/match.ts.\n`
    const folderOk = () => true
    const roots = ['apps', 'docs']
    const r = sizeReport(file, text, { roots, folderOk })
    expect(r.sections[0].folder).toBe('apps/web/src/plugins/receipts/services')
    const docsOnly = sizeReport(file, text.replace(/Matching lives.*\n/, '\n'), {
      roots,
      folderOk,
    })
    expect(docsOnly.sections[0].folder).toBeNull()
    expect(sizeProposal(file, docsOnly).join('\n')).toContain(
      'split it into CLAUDE.md files in the subfolders it is about'
    )
  })

  it('reads a rule glob as the agent-docs check does, and a one-line paths array', () => {
    expect(ruleGlob('apps/web/src/**/*.{ts,tsx}').test('apps/web/src/ui/App.tsx')).toBe(true)
    expect(ruleGlob('apps/web/src/api').test('apps/web/src/api/index.ts')).toBe(true)
    expect(rulePaths('---\npaths: ["a/**", \'b/*.ts\']\n---\n# x\n')).toEqual(['a/**', 'b/*.ts'])
    expect(rulePaths('# no front matter\n')).toBeNull()
  })

  it('sends each guide 1.x took out of docs/ to a file this tree has', () => {
    const repo = path.resolve(import.meta.dirname, '../../../..')
    for (const [old, now] of Object.entries(GUIDE_MOVES)) {
      expect(existsSync(path.join(repo, old)), old).toBe(false)
      expect(existsSync(path.join(repo, now)), now).toBe(true)
    }
  })

  it('maps a 0.x folder only when every file in it moved by one prefix', () => {
    const map = pathMap({
      moves: {
        renamed: new Map([
          ['old/a/x.ts', { to: 'packages/kit-core/src/a/x.ts', score: 100 }],
          ['old/a/y.ts', { to: 'packages/kit-core/src/a/y.ts', score: 100 }],
          ['old/b/x.ts', { to: 'packages/kit-core/src/b/x.ts', score: 100 }],
          ['old/b/y.ts', { to: 'packages/kit-ai/src/b/y.ts', score: 100 }],
          ['old/cron.ts', { to: 'packages/kit-core/src/jobs/internal/cron.ts', score: 100 }],
        ]),
        deleted: new Set(['old/gone.ts']),
      },
      layout: null,
      pinFiles: [
        'old/a/x.ts',
        'old/a/y.ts',
        'old/b/x.ts',
        'old/b/y.ts',
        'old/gone.ts',
        'old/cron.ts',
      ],
      exists: () => true,
    })
    const lookup = pathLookup(map, () => false)
    expect(
      rewritePaths('see `old/a/` and old/a/x.ts, old/b/, old/gone.ts, old/cron.ts', ['old'], lookup)
    ).toEqual({
      // A path whose 1.0 home is a sealed package's internal source is stale, never rewritten.
      text: 'see `packages/kit-core/src/a/` and packages/kit-core/src/a/x.ts, old/b/, old/gone.ts, old/cron.ts',
      rewritten: [
        { from: 'old/a/', to: 'packages/kit-core/src/a/' },
        { from: 'old/a/x.ts', to: 'packages/kit-core/src/a/x.ts' },
      ],
      stale: ['old/b/', 'old/gone.ts', 'old/cron.ts'],
    })
  })
})
