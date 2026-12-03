/**
 * `agents audit export|list`: NDJSON passed through line by line (stdout or a `0600` file), a
 * missing trailer or a server `{ error }` line fails the command, `list` is a table or `--json`,
 * and a 403 is exit 3.
 */
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { runAuditExport, runAuditList } from '@rocketflare/kit-cli/commands/agents-audit'
import { EXIT_ERROR, EXIT_FORBIDDEN, exitCodeFor } from '@rocketflare/kit-cli/errors'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureError,
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  tempStore,
  testContext,
  USER_ID,
} from './helpers'

const SERVER = 'http://server.test'
const RUN = '3f9c2b1e-8d4a-4c6b-9e2f-1a2b3c4d5e6f'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

async function loggedIn() {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({ serverUrl: SERVER, apiKey: TEST_KEY, tenantId: TENANT_ID, tenantName: 'A' })
  return t
}

const event = (i: number, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  type: 'tool.called',
  at: `2026-11-2${i}T10:00:00.000Z`,
  actorUserId: USER_ID,
  actorEmail: 'ada@example.com',
  runId: RUN,
  agentKey: 'fixture-agent',
  domain: 'core',
  data: { tool: 'search_knowledge', outcome: 'ok', argsDigest: 'sha256:ab' },
  ...over,
})

/** A body delivered in awkward chunks, so a line split across two reads is reassembled. */
function ndjson(lines: unknown[]) {
  const text = lines.map(l => `${JSON.stringify(l)}\n`).join('')
  const bytes = new TextEncoder().encode(text)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
}

describe('agents audit export', () => {
  it('writes each event line to stdout and asks for the filters given', async () => {
    const { store } = await loggedIn()
    const lines = [event(1), event(2), { end: true, count: 2 }]
    const { fetch, calls } = mockFetch({ '/api/agents/audit/export': () => ndjson(lines) })
    const { ctx, out, log } = await testContext({ store, fetch })
    await runAuditExport(ctx, { from: '2026-11-01', type: 'tool.called', run: RUN })
    expect(
      out
        .content()
        .trim()
        .split('\n')
        .map(l => JSON.parse(l))
    ).toEqual([event(1), event(2)])
    expect(calls[0]?.url.searchParams.get('from')).toBe('2026-11-01')
    expect(calls[0]?.url.searchParams.get('type')).toBe('tool.called')
    expect(calls[0]?.url.searchParams.get('runId')).toBe(RUN)
    expect(calls[0]?.url.searchParams.has('limit')).toBe(false)
    expect(log.lines.join('\n')).toContain('Exported 2 audit events')
  })

  it('writes to --out with mode 0600', async () => {
    const t = await loggedIn()
    const { fetch } = mockFetch({
      '/api/agents/audit/export': () => ndjson([event(1), { end: true, count: 1 }]),
    })
    const { ctx, out } = await testContext({ store: t.store, fetch })
    const file = join(t.dir, 'audit.ndjson')
    await runAuditExport(ctx, { out: file })
    expect(JSON.parse((await readFile(file, 'utf8')).trim())).toEqual(event(1))
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(out.content()).toBe('')
  })

  it('fails when the trailer is missing or the server reports an error', async () => {
    const { store } = await loggedIn()
    for (const lines of [[event(1)], [event(1), { error: 'The export failed; run it again.' }]]) {
      const { fetch } = mockFetch({ '/api/agents/audit/export': () => ndjson(lines) })
      const { ctx } = await testContext({ store, fetch })
      const err = await captureError(runAuditExport(ctx))
      expect(exitCodeFor(err)).toBe(EXIT_ERROR)
    }
  })

  it('a 403 is exit 3', async () => {
    const { store } = await loggedIn()
    const { fetch } = mockFetch({
      '/api/agents/audit/export': () =>
        jsonResponse({ error: 'Only admins can export the audit record', statusCode: 403 }, 403),
    })
    const { ctx } = await testContext({ store, fetch })
    expect(exitCodeFor(await captureError(runAuditExport(ctx)))).toBe(EXIT_FORBIDDEN)
  })
})

describe('agents audit list', () => {
  it('asks for the newest 50 and prints a table, or the array under --json', async () => {
    const { store } = await loggedIn()
    const lines = [
      event(2, { type: 'run.settled', data: { status: 'succeeded' } }),
      event(1),
      { end: true, count: 2 },
    ]
    const { fetch, calls } = mockFetch({ '/api/agents/audit/export': () => ndjson(lines) })
    const { ctx, out } = await testContext({ store, fetch })
    await runAuditList(ctx)
    expect(calls[0]?.url.searchParams.get('limit')).toBe('50')
    const table = out.content()
    expect(table).toContain('run.settled')
    expect(table).toContain('succeeded')
    expect(table).toContain('search_knowledge ok')
    expect(table).toContain('ada@example.com')

    const json = await testContext({
      store,
      fetch: mockFetch({ '/api/agents/audit/export': () => ndjson(lines) }).fetch,
      json: true,
    })
    await runAuditList(json.ctx, { limit: 5 })
    expect(JSON.parse(json.out.content())).toHaveLength(2)
  })
})
