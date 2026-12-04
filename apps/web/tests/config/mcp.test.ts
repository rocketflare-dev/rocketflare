/**
 * The MCP server's pure rules: which paths core reserves from plugins, who may connect under each
 * policy, which tools each exposure mode lets a client see, and the answer cap.
 */

import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  assertNoReservedPluginPaths,
  isReservedPath,
} from '@rocketflare/kit-core/http/api-prefixes'
import { kitRoles, withCells } from '@rocketflare/kit-core/permissions/internal'
import { exposedOverMcp, mayConnect } from '@rocketflare/kit-mcp/internal/settings'
import { mcpResourceMetadataUrl, mcpResourceUrl } from '@rocketflare/kit-mcp/internal/tokens'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { loadConfig } from '@/config'
import {
  capResult,
  mcpInstructions,
  untrustedNotice,
} from '../../../../packages/kit-mcp/src/server'
import { KIT_NAME } from '@rocketflare/kit-testkit/fixtures/kit-name'

const cfg = loadConfig(createTestEnv({ APP_NAME: 'Acme Tools' } as never))

const tool = (name: string, extra: Partial<Tool> = {}): Tool => ({
  name,
  egress: false,
  description: name,
  schema: z.object({}),
  handler: async () => '{}',
  ...extra,
})

describe('reserved paths', () => {
  it('reserves the MCP server, the authorization server and the OAuth documents', () => {
    for (const path of [
      '/mcp',
      '/mcp/t/acme',
      '/oauth',
      '/oauth/token',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/openid-configuration',
      '/MCP',
    ]) {
      expect(isReservedPath(path), path).toBe(true)
    }
    for (const path of ['/api/mcp', '/mcpx', '/api/oauth', '/cubejs-api']) {
      expect(isReservedPath(path), path).toBe(false)
    }
  })

  it('refuses a plugin claiming one as a mount, a prefix or a public mount, by name', () => {
    const plugin = (extra: object) => ({ id: 'greedy', ...extra })
    expect(() =>
      assertNoReservedPluginPaths([plugin({ apiPrefixes: ['/cubejs-api', '/mcp'] })])
    ).toThrow(/greedy.*\/mcp/)
    expect(() => assertNoReservedPluginPaths([plugin({ mounts: [['/oauth/x', {}]] })])).toThrow(
      /greedy/
    )
    expect(() =>
      assertNoReservedPluginPaths([plugin({ publicMounts: [['/.well-known/oauth-x', {}]] })])
    ).toThrow(/greedy/)
    expect(() =>
      assertNoReservedPluginPaths([plugin({ mounts: [['/api/greedy', {}]], apiPrefixes: ['/x'] })])
    ).not.toThrow()
  })
})

describe('who may connect', () => {
  const policy = (
    connectPolicy: 'everyone' | 'admins' | 'groups',
    connectGroupIds: string[] = []
  ) => ({
    connectPolicy,
    connectGroupIds,
  })
  it('never a support role, always an owner or admin', () => {
    for (const p of [policy('everyone'), policy('admins'), policy('groups', ['g'])]) {
      expect(mayConnect(p, 'support', ['g'], kitRoles)).toBe(false)
      expect(mayConnect(p, 'owner', [], kitRoles)).toBe(true)
      expect(mayConnect(p, 'admin', [], kitRoles)).toBe(true)
    }
  })
  it('a member under each policy', () => {
    expect(mayConnect(policy('everyone'), 'member', [], kitRoles)).toBe(true)
    expect(mayConnect(policy('admins'), 'member', ['g'], kitRoles)).toBe(false)
    expect(mayConnect(policy('groups', ['g']), 'member', ['g'], kitRoles)).toBe(true)
    expect(mayConnect(policy('groups', ['g']), 'member', ['h'], kitRoles)).toBe(false)
  })
  it("reads the app's matrix: an admin who does not set the policy is a member under it", () => {
    const roles = withCells(kitRoles, 'admin', { McpSettings: [] })
    expect(mayConnect(policy('admins'), 'admin', [], roles)).toBe(false)
    expect(mayConnect(policy('everyone'), 'admin', [], roles)).toBe(true)
    expect(mayConnect(policy('everyone'), 'owner', [], roles)).toBe(true)
  })
})

describe('exposure', () => {
  const read = tool('read_it')
  const write = tool('write_it', { sideEffects: true })
  const readScopedWrite = tool('sneaky', { sideEffects: true, mcp: { scope: 'mcp:read' } })
  const gated = tool('gated', { requiresApproval: true })
  const terminal: Tool = {
    name: 'answer',
    description: 'answer',
    egress: false,
    schema: z.object({}),
  }
  const settings = (exposure: 'read_only' | 'all' | 'selected', exposedTools: string[] = []) => ({
    exposure,
    exposedTools,
  })

  it('read_only: reads only — a sideEffects tool is never read-only, whatever its scope says', () => {
    expect(exposedOverMcp(read, settings('read_only'))).toBe(true)
    expect(exposedOverMcp(write, settings('read_only'))).toBe(false)
    expect(exposedOverMcp(readScopedWrite, settings('read_only'))).toBe(false)
  })
  it('all: every tool that can reach a client', () => {
    expect(exposedOverMcp(write, settings('all'))).toBe(true)
    expect(exposedOverMcp(gated, settings('all'))).toBe(false)
    expect(exposedOverMcp(terminal, settings('all'))).toBe(false)
  })
  it('selected: the ticked ones only', () => {
    expect(exposedOverMcp(write, settings('selected', ['write_it']))).toBe(true)
    expect(exposedOverMcp(read, settings('selected', ['write_it']))).toBe(false)
    expect(exposedOverMcp(gated, settings('selected', ['gated']))).toBe(false)
  })
})

describe('what a client is told', () => {
  it('names the deployment and the organisation, never the product', () => {
    const text = [
      mcpInstructions(cfg, 'Northwind'),
      untrustedNotice('Northwind', 'search_knowledge'),
    ].join(' ')
    expect(text).toContain('Acme Tools')
    expect(text).toContain('Northwind')
    expect(text).not.toMatch(KIT_NAME)
  })
  it('caps an answer and says how much was left out', () => {
    expect(capResult('abc', 10)).toBe('abc')
    const capped = capResult('x'.repeat(25), 10)
    expect(capped.startsWith('x'.repeat(10))).toBe(true)
    expect(capped).toContain('15 more characters')
  })
  it('builds the resource and metadata URLs from APP_URL', () => {
    const origin = new URL(cfg.APP_URL).origin
    expect(mcpResourceUrl(cfg)).toBe(`${origin}/mcp`)
    expect(mcpResourceUrl(cfg, 'acme')).toBe(`${origin}/mcp/t/acme`)
    expect(mcpResourceMetadataUrl(`${origin}/mcp/t/acme`)).toBe(
      `${origin}/.well-known/oauth-protected-resource/mcp/t/acme`
    )
  })
})
