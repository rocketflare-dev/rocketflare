/**
 * Each file's and test's outcome, handed from a Vitest run to the `pnpm test` that started it, for
 * the timings (`timings.mjs`). A Vite plugin, for a `vitest` config's `plugins`: it adds one silent
 * reporter to those the run already has. Naming a reporter in the config or on the command line
 * would replace Vitest's own choice, which depends on who runs it, and its `json` reporter prints.
 */
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** The folder each run writes its report to; unset, the plugin does nothing. */
export const RUN_REPORTS_ENV = 'RF_TEST_REPORTS'

const STATUS = { passed: 'passed', failed: 'failed', skipped: 'skipped', pending: 'skipped' }
const textOf = error => error?.stack || error?.message || ''

/** A test's name as Vitest's json reporter gives it: its suites' names, then its own. */
function fullName(test) {
  const names = [test.name]
  for (let at = test.parent; at?.type === 'suite'; at = at.parent) names.unshift(at.name)
  return names.join(' ')
}

/** One file, in the shape of the json reporter's `testResults`. */
function fileResult(module, runStart) {
  const tests = [...module.children.allTests()]
  const timed = tests.map(t => t.diagnostic()).filter(d => d !== undefined)
  const startTime = timed.length ? Math.min(...timed.map(d => d.startTime)) : runStart
  const suites = [...module.children.allSuites()]
  const error = [module, ...suites].flatMap(s => s.errors())[0]
  return {
    name: module.moduleId,
    status: module.state() === 'failed' ? 'failed' : 'passed',
    startTime,
    endTime: Math.max(startTime, ...timed.map(d => d.startTime + d.duration)),
    message: error?.message ?? '',
    assertionResults: tests.map(test => {
      const result = test.result()
      return {
        fullName: fullName(test),
        status: STATUS[result.state] ?? 'skipped',
        duration: test.diagnostic()?.duration,
        failureMessages: (result.errors ?? []).map(textOf),
      }
    }),
  }
}

/** @param {string} dir */
function silentReporter(dir) {
  let startTime = Date.now()
  return {
    onInit() {
      startTime = Date.now()
    },
    onTestRunEnd(modules) {
      try {
        const report = { startTime, testResults: modules.map(m => fileResult(m, startTime)) }
        writeFileSync(path.join(dir, `${randomUUID()}.json`), JSON.stringify(report))
      } catch {}
    },
  }
}

export function runReport() {
  return {
    name: 'kit:run-report',
    // Once a project: the first takes the variable, so the reporter is added once, and a Vitest a
    // test starts reports to nobody.
    configureVitest({ vitest }) {
      const dir = process.env[RUN_REPORTS_ENV]
      delete process.env[RUN_REPORTS_ENV]
      if (dir) vitest.config.reporters.push(silentReporter(dir))
    },
  }
}

/** The reports the runs of one step wrote to `dir`; one that does not parse is left out. */
export function readRunReports(dir) {
  const read = file => {
    try {
      return [JSON.parse(readFileSync(path.join(dir, file), 'utf8'))]
    } catch {
      return []
    }
  }
  try {
    return readdirSync(dir).flatMap(read)
  } catch {
    return []
  }
}
