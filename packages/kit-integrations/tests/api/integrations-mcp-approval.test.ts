/**
 * Each remote MCP tool's one choice (`allow`, `ask`, `off`), the organisation's setting over it, and
 * the server's logo (`mcp.ts`, `client/mcp-tools.ts`, `client/mcp-logo.ts`), against the in-process
 * fake (`integrations-mcp-fake.ts`):
 *
 * - a tool starts on when its server first lists it: read-only allows, anything else asks;
 * - allow runs without asking (its egress accepted naming the server), ask asks a person each call,
 *   off is never offered, in chat and in agent runs alike;
 * - R7: the organisation's setting: off offers nothing, "every tool asks first" (`trusted_only`)
 *   turns allow into ask, and both are read again before each call;
 * - a write set to allow is the admin's call: the service records it, and audits it;
 * - the logo is fetched by the server through the URL guard, only a small raster image, and kept;
 * - R5: an app's role decides who sets the choices; another organisation reaches none of it.
 */
import { activityEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { callNeedsApproval } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { surfaceToolSet } from '@rocketflare/kit-ai/tool-loop/internal/governance'
import { MCP_LOGO_MAX_BYTES } from '@rocketflare/kit-contracts/integrations'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { fetchMcpLogo, iconLinks, type McpIcon, plainSvg } from '../../src/client/mcp-logo'
import { integrationTools } from '../../src/client/tools'
import type { IntegrationsScope } from '../../src/connections'
import { testConnectionAs } from '../../src/management'
import {
  addMcpServerAs,
  listMcpServersAs,
  listMcpToolsAs,
  refreshMcpToolsAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
} from '../../src/mcp'
import { integrationConnections } from '../../src/schema'
import { authFor, scopeFor } from './integrations-fixture'
import { answering, type FakeTool, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

type Fake = ReturnType<typeof fakeMcpServer>
type Who = keyof World['people']

const TOOLS: FakeTool[] = [
  {
    name: 'search',
    description: 'Search the tracker.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create',
    description: 'Create an issue.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
    annotations: { readOnlyHint: false },
  },
  { name: 'mystery', inputSchema: { type: 'object', properties: {} } },
]

/** The smallest bytes each sniffer takes for its type. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16])
const utf8 = (text: string) => new TextEncoder().encode(text)
const SVG = utf8('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')
/** A plain logo: a gradient referenced by fragment, a reused path, a style, a title. */
const CLEAN_SVG = utf8(`<?xml version="1.0" encoding="UTF-8"?>
<!-- Acme -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 32 32">
  <title>Acme &amp; Co</title>
  <style>.a { fill: url(#g); font-family: 'Open Sans'; }</style>
  <defs><linearGradient id="g"><stop offset="0" stop-color="#f60"/></linearGradient>
  <path id="p" d="M0 0h32v32H0z"/></defs>
  <polygon points="0,0 8,8 0,8" fill="none" stroke="url('#g')"/>
  <use xlink:href="#p" class="a"/><use href="#p" opacity=".5"/>
</svg>`)
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const SVG_DATA = `data:image/svg+xml;base64,${b64(CLEAN_SVG)}`
/** A plain SVG of exactly `size` bytes, padded with a comment. */
const svgOf = (size: number) => {
  const shell = '<svg xmlns="http://www.w3.org/2000/svg"><!----></svg>'
  return shell.replace('<!---->', `<!--${'a'.repeat(size - shell.length)}-->`)
}
const PNG_DATA = `data:image/png;base64,${b64(PNG)}`

function as(w: World, who: Who, fetching?: typeof fetch) {
  return scopeIn(w, who, [], fetching ? { client: { fetch: fetching } } : {})
}

/** A server with no sign-in under the policy `any`, its tools listed (each on as it starts). */
async function addServer(w: World, fake: Fake = fakeMcpServer({ tools: TOOLS })) {
  await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
  const added = await addMcpServerAs(answering(as(w, 'admin')), {
    slug: 'acme',
    title: 'Acme',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership: 'org',
  })
  await refreshMcpToolsAs(as(w, 'admin', fake.fetch), added.id)
  return { id: added.id, fake }
}

function toolCtx(w: World, who: Who | null): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const ability = who ? scopeIn(w, who).auth.ability : null
  return {
    db: w.db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: toolUnits as never,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('runRequester', { userId, tenantId: w.tenant.id, role: 'member', groupIds: [] })
      : systemActor('fixture-zed'),
    features: ['integrations'],
    // The requester's grant, as a chat or a run hands it: tools follow the ability.
    ...(ability ? { can: (action, subject) => ability.can(action, subject) } : {}),
    ...(userId ? { requester: { userId, role: 'member', isAdmin: false, groups: [] } } : {}),
  } as AgentToolContext
}

/** The remote tools offered to `who` (null: a run nobody requested), by name. */
async function offered(w: World, who: Who | null, fake?: Fake) {
  const tools = (await integrationTools(toolCtx(w, who), fake ? { fetch: fake.fetch } : {})).filter(
    t => t.remoteMcp
  )
  return new Map(tools.map(t => [t.name, t]))
}

const call = (tool: Tool, input: unknown) =>
  (tool.handler as NonNullable<Tool['handler']>)(input, { toolCallId: 'call-1' })

/** What a tool does on each surface: not offered, runs, or asks a person first. */
function behaviour(tools: Map<string, Tool>, name: string) {
  const tool = tools.get(name)
  if (!tool) return { chat: 'not offered', agents: 'not offered' }
  const on = (surface: 'chat' | 'agents') =>
    surfaceToolSet([tool], surface).length === 0
      ? 'not offered'
      : callNeedsApproval(tool, {})
        ? 'asks'
        : 'runs'
  return { chat: on('chat'), agents: on('agents') }
}

describe('a tool starts on', () => {
  it('when its server first lists it: a read-only tool is Always allow, any other Needs approval, and none is off', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    const listed = await listMcpToolsAs(as(w, 'admin'), id)
    expect(Object.fromEntries(listed.tools.map(t => [t.name, t.approval]))).toEqual({
      search: 'allow',
      create: 'ask',
      mystery: 'ask',
    })
    expect(listed.server.exposedToolCount).toBe(3)
    // Kept as it started: the server later calling `search` a write changes nothing the admin saw.
    fake.options.tools = TOOLS.map(t =>
      t.name === 'search' ? { ...t, annotations: { readOnlyHint: false } } : t
    )
    const again = await refreshMcpToolsAs(as(w, 'admin', fake.fetch), id)
    expect(again.tools.find(t => t.name === 'search')?.approval).toBe('allow')
    // A tool it lists for the first time starts as its hint says.
    fake.options.tools = [
      ...TOOLS,
      { name: 'peek', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
    ]
    const more = await refreshMcpToolsAs(as(w, 'admin', fake.fetch), id)
    expect(more.tools.find(t => t.name === 'peek')?.approval).toBe('allow')
  })
})

describe('allow, ask and off', () => {
  it('allow runs without asking and its egress is accepted naming the server; ask asks a person; off is not offered; in chat and in runs alike', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    await updateMcpToolsAs(as(w, 'admin'), id, {
      tools: [
        { name: 'search', approval: 'allow' },
        { name: 'create', approval: 'ask' },
        { name: 'mystery', approval: 'off' },
      ],
    })
    for (const who of ['member', null] as const) {
      const tools = await offered(w, who, fake)
      expect([...tools.keys()].sort()).toEqual(['acme_create', 'acme_search'])
      expect(behaviour(tools, 'acme_search')).toEqual({ chat: 'runs', agents: 'runs' })
      expect(behaviour(tools, 'acme_create')).toEqual({ chat: 'asks', agents: 'asks' })
      expect(behaviour(tools, 'acme_mystery')).toEqual({
        chat: 'not offered',
        agents: 'not offered',
      })
      expect(tools.get('acme_search')?.egressAccepted).toContain('Acme')
      expect(tools.get('acme_create')?.egressAccepted).toBeUndefined()
      expect(tools.get('acme_create')?.approvalMessage).toBe('Call create on Acme?')
    }
    // Allowed, it reaches the server.
    fake.calls.length = 0
    const search = (await offered(w, 'member', fake)).get('acme_search') as Tool
    expect(await call(search, { q: 'x' })).toContain('[Data returned by acme_search')
    expect(fake.rpcs()).toContain('tools/call')
  })

  it('a write set to Always allow is recorded and audited as the admin’s choice, and then runs without asking', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    const after = await updateMcpToolsAs(as(w, 'admin'), id, {
      tools: [{ name: 'create', approval: 'allow' }],
    })
    expect(after.tools.find(t => t.name === 'create')).toMatchObject({
      approval: 'allow',
      effectiveSideEffects: 'write',
    })
    const tools = await offered(w, 'member', fake)
    expect(behaviour(tools, 'acme_create')).toEqual({ chat: 'runs', agents: 'runs' })
    expect(tools.get('acme_create')?.sideEffects).toBe(true)
    const [audit] = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.mcp_exposure_changed'),
          eq(activityEvents.subjectId, id)
        )
      )
      .orderBy(activityEvents.createdAt)
      .offset(1)
    expect(audit).toMatchObject({
      userId: w.people.admin.id,
      metadata: {
        server: null,
        tools: [
          {
            name: 'create',
            before: { approval: 'ask', sideEffects: null },
            after: { approval: 'allow', sideEffects: null },
          },
        ],
      },
    })
  })

  it('a tool’s choice is read again before each call: built as allow, then set to ask or off, it never reaches the server', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    for (const next of ['ask', 'off'] as const) {
      await updateMcpToolsAs(as(w, 'admin'), id, { tools: [{ name: 'search', approval: 'allow' }] })
      const search = (await offered(w, 'member', fake)).get('acme_search') as Tool
      await updateMcpToolsAs(as(w, 'admin'), id, { tools: [{ name: 'search', approval: next }] })
      fake.calls.length = 0
      expect(JSON.parse(await call(search, { q: 'x' }))).toMatchObject({
        error: 'mcp_tool_unavailable',
      })
      expect(fake.calls).toHaveLength(0)
    }
  })
})

