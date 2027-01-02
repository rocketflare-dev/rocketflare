/**
 * `pnpm map` (`src/map/map-lib.mjs`, `src/map/map-state.mjs`, `bin/map.mjs`) over a throwaway git
 * repository: each phase's check refusing then passing, `feature`'s tickets, `done`'s report check,
 * the sentence walk, one open build at a time, the archive, the lock and the atomic write.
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
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { workingTree } from '../../src/gate/gate-record.mjs'
import { briefFor } from '../../src/map/map-briefs.mjs'
import {
  addDecision,
  addFeature,
  addRule,
  addSaid,
  addTicket,
  check,
  done,
  KINDS,
  KIT_README_LINE,
  MapError,
  next,
  phaseUnmet,
  reportProblems,
  sentences,
  stageFromDesign,
  startBuild,
  stopBuild,
  TYPECHECK,
  UNIT_CHECK,
} from '../../src/map/map-lib.mjs'
import {
  BUILDS_DIR,
  LOCK_FILE,
  type MapState,
  type MapTicket,
  readRequest,
  readState,
  STATE_FILE,
  withLock,
  writeState,
} from '../../src/map/map-state.mjs'

const KIT_TOOLS = path.resolve(__dirname, '../..')

let root: string

const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const ok = () => 0
const refuses = (fn: () => unknown, pattern: RegExp) => {
  let error: unknown
  try {
    fn()
  } catch (e) {
    error = e
  }
  expect(error).toBeInstanceOf(MapError)
  expect((error as Error).message).toMatch(pattern)
}
const st = () => readState(root) as MapState
const ticketOf = (id: string) => st().tickets.find(t => t.id === id) as MapTicket
const phase = () => readState(root)?.phase
const report = (lines: string[]) => ['Wrote the files.', '', '## Rules', ...lines].join('\n')

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'map-lib-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  write('.gitignore', '.rocketflare/\n.test-results/\n')
  write('README.md', 'x\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A build with one rule and one feature, moved on to the build phase. */
function toBuild() {
  startBuild(root, {
    destination: 'Members book equipment',
    request: 'Members book equipment. A member holds two bookings at most.',
  })
  addRule(root, 'A member holds two bookings at most.')
  addFeature(root, 'bookings', { rules: ['R1'] })
  next(root) // chart passes → contracts
  write('packages/shared/src/bookings/index.ts', 'export {}\n')
  done(root, 'T1', 'Use the example-desk domain file.', { run: ok })
  done(root, 'contract', '', { run: ok })
  next(root)
  expect(phase()).toBe('build')
}

describe('one open build', () => {
  it('start refuses while one is open, and stop archives it so another can start', () => {
    startBuild(root, { destination: 'First build', request: 'The person asked for this.' })
    expect(readRequest(root)).toContain('The person asked for this.')
    refuses(
      () => startBuild(root, { destination: 'Second' }),
      /First build.*pnpm map next.*pnpm map stop/
    )

    const archived = stopBuild(root, 'changed our minds', { now: new Date('2026-12-21T10:00:00Z') })
    expect(archived).toBe(`${BUILDS_DIR}/2026-12-21-first-build`)
    expect(existsSync(path.join(root, STATE_FILE))).toBe(false)
    const kept = JSON.parse(readFileSync(path.join(root, archived, 'state.json'), 'utf8'))
    expect(kept.stopReason).toBe('changed our minds')
    expect(existsSync(path.join(root, archived, 'request.md'))).toBe(true)

    startBuild(root, { destination: 'First build' })
    expect(stopBuild(root, 'again', { now: new Date('2026-12-21T11:00:00Z') })).toBe(
      `${BUILDS_DIR}/2026-12-21-first-build-2`
    )
    expect(check(root)).toEqual({ open: false, lines: [] })
  })

  it('the request defaults to the destination, and said appends', () => {
    startBuild(root, { destination: 'Equipment booking for the workshop' })
    addSaid(root, 'A booking under an hour needs no approval.')
    expect(sentences(readRequest(root))).toEqual([
      'Equipment booking for the workshop',
      'A booking under an hour needs no approval.',
    ])
  })
})

