/**
 * The CLI's `agents list|run|runs list` — start agent runs from a terminal.
 *
 * `run <key> --input x.json` is one run (`POST /api/agents/runs`); `run <key> --batch x.jsonl` is
 * one run per line (`POST /api/agents/runs/batch`), sent in chunks of `AGENT_RUN_BATCH_MAX` — so a
 * file of a thousand questions is ten requests, each with its own batch id. A batch only takes a
 * NON-exclusive agent (`agents list` says which). Inputs that did not start are listed by line and
 * the command exits 1, after everything that could start has. `runs list --batch <id>` follows one
 * batch.
 */
import { readFile } from 'node:fs/promises'
import {
  AGENT_RUN_BATCH_MAX,
  type AgentRunBatchItem,
  type CreateAgentRunBatchResponse,
  parseRunSubject,
  type RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import {
  agentInventoryRoute,
  agentRunTimelineRoute,
  listAgentRunsRoute,
  listAgentsRoute,
  startAgentRunBatchRoute,
  startAgentRunRoute,
} from '@rocketflare/kit-contracts/routes/agents'
import chalk from 'chalk'
import { type CommandContext, requireClient } from '../context'
import { CliError } from '../errors'
import { formatDate, formatPagination, neutralise, renderTable } from '../output'
import { callRoute } from '../routes'

/*
 * The run, roster and timeline contracts are built from the app's agent contracts, handed in from
 * the context: a run, a list or a timeline naming any agent of the app's plugins and domains
 * parses, and one naming an agent no unit declares is refused.
 */

export async function runAgentsList(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listAgentsRoute, {
    contracts: ctx.contracts,
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Key', value: a => a.key },
      { header: 'Title', value: a => a.title },
      { header: 'Unit', value: a => a.unit ?? 'core' },
      {
        header: 'Batch',
        value: a => (a.exclusive ? 'no — exclusive' : 'yes'),
        style: (text, a) => (a.exclusive ? chalk.dim(text) : text),
      },
      { header: 'Max autonomy', value: a => a.maxAutonomy ?? '—' },
    ])
  )
}

/**
 * `agents inventory` (admin+): every unit's agents, tools and public functions, the autonomy tier
 * each computes to, `maxAutonomy` and this organisation's limit, egress and the trifecta
 * (`GET /api/agents/inventory`). The table is one row per agent, per tool and per public function
 * (with the units that call it); `--json` is the whole response.
 */
