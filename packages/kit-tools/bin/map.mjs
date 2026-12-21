#!/usr/bin/env node
/**
 * `pnpm map`: the build map a session follows, phase by phase. Every decision is in
 * `src/map/map-lib.mjs`; this file reads the arguments and stdin and prints.
 *
 * Exit codes: 0 ok · 1 refused, or `check` with criteria unmet · 2 usage.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addDecision,
  addFeature,
  addRule,
  addSaid,
  addTicket,
  check,
  done,
  MapError,
  next,
  stageFromDesign,
  startBuild,
  stopBuild,
  TICKET_KINDS,
} from '../src/map/map-lib.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const USAGE = `usage: pnpm map <verb> …

  start "<destination>" [--app] [--unattended]   open a build; the person's words on stdin (default: the destination)
  start --stage N [--unattended]                open a build for stage N of docs/design: its "Done when" are the rules
                                                --app adds the setup phase; --unattended: nobody between turns
  rule "<the person's words>"                   add a rule, R<n>
  said "<the person's words>"                   append a later answer to the request
  decided "<decision>"                          record a decision
  feature <name> --rules R1,R2 [--agent] [--import]
                                                add a feature's tickets: question, contract, server, ui (+ agent, import)
  ticket <kind> "<goal>" [--rules R1] [--after T3]
                                                add a ticket; kinds: ${TICKET_KINDS.join(', ')}
  next                                          the current phase's instructions, or every ready ticket's brief
  done <T<n>|contract|integrate|walk|report>    record it done; a report or the walk's lines on stdin
  check                                         the unmet criteria for finishing; exit 1 while any remain
  stop "<reason>"                               close the build early

The build lives in .rocketflare/build/; a finished or stopped one moves to .rocketflare/builds/.`

/** The flags each verb takes: true for a switch, false for one that takes a value. */
const FLAGS = {
  start: { '--app': true, '--unattended': true, '--stage': false },
  rule: {},
  said: {},
  decided: {},
  feature: { '--rules': false, '--agent': true, '--import': true },
  ticket: { '--rules': false, '--after': false },
  next: {},
  done: {},
  check: {},
  stop: {},
}
const POSITIONALS = {
  start: 1,
  rule: 1,
  said: 1,
  decided: 1,
  feature: 1,
  ticket: 2,
  next: 0,
  done: 1,
  check: 0,
  stop: 1,
}

function usage(message) {
  console.error(`${message}\n\n${USAGE}`)
  process.exit(2)
}

function parse(argv) {
  if (argv.includes('--help') || argv.includes('-h') || argv.length === 0) {
    console.log(USAGE)
    process.exit(0)
  }
  const [verb, ...rest] = argv
  if (!(verb in FLAGS)) usage(`Unknown verb: ${verb}`)
  const flags = {}
  const positionals = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const [name, inline] = arg.split(/=(.*)/s)
    if (!(name in FLAGS[verb])) usage(`Unknown flag for ${verb}: ${name}`)
    if (FLAGS[verb][name]) flags[name] = true
    else {
      const value = inline ?? rest[++i]
      if (value === undefined || value.startsWith('--')) usage(`${name} needs a value`)
      flags[name] = value
    }
  }
  // `start --stage N` takes its destination from the design, so no argument.
  const wanted = verb === 'start' && flags['--stage'] !== undefined ? 0 : POSITIONALS[verb]
  if (positionals.length !== wanted) {
    usage(
      `${verb} takes ${POSITIONALS[verb] || 'no'} argument${POSITIONALS[verb] === 1 ? '' : 's'}`
    )
  }
  return { verb, flags, positionals }
}

const list = value =>
  value
    ? String(value)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    : []

function stdin() {
  if (process.stdin.isTTY) return ''
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function run({ verb, flags, positionals }) {
  const [first, second] = positionals
  switch (verb) {
    case 'start': {
      const opts = { app: !!flags['--app'], unattended: !!flags['--unattended'] }
      if (flags['--stage'] !== undefined) {
        const n = Number(flags['--stage'])
        if (!Number.isInteger(n) || n < 1) usage('--stage needs a stage number')
        const state = startBuild(ROOT, { ...stageFromDesign(ROOT, n), ...opts })
        return `Build started: "${state.destination}", with ${state.rules.length} rules from its "Done when". Next: pnpm map next`
      }
      const state = startBuild(ROOT, { destination: first, request: stdin(), ...opts })
      return `Build started: "${state.destination}". Next: pnpm map next`
    }
    case 'rule':
      return `${addRule(ROOT, first)} added.`
    case 'said':
      addSaid(ROOT, first)
      return 'Added to the request.'
    case 'decided':
      addDecision(ROOT, first)
      return 'Decision recorded.'
    case 'feature': {
      if (flags['--rules'] === undefined) usage('feature needs --rules R1,R2')
      const tickets = addFeature(ROOT, first, {
        rules: list(flags['--rules']),
        agent: !!flags['--agent'],
        import: !!flags['--import'],
      })
      return `Feature ${first}: ${tickets.map(t => `${t.id} ${t.kind}`).join(', ')}.`
    }
    case 'ticket': {
      const t = addTicket(ROOT, first, second, {
        rules: list(flags['--rules']),
        after: list(flags['--after']),
      })
      return `${t.id} ${t.kind} added.`
    }
    case 'next':
      return next(ROOT)
    case 'done':
      return done(ROOT, first, first === 'contract' || first === 'integrate' ? '' : stdin()).join(
        '\n'
      )
    case 'check': {
      const result = check(ROOT)
      if (!result.open) return 'No open build.'
      if (result.lines.length) {
        console.log(result.lines.join('\n'))
        process.exit(1)
      }
      return 'Every criterion is met.'
    }
    case 'stop':
      return `Build stopped. Its record: ${stopBuild(ROOT, first)}/`
  }
}

try {
  console.log(run(parse(process.argv.slice(2))))
} catch (error) {
  if (error instanceof MapError) {
    console.error(error.message)
    process.exit(error.code)
  }
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