describe('the phases', () => {
  it('setup: refuses while the app is unnamed, then passes with an example still installed', () => {
    write(
      'packages/kit-tools/kit.json',
      JSON.stringify({
        surfaces: [
          { id: 'example-desk', kind: 'example', anchor: 'apps/web/src/example-desk/domain.ts' },
        ],
      })
    )
    write('apps/web/src/example-desk/domain.ts', 'export {}\n')
    write(
      '.rocketflare.json',
      JSON.stringify({ kit: { repo: 'https://example.test/kit.git' }, app: null, surfaces: [] })
    )
    const state = startBuild(root, { destination: 'A new app', app: true })
    expect(state.tickets.map(t => t.kind)).toEqual(['setup'])
    expect(next(root)).toContain('### T1 · setup · model: sonnet')
    expect(phaseUnmet(root, st(), 'setup')).toEqual([
      '.rocketflare.json has no app yet: the rename has not run',
    ])
    expect(phase()).toBe('setup')

    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { repo: 'https://example.test/kit.git' },
        app: { slug: 'acme' },
        surfaces: [],
      })
    )
    expect(phaseUnmet(root, st(), 'setup')).toEqual([])
    next(root)
    expect(phase()).toBe('chart')
  })

  it('chart: refuses an empty map, a rule in no ticket and a feature with no question', () => {
    startBuild(root, { destination: 'D' })
    next(root)
    expect(phase()).toBe('chart')
    expect(phaseUnmet(root, st(), 'chart')).toEqual(['the map has no ticket yet'])

    addRule(root, 'one')
    addRule(root, 'two')
    addFeature(root, 'bookings', { rules: ['R1'] })
    expect(phaseUnmet(root, st(), 'chart')).toEqual(['R2 is in no ticket'])
    next(root)
    expect(phase()).toBe('chart')

    const s = st()
    writeState(root, { ...s, tickets: s.tickets.filter(t => t.kind !== 'question') })
    expect(phaseUnmet(root, st(), 'chart')).toContain('feature bookings has no question ticket')
    writeState(root, s)

    addTicket(root, 'fix', 'Make two the limit', { rules: ['R2'] })
    next(root)
    expect(phase()).toBe('contracts')
  })

  it('contracts: refuses a missing folder and a failing typecheck, then passes', () => {
    startBuild(root, { destination: 'D' })
    addRule(root, 'one')
    addFeature(root, 'bookings', { rules: ['R1'] })
    refuses(() => done(root, 'contract', '', { run: ok }), /after the chart/)
    next(root)
    expect(phase()).toBe('contracts')
    refuses(() => done(root, 'contract', '', { run: ok }), /T1/) // waits on its question

    done(root, 'T1', 'Use the example-desk domain file.', { run: ok })
    const calls: (readonly string[])[] = []
    const run = (args: readonly string[]) => {
      calls.push(args)
      return 0
    }
    refuses(
      () => done(root, 'contract', '', { run }),
      /packages\/shared\/src\/bookings\/ does not exist/
    )
    expect(calls).toEqual([])

    write('packages/shared/src/bookings/index.ts', 'export {}\n')
    refuses(() => done(root, 'contract', '', { run: () => 1 }), /typecheck/)
    next(root)
    expect(phase()).toBe('contracts')

    done(root, 'contract', '', { run })
    expect(calls).toEqual([TYPECHECK])
    next(root)
    expect(phase()).toBe('build')
  })

  it('build: every ticket done; integrate: the unit check passes', () => {
    toBuild()
    expect(next(root)).toContain('### T3 · server · model: sonnet')
    write('tests/bookings.test.ts', "it('R1: a member holds two bookings at most', () => {})\n")
    done(root, 'T3', report(['R1: tests/bookings.test.ts:R1: a member holds two bookings at most']))
    next(root)
    expect(phase()).toBe('build')
    done(root, 'T4', report(['R1: not built: the limit is enforced by the server']))
    refuses(() => done(root, 'integrate', '', { run: ok }), /phase build/)
    next(root)
    expect(phase()).toBe('integrate')

    refuses(() => done(root, 'integrate', '', { run: () => 1 }), /unit check fails/)
    next(root)
    expect(phase()).toBe('integrate')
    const calls: (readonly string[])[] = []
    done(root, 'integrate', '', {
      run: args => {
        calls.push(args)
        return 0
      },
    })
    expect(calls).toEqual([UNIT_CHECK])
    next(root)
    expect(phase()).toBe('verify')
  })

  it('integrate: an app’s README that is still the kit’s holds the build; the kit’s own does not', () => {
    const unmet = () => phaseUnmet(root, st(), 'integrate').filter(l => l.includes('README'))
    startBuild(root, { destination: 'D' })
    expect(unmet()).toEqual([])
    write('README.md', `# Bookings\n\n**${KIT_README_LINE}: one app.**\n`)
    expect(unmet()).toHaveLength(1)
    write('.rocketflare.json', JSON.stringify({ app: null }))
    expect(unmet()).toEqual([])
    write('.rocketflare.json', JSON.stringify({ app: { slug: 'bookings' } }))
    expect(unmet()).toHaveLength(1)
    write('README.md', '# Bookings\n\nWho has which room.\n')
    expect(unmet()).toEqual([])
  })

  it('verify: the gate on this tree, every rule covered, the sentence walk; report archives', () => {
    toBuild()
    write('tests/bookings.test.ts', "it('R1: two at most', () => {})\n")
    done(root, 'T3', report(['R1: tests/bookings.test.ts:R1: two at most']))
    done(root, 'T4', report(['R1: not built: the server holds it']))
    next(root)
    done(root, 'integrate', '', { run: ok })
    expect(next(root)).toContain('S2. A member holds two bookings at most.')
    expect(phase()).toBe('verify')

    const unmet = () => phaseUnmet(root, st(), 'verify')
    expect(unmet()).toEqual([
      'no full gate has passed in this checkout: run pnpm gate',
      'S1 has no line in the sentence walk: pnpm map done walk',
      'S2 has no line in the sentence walk: pnpm map done walk',
    ])

    write('.test-results/gate-passed.json', JSON.stringify({ version: 1, tree: 'stale' }))
    expect(unmet()[0]).toBe('the last full gate passed on another tree: run pnpm gate')
    const tree = (workingTree(root) as { tree: string }).tree
    write('.test-results/gate-passed.json', JSON.stringify({ version: 1, tree }))
    expect(unmet()).not.toContain('the last full gate passed on another tree: run pnpm gate')

    refuses(() => done(root, 'walk', 'S1: not a rule'), /S2 has no line/)
    refuses(() => done(root, 'walk', 'S1: not a rule\nS2: R9'), /S2: "R9" names no rule/)
    done(root, 'walk', 'S1: not a rule\nS2: R1')
    expect(unmet()).toEqual([])

    // A rule added late, with no ticket, and a later answer, hold verify again.
    addRule(root, 'Bookings start on the hour.')
    addSaid(root, 'Bookings start on the hour.')
    expect(unmet()).toEqual([
      'R2 has no test and no not-built reason',
      'S3 has no line in the sentence walk: pnpm map done walk',
    ])
    addTicket(root, 'fix', 'Start on the hour', { rules: ['R2'] })
    done(root, 'T5', report(['R2: not built: out of time']))
    done(root, 'walk', 'S1: not a rule\nS2: R1\nS3: R2')
    addDecision(root, 'Two bookings, not three: the request says two.')

    const skeleton = next(root)
    expect(phase()).toBe('report')
    expect(skeleton).toContain('tests/bookings.test.ts: R1: two at most')
    expect(skeleton).toContain('not built: out of time')
    expect(skeleton).toContain('Two bookings, not three')
    refuses(() => done(root, 'report', ''), /empty/)
    const [line] = done(root, 'report', 'All built but R2.', {
      now: new Date('2026-12-21T12:00:00Z'),
    })
    expect(line).toContain(`${BUILDS_DIR}/2026-12-21-members-book-equipment`)
    expect(readState(root)).toBeNull()
    const archived = path.join(root, BUILDS_DIR, '2026-12-21-members-book-equipment')
    expect(readFileSync(path.join(archived, 'reports/report.md'), 'utf8')).toContain(
      'All built but R2.'
    )
    expect(readdirSync(path.join(archived, 'reports')).sort()).toEqual([
      'T1.md',
      'T3.md',
      'T4.md',
      'T5.md',
      'report.md',
    ])
  })

  it('check lists the unmet criteria from the current phase on', () => {
    startBuild(root, { destination: 'D' })
    const { open, lines } = check(root)
    expect(open).toBe(true)
    expect(lines).toContain('chart: the map has no ticket yet')
    expect(lines.at(-1)).toMatch(/^report: /)
  })
})

