/**
 * The agent replay (`pnpm web agent:replay`), over the app its entry hands it: the agents, the
 * units, the database and the platform builder are the app's (`ReplayApp`), so nothing here imports
 * the app. The usage and the flags are documented on the entry, `scripts/agent-replay.ts`.
 *
 * Read-only by construction: every run replays inside a READ ONLY transaction. Exit 0 when every
 * run matches, 1 when any differs or could not be replayed, 2 on a usage error.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  type AgentDirectory,
  type AnyAgentDefinition,
  agentOf,
  isInstalledAgent,
} from '@rocketflare/kit-agents/definition'
import {
  exportRunRecording,
  listReplayableRuns,
  liveReplayWarnings,
  type ReplayMode,
  type ReplayResult,
  replayRun,
} from '@rocketflare/kit-agents/runtime/internal/replay'
import type { RuntimeEnv } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { agentRuns } from '@rocketflare/kit-agents/schema'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import { closeAllDatabases, type Database } from '@rocketflare/kit-core/db/client'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { tenants } from '@rocketflare/kit-core/schema'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { count, desc, eq, or } from 'drizzle-orm'
import { devWorkersAiMode } from '../setup/dev-ai.mjs'
import { readDevVarsFile } from '../setup/dev-ports.mjs'

/**
 * What a replay needs from the app, handed in by its entry (`scripts/agent-replay.ts`): the agents
 * it installs, its units, its database over its whole schema, and the platform it builds from a
 * set of bindings (a live replay borrows the Worker's from Cloudflare and takes the models from
 * the platform built over them).
 */
interface ReplayApp {
  readonly agents: AgentDirectory<AnyAgentDefinition>
  readonly units: readonly CoreUnit[]
  /** The app's contracts (`kit.contracts`): its agent keys, and what the runs it replays read. */
  readonly contracts: KitContracts
  openDatabase(url: string): Database
  /** The app's config loader (`kit.config`): the script's env, validated as the Worker's is. */
  config(env: RegisteredBindings): AppConfig
  platform(env: RegisteredBindings, config: AppConfig): Pick<Platform, 'ai'>
}

/** The app's agent keys, for the usage line; set from the app the run is handed. */
let agentKeys: readonly string[] = []

const usageText =
  () => `usage: pnpm web agent:replay <agentKey> --tenant <id|slug> [--since 7d] [--limit 20]
                             [--run <id>] [--live] [--candidate <file>] [--json] [--db-url <url>]
                             [--record <dir>]
agents: ${agentKeys.join(', ')}`

function parseArgs(argv: string[]) {
  const flags: Record<string, string | true> = {}
  const positional: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const name = arg.slice(2)
    if (name === 'live' || name === 'json' || name === 'help') flags[name] = true
    else {
      const value = argv[++i]
      if (value === undefined) usage(`--${name} needs a value`)
      flags[name] = value
    }
  }
  return { positional, flags }
}

function usage(message?: string): never {
  if (message) console.error(message)
  console.error(usageText())
  process.exit(2)
}

/** `7d`, `24h`, `90m`, or anything `Date` parses. */
function parseSince(value: string): Date {
  const m = /^(\d+)([dhm])$/.exec(value)
  if (m) {
    const unit = { d: 86_400_000, h: 3_600_000, m: 60_000 }[m[2] as 'd' | 'h' | 'm']
    return new Date(Date.now() - Number(m[1]) * unit)
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) usage(`--since: cannot read "${value}"`)
  return date
}

async function loadCandidate(file: string, key: AgentKey): Promise<AnyAgentDefinition> {
  const mod = (await import(pathToFileURL(resolve(process.cwd(), file)).href)) as {
    default?: AnyAgentDefinition
  }
  const agent = mod.default
  if (!agent?.meta || typeof agent.run !== 'function') {
    usage(`--candidate ${file}: the default export is not an agent definition`)
  }
  if (agent.meta.key !== key) {
    usage(`--candidate ${file}: its meta.key is "${agent.meta.key}", not "${key}"`)
  }
  return agent
}

/**
 * Does the local Worker have Workers AI? `[ai]` in the toml, and not switched off for local dev
 * (`DEV_WORKERS_AI=off` in the shell or `.dev.vars` — `pnpm bootstrap --offline` writes it).
 */
