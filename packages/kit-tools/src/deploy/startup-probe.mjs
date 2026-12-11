/**
 * `pnpm startup` (CONCEPTS §10, "Worker startup"): what the
 * Worker built in `dist/api` costs at startup, measured two ways. Neither is in the gate.
 *
 * - **Local** (the default): `wrangler check startup` on the deployed artefact
 *   (`--args=--config=dist/api/wrangler.json`; the plain form profiles wrangler's own bundle of
 *   `src/worker.ts` instead), N times, totals (active + idle: under the legacy module registry
 *   compile time shows as idle) and the sampled active time by unit and library, through the
 *   chunks' source maps. A diagnosis: it shows where time goes, not what Cloudflare will measure.
 * - **`--cloud`**: what Cloudflare measures. `dist/api` uploaded N times to a throwaway Worker
 *   (`<app>-startup-probe`: no routes, workers.dev and preview URLs off, no bindings, no source
 *   maps), each upload's "Worker Startup Time" read, the median and the maximum printed, and the
 *   Worker deleted afterwards whatever happened, Ctrl-C included. One upload is one noisy sample
 *   (the same code reads 2–4× apart from one upload to the next), so the margin is read off the maximum.
 *
 * Nothing wrangler prints is echoed: a failure is reported by its error lines with anything
 * shaped like an account id or a token redacted. The command runner is injected, so the tests
 * drive both modes with a stub.
 */
import { spawn } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  libraryOf,
  ownerOfSource,
  owners,
  readWorkerReport,
  WORKER_ENTRY,
} from './worker-bundle.mjs'

/** From this compatibility date the new module registry is the default (flag `new_module_registry`). */
export const NEW_REGISTRY_DATE = '2026-11-17'
export const REGISTRY_FLAGS = Object.freeze({
  new: 'new_module_registry',
  legacy: 'legacy_module_registry',
})

/** What the throwaway Worker's config keeps of the built one: the code and how it is compiled. */
export const PROBE_KEEP = Object.freeze([
  'main',
  'compatibility_date',
  'compatibility_flags',
  'no_bundle',
  'rules',
  'account_id',
])

/** The throwaway Worker's name: the app's Worker name and `-startup-probe`, within 63 characters. */
export function probeName(workerName) {
  const base = String(workerName || 'app')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base.slice(0, 63 - '-startup-probe'.length)}-startup-probe`
}

/**
 * The throwaway Worker's config from the built `wrangler.json`: only `PROBE_KEEP`, under
 * `probeName`, with workers.dev, preview URLs and source-map upload off and no routes or bindings.
 * `registry`: `current` keeps the flags as built; `new` or `legacy` sets that module registry.
 */
export function probeConfig(built, { registry = 'current' } = {}) {
  const out = {}
  for (const key of PROBE_KEEP) if (built[key] !== undefined) out[key] = built[key]
  out.name = probeName(built.topLevelName ?? built.name)
  out.workers_dev = false
  out.preview_urls = false
  out.upload_source_maps = false
  if (registry !== 'current') {
    const flags = (out.compatibility_flags ?? []).filter(
      f => f !== REGISTRY_FLAGS.new && f !== REGISTRY_FLAGS.legacy
    )
    const byDate = (out.compatibility_date ?? '') >= NEW_REGISTRY_DATE ? 'new' : 'legacy'
    if (registry !== byDate) flags.push(REGISTRY_FLAGS[registry])
    out.compatibility_flags = flags
  }
  return out
}

/** `pnpm startup`'s command line: `{ cloud, runs, registry }`, or `{ error }`. */
export function parseStartupArgs(argv) {
  const out = { cloud: false, runs: null, registry: 'current' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--cloud') out.cloud = true
    else if (a === '-n' || a === '--runs') out.runs = Number(argv[++i])
    else if (a.startsWith('--runs=')) out.runs = Number(a.slice(7))
    else if (a === '--registry') out.registry = argv[++i]
    else if (a.startsWith('--registry=')) out.registry = a.slice(11)
    else if (a === '-h' || a === '--help') return { help: true }
    else return { error: `unknown argument ${a}` }
  }
  if (out.runs === null) out.runs = out.cloud ? 8 : 5
  if (!Number.isInteger(out.runs) || out.runs < 1 || out.runs > 50) {
    return { error: '-n is a whole number from 1 to 50' }
  }
  if (!['current', 'new', 'legacy'].includes(out.registry)) {
    return { error: '--registry is new or legacy' }
  }
  return out
}

/** "Worker Startup Time: 174 ms" → 174, or null. */
export function parseStartupTime(output) {
  const m = /Worker Startup Time:\s*([\d.]+)\s*ms/i.exec(output)
  return m ? Number(m[1]) : null
}

/** Whether a failed upload failed the startup check itself (code 10021), not for another reason. */
export function isStartupFailure(output) {
  return /10021|startup exceeded|exceeded CPU time limit/i.test(output)
}

/**
 * Wrangler's error lines with anything that could identify the account redacted: 32-hex ids,
 * long tokens, e-mail addresses and URLs. At most `max` lines.
 */
export function redactedErrors(output, max = 6) {
  return output
    .split('\n')
    .filter(l => /✘|error|failed|\[ERROR\]/i.test(l))
    .map(l =>
      l
        .replace(/\b[0-9a-f]{32}\b/gi, '<id>')
        .replace(/\b[A-Za-z0-9_-]{36,}\b/g, '<redacted>')
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
        .replace(/https?:\/\/\S+/g, '<url>')
        .trim()
    )
    .filter(Boolean)
    .slice(0, max)
}

export function median(values) {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Runs a command, capturing its output: `{ code, output }`. The default runner. */
export function runCommand(cmd, args, { cwd, env } = {}) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, {
      cwd,
      env: env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', d => {
      output += d
    })
    child.stderr.on('data', d => {
      output += d
    })
    child.on('error', err => resolve({ code: 1, output: `${output}\n✘ ${err.message}` }))
    child.on('close', code => resolve({ code: code ?? 1, output }))
  })
}

/** Copies the code of `apiDir` (the entry and `assets/*.js`, no source maps) to `dir`. */
function copyCode(apiDir, dir) {
  copyFileSync(path.join(apiDir, WORKER_ENTRY), path.join(dir, WORKER_ENTRY))
  mkdirSync(path.join(dir, 'assets'), { recursive: true })
  for (const f of readdirSync(path.join(apiDir, 'assets'))) {
    if (/\.[cm]?js$/.test(f))
      copyFileSync(path.join(apiDir, 'assets', f), path.join(dir, 'assets', f))
  }
}

