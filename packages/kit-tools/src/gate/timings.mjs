/**
 * Where a gate or a test run spent its time, as one JSON line a part, for any CI or program to
 * collect. The format and its promises: the package's `README.md`, "Timings".
 *
 * Nothing here may fail, slow or change the run it describes: every write is one synchronous
 * append whose error is dropped, and a run that dies keeps the parts already written.
 */
import { randomUUID } from 'node:crypto'
import { closeSync, constants, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

export const TIMINGS_VERSION = 1
/** This checkout's last run, relative to its root (git-ignored). */
export const TIMINGS_FILE = '.test-results/timings.ndjson'
/** A second file to append to; a relative path is from the repository root. */
export const TIMINGS_FILE_ENV = 'RF_TIMINGS_FILE'
/** The key of the part a command runs inside, set by the gate for its steps. */
export const TIMINGS_PARENT_ENV = 'RF_TIMINGS_PARENT'
export const SLOWEST_TESTS = 50
export const TEXT_LIMIT = 300

const MASK = '<redacted>'
/** A shorter value is a word or a flag more often than a secret. */
const SECRET_LENGTH = 8
const SECRET_NAME =
  /(?:^|_)(?:KEY|TOKEN|SECRET|CREDENTIAL|PAT)S?$|SECRET|PASSWORD|PASSWD|PASSPHRASE|PRIVATE_KEY/i
const URL_PASSWORD = /[a-z][a-z0-9+.-]*:\/\/([^\s/:@]*):([^\s/]+)@/gi

const decoded = text => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The values of `env` no line may carry. */
function secretValues(env) {
  const values = new Set()
  const add = value => {
    if (value.length >= SECRET_LENGTH) values.add(value)
  }
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue
    const passwords = [...value.matchAll(URL_PASSWORD)]
    if (!passwords.length && !SECRET_NAME.test(name)) continue
    add(value)
    add(encodeURIComponent(value))
    // A key file's text: an error quotes a line of it.
    if (value.includes('\n')) for (const line of value.split('\n')) add(line.trim())
    for (const [, user, password] of passwords) {
      // `postgres:postgres@localhost`: the word itself is no secret.
      if (password === user) continue
      add(password)
      add(decoded(password))
    }
  }
  return [...values]
}

/**
 * What every free text goes through: no ANSI codes, no secret value of `env`, the first line that
 * says something, at most `TEXT_LIMIT` characters. In that order: a cut first would leave half a
 * secret that no longer matches.
 * @param {Record<string, string | undefined>} env
 * @returns {(text: unknown) => string}
 */
export function textCleaner(env) {
  // The longest first: a value that holds another is replaced whole.
  const values = secretValues(env).sort((a, b) => b.length - a.length)
  const secrets = values.length ? new RegExp(values.map(RegExp.escape).join('|'), 'g') : null
  return text => {
    const plain = stripVTControlCharacters(String(text ?? ''))
    const safe = secrets ? plain.replace(secrets, MASK) : plain
    const line = safe.split(/\r?\n/).find(l => l.trim()) ?? ''
    return line.trim().slice(0, TEXT_LIMIT).toWellFormed()
  }
}

/** The kit release the checkout is on, or undefined. */
function kitVersion(root) {
  try {
    const { kit } = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))
    return typeof kit?.version === 'string' ? kit.version : undefined
  } catch {
    return undefined
  }
}

/** One line of the file, its free text cleaned. */
function timingLine(part, clean) {
  const { key, parent = null, kind, name, started, ended, result, ...rest } = part
  return JSON.stringify({
    v: TIMINGS_VERSION,
    key,
    parent,
    kind,
    name: clean(name),
    start: Math.round(started),
    seconds: Math.max(0, Math.round(ended - started)) / 1000,
    result,
    ...rest,
    ...(rest.file === undefined ? {} : { file: clean(rest.file) }),
    // An empty message is left out.
    message: rest.message ? clean(rest.message) || undefined : undefined,
  })
}