function workerHasAi(): boolean {
  try {
    const toml = readFileSync(
      resolve(import.meta.dirname, '../../../../apps/web/wrangler.toml'),
      'utf8'
    )
    return /^\[ai\]\s*$/m.test(toml) && devWorkersAiMode(process.env, readDevVarsFile()) === 'on'
  } catch {
    return false
  }
}

/**
 * The Worker's models, borrowed for a live replay — Workers AI has no local emulation, so wrangler
 * proxies the Worker's bindings to Cloudflare exactly as `wrangler dev` does, and the app's own
 * platform is built over them (`app.platform`); its `ai` is what the replay resolves through. Null
 * (with a warning from the caller) when wrangler cannot (not logged in, offline) or the platform has
 * no models.
 */
async function borrowModels(
  app: ReplayApp,
  config: AppConfig
): Promise<{ platform: Pick<Platform, 'ai'>; dispose: () => Promise<void> } | null> {
  process.env.WRANGLER_LOG ??= 'error'
  try {
    const { getPlatformProxy } = await import('wrangler')
    const proxy = await getPlatformProxy<RegisteredBindings>({
      configPath: resolve(import.meta.dirname, '../../../../apps/web/wrangler.toml'),
      persist: false,
    })
    const platform = app.platform(proxy.env, config)
    if (!platform.ai) {
      await proxy.dispose()
      return null
    }
    return { platform, dispose: () => proxy.dispose() }
  } catch {
    return null
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function line(result: ReplayResult): string {
  const decisions = result.decisions
    .filter(d => d.status !== 'served')
    .map(d => `${d.key}:${d.status}${d.changed?.length ? `(${d.changed.length} changed)` : ''}`)
  const misses = result.misses.map(m => `${m.kind}:${m.key}`)
  const moved = result.turns.filter(t => t.status !== 'served')
  const turns = result.turns.length
    ? `turns ${result.turns.length - moved.length}/${result.turns.length} served${
        moved.length ? ` (${moved.map(t => `${t.loop}#${t.turn}:${t.status}`).join(' ')})` : ''
      }`
    : ''
  return [
    result.verdict.padEnd(10),
    result.runId.slice(0, 8),
    `${result.recordedStatus} → ${result.replayStatus}`.padEnd(24),
    `diff ${result.outputDiff.length}`.padEnd(8),
    decisions.length ? `decisions ${decisions.join(' ')}` : '',
    turns,
    result.orderDrift ? `order drift (${result.orderDrift.replayed.join(' → ')})` : '',
    misses.length ? `misses ${misses.join(' ')}` : '',
    result.writes.length ? `refused ${result.writes.length} write(s)` : '',
    result.error ? `— ${result.error}` : '',
  ]
    .filter(Boolean)
    .join('  ')
}

/**
 * `pnpm web agent:replay` over the app it is handed (see the file header of the entry,
 * `scripts/agent-replay.ts`). Sets `process.exitCode`; exits 2 itself on a usage error.
 */
export async function runAgentReplay(app: ReplayApp, argv: readonly string[]): Promise<void> {
  agentKeys = app.contracts.agents.AGENT_KEYS
  const agentDirectory = app.agents
  const { positional, flags } = parseArgs([...argv])
  if (flags.help) usage()
  const agentKey = positional[0]
  if (!agentKey) usage('Which agent?')
  if (!isInstalledAgent(agentDirectory, agentKey)) usage(`Unknown agent "${agentKey}"`)

  const url = typeof flags['db-url'] === 'string' ? flags['db-url'] : process.env.DATABASE_URL
  if (!url) usage('No DATABASE_URL (apps/web/.dev.vars) and no --db-url')
  const db = app.openDatabase(url)
  // The agents' own logs are noise beside the report unless asked for (`LOG_LEVEL=info`).
  const env = {
    ...process.env,
    APP_URL: process.env.APP_URL ?? 'http://localhost:3001',
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
  } as unknown as RegisteredBindings
  const cfg = app.config(env)
  const logger = loggerFor(cfg, { script: 'agent-replay' })

  const disposers: (() => Promise<void>)[] = []
  try {
    const tenantArg = flags.tenant
    if (typeof tenantArg !== 'string') {
      const rows = await db
        .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, runs: count() })
        .from(agentRuns)
        .innerJoin(tenants, eq(tenants.id, agentRuns.tenantId))
        .where(eq(agentRuns.agentKey, agentKey))
        .groupBy(tenants.id, tenants.slug, tenants.name)
        .orderBy(desc(count()))
      console.error(
        rows.length
          ? `Pick a tenant with --tenant:\n${rows.map(r => `  ${r.slug.padEnd(24)} ${r.id}  ${r.runs} run(s)  ${r.name}`).join('\n')}`
          : `No tenant has a run of ${agentKey}.`
      )
      process.exit(2)
    }
    const tenant = await db.query.tenants.findFirst({
      columns: { id: true, slug: true },
      where: UUID.test(tenantArg)
        ? or(eq(tenants.id, tenantArg), eq(tenants.slug, tenantArg))
        : eq(tenants.slug, tenantArg),
    })
    if (!tenant) usage(`No tenant "${tenantArg}"`)

    const agent =
      typeof flags.candidate === 'string'
        ? await loadCandidate(flags.candidate, agentKey)
        : agentOf(agentDirectory, agentKey)
    const mode: ReplayMode = flags.live ? 'live' : 'strict'
    // The hosted models a live replay resolves through: the Worker's borrowed `AI` binding, or
    // none (a strict replay never calls a model). No store and no queue: a script has neither.
    let platform: Pick<Platform, 'ai' | 'storage' | 'jobs'> = {
      ai: null,
      storage: null,
      jobs: null,
    }
    if (mode === 'live') {
      const hasAi = workerHasAi()
      const borrowed = hasAi ? await borrowModels(app, cfg) : null
      if (borrowed) {
        platform = { ...platform, ai: borrowed.platform.ai }
        disposers.push(borrowed.dispose)
      }
      const warnings = await liveReplayWarnings(db, cfg, platform, tenant.id, {
        workerHasAi: hasAi,
      })
      for (const warning of warnings) console.error(`⚠ live replay: ${warning}`)
    }
    const runs = await listReplayableRuns(db, {
      tenantId: tenant.id,
      agentKey,
      ...(typeof flags.since === 'string' && { since: parseSince(flags.since) }),
      ...(typeof flags.run === 'string' && { runId: flags.run }),
      limit: typeof flags.limit === 'string' ? Number(flags.limit) || 20 : 20,
    })
    if (runs.length === 0) {
      console.error(`No settled ${agentKey} runs in ${tenant.slug} for that window.`)
      process.exit(0)
    }

    const results: ReplayResult[] = []
    for (const run of runs) {
      const result = await replayRun(db, cfg, env as unknown as RuntimeEnv, run, agent, {
        mode,
        platform,
        units: app.units,
        contracts: app.contracts,
        logger,
      })
      results.push(result)
      if (!flags.json) console.log(line(result))
      if (typeof flags.record === 'string') {
        const dir = resolve(flags.record)
        mkdirSync(dir, { recursive: true })
        const file = resolve(dir, `${agentKey}-${run.id}.json`)
        writeFileSync(file, `${JSON.stringify(await exportRunRecording(db, run), null, 2)}\n`)
        if (!flags.json) console.log(`  recorded → ${file}`)
      }
    }

    if (flags.json) console.log(JSON.stringify(results, null, 2))
    else {
      const tally = (v: ReplayResult['verdict']) => results.filter(r => r.verdict === v).length
      const tokens = results.reduce(
        (sum, r) => sum + (r.liveUsage ? r.liveUsage.inputTokens + r.liveUsage.outputTokens : 0),
        0
      )
      console.log(
        `\n${results.length} run(s) replayed (${mode}${flags.candidate ? `, candidate ${flags.candidate}` : ''}): ${tally('match')} match, ${tally('differs')} differ, ${tally('incomplete')} incomplete${mode === 'live' ? ` — ${tokens} live tokens` : ''}`
      )
    }
    process.exitCode = results.every(r => r.verdict === 'match') ? 0 : 1
  } finally {
    await Promise.allSettled(disposers.map(d => d()))
    await closeAllDatabases()
  }
}
