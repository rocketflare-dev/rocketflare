/**
 * The deploy reads the startup figure (CONCEPTS §10, "Worker startup"). `pnpm run deploy[:staging]`,
 * `pnpm provision` (which runs them) and the deploy workflow call `wrangler deploy` through
 * `bin/wrangler-deploy.mjs`, which prints wrangler's output as it comes and hands it here.
 *
 * - A successful upload's "Worker Startup Time" joins a history per Worker (each environment
 *   deploys its own Worker name) in `.wrangler/startup-history.json` beside the deploy (`apps/web`:
 *   gitignored, never in `dist/`), the last `HISTORY_KEEP` kept.
 * - One upload's figure varies 2–4× for the same build, so the warning reads the MAXIMUM of the
 *   last `HISTORY_WINDOW` uploads against half the limit. In CI (`CI` set) nothing persists between
 *   runs: the one figure is used, and said to be one sample.
 * - An upload refused for code 10021 gets a note: a retry may pass, the margin is the problem.
 *
 * It never changes the exit code, never throws past `reportDeploy`, and prints none of wrangler's
 * text: only figures and its own sentences, so no account id or token can reach a log through it.
 * The history holds a time and a figure per upload, nothing else.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isStartupFailure, parseStartupTime } from './startup-probe.mjs'

/** Cloudflare's startup CPU limit, every plan (since 2025-10-10). */
export const STARTUP_LIMIT_MS = 1000
/** The warning fires when the maximum of the window is above this share of the limit. */
export const WARN_SHARE = 0.5
/** Uploads the warning reads (the newest first). */
export const HISTORY_WINDOW = 5
/** Uploads kept per Worker. */
export const HISTORY_KEEP = 20
/** Where the history lives, relative to the directory the deploy runs in (`apps/web`). */
export const HISTORY_FILE = '.wrangler/startup-history.json'

const POINTERS =
  'measure it with `pnpm startup --cloud` and see .claude/rules/kit/worker-startup.md'

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes are control characters
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g

/**
 * What one `wrangler deploy` said: `{ ms, refused }`. `ms` is the startup figure of a successful
 * upload (null when it printed none); `refused` is true when a failed upload failed the startup
 * check itself (10021).
 */
export function readDeployOutput(output, code) {
  const text = String(output ?? '').replace(ANSI, '')
  if (code === 0) return { ms: parseStartupTime(text), refused: false }
  return { ms: null, refused: isStartupFailure(text) }
}

/** The Worker name a deploy's args target: `--name`, else the `-c`/`--config` file's `name`. */
export function workerOf(args, cwd) {
  const value = flag => {
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === flag) return args[i + 1]
      if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1)
    }
    return undefined
  }
  const name = value('--name')
  if (name) return name
  const config = value('-c') ?? value('--config')
  if (config && /\.json$/.test(config)) {
    try {
      const parsed = JSON.parse(readFileSync(path.resolve(cwd, config), 'utf8'))
      if (typeof parsed?.name === 'string' && parsed.name) return parsed.name
    } catch {}
  }
  return 'default'
}