/**
 * The timings of one process. Takes both variables out of `env`, so a command it starts writes to
 * the file only when handed `envFor`: a test that runs a gate of its own must not.
 * @param {string} root the repository root
 * @param {Record<string, string | undefined>} [env]
 */
export function openTimings(root, env = process.env) {
  const given = env[TIMINGS_FILE_ENV]
  const shared = given ? path.resolve(root, given) : null
  const inside = env[TIMINGS_PARENT_ENV] ?? ''
  const parent = /^[\w.-]{1,64}$/.test(inside) ? inside : null
  delete env[TIMINGS_FILE_ENV]
  delete env[TIMINGS_PARENT_ENV]

  const local = path.join(root, TIMINGS_FILE)
  const files = [...new Set([local, ...(shared ? [shared] : [])])]
  const broken = new Set()
  const run = randomUUID().slice(0, 8)
  let count = 0
  let clean = null
  const key = () => `${run}.${++count}`

  /** `text` in one append, so two processes' lines never mix. */
  function append(file, text, flags = 0) {
    let fd
    try {
      // Non-blocking: a pipe nobody reads would hold the run for ever.
      const append = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT
      fd = openSync(file, append | (constants.O_NONBLOCK ?? 0) | flags)
      // After a write that stopped half way (a full disk), the next starts on its own line.
      const bytes = Buffer.from(broken.has(file) ? `\n${text}` : text)
      broken.add(file)
      if (writeSync(fd, bytes) === bytes.length) broken.delete(file)
    } catch {
    } finally {
      try {
        if (fd !== undefined) closeSync(fd)
      } catch {}
    }
  }

  function write(parts) {
    try {
      if (!parts.length) return
      clean ??= textCleaner(env)
      const text = parts.map(part => `${timingLine(part, clean)}\n`).join('')
      for (const file of files) append(file, text)
    } catch {}
  }

  return {
    /** The key of the part this process runs inside, or null for an outermost run. */
    parent,
    key,
    write,
    /** An outermost run empties the local file; the shared one is only ever appended to. */
    startFresh() {
      try {
        mkdirSync(path.dirname(local), { recursive: true })
      } catch {}
      if (!parent && local !== shared) append(local, '', constants.O_TRUNC)
    },
    /** What a command that runs inside the part `key` is given. */
    envFor: key => ({
      [TIMINGS_PARENT_ENV]: key,
      ...(shared ? { [TIMINGS_FILE_ENV]: shared } : {}),
    }),
    /** A part that is starting: `end` writes its line, once. Without a parent, this process's own. */
    begin(part) {
      const own = part.parent === undefined
      const opened = {
        key: key(),
        started: Date.now(),
        ...(own ? { parent, ...(parent ? {} : { kit: kitVersion(root) }) } : {}),
        ...part,
      }
      let ended = false
      return {
        key: opened.key,
        end(result, extra = {}) {
          if (ended) return
          ended = true
          write([{ ...opened, ended: Date.now(), result, ...extra }])
        },
      }
    },
  }
}

/** The first line of a tool's output that names an error, or undefined. */
export function firstError(output) {
  return stripVTControlCharacters(String(output ?? ''))
    .split('\n')
    .find(line => /\berror\b/i.test(line))
}

/**
 * Each package's own time in a `pnpm -r <script>`, from the lines pnpm prints as it starts and
 * ends one (`apps/web typecheck$ …`, `apps/web typecheck: Done`).
 * @param {string} script
 * @param {(part: object) => void} onPart called with each as it ends, so a run that dies keeps them
 */
