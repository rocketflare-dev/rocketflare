/**
 * The remote MCP servers' contracts and an installation's admin-entered address
 * (`src/integrations.ts`, `src/routes/integrations.ts`): what an admin may enter, what a new server
 * defaults to, what no response carries, and the audit row's shape. The tables' side (isolation,
 * the slug's unique index, the cascades) is `packages/kit-integrations/tests/api/integrations-mcp-tables.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import {
  addIntegrationMcpServerRequestSchema,
  integrationBaseUrlSchema,
  integrationMcpAuthSchema,
  integrationMcpExposureChangedSchema,
  integrationMcpServerSchema,
  integrationMcpServerSlugSchema,
  integrationMcpServerUrlSchema,
  integrationPolicySchema,
  isPublicHostname,
  mcpDefaultApproval,
  mcpEffectiveApproval,
  mcpLogoSchema,
  mcpPersonalChoiceAllowed,
  mcpStricter,
  mcpToolSideEffects,
  publicHttpsUrlProblem,
  updateIntegrationInstallationRequestSchema,
  updateIntegrationMcpMyToolsRequestSchema,
  updateIntegrationMcpPolicyRequestSchema,
  updateIntegrationMcpServerRequestSchema,
  updateIntegrationMcpToolsRequestSchema,
} from '../../src/integrations'
import * as routes from '../../src/routes/integrations'

const REFUSED = [
  'http://mcp.acme.com/mcp',
  'https://mcp.acme.com:8443/mcp',
  'https://user:secret@mcp.acme.com/mcp',
  'https://token@mcp.acme.com/mcp',
  'https://localhost/mcp',
  'https://127.0.0.1/mcp',
  'https://10.0.0.8/mcp',
  'https://169.254.169.254/latest',
  'https://[::1]/mcp',
  'https://0x7f.1/mcp',
  'https://2130706433/mcp',
  'https://intranet/mcp',
  'https://tools.internal/mcp',
  'https://printer.local/mcp',
  'https://box.home.arpa/mcp',
  'ftp://mcp.acme.com/mcp',
  'not a url',
]

const SERVER = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'acme',
  title: 'Acme tracker',
  url: 'https://mcp.acme.com/mcp',
  auth: { kind: 'api_key', place: 'bearer' },
  ownership: 'org',
  logo: null,
  toolsFetchedAt: null,
  toolCount: 0,
  exposedToolCount: 0,
  createdAt: '2026-12-22T00:00:00Z',
  updatedAt: '2026-12-22T00:00:00Z',
  createdByUserId: null,
  updatedByUserId: null,
}

describe('an address an admin enters', () => {
  it('R1 an admin-entered address is refused unless it is https, on the default port, with no user name, on a public host, by one rule for both kinds of address', () => {
    for (const value of REFUSED) {
      expect(publicHttpsUrlProblem(value), value).not.toBeNull()
      expect(integrationBaseUrlSchema.safeParse(value).success, value).toBe(false)
      expect(integrationMcpServerUrlSchema.safeParse(value).success, value).toBe(false)
    }
    expect(publicHttpsUrlProblem('https://mcp.acme.com/mcp')).toBeNull()
    // The default port is no port: the URL parser drops it.
    expect(integrationBaseUrlSchema.parse('https://jira.acme.com:443')).toBe(
      'https://jira.acme.com'
    )
    expect(isPublicHostname('jira.acme.com')).toBe(true)
    expect(isPublicHostname('jira.acme.com.')).toBe(true)
  })

  it('a base URL is kept whole, path and query, without a trailing slash; a fragment is refused', () => {
    expect(
      integrationBaseUrlSchema.parse(' https://Jira.Acme.com/secure/Dashboard.jspa?x=1 ')
    ).toBe('https://jira.acme.com/secure/Dashboard.jspa?x=1')
    expect(integrationBaseUrlSchema.parse('https://hooks.acme.com/services/T0/B0/')).toBe(
      'https://hooks.acme.com/services/T0/B0'
    )
    expect(integrationBaseUrlSchema.parse('https://jira.acme.com/')).toBe('https://jira.acme.com')
    expect(integrationBaseUrlSchema.safeParse('https://jira.acme.com/x#y').success).toBe(false)
  })

  it('a server URL keeps its path without a trailing slash, and refuses a query or a fragment', () => {
    expect(integrationMcpServerUrlSchema.parse('https://MCP.acme.com/v1/mcp/')).toBe(
      'https://mcp.acme.com/v1/mcp'
    )
    expect(integrationMcpServerUrlSchema.parse('https://mcp.acme.com')).toBe('https://mcp.acme.com')
    for (const value of [
      'https://mcp.acme.com/mcp?key=sk-1',
      'https://mcp.acme.com/mcp#x',
      'https://mcp.acme.com/mcp?',
    ]) {
      expect(integrationMcpServerUrlSchema.safeParse(value).success, value).toBe(false)
    }
  })

  it('an installation update takes a base URL through the same check, and null clears it', () => {
    expect(
      updateIntegrationInstallationRequestSchema.parse({ baseUrl: 'https://jira.acme.com/x' })
    ).toEqual({ baseUrl: 'https://jira.acme.com/x' })
    expect(updateIntegrationInstallationRequestSchema.parse({ baseUrl: null })).toEqual({
      baseUrl: null,
    })
    expect(
      updateIntegrationInstallationRequestSchema.safeParse({ baseUrl: 'http://10.0.0.1' }).success
    ).toBe(false)
  })
})

describe('adding a remote MCP server', () => {
  it('R2 a new server is the organisation’s unless the admin says otherwise, and takes no trust', () => {
    const added = addIntegrationMcpServerRequestSchema.parse({
      slug: 'acme',
      title: 'Acme tracker',
      url: 'https://mcp.acme.com/mcp',
      auth: { kind: 'none' },
    })
    expect(added.ownership).toBe('org')
    expect(
      addIntegrationMcpServerRequestSchema.safeParse({ ...added, trust: 'trusted' }).success
    ).toBe(false)
  })

  it('a slug is one name part, so a tool name splits at its first underscore, and `mcp` is reserved', () => {
    for (const slug of ['acme', 'acme-tracker', 'a1', 'x'.repeat(24)]) {
      expect(integrationMcpServerSlugSchema.safeParse(slug).success, slug).toBe(true)
    }
    for (const slug of [
      'acme_tracker',
      'Acme',
      '1acme',
      '-acme',
      'acme-',
      'a--b',
      'mcp',
      'x'.repeat(25),
      '',
    ]) {
      expect(integrationMcpServerSlugSchema.safeParse(slug).success, slug).toBe(false)
    }
  })

  it('an API key goes as a bearer or in a named header that is not the transport’s or the protocol’s, and only with api_key sign-in', () => {
    expect(integrationMcpAuthSchema.safeParse({ kind: 'api_key', place: 'bearer' }).success).toBe(
      true
    )
    expect(
      integrationMcpAuthSchema.safeParse({
        kind: 'api_key',
        place: 'header',
        headerName: 'X-Api-Key',
      }).success
    ).toBe(true)
    for (const auth of [
      { kind: 'api_key', place: 'header' },
      { kind: 'api_key', place: 'bearer', headerName: 'X-Api-Key' },
      { kind: 'api_key', place: 'header', headerName: 'Cookie' },
      { kind: 'api_key', place: 'header', headerName: 'Mcp-Session-Id' },
      { kind: 'api_key', place: 'header', headerName: 'Bad Header' },
      { kind: 'api_key', place: 'query', headerName: 'key' },
      { kind: 'oauth2', clientSecret: 'x' },
    ]) {
      expect(integrationMcpAuthSchema.safeParse(auth).success, JSON.stringify(auth)).toBe(false)
    }
    expect(
      addIntegrationMcpServerRequestSchema.safeParse({
        slug: 'acme',
        title: 'Acme',
        url: 'https://mcp.acme.com/mcp',
        auth: { kind: 'none' },
        apiKey: 'sk-1',
      }).success
    ).toBe(false)
  })

  it('no response carries a credential: a key slipped into a server is dropped by its schema', () => {
    const parsed = integrationMcpServerSchema.parse({ ...SERVER, apiKey: 'sk-live-1', token: 't' })
    expect(JSON.stringify(parsed)).not.toContain('sk-live-1')
    expect(Object.keys(integrationMcpServerSchema.shape)).not.toContain('apiKey')
    expect(
      integrationMcpAuthSchema.safeParse({ kind: 'api_key', place: 'bearer', key: 'sk' }).success
    ).toBe(false)
  })
})

describe('tools, their choices and the policy', () => {
  it('a tool with no readOnlyHint is a write, and the admin’s override wins over the server’s hint', () => {
    expect(mcpToolSideEffects({ readOnlyHint: null }, null)).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: false }, null)).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: true }, null)).toBe('read')
    expect(mcpToolSideEffects({ readOnlyHint: true }, 'write')).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: null }, 'read')).toBe('read')
  })

  it('a tool change names each tool once, and says what changes', () => {
    const tool = { name: 'search', approval: 'allow' }
    const parse = (tools: unknown[]) =>
      updateIntegrationMcpToolsRequestSchema.safeParse({ tools }).success
    expect(parse([tool])).toBe(true)
    expect(parse([{ name: 'search', sideEffects: null }])).toBe(true)
    expect(parse([tool, tool])).toBe(false)
    expect(parse([])).toBe(false)
    expect(parse([{ name: 'search' }])).toBe(false)
    expect(parse([{ name: 'search', approval: 'sometimes' }])).toBe(false)
    expect(parse([{ name: 'search', exposed: true, sideEffects: null }])).toBe(false)
  })

  it('a tool starts allowed when it only reads, else asks; the organisation’s setting is laid over it', () => {
    expect(mcpDefaultApproval({ readOnlyHint: true }, null)).toBe('allow')
    expect(mcpDefaultApproval({ readOnlyHint: false }, null)).toBe('ask')
    expect(mcpDefaultApproval({ readOnlyHint: null }, null)).toBe('ask')
    expect(mcpDefaultApproval({ readOnlyHint: true }, 'write')).toBe('ask')
    const table = (['allow', 'ask', 'off'] as const).map(a => [
      a,
      mcpEffectiveApproval('off', a),
      mcpEffectiveApproval('trusted_only', a),
      mcpEffectiveApproval('any', a),
    ])
    expect(table).toEqual([
      ['allow', 'off', 'ask', 'allow'],
      ['ask', 'off', 'ask', 'ask'],
      ['off', 'off', 'off', 'off'],
    ])
  })

  it('the effective choice is the strictest of the setting, the admin’s choice and the person’s, and a person is never looser than the admin', () => {
    const all = ['allow', 'ask', 'off'] as const
    const rows: string[] = []
    for (const policy of ['off', 'trusted_only', 'any'] as const) {
      for (const admin of all) {
        for (const own of [null, 'ask', 'off'] as const) {
          const base = mcpEffectiveApproval(policy, admin)
          const got = mcpEffectiveApproval(policy, admin, own)
          // Never looser than either, and exactly the stricter of the two.
          expect(got).toBe(mcpStricter(base, own ?? 'allow'))
          rows.push(`${policy}/${admin}/${own} ${got}`)
        }
      }
    }
    expect(rows).toContain('any/allow/null allow')
    expect(rows).toContain('any/allow/ask ask')
    expect(rows).toContain('any/ask/off off')
    expect(rows).toContain('any/off/ask off')
    expect(rows).toContain('trusted_only/allow/null ask')
    expect(rows).toContain('trusted_only/allow/off off')
    expect(rows).toContain('off/allow/ask off')
    expect(
      all.flatMap(admin =>
        all.filter(own => mcpPersonalChoiceAllowed(admin, own)).map(o => `${admin}>${o}`)
      )
    ).toEqual(['allow>allow', 'allow>ask', 'allow>off', 'ask>ask', 'ask>off', 'off>off'])
  })

  it('a person’s request names Needs approval or Off, or null to go back; never Always allow', () => {
    const ok = (approval: unknown) =>
      updateIntegrationMcpMyToolsRequestSchema.safeParse({ tools: [{ name: 'a', approval }] })
        .success
    expect([ok('ask'), ok('off'), ok(null), ok('allow'), ok(undefined)]).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
  })

  it('a logo is a small image data URL, never a link or another type', () => {
    expect(mcpLogoSchema.safeParse('data:image/png;base64,iVBORw0KGgo=').success).toBe(true)
    expect(mcpLogoSchema.safeParse('data:image/svg+xml;base64,PHN2Zy8+').success).toBe(true)
    for (const value of [
      'data:image/svg+xml,<svg/>',
      'https://cdn.acme.com/logo.png',
      'data:text/html;base64,PGh0bWw+',
      `data:image/png;base64,${'A'.repeat(100_000)}`,
    ]) {
      expect(mcpLogoSchema.safeParse(value).success, value.slice(0, 40)).toBe(false)
    }
    expect(
      integrationMcpServerSchema.safeParse({ ...SERVER, logo: 'https://x.com/a.png' }).success
    ).toBe(false)
  })

  it('R7 the MCP server policy is the organisation’s own setting, not an installation’s', () => {
    expect(updateIntegrationMcpPolicyRequestSchema.parse({ mcpServers: 'trusted_only' })).toEqual({
      mcpServers: 'trusted_only',
    })
    expect(updateIntegrationMcpPolicyRequestSchema.safeParse({ mcpServers: 'all' }).success).toBe(
      false
    )
    expect(Object.keys(integrationPolicySchema.shape)).not.toContain('mcpServers')
    expect(routes.updateIntegrationMcpPolicyRoute.path).toBe('/api/integrations/mcp/policy')
    expect(routes.updateIntegrationMcpPolicyRoute.errors?.map(e => e.status)).toContain(403)
  })

  it('the exposure audit row says whether the server came or went, and each changed tool, before and after', () => {
    const data = {
      serverId: SERVER.id,
      slug: 'acme',
      server: null,
      tools: [
        { name: 'search', before: null, after: { approval: 'allow', sideEffects: null } },
        { name: 'delete', before: { approval: 'ask', sideEffects: 'write' }, after: null },
      ],
    }
    expect(integrationMcpExposureChangedSchema.parse(data)).toEqual(data)
    expect(
      integrationMcpExposureChangedSchema.safeParse({ ...data, server: 'trusted' }).success
    ).toBe(false)
  })

  it('an edit names a field at least, checks the address as the add does, and never takes the slug', () => {
    expect(updateIntegrationMcpServerRequestSchema.safeParse({}).success).toBe(false)
    expect(
      updateIntegrationMcpServerRequestSchema.parse({ url: 'https://mcp.acme.example.com/mcp/' })
    ).toEqual({ url: 'https://mcp.acme.example.com/mcp' })
    for (const body of [
      { url: 'http://mcp.acme.example.com/mcp' },
      { url: 'https://10.0.0.1/mcp' },
      { title: '  ' },
      { slug: 'other' },
    ]) {
      expect(
        updateIntegrationMcpServerRequestSchema.safeParse(body).success,
        JSON.stringify(body)
      ).toBe(false)
    }
  })
})

describe('the routes', () => {
  const mcpRoutes = Object.values(routes).filter(r => r.path.startsWith('/api/integrations/mcp/'))

  it('R2 every way to manage a server is a route beside the foundation’s, and every change names its 403', () => {
    expect(mcpRoutes.map(r => `${r.method} ${r.path}`).sort()).toEqual([
      'DELETE /api/integrations/mcp/connections/:id/tools',
      'DELETE /api/integrations/mcp/servers/:id',
      'GET /api/integrations/mcp/connections/:id/tools',
      'GET /api/integrations/mcp/policy',
      'GET /api/integrations/mcp/servers',
      'GET /api/integrations/mcp/servers/:id/tools',
      'PATCH /api/integrations/mcp/servers/:id',
      'POST /api/integrations/mcp/servers',
      'POST /api/integrations/mcp/servers/:id/connections',
      'POST /api/integrations/mcp/servers/:id/tools/refresh',
      'PUT /api/integrations/mcp/connections/:id/tools',
      'PUT /api/integrations/mcp/policy',
      'PUT /api/integrations/mcp/servers/:id/tools',
    ])
    expect(new Set(Object.values(routes).map(r => r.id)).size).toBe(Object.values(routes).length)
    for (const route of mcpRoutes) {
      const statuses = route.errors?.map(e => e.status) ?? []
      expect(statuses, route.id).toContain(404) // dark without the flag
      if (route.method !== 'GET' || route.path.endsWith('/tools')) {
        expect(statuses, route.id).toContain(403)
      }
    }
  })
})