/**
 * `pnpm startup --cloud`: `runs` uploads of `apiDir` to the throwaway Worker, then its deletion.
 * `run(cmd, args, { cwd })` runs wrangler (`pnpm exec wrangler …` from `webDir`); `log` prints a
 * line; `onInterrupt(fn)` registers the Ctrl-C handler (default: SIGINT and SIGTERM). Returns
 * `{ name, samples, failures, median, max, deleted, aborted }`; never throws past the deletion.
 */
export async function runCloudProbe({
  apiDir,
  webDir,
  runs = 8,
  registry = 'current',
  run = runCommand,
  log = console.log,
  onInterrupt = defaultOnInterrupt,
  tmp = tmpdir(),
}) {
  const built = JSON.parse(readFileSync(path.join(apiDir, 'wrangler.json'), 'utf8'))
  const config = probeConfig(built, { registry })
  const dir = mkdtempSync(path.join(tmp, 'startup-probe-'))
  const samples = []
  let failures = 0
  let aborted = null
  let interrupted = false
  const release = onInterrupt(() => {
    interrupted = true
  })
  const wrangler = args => run('pnpm', ['exec', 'wrangler', ...args], { cwd: webDir })
  try {
    copyCode(apiDir, dir)
    const configFile = path.join(dir, 'wrangler.json')
    writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`)
    log(`uploading ${runs}× to the throwaway Worker ${config.name} (registry: ${registry})`)
    for (let i = 1; i <= runs && !interrupted; i++) {
      const { code, output } = await wrangler(['deploy', '-c', configFile])
      const ms = parseStartupTime(output)
      if (code === 0 && ms !== null) {
        samples.push(ms)
        log(`  upload ${i}: ${ms} ms`)
      } else if (isStartupFailure(output)) {
        failures++
        log(`  upload ${i}: FAILED the startup limit (10021)`)
      } else {
        aborted = redactedErrors(output)
        log(`  upload ${i}: failed for another reason — stopping`)
        for (const l of aborted) log(`    ${l}`)
        break
      }
    }
  } catch (err) {
    aborted = redactedErrors(`✘ ${err instanceof Error ? err.message : String(err)}`)
  }
  // Always, whatever happened above: a probe Worker left behind is a deployed Worker.
  const del = await wrangler(['delete', '--name', config.name, '--force']).catch(err => ({
    code: 1,
    output: `✘ ${err instanceof Error ? err.message : String(err)}`,
  }))
  const deleted = del.code === 0
  log(
    deleted
      ? `deleted ${config.name}`
      : `could not delete ${config.name}: delete it in the dashboard (${redactedErrors(del.output, 2).join('; ') || 'no error printed'})`
  )
  rmSync(dir, { recursive: true, force: true })
  release()
  return {
    name: config.name,
    samples,
    failures,
    median: median(samples),
    max: samples.length > 0 ? Math.max(...samples) : null,
    deleted,
    aborted,
    interrupted,
  }
}

function defaultOnInterrupt(fn) {
  const handler = () => fn()
  process.on('SIGINT', handler)
  process.on('SIGTERM', handler)
  return () => {
    process.off('SIGINT', handler)
    process.off('SIGTERM', handler)
  }
}

// ── Local: wrangler check startup, and the profile read back ─────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * A source map's mappings as `lines[generatedLine] = [[column, sourceIndex], …]`, columns rising.
 * Enough of the VLQ format to attribute a position: only the column and the source index are
 * read (each field is a delta from the last of its kind; the source line, column and name are not
 * needed).
 */
export function decodeMappings(mappings) {
  const lines = []
  let source = 0
  for (const line of mappings.split(';')) {
    const segs = []
    let col = 0
    for (const seg of line.split(',')) {
      if (!seg) continue
      const values = []
      let value = 0
      let shift = 0
      for (const ch of seg) {
        const digit = B64.indexOf(ch)
        value += (digit & 31) << shift
        if (digit & 32) shift += 5
        else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      col += values[0]
      if (values.length > 1) {
        source += values[1]
        segs.push([col, source])
      }
    }
    lines.push(segs)
  }
  return lines
}

/** The source a generated position (0-based line and column) maps to, or null. */
export function sourceAt(map, decoded, line, column) {
  for (let l = line; l >= 0 && l >= line - 50; l--) {
    const segs = decoded[l] ?? []
    let found = null
    for (const [col, src] of segs) {
      if (l === line && col > column) break
      found = src
    }
    if (found !== null) return map.sources[found] ?? null
  }
  return null
}

/** `Users/me/app/apps/web/assets/x-1.js` → `assets/x-1.js`; a URL outside the artefact → null. */
export function chunkOfUrl(url) {
  const m = /(?:^|\/)((?:assets\/[^/]+)|worker)\.[cm]?js$/.exec(url ?? '')
  if (!m) return null
  return m[1] === 'worker' ? WORKER_ENTRY : `${m[1]}.js`
}

/**
 * One profile's figures: `{ total, active, idle, gc, byUnit }` in ms, `byUnit` the sampled active
 * time keyed `<owner>\t<unit>` (`resolve(chunk, line, column)` names the unit of a position).
 */
export function readProfile(profile, resolve) {
  const byId = new Map(profile.nodes.map(n => [n.id, n]))
  let active = 0
  let idle = 0
  let gc = 0
  const byUnit = {}
  profile.samples.forEach((id, i) => {
    const t = (profile.timeDeltas[i] ?? 0) / 1000
    const node = byId.get(id)
    const fn = node?.callFrame.functionName
    if (fn === '(idle)') {
      idle += t
      return
    }
    active += t
    if (fn === '(garbage collector)') gc += t
    const f = node?.callFrame
    const chunk = chunkOfUrl(f?.url)
    // A chunk's own top level (line -1) is its evaluation, not one module's function.
    const key = chunk
      ? f.lineNumber < 0
        ? `top level\t${chunk}`
        : resolve(chunk, f.lineNumber, Math.max(0, f.columnNumber))
      : fn === '(garbage collector)'
        ? 'runtime\tgarbage collector'
        : 'runtime\tworkerd and V8'
    byUnit[key] = (byUnit[key] ?? 0) + t
  })
  return { total: active + idle, active, idle, gc, byUnit }
}

/** The resolver `readProfile` takes: a chunk position → `<owner>\t<unit>` by its source map. */
export function unitResolver(apiDir) {
  const read = readWorkerReport(apiDir)
  const ownerOf = read.report ? owners(read.report) : new Map()
  const maps = new Map()
  const repoRoot = path.resolve(apiDir, '../../../..')
  return (chunk, line, column) => {
    if (!maps.has(chunk)) {
      try {
        const map = JSON.parse(readFileSync(path.join(apiDir, `${chunk}.map`), 'utf8'))
        maps.set(chunk, { map, decoded: decodeMappings(map.mappings) })
      } catch {
        maps.set(chunk, null)
      }
    }
    const m = maps.get(chunk)
    const source = m ? sourceAt(m.map, m.decoded, line, column) : null
    if (!source) return `unmapped\t${chunk}`
    const abs = path.resolve(path.dirname(path.join(apiDir, chunk)), source)
    const id = path.relative(repoRoot, abs).split(path.sep).join('/')
    const lib = libraryOf(id)
    const owner = ownerOf.get(id) ?? ownerOfSource(id).owner
    return `${owner}\t${lib ? lib.name : ownerOfSource(id).unit}`
  }
}

/**
 * `pnpm startup`: `runs` local profiles of the artefact. Returns `{ profiles, failed }`, each
 * profile `readProfile`'s figures; `failed` holds the redacted error lines of a run that failed.
 */
export async function runLocalProbe({
  apiDir,
  webDir,
  runs = 5,
  registry = 'current',
  run = runCommand,
  log = console.log,
  tmp = tmpdir(),
  readFile = f => readFileSync(f, 'utf8'),
}) {
  const dir = mkdtempSync(path.join(tmp, 'startup-local-'))
  const resolve = unitResolver(apiDir)
  const profiles = []
  let configFile = path.join(apiDir, 'wrangler.json')
  try {
    if (registry !== 'current') {
      // The same artefact under the other registry: a copy of the built config with the flag set.
      const built = JSON.parse(readFileSync(configFile, 'utf8'))
      const flags = probeConfig(built, { registry }).compatibility_flags
      configFile = path.join(apiDir, `wrangler.startup-${registry}.json`)
      writeFileSync(configFile, JSON.stringify({ ...built, compatibility_flags: flags }))
    }
    for (let i = 1; i <= runs; i++) {
      const out = path.join(dir, `run-${i}.cpuprofile`)
      const { code, output } = await run(
        'pnpm',
        ['exec', 'wrangler', 'check', 'startup', `--args=--config=${configFile}`, '--outfile', out],
        { cwd: webDir }
      )
      if (code !== 0) return { profiles, failed: redactedErrors(output) }
      const p = readProfile(JSON.parse(readFile(out)), resolve)
      profiles.push(p)
      log(
        `  run ${i}: ${p.total.toFixed(1)} ms (active ${p.active.toFixed(1)}, idle ${p.idle.toFixed(1)})`
      )
    }
    return { profiles, failed: null }
  } finally {
    if (registry !== 'current') rmSync(configFile, { force: true })
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The local summary: mean totals, then the sampled active time by owner and by unit. */
export function describeLocal(profiles, { top = 15 } = {}) {
  const n = profiles.length
  const mean = key => profiles.reduce((s, p) => s + p[key], 0) / n
  const lines = [
    `local profile, mean of ${n}: total ${mean('total').toFixed(1)} ms (active ${mean('active').toFixed(1)}, idle ${mean('idle').toFixed(1)}, gc ${mean('gc').toFixed(1)}); median total ${median(profiles.map(p => p.total)).toFixed(1)} ms`,
  ]
  const byUnit = {}
  const byOwner = {}
  for (const p of profiles) {
    for (const [key, t] of Object.entries(p.byUnit)) {
      byUnit[key] = (byUnit[key] ?? 0) + t / n
      const owner = key.split('\t')[0]
      byOwner[owner] = (byOwner[owner] ?? 0) + t / n
    }
  }
  lines.push(
    `active time by owner (sampled): ${Object.entries(byOwner)
      .sort((a, b) => b[1] - a[1])
      .map(([o, t]) => `${o} ${t.toFixed(1)} ms`)
      .join(', ')}`
  )
  lines.push('active time by unit and library (sampled):')
  for (const [key, t] of Object.entries(byUnit)
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)) {
    const [owner, unit] = key.split('\t')
    lines.push(`  ${t.toFixed(1).padStart(6)} ms  ${unit} (${owner})`)
  }
  lines.push(
    'A diagnosis only: the local runner does not predict what Cloudflare measures (pnpm startup --cloud does).'
  )
  return lines
}