describe('feature', () => {
  it('expands into the question, contract, server and UI tickets, plus one per flag', () => {
    startBuild(root, { destination: 'D' })
    addRule(root, 'one')
    addRule(root, 'two')
    const plain = addFeature(root, 'bookings', { rules: ['R1', 'R2'] })
    expect(plain.map(t => [t.id, t.kind, t.after, t.rules])).toEqual([
      ['T1', 'question', [], []],
      ['T2', 'contract', ['T1'], []],
      ['T3', 'server', ['T2'], ['R1', 'R2']],
      ['T4', 'ui', ['T2'], ['R1', 'R2']],
    ])
    const flagged = addFeature(root, 'loans', { rules: ['R2'], agent: true, import: true })
    expect(flagged.map(t => t.kind)).toEqual([
      'question',
      'contract',
      'server',
      'ui',
      'agent',
      'import',
    ])
    expect(flagged.slice(2).every(t => t.after[0] === flagged[1].id && t.rules[0] === 'R2')).toBe(
      true
    )
    expect(KINDS[flagged[0].kind].model).toBe('haiku')
    expect(flagged.slice(2).every(t => KINDS[t.kind].model === 'sonnet')).toBe(true)
    expect(KINDS.contract.model).toBeNull()
  })

  it('refuses an unknown rule, a name that is not a folder name and a second feature of one name', () => {
    startBuild(root, { destination: 'D' })
    refuses(() => addFeature(root, 'bookings', { rules: ['R1'] }), /There is no R1/)
    addRule(root, 'one')
    refuses(() => addFeature(root, 'Bookings', { rules: ['R1'] }), /folder name/)
    addFeature(root, 'bookings', { rules: ['R1'] })
    refuses(() => addFeature(root, 'bookings', { rules: ['R1'] }), /already/)
    refuses(() => addTicket(root, 'nonsense', 'x'), /Unknown ticket kind/)
    refuses(() => addTicket(root, 'fix', 'x', { after: ['T99'] }), /no ticket T99/)
  })

  it('a ticket of a later phase, or one still waiting, is not offered and cannot be done', () => {
    startBuild(root, { destination: 'D' })
    addRule(root, 'one')
    addFeature(root, 'bookings', { rules: ['R1'] })
    expect(next(root)).toContain('### T1 · question · model: haiku')
    refuses(() => done(root, 'T3', report(['R1: not built: x'])), /waits on T2/)
    refuses(() => done(root, 'T2', '', { run: ok }), /waits on T1/)
  })
})

