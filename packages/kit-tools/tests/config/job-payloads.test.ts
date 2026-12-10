/**
 * The ids-only walk over job payloads (`../../src/dev/job-payloads.ts`, #389) and the failure
 * `pnpm plugin check` raises from it (`jobPayloadProblems`): what is accepted, what is refused,
 * the allowlist, and the kit's own jobs passing under the kit's allowlist alone.
 */

import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  jobPayloadFindings,
  KIT_JOB_PAYLOAD_ALLOWLIST,
  payloadFindings,
  staleAllowlistEntries,
} from '../../src/dev/job-payloads'
import { jobPayloadProblems } from '../../src/plugins/internal/plugin-lib.mjs'

const fields = (schema: unknown) => payloadFindings(schema).map(f => f.field)

describe('job payloads — the ids-only walk', () => {
  it('accepts ids, numbers, flags, enums, literals, times, bounded identifiers and arrays of ids', () => {
    const good = z.object({
      tenantId: z.string().uuid(),
      documentId: z.uuid(),
      attempt: z.number().int(),
      force: z.boolean().optional(),
      kind: z.enum(['a', 'b']),
      version: z.literal(2),
      at: z.string().datetime(),
      due: z.coerce.date().nullable(),
      slug: z.string().max(63),
      contentHash: z.string().min(1).max(128),
      ids: z.array(z.string().uuid()).max(50),
      either: z.union([z.string().uuid(), z.number()]),
      nested: z.object({ runId: z.string().uuid() }),
    })
    expect(payloadFindings(good)).toEqual([])
  })

  it('refuses free text, addresses, opaque values and content names', () => {
    const bad = z.object({
      tenantId: z.string().uuid(),
      note: z.string(),
      long: z.string().max(500),
      to: z.string().email(),
      link: z.string().url(),
      meta: z.record(z.string(), z.unknown()),
      blob: z.unknown(),
      anything: z.any(),
      subject: z.string().max(10),
      html: z.string().max(10).optional(),
      messages: z.array(z.object({ prompt: z.enum(['x']) })),
      lines: z.array(z.string()),
    })
    expect(fields(bad)).toEqual([
      'note',
      'long',
      'to',
      'link',
      'meta',
      'blob',
      'anything',
      'subject',
      'html',
      'messages[].prompt',
      'lines[]',
    ])
    expect(payloadFindings(z.object({ x: z.string() }))[0]?.reason).toMatch(/no `max`/)
  })

  it('reads every unit’s variants beside the kit’s, less the allowlist', () => {
    const units = [
      {
        id: 'notes',
        jobs: [
          z.object({
            type: z.literal('notes.mail'),
            payload: z.object({ noteId: z.string().uuid(), body: z.string() }),
          }),
          z.object({ type: z.literal('notes.ping'), payload: z.object({ noteId: z.uuid() }) }),
        ],
      },
    ]
    expect(jobPayloadFindings(units).map(f => [f.unit, f.type, f.field])).toEqual([
      ['notes', 'notes.mail', 'body'],
    ])
    const allowed = { ...KIT_JOB_PAYLOAD_ALLOWLIST, 'notes.mail.body': 'a fixture' }
    expect(jobPayloadFindings(units, allowed)).toEqual([])
    expect(staleAllowlistEntries(units, { ...allowed, 'notes.ping.noteId': 'stale' })).toEqual([
      'notes.ping.noteId',
    ])
  })

  it('passes the kit’s own jobs under the kit’s allowlist, and every entry still excuses one', () => {
    expect(jobPayloadFindings([])).toEqual([])
    expect(staleAllowlistEntries([])).toEqual([])
    // The kit's allowlist only shrinks: a new entry is a decision, never a way to quiet the check.
    expect(Object.keys(KIT_JOB_PAYLOAD_ALLOWLIST)).toEqual(['event.deliver.subscriber'])
  })
})

describe('plugin check — a plugin job carrying content fails', () => {
  const anchors = [
    { manifest: { id: 'notes' }, surface: { anchor: 'packages/plugin-notes/plugin.json' } },
  ]
  const units = [
    {
      id: 'notes',
      jobs: [
        z.object({
          type: z.literal('notes.mail'),
          payload: z.object({ noteId: z.string().uuid(), text: z.string() }),
        }),
      ],
    },
    {
      id: 'sales',
      jobs: [z.object({ type: z.literal('sales.x'), payload: z.object({ memo: z.string() }) })],
    },
  ]

  it('warns on the plugin’s field under its id, and leaves a domain and the kit to the gate', () => {
    const report = { jobPayloads: jobPayloadFindings(units) }
    const problems = jobPayloadProblems(report, anchors)
    expect(problems.map(p => [p.severity, p.id, p.file])).toEqual([
      ['warn', 'notes:job-payload:notes.mail.text', 'packages/plugin-notes/plugin.json'],
    ])
    expect(problems[0]?.fix).toMatch(/carry its id/)
    expect(jobPayloadProblems(null, anchors)).toEqual([])
  })
})