/** The history file's content (`{ [worker]: [{ at, ms }] }`), or `{}` when absent or unreadable. */
export function readHistory(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** `history` with `entry` appended to `worker`'s uploads, the oldest dropped past `keep`. */
export function appendHistory(history, worker, entry, keep = HISTORY_KEEP) {
  const prior = Array.isArray(history[worker])
    ? history[worker].filter(e => typeof e?.ms === 'number')
    : []
  return { ...history, [worker]: [...prior, entry].slice(-keep) }
}

export function writeHistory(file, history) {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(history, null, 2)}\n`)
  renameSync(tmp, file)
}

/**
 * The verdict on `samples` (the newest last): `{ warn, line }`. The last `window` are read and
 * their maximum compared with `share` of `limit`. One sample is labelled as one.
 */
export function startupVerdict(
  samples,
  { limit = STARTUP_LIMIT_MS, share = WARN_SHARE, window = HISTORY_WINDOW } = {}
) {
  const recent = samples.slice(-window)
  const latest = recent.at(-1)
  const max = Math.max(...recent)
  const threshold = limit * share
  const over =
    recent.length === 1
      ? `${latest} ms on this upload, one sample (one upload's figure varies 2–4×)`
      : `${latest} ms on this upload; max ${max} ms over the last ${recent.length} uploads`
  if (max > threshold) {
    return {
      warn: true,
      line: `⚠ Worker startup: ${over}, above ${Math.round(share * 100)}% of the ${limit} ms limit. A later upload of the same code can fail (10021): ${POINTERS}.`,
    }
  }
  return {
    warn: false,
    line: `✔ Worker startup: ${over} (limit ${limit} ms, warns above ${threshold} ms).`,
  }
}

/** The note printed when Cloudflare refused the upload for its startup (10021). */
export function refusedLine(limit = STARTUP_LIMIT_MS) {
  return `✖ Worker startup went over Cloudflare's ${limit} ms CPU limit (10021). A retry may pass, since one upload's figure varies 2–4× for the same code, but the margin is the real problem: ${POINTERS}.`
}

const truthy = v => v !== undefined && v !== '' && v !== '0' && v !== 'false'

/**
 * Reads one deploy's output and prints what it says about startup. `cwd`: where the deploy ran
 * (the history goes under it); `env`: the process environment (`CI` selects one sample, no file;
 * `GITHUB_ACTIONS` turns the warning into an annotation). Returns the lines printed. Never throws.
 */
export function reportDeploy({
  output,
  code,
  args = [],
  cwd = process.cwd(),
  env = process.env,
  now = () => new Date(),
  log = line => console.error(line),
}) {
  const lines = []
  const say = line => {
    lines.push(line)
    log(line)
  }
  try {
    const { ms, refused } = readDeployOutput(output, code)
    if (refused) {
      const line = refusedLine()
      say(truthy(env.GITHUB_ACTIONS) ? `::error title=Worker startup::${line}` : line)
      return lines
    }
    if (ms === null) return lines
    let samples = [ms]
    if (!truthy(env.CI)) {
      const file = path.join(cwd, HISTORY_FILE)
      const worker = workerOf(args, cwd)
      const history = appendHistory(readHistory(file), worker, {
        at: now().toISOString(),
        ms,
      })
      try {
        writeHistory(file, history)
      } catch {}
      samples = history[worker].map(e => e.ms)
    }
    const { warn, line } = startupVerdict(samples)
    say(warn && truthy(env.GITHUB_ACTIONS) ? `::warning title=Worker startup::${line}` : line)
  } catch {}
  return lines
}

/**
 * Runs `cmd args` with stdin inherited and stdout/stderr passed through as they come (a prompt
 * still reaches the terminal), keeping a copy of the output: `{ code, signal, output }`. A
 * command that cannot start reads as code 1 with the error printed. `onSpawn(child)` lets the
 * caller forward a signal.
 */
export function teeCommand(cmd, args, { cwd, env, onSpawn } = {}) {
  return new Promise(resolve => {
    let output = ''
    const keep = chunk => {
      output += chunk
      // The figure and the error come last; a long log keeps only its tail.
      if (output.length > 1_000_000) output = output.slice(-500_000)
    }
    let child
    try {
      child = spawn(cmd, args, {
        cwd,
        env: env ?? process.env,
        stdio: ['inherit', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      })
    } catch (err) {
      process.stderr.write(`✖ could not run ${cmd}: ${err instanceof Error ? err.message : err}\n`)
      resolve({ code: 1, signal: null, output: '' })
      return
    }
    onSpawn?.(child)
    child.stdout.on('data', d => {
      process.stdout.write(d)
      keep(d)
    })
    child.stderr.on('data', d => {
      process.stderr.write(d)
      keep(d)
    })
    child.on('error', err => {
      process.stderr.write(`✖ could not run ${cmd}: ${err.message}\n`)
      resolve({ code: 1, signal: null, output })
    })
    child.on('close', (code, signal) => resolve({ code: code ?? 1, signal, output }))
  })
}

/**
 * `wrangler deploy <args>` through `run`, then `reportDeploy` on its output. Returns wrangler's
 * `{ code, signal }` unchanged, whatever the report does (`reportDeploy` never throws).
 */
export async function deployWithStartup({
  args,
  cwd = process.cwd(),
  env = process.env,
  run = teeCommand,
  wrangler = 'wrangler',
  log,
  now,
  onSpawn,
}) {
  const { code, signal, output } = await run(wrangler, ['deploy', ...args], { cwd, env, onSpawn })
  reportDeploy({ output, code, args, cwd, env, log, now })
  return { code, signal: signal ?? null }
}