describe('done checks the report', () => {
  const ticket = { id: 'T3', rules: ['R1', 'R2'] }
  beforeEach(() =>
    write('tests/a.test.ts', "it('R1: holds two', () => {})\nit('R2: on the hour', () => {})\n")
  )

  it('refuses a missing test file, a missing test name, a rule with nothing and a line it cannot read', () => {
    expect(reportProblems(root, ticket, '')).toHaveLength(1)
    expect(
      reportProblems(
        root,
        ticket,
        report(['R1: tests/missing.test.ts:R1: holds two', 'R2: not built: later'])
      )
    ).toEqual(['R1: tests/missing.test.ts does not exist'])
    expect(
      reportProblems(
        root,
        ticket,
        report(['R1: tests/a.test.ts:R1: holds three', 'R2: not built: later'])
      )
    ).toEqual(['R1: tests/a.test.ts has no test named "R1: holds three"'])
    const nothing = reportProblems(root, ticket, report(['R1: tests/a.test.ts:R1: holds two']))
    expect(nothing).toHaveLength(1)
    expect(nothing[0]).toMatch(/^R2 has no line/)
    expect(reportProblems(root, ticket, report(['R1: it works', 'R2: not built:']))).toHaveLength(2)
    expect(
      reportProblems(root, ticket, report(['R1: ../outside.test.ts:x', 'R2: not built: later']))
    ).toEqual(['R1: ../outside.test.ts is outside this checkout'])
  })

  it('accepts a test by file and name, and not built with a reason', () => {
    expect(
      reportProblems(
        root,
        ticket,
        report(['- R1: `tests/a.test.ts:R1: holds two`', 'R2: not built: the person dropped it'])
      )
    ).toEqual([])
    // Only the Rules section is read when there is one.
    expect(
      reportProblems(
        root,
        ticket,
        `R1: nonsense above\n${report(['R1: tests/a.test.ts:R1: holds two', 'R2: tests/a.test.ts:R2: on the hour'])}`
      )
    ).toEqual([])
  })

  it('records the ticket and its report only when the check passes', () => {
    toBuild()
    write('tests/b.test.ts', "it('R1: two', () => {})\n")
    refuses(
      () => done(root, 'T3', report(['R1: tests/b.test.ts:R1: three'])),
      /T3 is not done:\nR1: tests\/b.test.ts has no test named/
    )
    expect(ticketOf('T3').status).toBe('open')
    done(root, 'T3', report(['R1: tests/b.test.ts:R1: two']))
    const t3 = ticketOf('T3')
    expect(t3.status).toBe('done')
    expect(t3.coverage).toEqual({
      R1: { tests: [{ file: 'tests/b.test.ts', name: 'R1: two' }], notBuilt: [] },
    })
    expect(existsSync(path.join(root, '.rocketflare/build/reports/T3.md'))).toBe(true)
    refuses(() => done(root, 'T3', report(['R1: tests/b.test.ts:R1: two'])), /already done/)
  })
})

