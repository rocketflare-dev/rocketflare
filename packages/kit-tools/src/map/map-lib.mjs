/**
 * `pnpm map` (`packages/kit-tools/bin/map.mjs`): the build map a session follows, phase by phase.
 *
 * The build is a destination, the person's rules (`R<n>`), decisions, features and tickets
 * (`T<n>`), held in `.rocketflare/build/` (`./map-state.mjs`). It moves through the phases in
 * `PHASES`; `next` advances only when the current phase's check passes, and never offers a later
 * phase's work. Each check:
 *
 *   setup      `.rocketflare.json` `app` is set (the rename ran)
 *   chart      the map has a ticket; every rule sits in a ticket; every feature has its question;
 *              a stage build someone attends has a `said` (the person asked what else the stage
 *              must do: a design's "Done when" never holds every rule)
 *   contracts  each feature's `packages/shared/src/<feature>/` exists, and `done contract` passed
 *              `pnpm gate typecheck`
 *   build      every ticket is done
 *   integrate  `done integrate` passed the unit check; the app's README.md is its own
 *   verify     the last full gate passed on the current tree; every rule has a test or a reason;
 *              every sentence of `request.md` has a line in the sentence walk (`done walk`)
 *   report     `done report` gave the report; the build is then archived
 *
 * `done T<n>` is a subagent's last step: its report must give each of its rules a line, either
 * `R<n>: <file>:<test name>` (the file exists and contains the name: a grep, tests are not re-run)
 * or `R<n>: not built: <reason>`.
 *
 * Every function here takes the checkout's root and, where it runs a command, a `run` it is
 * handed, so the tests drive it over a temporary folder. Errors a person can act on are
 * `MapError`s, with the exit code the command uses.
 * Tests: `packages/kit-tools/tests/config/map-lib.test.ts`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readGateRecord, workingTree } from '../gate/gate-record.mjs'
import { readManifest } from '../repository/internal/manifest.mjs'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { briefFor, KINDS, TICKET_KINDS } from './map-briefs.mjs'
import {
  appendRequest,
  archiveBuild,
  buildOpen,
  openBuildLine,
  readRequest,
  readState,
  ruleCoverage,
  STATE_VERSION,
  statusLine,
  updateState,
  withLock,
  writeReport,
  writeState,
} from './map-state.mjs'

export { KINDS, openBuildLine, ruleCoverage, statusLine, TICKET_KINDS }

export const PHASES = Object.freeze([
  'setup',
  'chart',
  'contracts',
  'build',
  'integrate',
  'verify',
  'report',
])

export const TYPECHECK = Object.freeze(['gate', 'typecheck'])
export const UNIT_CHECK = Object.freeze([
  'test',
  'config',
  'packages/kit-testkit/checks/config/units.test.ts',
])

/**
 * The opening line of the kit's `README.md`, which the rename leaves in a copy's: while it is there,
 * the README describes the kit and not the app.
 */
export const KIT_README_LINE = 'The kit for agentic business applications'

/** True in an app whose `README.md` is still the kit's. */
export function readmeIsKits(root) {
  const file = path.join(root, 'README.md')
  if (!existsSync(file) || !readFileSync(file, 'utf8').includes(KIT_README_LINE)) return false
  return !isKitRepository(root)
}

export class MapError extends Error {
  /** @param {string} message @param {number} [code] */
  constructor(message, code = 1) {
    super(message)
    this.code = code
  }
}

/** Runs `pnpm <args>` in `root`, its output on this process's stderr; returns the exit status. */
export function runPnpm(root, args) {
  const r = spawnSync('pnpm', args, { cwd: root, stdio: ['ignore', 2, 2] })
  return r.status ?? 1
}

const phasesOf = state => (state.setup ? PHASES : PHASES.slice(1))
const phaseIndex = (state, phase) => phasesOf(state).indexOf(phase)
const isRuleId = id => /^R\d+$/.test(id)
const isTicketId = id => /^T\d+$/.test(id)

function needState(root) {
  const state = readState(root)
  if (!state) throw new MapError('No open build. Start one: pnpm map start "<destination>"')
  return state
}

// ---------------------------------------------------------------- opening and adding

/**
 * Opens a build. `request` is the person's words (default: the destination). Refuses while one
 * is open.
 * @param {string} root
 * @param {{ destination: string, request?: string, app?: boolean, unattended?: boolean, stage?: number, rules?: string[], decisions?: string[], now?: Date }} input
 */
