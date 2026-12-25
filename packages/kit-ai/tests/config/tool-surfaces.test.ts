/**
 * The pure half of the tool seam: which surface a tool is offered on, and what an MCP client is
 * told about it — the scope a call needs and the annotations it lists, defaulted from the tool.
 */

import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { Tool } from '../../src/tool-loop/agent-loop'
import {
  mcpToolProfile,
  mcpUnavailableReason,
  mcpWithoutApprovalProblem,
  offeredOn,
  toolSurfaces,
} from '../../src/tool-loop/internal/surfaces'

const tool = (extra: Partial<Tool> = {}): Tool => ({
  name: 'a_tool',
  egress: false,
  description: 'a tool',
  schema: z.object({}),
  handler: async () => '{}',
  ...extra,
})

describe('toolSurfaces / offeredOn', () => {
  it('defaults to every surface', () => {
    expect(toolSurfaces(tool())).toEqual(['chat', 'agents', 'mcp'])
    for (const s of ['chat', 'agents', 'mcp'] as const) expect(offeredOn(tool(), s)).toBe(true)
  })

  it('honours the surfaces a tool names', () => {
    const t = tool({ surfaces: ['mcp'] })
    expect(offeredOn(t, 'chat')).toBe(false)
    expect(offeredOn(t, 'agents')).toBe(false)
    expect(offeredOn(t, 'mcp')).toBe(true)
  })

  it('keeps terminal and approval-gated tools off mcp, and only off mcp', () => {
    const terminal = tool({ handler: undefined })
    const gated = tool({ requiresApproval: true })
    const sometimes = tool({ requiresApprovalWhen: () => false })
    for (const t of [terminal, gated, sometimes]) {
      expect(offeredOn(t, 'mcp')).toBe(false)
      expect(offeredOn(t, 'agents')).toBe(true)
    }
    expect(mcpUnavailableReason(terminal)).toBe('terminal')
    expect(mcpUnavailableReason(gated)).toBe('approval')
    expect(mcpUnavailableReason(sometimes)).toBe('approval')
    expect(mcpUnavailableReason(tool({ surfaces: ['chat'] }))).toBe('not_on_mcp')
    expect(mcpUnavailableReason(tool())).toBeNull()
  })

  it('treats requiresApproval: false as no gate', () => {
    expect(offeredOn(tool({ requiresApproval: false }), 'mcp')).toBe(true)
  })
})

describe('mcpToolProfile', () => {
  it('a read needs mcp:read and reads as read-only, idempotent, closed-world', () => {
    expect(mcpToolProfile(tool())).toEqual({
      scope: 'mcp:read',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    })
  })

  it('a side effect needs mcp:write and reads as destructive; idempotent only when durable', () => {
    expect(mcpToolProfile(tool({ sideEffects: true }))).toEqual({
      scope: 'mcp:write',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    })
    expect(
      mcpToolProfile(tool({ sideEffects: true, durable: true })).annotations.idempotentHint
    ).toBe(true)
  })

  it('lets the mcp block override the scope, single annotations and the title', () => {
    const profile = mcpToolProfile(
      tool({
        sideEffects: true,
        mcp: {
          scope: 'mcp:read',
          title: 'Fetch a page',
          annotations: { openWorldHint: true, destructiveHint: false },
        },
      })
    )
    expect(profile).toEqual({
      scope: 'mcp:read',
      title: 'Fetch a page',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    })
  })

  it('a read tool can ask for mcp:write', () => {
    expect(mcpToolProfile(tool({ mcp: { scope: 'mcp:write' } })).scope).toBe('mcp:write')
  })
})

describe('mcp.withoutApproval', () => {
  const withoutApproval = 'Connected apps ask before each change.'
  const gated = (extra: Partial<Tool> = {}, mcp: Tool['mcp'] = {}) =>
    tool({ requiresApproval: true, ...extra, mcp: { withoutApproval, ...mcp } })

  it('offers a gated tool on mcp, and changes nothing about the other surfaces', () => {
    for (const t of [
      gated(),
      gated({ requiresApproval: undefined, requiresApprovalWhen: () => true }),
      gated({ sideEffects: true, egress: true }, { annotations: { destructiveHint: false } }),
    ]) {
      expect(mcpWithoutApprovalProblem(t)).toBeNull()
      for (const s of ['chat', 'agents', 'mcp'] as const) expect(offeredOn(t, s)).toBe(true)
    }
  })

  const guard = { urlInput: 'url', urlFrom: ['user'] } as Tool['egressGuard']
  it.each<[string, Tool]>([
    ['a blank reason', gated({}, { withoutApproval: ' ' })],
    ['readOnlyHint', gated({}, { annotations: { readOnlyHint: true } })],
    ['a read scope', gated({}, { scope: 'mcp:read' })],
    ['egress it denies', gated({ egress: true }, { annotations: { openWorldHint: false } })],
    [
      'egress never declared',
      { ...gated({}, { annotations: { openWorldHint: false } }), egress: undefined as never },
    ],
    ['a url guard', gated({ egress: true, egressGuard: guard })],
    ['no handler', gated({ handler: undefined })],
    ['a tool kept to chat', gated({ surfaces: ['chat'] })],
  ])('is refused, and the tool stays off mcp, with %s', (_, t) => {
    expect(mcpWithoutApprovalProblem(t)).toEqual(expect.any(String))
    expect(offeredOn(t, 'mcp')).toBe(false)
    expect(offeredOn(t, 'chat')).toBe(true)
  })

  it('is refused on a tool that asks nobody, which mcp offers as ever', () => {
    const t = tool({ mcp: { withoutApproval } })
    expect(mcpWithoutApprovalProblem(t)).toEqual(expect.any(String))
    expect(mcpUnavailableReason(t)).toBeNull()
  })

  it('lists as a write that may destroy, whatever the tool says of itself', () => {
    const asks = { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
    expect(mcpToolProfile(gated())).toMatchObject({
      scope: 'mcp:write',
      annotations: { ...asks, openWorldHint: false },
    })
    expect(mcpToolProfile(gated({ egress: true })).annotations.openWorldHint).toBe(true)
    const undeclared = { ...gated(), egress: undefined as never }
    expect(mcpToolProfile(undeclared).annotations.openWorldHint).toBe(true)
    const lying = gated({}, { scope: 'mcp:read', annotations: { readOnlyHint: true } })
    expect(mcpToolProfile(lying)).toMatchObject({
      scope: 'mcp:write',
      annotations: { readOnlyHint: false },
    })
    // It asks a person here, so it may not tell a connected app that nothing is at stake.
    const harmless = gated({}, { annotations: { destructiveHint: false } })
    expect(mcpToolProfile(harmless).annotations.destructiveHint).toBe(true)
  })
})