export function packageWatcher(script, onPart) {
  const at = ` ${script}`
  const decoder = new TextDecoder()
  const open = new Map()
  let rest = ''
  const close = (name, ended, result, message) => {
    const { started, error } = open.get(name)
    open.delete(name)
    onPart({ kind: 'package', name, started, ended, result, message: message ?? error })
  }
  function line(raw, now) {
    const text = stripVTControlCharacters(raw).trimEnd()
    const cut = text.indexOf(at)
    if (cut < 1) return
    const name = text.slice(0, cut)
    const said = text.slice(cut + at.length)
    if (said.startsWith('$ ')) open.set(name, { started: now })
    else if (!open.has(name) || !said.startsWith(': ')) return
    else if (said === ': Done') close(name, now, 'passed', '')
    else if (said === ': Failed') close(name, now, 'failed')
    else open.get(name).error ??= firstError(said.slice(2))
  }
  return {
    /** A piece of the run's output, as it arrives. */
    data(chunk, now = Date.now()) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
      rest = lines.pop() ?? ''
      for (const l of lines) line(l, now)
    },
    /** The run is over. A package still open was stopped by another's failure. */
    end(now = Date.now()) {
      if (rest) line(rest, now)
      for (const name of [...open.keys()]) {
        close(name, now, 'skipped', 'stopped before it ended: another package failed')
      }
    },
  }
}

const STATUS = { passed: 'passed', failed: 'failed' }

/**
 * One test run's parts below its suite, from Vitest's json report: the phases `stepTiming` tells
 * apart, each file inside the `files` phase, and the tests. `failed` tests are for writing now;
 * `tests` are all that ran, for `slowestTests` once every suite has ended.
 *
 * Vitest reports a test's length but not its start, so a test's start is the file's plus the tests
 * before it. A file is timed from its first test to its last, without its imports.
 * @param {{ suite: string, report: unknown, root: string, key: () => string,
 *   timing: { startup?: number, setup?: number, files?: number }, started: number, ended: number }} input
 */
export function suiteParts({ suite, report, root, key, timing, started, ended }) {
  const parts = []
  let from = started
  let filesPhase = null
  for (const name of ['startup', 'setup', 'files']) {
    const length = timing[name]
    if (length === undefined) break
    const phase = {
      key: key(),
      parent: suite,
      kind: 'phase',
      name,
      started: from,
      result: 'passed',
    }
    from = Math.min(ended, from + length)
    parts.push({ ...phase, ended: from })
    if (name === 'files') filesPhase = parts.at(-1)
  }
  const lower = filesPhase?.started ?? started
  const within = time => Math.min(ended, Math.max(lower, time))
  const results = Array.isArray(report?.testResults) ? report.testResults : []
  const tests = []
  for (const result of results) {
    const all = result.assertionResults ?? []
    const ran = all.filter(t => STATUS[t.status])
    const relative = path.relative(root, path.resolve(root, String(result.name)))
    const file = relative.startsWith('..') ? path.basename(relative) : relative
    const failed = result.status === 'failed'
    const messageOf = t => t?.failureMessages?.[0]
    // A file with no test that ran carries the run's own start.
    const begun = ran.length ? within(result.startTime) : lower
    const over = ran.length ? Math.max(begun, within(result.endTime)) : begun
    const part = {
      key: key(),
      parent: filesPhase?.key ?? suite,
      kind: 'file',
      name: file,
      started: begun,
      ended: over,
      result: failed ? 'failed' : ran.length ? 'passed' : 'skipped',
      file,
      message: failed ? result.message || messageOf(ran.find(messageOf)) : undefined,
      tests: ran.length,
    }
    parts.push(part)
    if (failed && filesPhase) filesPhase.result = 'failed'
    let next = begun
    for (const t of ran) {
      const length = Math.min(t.duration ?? 0, over - begun)
      const at = Math.min(next, over - length)
      next = at + length
      tests.push({
        kind: 'test',
        parent: part.key,
        name: t.fullName,
        started: at,
        ended: next,
        result: t.status,
        file,
        message: messageOf(t),
      })
    }
  }
  const failed = tests.filter(t => t.result === 'failed').map(t => ({ key: key(), ...t }))
  return {
    parts: [...parts, ...failed],
    tests,
    counts: { tests: tests.length, files: results.length },
  }
}

/** The `SLOWEST_TESTS` slowest of `tests`, less the failed ones, which are written already. */
export function slowestTests(tests, key) {
  return [...tests]
    .sort((a, b) => b.ended - b.started - (a.ended - a.started))
    .slice(0, SLOWEST_TESTS)
    .filter(t => t.result !== 'failed')
    .map(t => ({ key: key(), ...t }))
}
