/**
 * An app upgrading onto 1.6 (`src/upgrade/moved-tests.mjs`): each test file the release took out
 * of the app's gate carries its why in the report, deleted when the app never changed it, kept when
 * it did; a kept copy's own exemptions (an allow-list the kit check now reads from `kit-checks.ts`)
 * are written into `apps/web/src/kit-checks.ts` under the check's key and listed first; and the
 * kit packages a release is merged into where the app edited them are named with the command that
 * runs their tests (`pnpm test --kit <id>`), never run by the gate.
 *
 * The fixture copies are shaped like the field's: an app that added its own `APP_UNSCOPED_ALLOWLIST`
 * to the unscoped allow-list test (a mailbox cron), one whose job-payloads `APP_ALLOWLIST` excuses a
 * public URL, one that waived a route case in the route host's `waive`.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  KIT_CHECKS_FILE,
  kitChecksEntries,
  MOVED_TESTS,
  movedTest,
  movedTestWhy,
  ownExemptions,
  withKitChecks,
} from '../../src/upgrade/moved-tests.mjs'
import { type Copy, editInCopy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const JOB_PAYLOADS = 'apps/web/tests/config/job-payloads.test.ts'
const UNSCOPED = 'apps/web/tests/config/unscoped-allowlist.test.ts'
const ROUTES = 'apps/web/tests/api/route-conformance.test.ts'
const INSTANCE = 'apps/web/tests/config/instance-checks.test.ts'
const UI_BUNDLE = 'apps/web/tests/config/ui-bundle.test.ts'

/** The 1.5.0 shape of each file, cut down to what the upgrade reads. */
const BASE: Record<string, string> = {
  [JOB_PAYLOADS]: `import { describe, it } from 'vitest'

/** The app's own exceptions, \`<type>.<field>\` → why it is not content. */
const APP_ALLOWLIST: Readonly<Record<string, string>> = {}

const allowlist = { ...KIT_JOB_PAYLOAD_ALLOWLIST, ...APP_ALLOWLIST }
describe('job payloads carry ids only', () => it('is a stand-in', () => {}))
`,
  [UNSCOPED]: `import { describe, it } from 'vitest'

const CORE_UNSCOPED_ALLOWLIST: Record<string, string> = {
  'kit-core/org/invitations': 'pruneInvitations is the nightly cron',
}

const UNSCOPED_ALLOWLIST: Record<string, string> = {
  ...CORE_UNSCOPED_ALLOWLIST,
  ...Object.assign({}, ...serverPlugins.map(p => p.unscopedAllowlist ?? {})),
}
describe('unscoped', () => it('is a stand-in', () => {}))
`,
  [ROUTES]: `const host = {
  upload: { target: 'uploads', name: 'notes.txt' },
  // A case this app changed on purpose, by its key: never an authentication case.
  waive: {},
}
describeAccessRoutes(host)
`,
  [INSTANCE]: `const GATES: Record<string, string> = {
  'kit-agents/runs/run-reads: read AgentRun': 'requireRun → canSeeRun (instance)',
}
`,
  [UI_BUNDLE]: "export const bundle = 'checked'\n",
}

/** The app's edits, shaped like the field's. */
const APP_UNSCOPED = BASE[UNSCOPED]
  .replace(
    'const UNSCOPED_ALLOWLIST',
    `/**
 * This app's own exceptions: a cron that finds its work across organisations, then scopes every
 * query to the row's tenant.
 */
const APP_UNSCOPED_ALLOWLIST: Record<string, string> = {
  'src/inbox/server/mailbox/poll.ts':
    'enabledConnections is the 5-minute mailbox cron: it finds every enabled connection across ' +
    'organisations, which is the job; every query after it is filtered by that connection’s tenant',
  // The second mailbox, the same way.
  "src/activity/server/email-poll.ts": "enabledMailboxes is the 5-minute activity mailbox cron (#42)",
}

const UNSCOPED_ALLOWLIST`
  )
  .replace(
    '  ...CORE_UNSCOPED_ALLOWLIST,',
    '  ...CORE_UNSCOPED_ALLOWLIST,\n  ...APP_UNSCOPED_ALLOWLIST,'
  )