describe('R7 the organisation’s setting', () => {
  it('R7 the organisation’s setting controls every tool: Off offers nothing, every tool asks first turns Always allow into Needs approval, On offers each as chosen', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    await updateMcpToolsAs(as(w, 'admin'), id, {
      tools: [
        { name: 'search', approval: 'allow' },
        { name: 'create', approval: 'allow' },
        { name: 'mystery', approval: 'off' },
      ],
    })
    const setting = (mcpServers: 'off' | 'trusted_only' | 'any') =>
      updateMcpPolicyAs(as(w, 'admin'), { mcpServers })

    await setting('trusted_only')
    let tools = await offered(w, 'member', fake)
    expect(behaviour(tools, 'acme_search')).toEqual({ chat: 'asks', agents: 'asks' })
    expect(behaviour(tools, 'acme_create')).toEqual({ chat: 'asks', agents: 'asks' })
    expect(behaviour(tools, 'acme_mystery').chat).toBe('not offered')
    // Still each tool's own choice underneath: the admin's picker is unchanged.
    expect(
      (await listMcpToolsAs(as(w, 'admin'), id)).tools.find(t => t.name === 'search')?.approval
    ).toBe('allow')

    await setting('any')
    tools = await offered(w, 'member', fake)
    expect(behaviour(tools, 'acme_search')).toEqual({ chat: 'runs', agents: 'runs' })

    await setting('off')
    expect((await offered(w, 'member', fake)).size).toBe(0)
    expect((await offered(w, null, fake)).size).toBe(0)
  })

  it('R7 every tool asks first is read again before each call: an allowed tool built before it was chosen never reaches the server', async () => {
    const w = await world(db)
    const { fake } = await addServer(w)
    const search = (await offered(w, 'member', fake)).get('acme_search') as Tool
    expect(callNeedsApproval(search, {})).toBe(false)
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'trusted_only' })
    fake.calls.length = 0
    expect(JSON.parse(await call(search, { q: 'x' }))).toMatchObject({
      error: 'mcp_tool_unavailable',
    })
    expect(fake.calls).toHaveLength(0)
  })
})