describe('the brief', () => {
  it('names the rules, the contract, the model and the last step', () => {
    toBuild()
    const state = st()
    const brief = briefFor(state, ticketOf('T3'))
    expect(brief).toContain('R1. A member holds two bookings at most.')
    expect(brief).toContain('packages/shared/src/bookings/')
    expect(brief).toContain('model: sonnet')
    expect(brief).toContain('pnpm map done T3')
    expect(brief).toContain('.claude/rules/kit/api.md')
    expect(briefFor(state, ticketOf('T1'))).not.toContain('packages/shared/src/bookings/')
  })
})

describe('the sentence walk', () => {
  it('splits paragraphs, list items and sentences, joining wrapped lines', () => {
    const text =
      'An app for the workshop. Members book\nthe lathe by the hour!\n\n- Stewards unlock it\n- Who sweeps up?\n\n<!-- said x -->\nDone.\n'
    expect(sentences(text)).toEqual([
      'An app for the workshop.',
      'Members book the lathe by the hour!',
      'Stewards unlock it',
      'Who sweeps up?',
      'Done.',
    ])
  })
})

describe('the state file', () => {
  it('a lock older than a minute is broken; a fresh one is waited on, then refused', () => {
    startBuild(root, { destination: 'D' })
    const lock = path.join(root, LOCK_FILE)
    writeFileSync(lock, '')
    expect(() => withLock(root, () => 1, { waitMs: 100 })).toThrow(/held by another/)
    const old = new Date(Date.now() - 61_000)
    utimesSync(lock, old, old)
    expect(withLock(root, () => 'ran')).toBe('ran')
    expect(existsSync(lock)).toBe(false)
  })

  it('writes through a temporary file and a rename, leaving no temporary file', () => {
    startBuild(root, { destination: 'D' })
    for (let i = 0; i < 5; i++) addRule(root, `rule ${i}`)
    expect(readdirSync(path.join(root, '.rocketflare/build')).sort()).toEqual([
      'request.md',
      'state.json',
    ])
    expect(st().rules).toHaveLength(5)
  })
})