export function startBuild(
  root,
  {
    destination,
    request,
    app = false,
    unattended = false,
    stage,
    rules = [],
    decisions = [],
    now = new Date(),
  }
) {
  if (!destination?.trim())
    throw new MapError('Give the destination: pnpm map start "<destination>"', 2)
  return withLock(root, () => {
    const open = readState(root)
    if (open || buildOpen(root)) {
      throw new MapError(
        open
          ? openBuildLine(open)
          : 'A build is open but its state.json cannot be read. pnpm map stop "<reason>" closes it.'
      )
    }
    const state = {
      version: STATE_VERSION,
      destination: destination.trim(),
      startedAt: now.toISOString(),
      setup: app,
      unattended,
      ...(stage !== undefined && { stage }),
      owner: null,
      phase: app ? 'setup' : 'chart',
      rules: rules.map((text, i) => ({ id: `R${i + 1}`, text })),
      decisions: decisions.map(text => ({ text, at: now.toISOString() })),
      features: [],
      tickets: [],
      steps: { integrate: null, walk: [], report: null },
    }
    if (app) {
      state.tickets.push({
        id: 'T1',
        kind: 'setup',
        goal: 'Rename the app',
        rules: [],
        after: [],
        status: 'open',
      })
    }
    writeState(root, state)
    appendRequest(root, request?.trim() || destination, { first: true })
    return state
  })
}

/**
 * A stage of the signed-off design as a build's start: its title and goal the destination, each
 * "Done when" check a rule, the stage's section the request, and the design's choices recorded as
 * decided. Reads `docs/design/04-stages.md` (`## Stage <n>: <title>`, a `Goal` line, a `Done when`
 * list) and `docs/design/design.json`.
 * @param {string} root
 * @param {number} n
 */
export function stageFromDesign(root, n) {
  const stagesPath = path.join(root, 'docs/design/04-stages.md')
  if (!existsSync(stagesPath))
    throw new MapError(
      'No docs/design/04-stages.md: run /rf-design first, or give the destination.'
    )
  const lines = readFileSync(stagesPath, 'utf8').split('\n')
  const head = new RegExp(`^#{2,3}\\s*Stage\\s+${n}\\b[\\s:.—–-]*(.*)$`, 'i')
  const at = lines.findIndex(l => head.test(l))
  if (at < 0) throw new MapError(`docs/design/04-stages.md has no "## Stage ${n}" heading.`)
  const level = lines[at].match(/^#+/)[0].length
  let end = lines.findIndex((l, i) => i > at && new RegExp(`^#{1,${level}}\\s`).test(l))
  if (end < 0) end = lines.length
  const section = lines.slice(at, end)
  const title = lines[at].match(head)[1].trim()
  const goalLine = section.find(l => /^\W*goal\W*:/i.test(l))
  const goal = goalLine ? goalLine.replace(/^\W*goal\W*:\s*/i, '').trim() : ''
  const rules = []
  const from = section.findIndex(l => /done when/i.test(l))
  if (from >= 0) {
    for (const l of section.slice(from + 1)) {
      const item = l.match(/^\s*(?:[-*]|\d+[.)]|- \[[ x]\])\s+(.*)$/)
      if (item) rules.push(item[1].replace(/^\[[ x]\]\s*/, '').trim())
      else if (rules.length && /^\s*\S/.test(l) && !/^\s{2,}/.test(l)) break
    }
  }
  if (!rules.length)
    throw new MapError(`Stage ${n} in docs/design/04-stages.md has no "Done when" list.`)
  const decisions = []
  const jsonPath = path.join(root, 'docs/design/design.json')
  if (existsSync(jsonPath)) {
    const d = JSON.parse(readFileSync(jsonPath, 'utf8'))
    if (d.tenancy?.mode)
      decisions.push(
        `Tenancy: ${d.tenancy.mode}${d.tenancy.why ? ` (${d.tenancy.why})` : ''} (design)`
      )
    if (d.signup?.mode) decisions.push(`Sign-up: ${d.signup.mode} (design)`)
    for (const r of d.roles ?? [])
      if (r.screen && r.kitRole)
        decisions.push(`Role "${r.screen}" is the kit's ${r.kitRole} (design)`)
    if (d.ai) decisions.push(`AI: ${d.ai} (design)`)
  }
  decisions.push(
    'Everything else in docs/design/ is decided: read 02-shape.md before asking the person'
  )
  return {
    destination: `Stage ${n}${title ? `: ${title}` : ''}${goal ? ` — ${goal}` : ''}`,
    request: section.join('\n').trim(),
    rules,
    decisions,
    stage: n,
  }
}

