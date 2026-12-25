/**
 * The CLI's `agents audit export|list` — the organisation's agent audit record
 * (`GET /api/agents/audit/export`, admin+, NDJSON).
 *
 * `export` streams every matching event, oldest first, as NDJSON to stdout or `--out <file>`
 * (written `0600`: it is the organisation's data). Each line is checked against the shared contract
 * before it is written, and the command fails — exit 1 — when the server's trailer line is
 * missing, so a cut-short export never passes for a complete one. `list` shows the newest events
 * as a table (`--json`: the array). Neither prints anything the server did not put in the record,
 * and the record holds digests of tool arguments, not the arguments, unless the deployment opted in.
 */

import { once } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import {
  type AuditEvent,
  type AuditEventType,
  auditEventSchema,
  auditExportEndSchema,
  auditExportErrorSchema,
} from '@rocketflare/kit-contracts/ai/audit'
import { exportAuditRoute } from '@rocketflare/kit-contracts/routes/agents'
import type { QueryValue } from '../api'
import { type CommandContext, requireClient } from '../context'
import { CliError } from '../errors'
import { formatDate, renderTable } from '../output'
import { routeLines } from '../routes'

interface AuditQueryOptions {
  from?: string
  to?: string
  type?: AuditEventType
  run?: string
}

interface AuditExportOptions extends AuditQueryOptions {
  out?: string
}

interface AuditListOptions extends AuditQueryOptions {
  limit?: number
}

/** Rows `agents audit list` shows without `--limit`. */
const AUDIT_LIST_DEFAULT_LIMIT = 50

function queryOf(options: AuditQueryOptions, limit?: number): Record<string, QueryValue> {
  return { from: options.from, to: options.to, type: options.type, runId: options.run, limit }
}

/**
 * Every event line of the export, validated, with the trailer checked: an `{ error }` line or a
 * stream that ends with no `{ end }` line throws.
 */
async function* auditLines(
  ctx: CommandContext,
  query: Record<string, QueryValue>
): AsyncGenerator<{ text: string; event: AuditEvent }> {
  let ended = false
  for await (const text of routeLines(requireClient(ctx), exportAuditRoute, { query })) {
    if (ended) throw new CliError('The export sent data after its last line')
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new CliError('The export sent a line that is not JSON')
    }
    const event = auditEventSchema.safeParse(value)
    if (event.success) {
      yield { text, event: event.data }
      continue
    }
    if (auditExportEndSchema.safeParse(value).success) {
      ended = true
      continue
    }
    const failure = auditExportErrorSchema.safeParse(value)
    if (failure.success)
      throw new CliError(`The export failed on the server: ${failure.data.error}`)
    throw new CliError('The export sent a line this CLI does not understand', {
      hint: 'The server and CLI contracts may be out of sync — update both from the same commit.',
    })
  }
  if (!ended) {
    throw new CliError('The export ended early: it is incomplete', { hint: 'Run it again.' })
  }
}

async function writeTo(file: WriteStream, text: string) {
  if (!file.write(`${text}\n`)) await once(file, 'drain')
}

export async function runAuditExport(
  ctx: CommandContext,
  options: AuditExportOptions = {}
): Promise<void> {
  const file = options.out ? createWriteStream(options.out, { mode: 0o600 }) : null
  let count = 0
  try {
    for await (const { text } of auditLines(ctx, queryOf(options))) {
      if (file) await writeTo(file, text)
      else ctx.out.line(text)
      count += 1
    }
  } finally {
    if (file) {
      file.end()
      await once(file, 'close')
    }
  }
  ctx.log.info(
    `Exported ${count} audit event${count === 1 ? '' : 's'}${file ? ` to ${options.out}` : ''}`
  )
}

/** What a row of `list` says about the event, beyond its type. */
function auditDetail(event: AuditEvent): string {
  const d = event.data
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
  switch (event.type) {
    case 'run.settled':
      return str(d.status)
    case 'tool.called':
      return [
        str(d.tool),
        str(d.outcome),
        d.approval ? 'approved' : '',
        d.surface === 'mcp' ? 'over MCP' : '',
      ]
        .filter(Boolean)
        .join(' ')
    case 'decision.made':
      return [str(d.key), str(d.model)].filter(Boolean).join(' ')
    case 'approval.settled':
      return [str(d.status), str(d.tool)].filter(Boolean).join(' ')
    case 'domain_grant.set':
      return `${str(d.groupId)} → ${str(d.role)}`
    case 'budget_override.set':
    case 'budget_override.removed':
      return `${str(d.scope)}:${str(d.key)}`
    default:
      return ''
  }
}

export async function runAuditList(
  ctx: CommandContext,
  options: AuditListOptions = {}
): Promise<void> {
  const events: AuditEvent[] = []
  for await (const { event } of auditLines(
    ctx,
    queryOf(options, options.limit ?? AUDIT_LIST_DEFAULT_LIMIT)
  )) {
    events.push(event)
  }
  ctx.out.data(events, () =>
    events.length === 0
      ? 'No audit events.'
      : renderTable(events, [
          { header: 'When', value: e => formatDate(e.at) },
          { header: 'Type', value: e => e.type },
          { header: 'Actor', value: e => e.actorEmail ?? e.actorUserId ?? 'system' },
          { header: 'Unit', value: e => e.domain ?? '-' },
          { header: 'Agent', value: e => e.agentKey ?? '-' },
          { header: 'Run', value: e => (e.runId ? e.runId.slice(0, 8) : '-') },
          { header: 'Detail', value: auditDetail },
        ])
  )
}