describe('the command', () => {
  // `map.mjs` works on the repository it sits in, so it runs from a copy inside the throwaway one:
  // run in place it would open a build in the app these tests run over, and read that app's design.
  const cli = (...args: string[]) => {
    const copy = path.join(root, 'packages/kit-tools')
    if (!existsSync(copy)) {
      for (const dir of ['bin', 'src']) {
        cpSync(path.join(KIT_TOOLS, dir), path.join(copy, dir), { recursive: true })
      }
    }
    return spawnSync(process.execPath, [path.join(copy, 'bin/map.mjs'), ...args], {
      encoding: 'utf8',
      input: '',
    })
  }

  it('--help exits 0; an unknown verb or flag exits 2; --stage without a design names /rf-design', () => {
    expect(cli('--help').status).toBe(0)
    expect(cli('nonsense').status).toBe(2)
    expect(cli('start', 'D', '--bogus').status).toBe(2)
    expect(cli('feature', 'x').status).toBe(2)
    const stage = cli('start', '--stage', '1')
    expect(stage.status).toBe(1)
    expect(stage.stderr).toMatch(/rf-design/)
  })

  it('--stage opens the build in the repository the command sits in', () => {
    write('docs/design/04-stages.md', '## Stage 1: Bookings\n\n**Done when**:\n- A member books\n')
    expect(cli('start', '--stage', '1').status).toBe(0)
    expect(st().stage).toBe(1)
  })
})

describe('a stage of the design', () => {
  const stages = [
    '# Stages',
    '',
    '## Stage 1: Bookings',
    '',
    '**Goal**: members book equipment by the hour.',
    '',
    '**Done when**:',
    '- A member books a drill for Tuesday 10:00 and sees it on the day view',
    '- A second booking of the drill at 10:30 is refused',
    '',
    '**Decisions it depends on**: tenancy.',
    '',
    '## Stage 2: Repairs',
    '',
    '**Done when**:',
    '- An item under repair cannot be booked',
  ].join('\n')

  it('starts a build with the stage as destination, its checks as rules, the design as decisions', () => {
    write('docs/design/04-stages.md', stages)
    write(
      'docs/design/design.json',
      JSON.stringify({ tenancy: { mode: 'multi', why: 'one practice each' }, ai: 'off' })
    )
    const stage = stageFromDesign(root, 1)
    expect(stage.destination).toBe('Stage 1: Bookings — members book equipment by the hour.')
    expect(stage.rules).toEqual([
      'A member books a drill for Tuesday 10:00 and sees it on the day view',
      'A second booking of the drill at 10:30 is refused',
    ])
    expect(stage.request).not.toContain('Repairs')
    expect(stage.decisions.join('\n')).toContain('Tenancy: multi')
    const state = startBuild(root, stage)
    expect(state.rules.map(r => r.id)).toEqual(['R1', 'R2'])
    expect(readRequest(root)).toContain('Stage 1: Bookings')
    expect(stageFromDesign(root, 2).rules).toEqual(['An item under repair cannot be booked'])
  })

  it('holds the chart until the person is asked what else the stage must do, unless unattended', () => {
    write('docs/design/04-stages.md', stages)
    startBuild(root, stageFromDesign(root, 1))
    expect(st().stage).toBe(1)
    addFeature(root, 'bookings', { rules: ['R1', 'R2'] })
    expect(phaseUnmet(root, st(), 'chart')).toEqual([
      'the person has not been asked what else Stage 1 must do: ask, then pnpm map said "<their answer>"',
    ])
    expect(next(root)).toMatch(/Ask the person, in one question/)
    expect(phase()).toBe('chart')
    addSaid(root, 'Only an admin may cancel a booking.')
    expect(st().steps.asked).toBe(true)
    expect(phaseUnmet(root, st(), 'chart')).toEqual([])

    stopBuild(root, 'next case')
    startBuild(root, { ...stageFromDesign(root, 1), unattended: true })
    addFeature(root, 'bookings', { rules: ['R1', 'R2'] })
    expect(phaseUnmet(root, st(), 'chart')).toEqual([])
    expect(next(root)).not.toMatch(/Ask the person/)
  })

  it('refuses without a design, a stage, or its Done when', () => {
    refuses(() => stageFromDesign(root, 1), /rf-design/)
    write('docs/design/04-stages.md', stages)
    refuses(() => stageFromDesign(root, 3), /Stage 3/)
    write('docs/design/04-stages.md', '## Stage 1: Bare\n\n**Goal**: nothing to check.\n')
    refuses(() => stageFromDesign(root, 1), /Done when/)
  })
})