const APP_JOBS = BASE[JOB_PAYLOADS].replace(
  'const APP_ALLOWLIST: Readonly<Record<string, string>> = {}',
  `const APP_ALLOWLIST: Readonly<Record<string, string>> = {
  'listings.page_fetch.url':
    "a scheme's public marketing page, which a person names when asking for a read: a public address, not content",
}`
)
const APP_ROUTES = BASE[ROUTES].replace(
  'waive: {},',
  `waive: {
    'flags M2': { reason: 'flags are read by every member here', replacedBy: 'tests/api/flags.test.ts' },
    'agents L1': 'the app lists agents its own way',
  },`
)

/** The table's row for a path it names (a test that names a missing one fails here). */
function rowOf(rel: string) {
  const r = movedTest(rel)
  if (!r) throw new Error(`no row for ${rel}`)
  return r
}

describe('the table', () => {
  it('names each file once, every one under apps/*/tests/, each with somewhere to go', () => {
    const froms = MOVED_TESTS.map(r => r.from)
    expect(new Set(froms).size).toBe(froms.length)
    for (const r of MOVED_TESTS) {
      expect(r.from).toMatch(/^apps\/web\/tests\//)
      expect(r.to.length, r.from).toBeGreaterThan(0)
    }
    expect(movedTest('apps/web/tests/api/own.test.ts')).toBeNull()
  })

  it('says where a deleted test went, and what to do with a kept copy', () => {
    expect(movedTestWhy(JOB_PAYLOADS, { kept: false })).toBe(
      "kit 1.6 moved this test out of the app's gate: now the kit check " +
        '`packages/kit-testkit/checks/config/job-payloads.test.ts` (it runs in every app)'
    )
    const kept = movedTestWhy(JOB_PAYLOADS, { kept: true }) ?? ''
    expect(kept).toContain('move your own cases to a test of your own under `apps/web/tests/`')
    expect(kept).toContain('your exemptions to `apps/web/src/kit-checks.ts` `jobPayloadAllowlist`')
    expect(kept).toContain('then delete this copy')
    expect(movedTestWhy('apps/web/tests/api/lazy-mount.test.ts', { kept: true })).toContain(
      "it tests the kit's own scaffold, so an edit made only to pass it is no longer needed"
    )
    expect(
      movedTestWhy('apps/web/tests/config/plugin-list-agents.test.ts', { kept: false })
    ).toContain(
      "kit-sdk's own test `packages/kit-sdk/tests/config/list-agents.test.ts` (`pnpm test --kit kit-sdk`)"
    )
    expect(movedTestWhy('apps/web/tests/api/own.test.ts', { kept: true })).toBeNull()
  })
})

describe("a kept copy's own exemptions", () => {
  it('reads the entries the app added to its allow-list, multi-line and concatenated, comments aside', () => {
    expect(ownExemptions(rowOf(UNSCOPED), APP_UNSCOPED, BASE[UNSCOPED])).toEqual({
      key: 'unscopedAllowlist',
      entries: [
        {
          name: 'src/inbox/server/mailbox/poll.ts',
          value:
            'enabledConnections is the 5-minute mailbox cron: it finds every enabled connection across ' +
            'organisations, which is the job; every query after it is filtered by that connection’s tenant',
        },
        {
          name: 'src/activity/server/email-poll.ts',
          value: 'enabledMailboxes is the 5-minute activity mailbox cron (#42)',
        },
      ],
    })
    expect(ownExemptions(rowOf(JOB_PAYLOADS), APP_JOBS, BASE[JOB_PAYLOADS])?.entries).toEqual([
      {
        name: 'listings.page_fetch.url',
        value:
          "a scheme's public marketing page, which a person names when asking for a read: a public address, not content",
      },
    ])
  })

  it("reads a route waiver's object, and nothing when the app added none", () => {
    expect(ownExemptions(rowOf(ROUTES), APP_ROUTES, BASE[ROUTES])?.entries).toEqual([
      {
        name: 'flags M2',
        value: {
          reason: 'flags are read by every member here',
          replacedBy: 'tests/api/flags.test.ts',
        },
      },
      { name: 'agents L1', value: 'the app lists agents its own way' },
    ])
    for (const rel of [JOB_PAYLOADS, UNSCOPED, ROUTES, INSTANCE]) {
      expect(ownExemptions(rowOf(rel), BASE[rel], BASE[rel])?.entries, rel).toEqual([])
    }
  })

  it("carries only the entries the base release's file did not hold (the kit's own gates stay)", () => {
    const app = BASE[INSTANCE].replace(
      '}\n',
      "  'apps/web/src/leads/routes.ts: read Lead': 'listLeads → rulesToSql',\n}\n"
    )
    expect(ownExemptions(rowOf(INSTANCE), app, BASE[INSTANCE])).toEqual({
      key: 'instanceCheckGates',
      entries: [
        { name: 'apps/web/src/leads/routes.ts: read Lead', value: 'listLeads → rulesToSql' },
      ],
    })
  })

  it('leaves a list it cannot read as plain entries for a person, never guessing', () => {
    const spread = BASE[JOB_PAYLOADS].replace('= {}', '= {\n  ...OTHER,\n}')
    expect(ownExemptions(rowOf(JOB_PAYLOADS), spread, BASE[JOB_PAYLOADS])).toHaveProperty('error')
    const computed = BASE[JOB_PAYLOADS].replace('= {}', '= {\n  a: reasonFor("a"),\n}')
    expect(ownExemptions(rowOf(JOB_PAYLOADS), computed, BASE[JOB_PAYLOADS])).toHaveProperty('error')
    // A file that declares no list has nothing to carry; a row with no input reads nothing.
    expect(ownExemptions(rowOf(JOB_PAYLOADS), 'export {}\n', null)).toEqual({
      key: 'jobPayloadAllowlist',
      entries: [],
    })
    expect(ownExemptions(rowOf(UI_BUNDLE), 'x', null)).toBeNull()
  })
})

const KIT_CHECKS = `/** This app's inputs to the kit's checks. */
import { defineKitChecks } from '@rocketflare/kit-contracts/checks'

export default defineKitChecks({})
`

describe('writing kit-checks.ts', () => {
  const job = (name: string, value: string) => ({ name, value })
  it('adds a key with its entries, each group naming the file it came from', () => {
    const r = withKitChecks(KIT_CHECKS, [
      { key: 'jobPayloadAllowlist', from: JOB_PAYLOADS, entries: [job('a.b', "it's public")] },
    ])
    if ('error' in r) throw new Error(r.error)
    expect(r.text).toContain(`// carried from ${JOB_PAYLOADS} by the 1.6 upgrade`)
    expect(r.text).toContain(`  jobPayloadAllowlist: {\n    'a.b': "it's public",\n  },`)
    expect(kitChecksEntries(r.text, 'jobPayloadAllowlist')).toEqual({ 'a.b': "it's public" })
  })

  it('adds to a key the file has, skipping an entry it already holds', () => {
    const have = KIT_CHECKS.replace(
      '({})',
      "({\n  unscopedAllowlist: {\n    'src/a.ts': 'mine',\n  },\n})"
    )
    const r = withKitChecks(have, [
      {
        key: 'unscopedAllowlist',
        from: UNSCOPED,
        entries: [job('src/a.ts', 'theirs'), job('src/b.ts', 'carried')],
      },
    ])
    if ('error' in r) throw new Error(r.error)
    expect(kitChecksEntries(r.text, 'unscopedAllowlist')).toEqual({
      'src/a.ts': 'mine',
      'src/b.ts': 'carried',
    })
  })

  it('refuses a file with no defineKitChecks({ … }) to write into', () => {
    expect(withKitChecks('export default {}\n', [])).toEqual({ text: 'export default {}\n' })
    expect(
      withKitChecks('export default {}\n', [{ key: 'k', from: 'f', entries: [job('a', 'b')] }])
    ).toHaveProperty('error')
  })
})

describe('an app upgrading onto the release that moved its tests', () => {
  let kit: Kit
  let copy: Copy
  let ran: ReturnType<typeof upgrade>
  beforeAll(() => {
    kit = kitRepo(BASE)
    copy = renamedCopy(kit)
    copy.write(UNSCOPED, APP_UNSCOPED)
    copy.write(JOB_PAYLOADS, APP_JOBS)
    copy.write(ROUTES, APP_ROUTES)
    // A kit package the app edited, which the release changes elsewhere: merged.
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha1 = 1', 'alpha1 = 100'))
    copy.commit('the app edits its tests and kit-alpha')
    kit.release('1.0.1', {
      [JOB_PAYLOADS]: null,
      [UNSCOPED]: null,
      [ROUTES]: null,
      [INSTANCE]: null,
      [UI_BUNDLE]: null,
      [KIT_CHECKS_FILE]: KIT_CHECKS,
      'packages/kit-contracts/package.json':
        '{ "name": "@rocketflare/kit-contracts", "version": "1.0.1" }\n',
      'packages/kit-contracts/src/checks.ts':
        "export const KIT_CHECK_KEYS = ['unscopedAllowlist', 'jobPayloadAllowlist', 'instanceCheckGates', 'routeWaivers'] as const\n",
      'packages/kit-alpha/src/alpha.ts': kit
        .read('packages/kit-alpha/src/alpha.ts')
        .replace('alpha20 = 20', 'alpha20 = 2000'),
    })
    ran = upgrade(copy, ['--to', '1.0.1', '--apply'])
  })
  afterAll(() => {
    copy?.cleanup()
    kit?.cleanup()
  })

  it('applies', () => {
    expect(ran.exitCode, ran.out).toBe(0)
  })

  it("writes the kept copies' own exemptions into kit-checks.ts, under each check's key", () => {
    const text = copy.read(KIT_CHECKS_FILE)
    expect(kitChecksEntries(text, 'unscopedAllowlist')).toEqual({
      'src/inbox/server/mailbox/poll.ts':
        'enabledConnections is the 5-minute mailbox cron: it finds every enabled connection across ' +
        'organisations, which is the job; every query after it is filtered by that connection’s tenant',
      'src/activity/server/email-poll.ts':
        'enabledMailboxes is the 5-minute activity mailbox cron (#42)',
    })
    expect(Object.keys(kitChecksEntries(text, 'jobPayloadAllowlist') ?? {})).toEqual([
      'listings.page_fetch.url',
    ])
    expect(kitChecksEntries(text, 'routeWaivers')).toEqual({
      'flags M2': {
        reason: 'flags are read by every member here',
        replacedBy: 'tests/api/flags.test.ts',
      },
      'agents L1': 'the app lists agents its own way',
    })
    expect(text).toContain(`// carried from ${UNSCOPED} by the 1.6 upgrade`)
    // The file now holds the app's entries: the lock no longer calls it the kit's.
    const lock = JSON.parse(copy.read('.rocketflare.lock.json'))
    expect(lock.scaffold[KIT_CHECKS_FILE]).toBeUndefined()
  })

  it('lists the moves first, then the package tests to run, and keeps each edited copy with its why', () => {
    const items = ran.plan.items as { kind: string; files: string[]; [k: string]: unknown }[]
    expect(items.slice(0, 3).map(i => [i.kind, i.files[1], i.key])).toEqual([
      ['kit-checks-moved', ROUTES, 'routeWaivers'],
      ['kit-checks-moved', JOB_PAYLOADS, 'jobPayloadAllowlist'],
      ['kit-checks-moved', UNSCOPED, 'unscopedAllowlist'],
    ])
    expect(items.find(i => i.kind === 'package-tests')).toMatchObject({
      files: ['packages/kit-alpha'],
      package: 'kit-alpha',
      command: 'pnpm test --kit kit-alpha',
    })
    const kept = items.filter(i => i.kind === 'scaffold-kept-removed-by-kit')
    expect(kept.map(i => i.files[0]).sort()).toEqual([JOB_PAYLOADS, ROUTES, UNSCOPED].sort())
    for (const i of kept) expect(String(i.why)).toContain('then delete this copy')
    for (const rel of [JOB_PAYLOADS, ROUTES, UNSCOPED]) expect(copy.exists(rel), rel).toBe(true)
  })

  it('deletes an untouched moved test and says where it went', () => {
    expect(copy.exists(UI_BUNDLE)).toBe(false)
    expect(copy.exists(INSTANCE)).toBe(false)
    const removed = ran.plan.scaffold.removed as { path: string; why?: string }[]
    expect(removed.find(r => r.path === UI_BUNDLE)?.why).toBe(
      "kit 1.6 moved this test out of the app's gate: now the kit check " +
        '`packages/kit-testkit/checks/config/ui-bundle.test.ts` (it runs in every app)'
    )
  })

  it('says it all in the report: the moves before the held files, the tests to run, the whys', () => {
    const md = ran.report ? readFileSync(ran.report.md, 'utf8') : ''
    const moved = md.indexOf('## Exemptions moved to kit-checks.ts')
    expect(moved).toBeGreaterThan(-1)
    expect(moved).toBeLessThan(md.indexOf('## Kit packages'))
    expect(md).toContain(
      `\`${UNSCOPED}\` → \`${KIT_CHECKS_FILE}\` \`unscopedAllowlist\`: \`src/inbox/server/mailbox/poll.ts\``
    )
    expect(md).toContain("## Edited packages' tests to run")
    expect(md).toContain('`kit-alpha`: `pnpm test --kit kit-alpha`')
    expect(md).toContain(`\`${UI_BUNDLE}\`: kit 1.6 moved this test out of the app's gate`)
  })
})