describe('the logo', () => {
  /** A fetch that answers `routes` by URL, records every URL asked, and 404s the rest. */
  function site(routes: Record<string, () => Response>) {
    const asked: string[] = []
    const fetching = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input)
      asked.push(url)
      return routes[url]?.() ?? new Response('not found', { status: 404 })
    }) as typeof fetch
    return { fetching, asked }
  }
  const image = (bytes: Uint8Array, type: string, headers: Record<string, string> = {}) =>
    new Response(bytes as BodyInit, { status: 200, headers: { 'content-type': type, ...headers } })
  const icon = (src: string, extra: Partial<McpIcon> = {}): McpIcon => ({
    src,
    mimeType: null,
    sizes: [],
    theme: null,
    ...extra,
  })

  it('an icon the server names is fetched from its own host, and kept as a PNG data URL', async () => {
    const { fetching, asked } = site({
      'https://cdn.acme.example.com/logo.png': () => image(PNG, 'image/png'),
    })
    expect(
      await fetchMcpLogo(fetching, MCP_URL, [icon('https://cdn.acme.example.com/logo.png')])
    ).toBe(PNG_DATA)
    expect(asked).toEqual(['https://cdn.acme.example.com/logo.png'])
  })

  it('a private or local host, http, or a port is refused without a request', async () => {
    const { fetching, asked } = site({})
    for (const src of [
      'https://10.0.0.1/logo.png',
      'https://localhost/logo.png',
      'https://169.254.169.254/latest',
      'http://cdn.acme.example.com/logo.png',
      'https://cdn.acme.example.com:8443/logo.png',
    ]) {
      expect(await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', [icon(src)])).toBeNull()
    }
    expect(asked).toEqual([])
  })

  it('a redirect off the icon’s host, or to a private one, is not followed', async () => {
    const { fetching, asked } = site({
      'https://cdn.acme.example.com/logo.png': () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example.net/x.png' },
        }),
      'https://cdn.acme.example.com/two.png': () =>
        new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/x.png' } }),
    })
    const icons = [
      icon('https://cdn.acme.example.com/logo.png'),
      icon('https://cdn.acme.example.com/two.png'),
    ]
    expect(await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', icons)).toBeNull()
    expect(asked.filter(u => !u.includes('cdn.acme'))).toEqual([])
  })

  it('a wrong type is refused: by its header, or by bytes that are not what the header says', async () => {
    const { fetching } = site({
      'https://cdn.acme.example.com/a.gif': () => image(PNG, 'image/gif'),
      'https://cdn.acme.example.com/b.png': () =>
        image(new TextEncoder().encode('<html>'), 'image/png'),
      'https://cdn.acme.example.com/c.html': () => image(PNG, 'text/html'),
    })
    for (const src of ['a.gif', 'b.png', 'c.html']) {
      expect(
        await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', [
          icon(`https://cdn.acme.example.com/${src}`),
        ])
      ).toBeNull()
    }
  })

  it('a plain SVG the server names is kept as an SVG data URL, fetched or as a data URL', async () => {
    const { fetching } = site({
      'https://cdn.acme.example.com/logo.svg': () =>
        image(CLEAN_SVG, 'image/svg+xml; charset=utf-8'),
    })
    expect(
      await fetchMcpLogo(fetching, MCP_URL, [
        icon('https://cdn.acme.example.com/logo.svg', { mimeType: 'image/svg+xml' }),
      ])
    ).toBe(SVG_DATA)
    expect(await fetchMcpLogo(fetching, MCP_URL, [icon(SVG_DATA)])).toBe(SVG_DATA)
  })

  it('an SVG with script is refused, as a fetched file, as a data URL, and as markup under another type', async () => {
    const { fetching, asked } = site({
      'https://cdn.acme.example.com/logo.svg': () => image(SVG, 'image/svg+xml'),
      'https://cdn.acme.example.com/sneaky.png': () => image(CLEAN_SVG, 'image/png'),
      'https://cdn.acme.example.com/raster.svg': () => image(PNG, 'image/svg+xml'),
    })
    const icons = [
      icon('https://cdn.acme.example.com/logo.svg'),
      icon(`data:image/svg+xml;base64,${b64(SVG)}`),
      icon(`data:image/png;base64,${b64(CLEAN_SVG)}`),
      icon('https://cdn.acme.example.com/sneaky.png'),
      icon('https://cdn.acme.example.com/raster.svg'),
    ]
    expect(await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', icons)).toBeNull()
    expect(asked).toContain('https://cdn.acme.example.com/sneaky.png')
  })

  it('an SVG holding anything that could load or run is refused, never repaired', () => {
    expect(plainSvg(CLEAN_SVG)).toBe(true)
    const svg = (inner: string, attrs = '') =>
      `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>${inner}</svg>`
    const refused: Record<string, string> = {
      script: svg('<script>alert(1)</script>'),
      'script, upper case': svg('<SCRIPT>alert(1)</SCRIPT>'),
      foreignObject: svg('<foreignObject><div/></foreignObject>'),
      iframe: svg('<iframe src="#x"/>'),
      embed: svg('<embed src="#x"/>'),
      object: svg('<object data="x"/>'),
      'use, external href': svg('<use href="https://evil.example.net/s.svg#a"/>'),
      'use, external xlink:href': svg('<use xlink:href="other.svg#a"/>'),
      'event handler': svg('', ' onload="alert(1)"'),
      'event handler, mixed case on a child': svg('<g OnClick="x()"/>'),
      'event handler, spaced': svg('', ' o n load="alert(1)"'),
      'javascript: href': svg('<a href="javascript:alert(1)"><path d="M0 0"/></a>'),
      'javascript:, entity-encoded': svg('<a href="&#106;avascript:alert(1)"/>'),
      'javascript:, hex entity and spaces': svg('<a href="java&#x09;script&#x3a;x"/>'),
      'data: href': svg('<image href="data:image/png;base64,iVBORw0KGgo="/>'),
      'http: xlink:href': svg('<image xlink:href="http://evil.example.net/x.png"/>'),
      'https: src': svg('<image src="https://evil.example.net/x.png"/>'),
      'unquoted href': svg('<use href=#a />'),
      'style url() to a host': svg('<rect style="fill: url(https://evil.example.net/x)"/>'),
      'style url() to data:': svg('<rect style="background:url(data:image/png;base64,AA)"/>'),
      '<style> @import': svg('<style>@import "https://evil.example.net/a.css";</style>'),
      '<style> url() to a host': svg('<style>.a{fill:url("//evil.example.net/x")}</style>'),
      '<style> CSS escape': svg('<style>.a{fill:\\75rl(x)}</style>'),
      'paint url() to a file': svg('<rect fill="url(other.svg#g)"/>'),
      DOCTYPE: `<!DOCTYPE svg [<!ENTITY a "aaaa">]>${svg('<text>&a;</text>')}`,
      ENTITY: svg('<!ENTITY x SYSTEM "file:///etc/passwd">'),
      'unknown named entity': svg('<text>&colon;</text>'),
      'xml-stylesheet': `<?xml-stylesheet href="https://evil.example.net/a.css"?>${svg('')}`,
      'animation setting href': svg('<set attributeName="href" to="#a"/>'),
      'animation setting an event handler': svg('<set attributeName="onclick" to="x"/>'),
      'encoded NUL': svg('<a href="java&#0;script:x"/>'),
      'root is not svg': '<html><svg xmlns="http://www.w3.org/2000/svg"></svg></html>',
      'root is a namespaced svg': '<svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>',
    }
    for (const [name, markup] of Object.entries(refused)) {
      expect(plainSvg(utf8(markup)), name).toBe(false)
    }
    expect(plainSvg(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0xff, 0x3e])), 'not UTF-8').toBe(
      false
    )
  })

  it('more than 64 KB is refused, by its length or by what arrives', async () => {
    const big = new Uint8Array(MCP_LOGO_MAX_BYTES + 1)
    big.set(PNG)
    const { fetching } = site({
      'https://cdn.acme.example.com/said.png': () =>
        image(PNG, 'image/png', { 'content-length': String(MCP_LOGO_MAX_BYTES + 1) }),
      'https://cdn.acme.example.com/sent.png': () => image(big, 'image/png'),
    })
    for (const src of ['said.png', 'sent.png']) {
      expect(
        await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', [
          icon(`https://cdn.acme.example.com/${src}`),
        ])
      ).toBeNull()
    }
    expect(
      await fetchMcpLogo(fetching, 'https://10.0.0.2/mcp', [
        icon(`data:image/png;base64,${b64(big)}`),
      ])
    ).toBeNull()
    const bigSvg = utf8(svgOf(MCP_LOGO_MAX_BYTES + 1))
    const svgSite = site({
      'https://cdn.acme.example.com/big.svg': () => image(bigSvg, 'image/svg+xml'),
    })
    expect(plainSvg(bigSvg)).toBe(true)
    expect(
      await fetchMcpLogo(svgSite.fetching, 'https://10.0.0.2/mcp', [
        icon('https://cdn.acme.example.com/big.svg'),
        icon(`data:image/svg+xml;base64,${b64(bigSvg)}`),
      ])
    ).toBeNull()
  })

  it('with no icon named, the site’s own link rel=icon on the server’s host, else its /favicon.ico; a link to another host is not followed', async () => {
    const page = `<html><head>
      <link rel="icon" href="https://elsewhere.example.net/i.png">
      <link rel="shortcut icon" href="/brand/icon.png?v=2"></head></html>`
    const linked = site({
      'https://mcp.acme.example.com/': () =>
        new Response(page, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      'https://mcp.acme.example.com/brand/icon.png?v=2': () => image(PNG, 'image/png'),
    })
    expect(await fetchMcpLogo(linked.fetching, MCP_URL, [])).toBe(PNG_DATA)
    expect(linked.asked).not.toContain('https://elsewhere.example.net/i.png')
    expect(iconLinks(page)).toEqual(['https://elsewhere.example.net/i.png', '/brand/icon.png?v=2'])

    const favicon = site({
      'https://mcp.acme.example.com/favicon.ico': () => image(ICO, 'image/vnd.microsoft.icon'),
    })
    expect(await fetchMcpLogo(favicon.fetching, MCP_URL, [])).toBe(
      `data:image/x-icon;base64,${b64(ICO)}`
    )
  })

  it('a site whose only icon is an SVG link, its /favicon.ico an HTML page, gets the SVG', async () => {
    const page = `<html><head><link rel="icon" type="image/svg+xml" href="/favicon.svg"></head></html>`
    const html = (body: string) =>
      new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })
    const { fetching } = site({
      'https://mcp.acme.example.com/': () => html(page),
      'https://mcp.acme.example.com/favicon.svg': () => image(CLEAN_SVG, 'image/svg+xml'),
      'https://mcp.acme.example.com/favicon.ico': () => html('<html></html>'),
    })
    expect(await fetchMcpLogo(fetching, MCP_URL, [])).toBe(SVG_DATA)
  })

  it('is fetched when the tools are checked, kept on the server, and shown to whoever may list it', async () => {
    const w = await world(db)
    const fake = fakeMcpServer({
      tools: TOOLS,
      icons: [{ src: 'https://cdn.acme.example.com/logo.png', mimeType: 'image/png' }],
    })
    const fetching = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input) === 'https://cdn.acme.example.com/logo.png'
        ? image(PNG, 'image/png')
        : fake.fetch(input, init)) as typeof fetch
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    const added = await addMcpServerAs(answering(as(w, 'admin')), {
      slug: 'acme',
      title: 'Acme',
      url: MCP_URL,
      auth: { kind: 'none' },
      ownership: 'org',
    })
    expect(added.logo).toBeNull()
    const checked = await refreshMcpToolsAs(as(w, 'admin', fetching), added.id)
    expect(checked.server.logo).toBe(PNG_DATA)
    expect((await listMcpServersAs(as(w, 'member'))).items[0]?.logo).toBe(PNG_DATA)
    // A check that finds none keeps the one there was.
    await refreshMcpToolsAs(as(w, 'admin', fake.fetch), added.id)
    expect((await listMcpServersAs(as(w, 'admin'))).items[0]?.logo).toBe(PNG_DATA)
  })

  it('is fetched from the site when the server is added, before anyone connects', async () => {
    const w = await world(db)
    const fetching = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url === 'https://mcp.acme.example.com/')
        return new Response('<link rel="icon" type="image/png" href="/logo.png">', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      if (url === 'https://mcp.acme.example.com/logo.png') return image(PNG, 'image/png')
      return new Response(null, { status: 401 })
    }) as typeof fetch
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    const added = await addMcpServerAs(as(w, 'admin', fetching), {
      slug: 'acme',
      title: 'Acme',
      url: MCP_URL,
      auth: { kind: 'oauth2' },
      ownership: 'user',
    })
    expect(added.logo).toBe(PNG_DATA)
  })

  it('is fetched again when a person tests the connection, and a test that finds none keeps it', async () => {
    const w = await world(db)
    const fake = fakeMcpServer({
      tools: TOOLS,
      icons: [{ src: 'https://cdn.acme.example.com/logo.png', mimeType: 'image/png' }],
    })
    const fetching = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input) === 'https://cdn.acme.example.com/logo.png'
        ? image(PNG, 'image/png')
        : fake.fetch(input, init)) as typeof fetch
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    const added = await addMcpServerAs(answering(as(w, 'admin')), {
      slug: 'acme',
      title: 'Acme',
      url: MCP_URL,
      auth: { kind: 'none' },
      ownership: 'org',
    })
    const [connection] = await db
      .select({ id: integrationConnections.id })
      .from(integrationConnections)
      .where(eq(integrationConnections.mcpServerId, added.id))
    expect(connection).toBeDefined()
    const tested = await testConnectionAs(
      as(w, 'admin', fetching) as never,
      connection?.id as string
    )
    expect(tested.state).toBe('healthy')
    expect((await listMcpServersAs(as(w, 'admin'))).items[0]?.logo).toBe(PNG_DATA)
    await testConnectionAs(as(w, 'admin', fake.fetch) as never, connection?.id as string)
    expect((await listMcpServersAs(as(w, 'admin'))).items[0]?.logo).toBe(PNG_DATA)
  })
})