const nextId = (items, prefix) =>
  `${prefix}${items.reduce((n, i) => Math.max(n, Number(i.id.slice(1))), 0) + 1}`

/** Adds the person's rule, in their words. Returns its id. */
export function addRule(root, text) {
  if (!text?.trim())
    throw new MapError('Give the rule in the person’s words: pnpm map rule "<words>"', 2)
  let id = ''
  updateState(root, state => {
    id = nextId(state.rules, 'R')
    state.rules.push({ id, text: text.trim() })
    return state
  })
  return id
}

/** Appends a later answer of the person's to `request.md`. */
export function addSaid(root, text) {
  if (!text?.trim()) throw new MapError('Give the person’s words: pnpm map said "<words>"', 2)
  needState(root)
  withLock(root, () => appendRequest(root, text))
  updateState(root, state =>
    state.steps.asked ? null : { ...state, steps: { ...state.steps, asked: true } }
  )
}

/** Records a decision taken without the person (or with them). */
export function addDecision(root, text) {
  if (!text?.trim()) throw new MapError('Give the decision: pnpm map decided "<decision>"', 2)
  updateState(root, state => {
    state.decisions.push({ text: text.trim(), at: new Date().toISOString() })
    return state
  })
}

function checkRuleIds(state, rules) {
  for (const id of rules) {
    if (!isRuleId(id)) throw new MapError(`${id} is not a rule id (R1, R2…)`, 2)
    if (!state.rules.some(r => r.id === id))
      throw new MapError(`There is no ${id}. Add it: pnpm map rule "<words>"`)
  }
}

function checkAfterIds(state, after) {
  for (const id of after) {
    if (!isTicketId(id)) throw new MapError(`${id} is not a ticket id (T1, T2…)`, 2)
    if (!state.tickets.some(t => t.id === id)) throw new MapError(`There is no ticket ${id}`)
  }
}

/**
 * Adds a feature and its standard tickets: the question (which slots and example files), the
 * contract (the main session's), the server half, the UI half, and an agent or import ticket per
 * flag. The build tickets carry the feature's rules and wait on the contract, which waits on the
 * question. Returns the new tickets.
 * @param {string} root
 * @param {string} name a folder name: lowercase letters, digits and hyphens
 * @param {{ rules: string[], agent?: boolean, import?: boolean }} options
 */
export function addFeature(root, name, { rules, agent = false, import: withImport = false }) {
  if (!/^[a-z][a-z0-9-]*$/.test(name ?? '')) {
    throw new MapError(
      'A feature name is its folder name: lowercase letters, digits and hyphens (bookings, leave-requests)',
      2
    )
  }
  const added = []
  updateState(root, state => {
    if (state.features.some(f => f.name === name))
      throw new MapError(`Feature ${name} is already on the map`)
    checkRuleIds(state, rules)
    state.features.push({ name, rules, agent, import: withImport })
    const add = (kind, goal, ticketRules, after) => {
      const ticket = {
        id: nextId(state.tickets, 'T'),
        kind,
        goal,
        rules: ticketRules,
        after,
        status: 'open',
        feature: name,
      }
      state.tickets.push(ticket)
      added.push(ticket)
      return ticket.id
    }
    const question = add(
      'question',
      `Which slots and example files does a feature like ${name} use?`,
      [],
      []
    )
    const contract = add(
      'contract',
      `The contract for ${name}: its schemas, tables and migration`,
      [],
      [question]
    )
    add('server', `The server half of ${name}: its service, routes and API tests`, rules, [
      contract,
    ])
    add('ui', `The UI half of ${name}: its pages and their tests`, rules, [contract])
    if (agent) add('agent', `The agent of ${name}: its tools, prompt and tests`, rules, [contract])
    if (withImport)
      add(
        'import',
        `The import of ${name}: the job that reads the file and writes the records`,
        rules,
        [contract]
      )
    return state
  })
  return added
}

/**
 * Adds a ticket that is not part of a feature: a fix, a question, the brand.
 * @param {string} root
 * @param {string} kind one of `TICKET_KINDS`
 * @param {string} goal
 * @param {{ rules?: string[], after?: string[] }} [options]
 */
export function addTicket(root, kind, goal, { rules = [], after = [] } = {}) {
  if (!TICKET_KINDS.includes(kind))
    throw new MapError(`Unknown ticket kind ${kind}. Kinds: ${TICKET_KINDS.join(', ')}`, 2)
  if (!goal?.trim()) throw new MapError(`Give the goal: pnpm map ticket ${kind} "<goal>"`, 2)
  let ticket
  updateState(root, state => {
    checkRuleIds(state, rules)
    checkAfterIds(state, after)
    ticket = {
      id: nextId(state.tickets, 'T'),
      kind,
      goal: goal.trim(),
      rules,
      after,
      status: 'open',
    }
    state.tickets.push(ticket)
    return state
  })
  return ticket
}

