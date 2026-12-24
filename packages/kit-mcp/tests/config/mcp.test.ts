/**
 * The MCP server's pure rules: which paths core reserves from plugins, who may connect under each
 * policy, which tools each exposure mode lets a client see, and the answer cap.
 */

import { loadConfig } from '@kit-app/config'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  assertNoReservedPluginPaths,
  isReservedPath,
} from '@rocketflare/kit-core/http/api-prefixes'
import {
  checkMatrix,
  kitRoles,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { KIT_NAME } from '@rocketflare/kit-testkit/fixtures/kit-name'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpConfig, mcpConfig } from '../../src/config'
import { exposedOverMcp, mayConnect, toMcpSettings } from '../../src/internal/settings'
import { mcpResourceMetadataUrl, mcpResourceUrl } from '../../src/internal/tokens'
import { capResult, mcpInstructions, untrustedNotice } from '../../src/server'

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
  it('nobody outside staff under any policy: an external role, or one nobody declares', () => {
    const roles = checkMatrix(
      withAppRoles(
        kitRoles,
        buildRoleContracts({
          partner: { label: 'Partner', rank: 50, like: 'member', external: true },
        })
      )
    )
    for (const p of [policy('everyone'), policy('groups', ['g'])]) {
      expect(mayConnect(p, 'partner' as never, ['g'], roles)).toBe(false)
      expect(mayConnect(p, 'retired' as never, ['g'], kitRoles)).toBe(false)
    }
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

describe("an organisation's starting point", () => {
  const parse = (slice: typeof mcpConfig, vars: Record<string, string> = {}) =>
    z.object(slice.shape).parse(vars).MCP_ENABLED_DEFAULT

  it('is off with nothing set, on where the app sets it in code, and a var still overrides it', () => {
    expect(parse(mcpConfig)).toBe(false)
    const on = createMcpConfig({ MCP_ENABLED_DEFAULT: true })
    expect(parse(on)).toBe(true)
    expect(parse(on, { MCP_ENABLED_DEFAULT: 'false' })).toBe(false)
    expect(parse(mcpConfig, { MCP_ENABLED_DEFAULT: '' })).toBe(false)
  })

  it('decides only an organisation with no saved row', () => {
    expect(toMcpSettings(undefined, { MCP_ENABLED_DEFAULT: true }).enabled).toBe(true)
    expect(toMcpSettings(undefined, { MCP_ENABLED_DEFAULT: false }).enabled).toBe(false)
  })
})