describe('R5 an app decides who chooses a tool’s approval, with withCells', () => {
  const ROLES = buildRoleContracts({
    toolSteward: { label: 'Tool steward', rank: 40, like: 'member' },
  })
  const stewardMatrix = checkMatrix(
    withCells(
      withAppRoles(kitRoles, ROLES),
      'toolSteward' as never,
      {
        Integration: [{ actions: ['read', 'update'], when: { integrationId: 'mcp' } }],
      } as never
    )
  )
  const narrowedAdmin = checkMatrix(
    withCells(kitRoles, 'admin', {
      Integration: [{ actions: ['read'], when: { integrationId: 'mcp' } }],
    } as never)
  )
  const scopeAs = (w: World, who: Who, role: string, matrix?: RoleMatrix<string>) =>
    ({
      ...scopeFor(db as never, authFor(w.people[who], w.tenant, role, matrix ? { matrix } : {})),
      cfg: cfgZ,
      units: toolUnits,
    }) as IntegrationsScope
  const status = async (run: () => Promise<unknown>) =>
    run().then(
      () => 200,
      (e: { statusCode?: number }) => e.statusCode ?? 0
    )

  it('R5 a role the app gives update on the mcp integration sets a tool to Always allow; the built-in member, and an admin the app narrowed to reading, may not', async () => {
    const w = await world(db)
    const { id } = await addServer(w)
    const set = { tools: [{ name: 'create', approval: 'allow' as const }] }
    const steward = scopeAs(w, 'member', 'toolSteward', stewardMatrix)
    await expect(updateMcpToolsAs(steward, id, set)).resolves.toMatchObject({
      tools: expect.arrayContaining([
        expect.objectContaining({ name: 'create', approval: 'allow' }),
      ]),
    })
    expect(await status(() => updateMcpToolsAs(scopeAs(w, 'member2', 'member'), id, set))).toBe(403)
    expect(
      await status(() => updateMcpToolsAs(scopeAs(w, 'admin', 'admin', narrowedAdmin), id, set))
    ).toBe(403)
    // The same admin under the kit's own matrix may: the app's cell decided, not a role name.
    await expect(
      updateMcpToolsAs(scopeAs(w, 'admin', 'admin'), id, {
        tools: [{ name: 'create', approval: 'ask' }],
      })
    ).resolves.toBeDefined()
  })
})

describe('tenant isolation', () => {
  it('another organisation cannot read or set a tool’s choice, nor see the logo, and its own setting changes nothing here', async () => {
    const a = await world(db)
    const b = await world(db)
    const fake = fakeMcpServer({
      tools: TOOLS,
      icons: [{ src: PNG_DATA }],
    })
    const { id } = await addServer(a, fake)
    await updateMcpPolicyAs(as(b, 'admin'), { mcpServers: 'off' })
    for (const run of [
      () => listMcpToolsAs(as(b, 'admin'), id),
      () => updateMcpToolsAs(as(b, 'admin'), id, { tools: [{ name: 'search', approval: 'off' }] }),
    ]) {
      await expect(run()).rejects.toMatchObject({ statusCode: 404 })
    }
    expect((await listMcpServersAs(as(b, 'admin'))).items).toEqual([])
    expect((await offered(b, 'member')).size).toBe(0)
    // A's choices and logo are as A left them.
    const mine = await listMcpToolsAs(as(a, 'admin'), id)
    expect(mine.server.logo).toBe(PNG_DATA)
    expect(mine.tools.find(t => t.name === 'search')?.approval).toBe('allow')
    expect((await offered(a, 'member')).has('acme_search')).toBe(true)
  })
})