// ---------------------------------------------------------------- reports

/**
 * The rule lines of a report: `R<n>: <file>:<test name>` or `R<n>: not built: <reason>`. Only the
 * `## Rules` section is read when the report has one.
 * @param {string} text
 * @returns {Map<string, Array<{ file: string, name: string } | { notBuilt: string } | { bad: string }>>}
 */
export function parseRuleLines(text) {
  let lines = text.split('\n')
  const heading = lines.findIndex(l => /^#+\s*rules\b/i.test(l.trim()))
  if (heading >= 0) {
    const end = lines.findIndex((l, i) => i > heading && /^#+\s/.test(l.trim()))
    lines = lines.slice(heading + 1, end === -1 ? undefined : end)
  }
  const out = new Map()
  for (const line of lines) {
    const m = /^\s*(?:[-*]\s+)?\**(R\d+)\**\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const rest = m[2].trim().replace(/^`|`$/g, '')
    let entry
    const notBuilt = /^not built\s*:\s*(.*)$/i.exec(rest)
    const test = /^(\S+?\.(?:test|spec)\.[cm]?[jt]sx?)`?\s*:\s*(.+)$/.exec(rest)
    if (notBuilt) entry = notBuilt[1].trim() ? { notBuilt: notBuilt[1].trim() } : { bad: rest }
    else if (test)
      entry = {
        file: test[1].replace(/^`/, ''),
        name: test[2].trim().replace(/^[`'"]|[`'"]$/g, ''),
      }
    else entry = { bad: rest }
    out.set(m[1], [...(out.get(m[1]) ?? []), entry])
  }
  return out
}

/**
 * What is wrong with a ticket's report, one line each; empty when `done` may record it.
 * @param {string} root
 * @param {{ id: string, rules?: string[] }} ticket
 * @param {string} text
 */
export function reportProblems(root, ticket, text) {
  if (!text.trim())
    return [`The report is empty. Pipe it in: pnpm map done ${ticket.id} <<'EOF' … EOF`]
  const parsed = parseRuleLines(text)
  const problems = []
  for (const id of ticket.rules ?? []) {
    const entries = parsed.get(id)
    if (!entries?.length) {
      problems.push(
        `${id} has no line. Give it ${id}: <test file>:<test name>, or ${id}: not built: <reason>`
      )
      continue
    }
    for (const e of entries) {
      if ('bad' in e) {
        problems.push(
          `${id}: "${e.bad}" is neither <test file>:<test name> nor not built: <reason>`
        )
        continue
      }
      if ('notBuilt' in e) continue
      const file = path.resolve(root, e.file)
      const rel = path.relative(root, file)
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        problems.push(`${id}: ${e.file} is outside this checkout`)
      } else if (!existsSync(file)) {
        problems.push(`${id}: ${e.file} does not exist`)
      } else if (!readFileSync(file, 'utf8').includes(e.name)) {
        problems.push(`${id}: ${e.file} has no test named "${e.name}"`)
      }
    }
  }
  return problems
}

/** The coverage a checked report records: for each of the ticket's rules, its tests and reasons. */
function coverageOf(root, ticket, text) {
  const parsed = parseRuleLines(text)
  const out = {}
  for (const id of ticket.rules ?? []) {
    const entries = parsed.get(id) ?? []
    out[id] = {
      tests: entries
        .filter(e => 'file' in e)
        .map(e => ({ file: path.relative(root, path.resolve(root, e.file)), name: e.name })),
      notBuilt: entries.filter(e => 'notBuilt' in e).map(e => e.notBuilt),
    }
  }
  return out
}

// ---------------------------------------------------------------- done

const offered = (state, ticket) =>
  ticket.status === 'open' &&
  phaseIndex(state, KINDS[ticket.kind].phase) <= phaseIndex(state, state.phase) &&
  ticket.after.every(id => state.tickets.find(t => t.id === id)?.status === 'done')

/**
 * `done <what>`: a ticket (`T<n>`), or a step: `contract`, `integrate`, `walk`, `report`.
 * Returns the lines to print. Throws a `MapError` naming what to fix when it refuses.
 * @param {string} root
 * @param {string} what
 * @param {string} text the report, or the walk's lines, from stdin
 * @param {{ run?: (args: readonly string[]) => number, now?: Date }} [options]
 */
export function done(
  root,
  what,
  text,
  { run = args => runPnpm(root, args), now = new Date() } = {}
) {
  const state = needState(root)
  if (what === 'contract') return doneContracts(root, state, run)
  if (what === 'integrate') return doneIntegrate(root, state, run, now)
  if (what === 'walk') return doneWalk(root, state, text)
  if (what === 'report') return doneReport(root, state, text, now)
  if (!isTicketId(what))
    throw new MapError(
      `done takes a ticket (T1) or contract, integrate, walk, report; not ${what}`,
      2
    )
  const ticket = state.tickets.find(t => t.id === what)
  if (!ticket) throw new MapError(`There is no ticket ${what}`)
  if (ticket.status === 'done') throw new MapError(`${what} is already done`)
  if (!offered(state, ticket)) {
    const waiting = ticket.after.filter(
      id => state.tickets.find(t => t.id === id)?.status !== 'done'
    )
    throw new MapError(
      waiting.length
        ? `${what} waits on ${waiting.join(', ')}`
        : `${what} is ${KINDS[ticket.kind].phase} work; the build is in phase ${state.phase}`
    )
  }
  if (ticket.kind === 'contract') {
    contractProblems(root, [ticket], run)
  } else {
    const problems = reportProblems(root, ticket, text)
    if (problems.length) throw new MapError([`${what} is not done:`, ...problems].join('\n'))
  }
  markDone(root, [ticket.id], text, now)
  return [`${what} is done.`]
}

function contractProblems(root, tickets, run) {
  const missing = tickets
    .filter(t => t.feature && !existsSync(path.join(root, 'packages/shared/src', t.feature)))
    .map(t => `packages/shared/src/${t.feature}/ does not exist`)
  if (missing.length) throw new MapError(['The contract is not done:', ...missing].join('\n'))
  if (run(TYPECHECK) !== 0)
    throw new MapError(
      'The contract is not done: pnpm gate typecheck fails. Fix it, then run this again.'
    )
}

function markDone(root, ids, text, now) {
  updateState(root, state => {
    for (const id of ids) {
      const ticket = state.tickets.find(t => t.id === id)
      if (!ticket || ticket.status === 'done')
        throw new MapError(`${id} changed while this ran; run it again`)
      ticket.status = 'done'
      ticket.doneAt = now.toISOString()
      ticket.coverage = coverageOf(root, ticket, text)
    }
    return state
  })
  if (text.trim()) for (const id of ids) writeReport(root, id, text)
}

function doneContracts(root, state, run) {
  if (phaseIndex(state, state.phase) < phaseIndex(state, 'contracts')) {
    throw new MapError(`Contracts come after the chart; the build is in phase ${state.phase}`)
  }
  const open = state.tickets.filter(t => t.kind === 'contract' && offered(state, t))
  if (!open.length) {
    const waiting = state.tickets.filter(t => t.kind === 'contract' && t.status === 'open')
    throw new MapError(
      waiting.length
        ? `The contract waits on ${[...new Set(waiting.flatMap(t => t.after))].join(', ')}`
        : 'No contract ticket is open.'
    )
  }
  contractProblems(root, open, run)
  markDone(
    root,
    open.map(t => t.id),
    '',
    new Date()
  )
  return [`${open.map(t => t.id).join(', ')} done: the contract typechecks.`]
}

function doneIntegrate(root, state, run, now) {
  if (state.phase !== 'integrate')
    throw new MapError(`The build is in phase ${state.phase}, not integrate`)
  if (run(UNIT_CHECK) !== 0)
    throw new MapError(
      'Not integrated: the unit check fails. Fix what it names, then run this again.'
    )
  updateState(root, s => {
    s.steps.integrate = now.toISOString()
    return s
  })
  return ['Integrated: the unit check passes.']
}

function doneReport(root, state, text, now) {
  if (state.phase !== 'report')
    throw new MapError(`The build is in phase ${state.phase}, not report`)
  if (!text.trim())
    throw new MapError("The report is empty. Pipe it in: pnpm map done report <<'EOF' … EOF")
  writeReport(root, 'report', text)
  const archived = withLock(root, () => {
    const s = readState(root)
    s.steps.report = now.toISOString()
    s.finishedAt = now.toISOString()
    writeState(root, s)
    return archiveBuild(root, s, { date: now })
  })
  return [`Build finished. Its record: ${archived}/`]
}

// ---------------------------------------------------------------- the sentence walk

/**
 * `request.md` split into sentences: blank lines and list items start a new one, wrapped lines
 * join, and each piece splits after `.`, `!` or `?`. The marker comments `said` writes are skipped.
 */
export function sentences(text) {
  const items = []
  let current = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || /^<!--.*-->$/.test(line)) {
      current = null
      continue
    }
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (item || current === null) {
      current = { text: item ? item[1] : line.replace(/^#+\s*/, '') }
      items.push(current)
    } else {
      current.text += ` ${line}`
    }
  }
  return items
    .flatMap(i => i.text.split(/(?<=[.!?])\s+(?=\S)/))
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * The walk's lines, `S<n>: R2` (several: `S<n>: R1, R3`) or `S<n>: not a rule`, checked against
 * the request's sentences. Returns the problems and the entries to record.
 */
export function walkProblems(state, request, text) {
  const list = sentences(request)
  const lines = new Map()
  const problems = []
  for (const raw of text.split('\n')) {
    const m = /^\s*(?:[-*]\s+)?S(\d+)\s*:\s*(.+)$/.exec(raw)
    if (m) lines.set(Number(m[1]), m[2].trim())
  }
  const entries = []
  list.forEach((sentence, i) => {
    const n = i + 1
    const answer = lines.get(n)
    if (!answer) {
      problems.push(`S${n} has no line: "${sentence}"`)
      return
    }
    if (/^not a rule\b/i.test(answer)) {
      entries.push({ sentence, answer })
      return
    }
    const ids = answer.split(/[\s,]+/).filter(Boolean)
    const unknown = ids.filter(id => !state.rules.some(r => r.id === id))
    if (!ids.length || unknown.length) {
      problems.push(`S${n}: "${answer}" names no rule on the map. Give R<n> or not a rule`)
      return
    }
    entries.push({ sentence, answer: ids.join(', ') })
  })
  return { problems, entries }
}

function doneWalk(root, state, text) {
  if (state.phase !== 'verify')
    throw new MapError(`The sentence walk is in verify; the build is in phase ${state.phase}`)
  const { problems, entries } = walkProblems(state, readRequest(root), text)
  if (problems.length)
    throw new MapError(['The sentence walk is not done:', ...problems].join('\n'))
  updateState(root, s => {
    s.steps.walk = entries
    return s
  })
  return [`The sentence walk is done: ${entries.length} sentences.`]
}

// ---------------------------------------------------------------- the phase checks

/**
 * The unmet lines of one phase's check; empty when it passes.
 * @param {string} root
 * @param {any} state
 * @param {string} phase
 */
export function phaseUnmet(root, state, phase) {
  const out = []
  if (phase === 'setup') {
    let manifest = null
    try {
      manifest = readManifest(root).manifest
    } catch (error) {
      return [`.rocketflare.json cannot be read: ${error instanceof Error ? error.message : error}`]
    }
    if (!manifest) out.push('there is no .rocketflare.json')
    else if (isKitRepository(manifest))
      out.push('.rocketflare.json has no app yet: the rename has not run')
  } else if (phase === 'chart') {
    if (!state.tickets.some(t => t.kind !== 'setup')) out.push('the map has no ticket yet')
    for (const r of state.rules) {
      if (!state.tickets.some(t => t.rules.includes(r.id))) out.push(`${r.id} is in no ticket`)
    }
    for (const f of state.features) {
      if (!state.tickets.some(t => t.kind === 'question' && t.feature === f.name))
        out.push(`feature ${f.name} has no question ticket`)
    }
    if (state.stage !== undefined && !state.unattended && !state.steps.asked)
      out.push(
        `the person has not been asked what else Stage ${state.stage} must do: ask, then pnpm map said "<their answer>"`
      )
  } else if (phase === 'contracts') {
    for (const f of state.features) {
      if (!existsSync(path.join(root, 'packages/shared/src', f.name)))
        out.push(`packages/shared/src/${f.name}/ does not exist`)
    }
    for (const t of state.tickets) {
      if (t.kind === 'contract' && t.status !== 'done')
        out.push(`${t.id} (contract) is not done: pnpm map done contract`)
    }
  } else if (phase === 'build') {
    for (const t of state.tickets)
      if (t.status !== 'done') out.push(`${t.id} (${t.kind}) is not done`)
  } else if (phase === 'integrate') {
    if (!state.steps.integrate) out.push('the unit check has not passed: pnpm map done integrate')
    if (readmeIsKits(root))
      out.push(`README.md is still the kit's ("${KIT_README_LINE}…"): write the app's own`)
  } else if (phase === 'verify') {
    const record = /** @type {any} */ (readGateRecord(root))
    const now = workingTree(root)
    if (!record) out.push('no full gate has passed in this checkout: run pnpm gate')
    else if ('error' in now) out.push(`the tree cannot be read: ${now.error}`)
    else if (record.tree !== now.tree)
      out.push('the last full gate passed on another tree: run pnpm gate')
    const { tests, reasons } = ruleCoverage(state)
    for (const r of state.rules) {
      if (!tests.get(r.id).length && !reasons.get(r.id).length)
        out.push(`${r.id} has no test and no not-built reason`)
    }
    const walked = new Set((state.steps.walk ?? []).map(e => e.sentence))
    sentences(readRequest(root)).forEach((s, i) => {
      if (!walked.has(s)) out.push(`S${i + 1} has no line in the sentence walk: pnpm map done walk`)
    })
  } else if (phase === 'report') {
    if (!state.steps.report) out.push("the report is not given: pnpm map done report <<'EOF' … EOF")
  }
  return out
}

/** `check`: the unmet criteria for finishing, from the current phase on, one line each. */
export function check(root) {
  const state = readState(root)
  if (!state) return { open: false, lines: [] }
  const phases = phasesOf(state)
  const lines = phases
    .slice(phases.indexOf(state.phase))
    .flatMap(phase => phaseUnmet(root, state, phase).map(line => `${phase}: ${line}`))
  return { open: true, lines }
}

// ---------------------------------------------------------------- next

/**
 * `next`: advances through every phase whose check passes, then prints the current phase's
 * instructions, or every unblocked ticket's brief.
 * @param {string} root
 * @returns {string}
 */
export function next(root) {
  for (;;) {
    const state = needState(root)
    const unmet = phaseUnmet(root, state, state.phase)
    if (unmet.length || state.phase === 'report') return render(root, state, unmet)
    const phases = phasesOf(state)
    const to = phases[phases.indexOf(state.phase) + 1]
    updateState(root, s => (s.phase === state.phase ? { ...s, phase: to } : null))
  }
}

const COMMANDS = [
  'pnpm map rule "<the person’s words>"      one rule, in their words',
  'pnpm map feature <name> --rules R1,R2 [--agent] [--import]',
  'pnpm map ticket <kind> "<goal>" [--rules R1] [--after T3]',
  'pnpm map decided "<decision>"             a decision, with why',
  'pnpm map said "<the person’s words>"      a later answer',
]

function briefs(state, kinds) {
  const ready = state.tickets.filter(t => offered(state, t) && kinds.includes(t.kind))
  if (!ready.length) return []
  const subagents = ready.filter(t => KINDS[t.kind].model)
  const out = []
  if (subagents.length) {
    out.push(
      '',
      subagents.length > 1
        ? `Start these ${subagents.length} tickets together, one subagent each, in one message, each with its brief as written:`
        : 'Start this ticket as a subagent, with its brief as written:'
    )
  }
  for (const t of ready) out.push('', briefFor(state, t))
  return out
}

function unmetBlock(unmet) {
  return unmet.length ? ['', 'Not done yet:', ...unmet.map(l => `- ${l}`)] : []
}

function render(root, state, unmet) {
  const out = [`Phase: ${state.phase}. Destination: ${state.destination}`]
  if (state.phase === 'setup') {
    out.push('', 'Set the app up first: the rename. Nothing else starts until it lands.')
    out.push(...briefs(state, ['setup']))
  } else if (state.phase === 'chart') {
    out.push(
      '',
      state.unattended
        ? 'Chart the map. Nobody is there to ask: decide each open question yourself and record it.'
        : 'Chart the map. When the request says the person is around, ask with AskUserQuestion, one question at a time; otherwise decide and record each decision.',
      'Each rule in the person’s words, never paraphrased. Each feature gets its standard tickets; anything else is a ticket of its own.',
      ...(state.stage !== undefined && !state.unattended
        ? [
            `The rules so far are Stage ${state.stage}'s "Done when". Ask the person, in one question, what else it must do or never do: who may do what, limits, what happens when it goes wrong. Record their answer with pnpm map said, and each rule in it with pnpm map rule.`,
          ]
        : []),
      '',
      ...COMMANDS.map(c => `  ${c}`)
    )
    out.push(...briefs(state, ['question']))
  } else if (state.phase === 'contracts') {
    out.push(
      '',
      'Write each feature’s contract yourself: the schemas in packages/shared/src/<feature>/, the tables, the migration. Read .claude/rules/kit/domains.md and database.md.',
      'Then: pnpm map done contract (it runs pnpm gate typecheck).'
    )
    out.push(...briefs(state, ['question', 'contract']))
  } else if (state.phase === 'build') {
    out.push(...briefs(state, TICKET_KINDS))
    const waiting = state.tickets.filter(t => t.status === 'open' && !offered(state, t))
    if (waiting.length)
      out.push('', `Waiting: ${waiting.map(t => `${t.id} (on ${t.after.join(', ')})`).join('; ')}`)
    out.push('', 'Wait for every subagent, then pnpm map next.')
  } else if (state.phase === 'integrate') {
    out.push(
      '',
      'Integrate: wire each new domain into the app’s lists (src/app.ts and its twins), then run the unit check (.claude/rules/kit/domains.md, "The check").',
      'Then pnpm gate --changed (lint, typecheck and the tests the build reaches) until it passes, and pnpm map done integrate (it runs the unit check).',
      ...(isKitRepository(root)
        ? []
        : [
            '',
            'Then write down what the next session needs, each fact in one place (.claude/rules/kit/code-quality.md, "Where an app’s facts go"):',
            '- What this build decided that its code does not show goes in apps/web/src/<feature>/CLAUDE.md: the rules and why, the traps. The root CLAUDE.md gets one line for a new domain, and no more.',
            '- README.md is for a person who has never seen the app, about 80 lines at most: what it is and who uses it, what works today, how to run and deploy it. Add what this build brought in a line or two; link to SETUP.md, docs/DEPLOY.md and docs/design/, never repeat them. The kit’s pitch, install steps and feature list go; one line names the kit it is built on, with its link (`kit.repo` in .rocketflare.json).',
          ])
    )
  } else if (state.phase === 'verify') {
    out.push(
      '',
      'Run the full pnpm gate. After a failure, fix it with pnpm gate --failed until that passes, then the full pnpm gate once more: only a full pass counts. Then walk the request, sentence by sentence:',
      ''
    )
    out.push('Rules:', ...state.rules.map(r => `  ${r.id}. ${r.text}`), '', 'Sentences:')
    out.push(...sentences(readRequest(root)).map((s, i) => `  S${i + 1}. ${s}`))
    out.push(
      '',
      'Give each sentence a line, the rule that covers it or not a rule, and pipe them in:',
      "  pnpm map done walk <<'EOF'",
      '  S1: R1',
      '  S2: not a rule',
      '  EOF',
      'A sentence that is a rule with no R<n>: add it (pnpm map rule), build it, then walk again.'
    )
  } else if (state.phase === 'report') {
    out.push(
      '',
      "Fill in this report, then pipe it in: pnpm map done report <<'EOF' … EOF",
      '',
      reportSkeleton(state)
    )
    return out.join('\n')
  }
  out.push(...unmetBlock(unmet))
  if (state.phase !== 'build') out.push('', 'Then: pnpm map next')
  return out.join('\n')
}

/** The report's skeleton, from the state: the rules with their tests, the reasons, the decisions. */
export function reportSkeleton(state) {
  const { tests, reasons } = ruleCoverage(state)
  const out = [`# ${state.destination}`, '', '## Rules']
  for (const r of state.rules) {
    const t = tests.get(r.id)
    out.push(`- ${r.id}. ${r.text}`)
    if (t.length) for (const x of t) out.push(`  - ${x.file}: ${x.name}`)
    else out.push(`  - not built: ${reasons.get(r.id).join('; ')}`)
  }
  out.push(
    '',
    '## Decisions',
    ...(state.decisions.length ? state.decisions.map(d => `- ${d.text}`) : ['- none'])
  )
  out.push('', '## Tickets', ...state.tickets.map(t => `- ${t.id} ${t.kind}: ${t.goal}`))
  out.push('', '## How to try it', '- <what the person opens, and what they see>')
  return out.join('\n')
}

// ---------------------------------------------------------------- stop

/** `stop`: closes the build early, with its reason, and archives it. Returns the archive's path. */
export function stopBuild(root, reason, { now = new Date() } = {}) {
  if (!reason?.trim()) throw new MapError('Give the reason: pnpm map stop "<reason>"', 2)
  if (!buildOpen(root)) throw new MapError('No open build.')
  return withLock(root, () => {
    const state = readState(root) ?? { destination: 'build' }
    state.stoppedAt = now.toISOString()
    state.stopReason = reason.trim()
    writeState(root, state)
    return archiveBuild(root, state, { date: now })
  })
}