export async function runAgentsInventory(ctx: CommandContext): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), agentInventoryRoute, {})
  ctx.out.data(raw, () => {
    const rows = data.units.flatMap(u => [
      ...u.agents.map(a => ({
        unit: u.id,
        what: 'agent',
        name: a.key,
        tier: a.offeredTier,
        detail: [
          a.maxAutonomy ? `max ${a.maxAutonomy}` : null,
          a.tenantMaxAutonomy ? `limited to ${a.tenantMaxAutonomy} here` : null,
          u.tenantMaxAutonomy ? `unit limited to ${u.tenantMaxAutonomy} here` : null,
          a.mayExceed ? 'may exceed' : null,
          a.triggers.length ? `on ${a.triggers.join(', ')}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        flagged: a.mayExceed,
      })),
      ...u.tools.map(t => ({
        unit: u.id,
        what: 'tool',
        name: t.name,
        tier:
          t.writes || t.egress !== false
            ? t.approval === 'always'
              ? 'approve'
              : 'act'
            : 'suggest',
        detail: [
          t.egress === null ? 'egress unanswered' : t.egress ? 'egress' : null,
          t.writes ? 'writes' : null,
          t.readsContent ? 'reads content' : null,
          t.approval !== 'none' ? `approval: ${t.approval}` : null,
          t.egressGuard ? `urls from: ${t.egressGuard.urlFrom.join(', ')}` : null,
          t.mcpWithoutApproval && t.surfaces.includes('mcp')
            ? `no approval over MCP: ${t.mcpWithoutApproval}`
            : null,
          t.egressAccepted ? `egress accepted: ${t.egressAccepted}` : null,
          t.surfaces.join('/'),
        ]
          .filter(Boolean)
          .join(' · '),
        flagged: u.assessment.trifecta.egress.includes(t.name) && u.assessment.trifecta.violated,
      })),
      ...u.publicFunctions.map(f => ({
        unit: u.id,
        what: 'public',
        name: f.name,
        tier: '—',
        detail: f.callers.length ? `called by ${f.callers.join(', ')}` : 'no caller yet',
        flagged: false,
      })),
    ])
    const table = renderTable(rows, [
      { header: 'Unit', value: r => r.unit },
      { header: 'Kind', value: r => r.what },
      { header: 'Name', value: r => r.name },
      { header: 'Tier', value: r => r.tier },
      {
        header: 'Detail',
        value: r => r.detail,
        style: (text, r) => (r.flagged ? chalk.yellow(text) : text),
      },
    ])
    const surfaces = (['chat', 'agents'] as const).map(name => {
      const a = data.surfaces[name]
      const trifecta = a.trifecta.violated
        ? chalk.yellow(
            `trifecta: ${inline(a.trifecta.egress.join(', '))} with organisation content`
          )
        : 'no trifecta'
      return `${name}: tier ${inline(a.tier)}, ${trifecta}`
    })
    return `${table}\n\n${surfaces.join('\n')}\n(the trifecta ${
      data.trifectaEnforcement === 'warn'
        ? 'is warned about by this server'
        : 'refuses the run, and chat refuses the tools'
    }; MCP is not judged — the client runs its own loop)`
  })
}

interface AgentsRunOptions {
  /** A JSON file holding ONE input. */
  input?: string
  /** A JSONL file, one input per line. */
  batch?: string
  /** `<type>:<id>` — the record the run is about (one run only, not a batch). */
  subject?: string
}

/** `--subject <type>:<id>` → the subject, or the reason it is not one. */
function subjectOption(value: string): RunSubject {
  const subject = parseRunSubject(value)
  if (!subject) {
    throw new CliError(
      `--subject must be <unit id>:<name>:<id>, e.g. example-sales:leads:<lead id> (got '${value}')`
    )
  }
  return subject
}

export async function runAgentsRun(
  ctx: CommandContext,
  agentKey: string,
  options: AgentsRunOptions
): Promise<void> {
  if (Boolean(options.input) === Boolean(options.batch)) {
    throw new CliError('Give exactly one of --input <file.json> or --batch <file.jsonl>')
  }
  if (options.subject && options.batch) {
    throw new CliError('--subject names the record ONE run is about; it cannot go with --batch')
  }
  const subject = options.subject ? subjectOption(options.subject) : undefined
  if (options.input) return runOne(ctx, agentKey, await readJsonFile(options.input), subject)
  return runBatch(ctx, agentKey, await readJsonLines(options.batch as string))
}

async function runOne(
  ctx: CommandContext,
  agentKey: string,
  input: unknown,
  subject?: RunSubject
): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), startAgentRunRoute, {
    contracts: ctx.contracts,
    body: { agentKey, input, ...(subject && { subject }) },
  })
  ctx.out.data(raw, () =>
    renderTable(
      [data],
      [
        { header: 'Run', value: r => r.id },
        { header: 'Agent', value: r => r.agentKey },
        { header: 'Status', value: r => r.status },
      ]
    )
  )
  if (data.deduplicated) {
    ctx.log.hint(`${agentKey} is exclusive and already had a run going — this is that run.`)
  }
}

async function runBatch(
  ctx: CommandContext,
  agentKey: string,
  lines: { line: number; input: unknown }[]
): Promise<void> {
  if (lines.length === 0) throw new CliError('The batch file has no inputs')
  const client = requireClient(ctx)
  const responses: unknown[] = []
  const rows: { line: number; item: AgentRunBatchItem; batchId: string }[] = []
  for (let start = 0; start < lines.length; start += AGENT_RUN_BATCH_MAX) {
    const chunk = lines.slice(start, start + AGENT_RUN_BATCH_MAX)
    const { data, raw } = await callRoute(client, startAgentRunBatchRoute, {
      contracts: ctx.contracts,
      body: { agentKey, inputs: chunk.map(l => l.input) },
    })
    responses.push(raw)
    for (const item of (data as CreateAgentRunBatchResponse).items) {
      rows.push({ line: chunk[item.index]?.line ?? 0, item, batchId: data.batchId })
    }
  }
  ctx.out.data(responses, () =>
    renderTable(rows, [
      { header: 'Line', value: r => r.line },
      { header: 'Run', value: r => r.item.run?.id ?? '' },
      {
        header: 'Status',
        value: r => r.item.error?.code ?? r.item.run?.status ?? '',
        style: (text, r) => (r.item.error ? chalk.red(text) : text),
      },
      { header: 'Batch', value: r => r.batchId },
    ])
  )
  const failed = rows.filter(r => r.item.error)
  if (!ctx.json) {
    const batches = [...new Set(rows.map(r => r.batchId))]
    ctx.log.hint(`Follow it: ${ctx.binName} agents runs list --batch ${batches[0]}`)
  }
  if (failed.length > 0) {
    throw new CliError(`${failed.length} of ${rows.length} inputs did not start`, {
      hint: `Lines ${failed.map(r => r.line).join(', ')}: ${failed[0]?.item.error?.message ?? ''}`,
    })
  }
}

async function readJsonFile(path: string): Promise<unknown> {
  const text = await readText(path)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new CliError(`${path} is not valid JSON`, { cause: error })
  }
}

/** One JSON value per non-blank line, each remembered by its 1-based line number. */
async function readJsonLines(path: string): Promise<{ line: number; input: unknown }[]> {
  const out: { line: number; input: unknown }[] = []
  for (const [i, raw] of (await readText(path)).split('\n').entries()) {
    if (!raw.trim()) continue
    try {
      out.push({ line: i + 1, input: JSON.parse(raw) })
    } catch (error) {
      throw new CliError(`${path}:${i + 1} is not valid JSON`, { cause: error })
    }
  }
  return out
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    throw new CliError(`Cannot read ${path}`, { cause: error })
  }
}

interface AgentRunsListOptions {
  agent?: string
  status?: string
  batch?: string
  /** One run's children (`ctx.spawn`); without it, children are left out. */
  parent?: string
  /** Only runs of one unit's agents (`core`, a plugin's or a domain's id). */
  domain?: string
  /** Runs created at or after this ISO date or time. */
  since?: string
  /** Runs recorded under this `meta.version`. */
  agentVersion?: number
  /** `<type>:<id>` — only the runs about one record (`<type>` alone: about any of that type). */
  subject?: string
  page?: number
  pageSize?: number
}

export async function runAgentRunsList(
  ctx: CommandContext,
  options: AgentRunsListOptions = {}
): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), listAgentRunsRoute, {
    contracts: ctx.contracts,
    query: {
      agentKey: options.agent,
      status: options.status,
      batchId: options.batch,
      parentRunId: options.parent,
      domain: options.domain,
      since: options.since,
      agentVersion: options.agentVersion,
      ...subjectQuery(options.subject),
      page: options.page,
      pageSize: options.pageSize,
    },
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Created', value: r => formatDate(r.createdAt) },
      { header: 'Run', value: r => r.id },
      { header: 'Agent', value: r => r.agentKey },
      { header: 'v', value: r => String(r.agentVersion) },
      {
        header: 'Status',
        value: r => r.status,
        style: (text, r) => (r.status === 'failed' ? chalk.red(text) : text),
      },
      { header: 'Error', value: r => (r.error ? r.error.slice(0, 60) : '') },
    ])
  )
  ctx.out.text(formatPagination(data.pagination))
}

/** `--subject` on a list: a whole subject, or a bare type (`example-sales:leads`). */
function subjectQuery(value: string | undefined): { subjectType?: string; subjectId?: string } {
  if (!value) return {}
  if (value.split(':').length === 2) return { subjectType: value }
  const subject = subjectOption(value)
  return { subjectType: subject.type, subjectId: subject.id }
}

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`

/**
 * A server's value for one line of a header: made inert for the terminal (`neutralise`) and kept
 * on its line, as a table cell is. A subject id is the requester's own text.
 */
const inline = (value: string | number) => neutralise(String(value)).replace(/[\t\n]+/g, ' ')

/**
 * `agents inspect <runId>` — the run's timeline (`GET /api/agents/runs/:id/timeline`): every
 * record it left, by time, with its versions, its children and its spend against its budget.
 */
export async function runAgentsInspect(ctx: CommandContext, runId: string): Promise<void> {
  if (!runId) throw new CliError(`Give the run id: ${ctx.binName} agents inspect <runId>`)
  const { data, raw } = await callRoute(requireClient(ctx), agentRunTimelineRoute, {
    contracts: ctx.contracts,
    params: { id: runId },
  })
  ctx.out.data(raw, () => {
    const { run, versions, spend, children, entries } = data
    const status = run.status === 'failed' ? chalk.red(inline(run.status)) : inline(run.status)
    const moved =
      versions.currentAgentVersion !== null &&
      versions.currentAgentVersion !== versions.agentVersion
        ? chalk.yellow(` (deployed: v${inline(versions.currentAgentVersion)})`)
        : ''
    const lines = [
      `${chalk.bold(inline(run.agentKey))} ${inline(run.id)}  ${status}  attempt ${inline(run.attempt)}`,
      `version v${inline(versions.agentVersion)}${moved}  worker ${inline(versions.workerVersionId ?? '—')}${
        run.parentRunId ? `  parent ${inline(run.parentRunId)}` : ''
      }${run.domain && run.domain !== 'core' ? `  domain ${inline(run.domain)}` : ''}`,
      `spend ${spend.own.tokens} tokens ${usd(spend.own.costUsd)} in ${spend.own.calls} calls` +
        (children.length
          ? `; with children ${spend.tree.tokens} tokens ${usd(spend.tree.costUsd)}`
          : '') +
        (spend.budget.maxTokens !== undefined ? `  / max ${spend.budget.maxTokens} tokens` : '') +
        (spend.budget.maxCostUsd !== undefined ? `  / max ${usd(spend.budget.maxCostUsd)}` : ''),
    ]
    if (run.subject) lines.push(`about ${inline(run.subject.type)} ${inline(run.subject.id)}`)
    if (run.error) lines.push(chalk.red(`error: ${neutralise(run.error)}`))
    lines.push('')
    const start = entries[0]?.at.getTime() ?? 0
    lines.push(
      renderTable(entries, [
        { header: '+s', value: e => ((e.at.getTime() - start) / 1000).toFixed(1) },
        { header: 'Kind', value: e => e.kind, style: text => chalk.dim(text) },
        { header: 'What', value: e => e.label },
        { header: 'Ref', value: e => e.ref ?? '' },
      ])
    )
    return lines.join('\n')
  })
}
