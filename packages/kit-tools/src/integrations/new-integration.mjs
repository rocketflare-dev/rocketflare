/**
 * `pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain] [--title] [--host]`: what it writes, as
 * data. `planIntegration` is pure (it reads only whether a path exists, through the `exists` it is
 * handed) and `writePlan` writes it, refusing to overwrite a file.
 *
 * One new integration is:
 *
 * - `<id>.ts` in the unit's `integrations/`: a `defineIntegration` with a placeholder logo, permission
 *   sentences, `hosts`, its auth, a `health`, one tool that reads and one that changes something, each
 *   offered to those who may, every URL the integration's own and pinned;
 * - its test, over the test kit's fake vendor, which passes as written;
 * - the permission those tools ask for: the unit's first subject, or, where it declares none, a new one
 *   (`<id>-access.ts`) with grants;
 * - for OAuth, `<id>-config.ts` beside the unit's contracts: the operator's app secret names, and a block in
 *   `apps/web/.dev.vars.example` naming them (commented: a secret is never a default).
 *
 * The unit is a domain (`apps/web/src/<unit>/`, contracts in `packages/shared`) or a plugin's package
 * (`packages/plugin-<unit>/`): `placesOf`. With `--new-domain` the domain is created as well: its server
 * and shared halves, and one line in each of the two lists a domain with no UI, tables or commands needs.
 *
 * An edit to a file that is there finds one line it knows (`integrations: […]`, `shared: …,`, `id: …,`);
 * where that is missing it is printed as a note instead, with the line to add.
 */
import path from 'node:path'

export const AUTH_KINDS = Object.freeze(['apikey', 'oauth2'])

/** The kit's integration id pattern (`INTEGRATION_ID_PATTERN`). */
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/
const UNIT_PATTERN = /^[a-z][a-z0-9-]{0,47}$/

const camel = id => id.replace(/[-_]+([a-z0-9])/g, (_, c) => c.toUpperCase())
const upper = id => id.replace(/-/g, '_').toUpperCase()
const pascal = id => camel(`-${id}`)
const titleOf = id =>
  id
    .split(/[-_]+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

export class ScaffoldError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ScaffoldError'
  }
}

/** The integration source, for `auth` (`apikey` or `oauth2`). `subject` is what its tools ask for. */
function integrationSource({ id, auth, title, host, loginHost, subject }) {
  const name = `${camel(id)}Integration`
  const login = loginHost
  const authBlock =
    auth === 'oauth2'
      ? `    oauth2Auth({
      authorizeUrl: 'https://${login}/oauth/authorize',
      tokenUrl: 'https://${login}/oauth/token',
      // Revoked at the vendor on disconnect (RFC 7009), best effort; the host must be in \`hosts\`.
      // revocationUrl: 'https://${login}/oauth/revoke',
      scopes: ['read'],
      pkce: true,
      flows: ['auth_code'],
      // The operator's app. Names only: the values are secrets (\`.dev.vars\`, \`pnpm provision\`).
      operatorApp: { clientIdKey: '${upper(id)}_CLIENT_ID', clientSecretKey: '${upper(id)}_CLIENT_SECRET' },
    }),`
      : `    apiKeyAuth({
      fields: [
        {
          name: 'apiKey',
          label: 'API key',
          secret: true,
          // Where a person finds it, in plain words.
          help: 'TODO: where to find it in ${title} (for example Settings, then API keys).',
        },
      ],
      place: 'bearer',
    }),`
  const imports =
    auth === 'oauth2' ? 'defineIntegration, oauth2Auth' : 'apiKeyAuth, defineIntegration'
  return `/**
 * ${title}: written by \`pnpm integration new ${id}\`. Everything marked TODO is yours.
 *
 * The kit holds the credentials sealed, attaches them, pins every call to \`hosts\`, refreshes what
 * expires and records who each call ran as. This file only says what ${title} is and what the app
 * does with it. Rules: \`.claude/rules/kit/integrations.md\`.
 */
import { defineTool } from '@rocketflare/kit-sdk/ai'
import { ${imports}, type IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { ${subject.name} } from '${subject.from}'
import { z } from 'zod'

/** The one place the vendor's address is written; every call below uses it, so it stays pinned. */
const API = 'https://${host}'

// TODO: ${title}'s own mark, as an SVG. A data URL, so the page asks no other host for it.
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#64748b"/><text x="16" y="22" font-family="sans-serif" font-size="18" text-anchor="middle" fill="#fff">${title.charAt(0).toUpperCase().replace(/[<&]/, '?')}</text></svg>'

/** Reads: runs without asking until an admin or the person chooses otherwise. */
const listItems = (client: IntegrationClient) =>
  defineTool({
    // Exposed as \`${id}_list_items\`: the kit adds the id.
    name: 'list_items',
    // What Settings and the approval call it.
    mcp: { title: 'List items' },
    description: 'List items in ${title}',
    schema: z.object({}),
    egress: true,
    // Who receives what the call sends, for the data-leak check.
    egressAccepted: 'only ${title}, about the account that is connected',
    handler: async () => {
      const res = await client.fetch(\`\${API}/items\`)
      return JSON.stringify({ status: res.status, items: res.ok ? await res.json() : [] })
    },
  })

/** Changes something: \`sideEffects\` says so, and a person approves each use until they choose otherwise. */
const createItem = (client: IntegrationClient) =>
  defineTool<{ name: string }>({
    name: 'create_item',
    mcp: { title: 'Create an item' },
    description: 'Create an item in ${title}',
    schema: z.object({ name: z.string().min(1).max(200) }),
    egress: true,
    sideEffects: true,
    requiresApproval: true,
    // A risk the name does not show is \`alwaysAllowWarning\`: the person reads it before Always allow.
    handler: async input => {
      const res = await client.fetch(\`\${API}/items\`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      return JSON.stringify({ status: res.status })
    },
  })

export const ${name} = defineIntegration({
  id: '${id}',
  title: '${title}',
  // One plain sentence: what connecting it lets the app do. People read this on the card.
  description: 'TODO: what connecting ${title} lets this app do.',
  icon: \`data:image/svg+xml,\${encodeURIComponent(LOGO)}\`,
  // The allow-list. Every other host is refused before a byte is sent.
  hosts: ['${host}'${auth === 'oauth2' ? `, '${login}'` : ''}],
  auth: [
${authBlock}
  ],
  // TODO: whose account. With 'both' an agent uses only the person's own; the app's code may use the
  // organisation's ('org', 'user' or 'both').
  ownership: 'both',
  // What a connection may do, as plain sentences. People read them before they connect.
  permissions: ['Can read items in ${title}', 'Can create items in ${title}'],

  // Runs when a connection is made, from Test connection, and about hourly for an idle one.
  health: async client => {
    const res = await client.fetch(\`\${API}/me\`)
    if (res.ok) return { ok: true }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        code: 'refused',
        message: '${title} did not accept the connection.',
        needsReconnect: true,
      }
    }
    return { ok: false, code: \`status_\${res.status}\`, message: '${title} did not answer as expected.' }
  },

  // Each tool is offered to those who may do the same on the app's own pages, and to nobody else. It only
  // builds the list: the vendor is called in a handler, never here.
  tools: (ctx, client) => [
    ...(ctx.can?.('read', ${subject.name}) ? [listItems(client)] : []),
    ...(ctx.can?.('create', ${subject.name}) ? [createItem(client)] : []),
  ],
})
`
}

function testSource({ id, importPath, title, subject, testkit }) {
  const name = `${camel(id)}Integration`
  return `/**
 * ${title}'s integration against the test kit's fake vendor: no network, no database.
 * Written by \`pnpm integration new ${id}\`; it passes as written, and grows with the integration.
 *
 * \`fakeVendor\` fails the test at once on a call to a host that is not in \`hosts\`, and records each
 * call with who it ran as. For the cases that need the database (tenant isolation, calls over MCP),
 * copy \`tenantIsolationCases\` and \`overMcpCases\` from the same module.
 */
import { fakeVendor } from '${testkit}'
import { ${subject.name} } from '${subject.from}'
import { describe, expect, it } from 'vitest'
import { ${name} } from '${importPath}'

const routes = {
  'GET /me': { id: 'u1' },
  'GET /items': [{ id: 'i1', name: 'First' }],
  'POST /items': { id: 'i2' },
}
const vendor = () => fakeVendor({ hosts: ${name}.hosts, routes })

/** The tools the integration offers a person who may do \`actions\`, by name. */
function toolsOf(
  client: ReturnType<ReturnType<typeof vendor>['client']>,
  actions: readonly string[] = ['read', 'create']
) {
  const can = (action: string, subject: string) =>
    subject === ${subject.name} && actions.includes(action)
  const tools = ${name}.tools?.({ can } as never, client) as readonly {
    name: string
    requiresApproval?: boolean
    sideEffects?: boolean
    handler?: (input: never, call: never) => Promise<string>
  }[]
  return Object.fromEntries(tools.map(t => [t.name, t]))
}

describe('${id} integration', () => {
  it('has a logo of its own and says what it may do', () => {
    expect(${name}.icon).toMatch(/^data:image\\//)
    expect(${name}.permissions?.length).toBeGreaterThan(0)
  })

  it('offers each tool only to those who may', () => {
    const offered = (...actions: string[]) => Object.keys(toolsOf(vendor().client(), actions))
    expect(offered()).toEqual([])
    expect(offered('read')).toEqual(['list_items'])
    expect(offered('create')).toEqual(['create_item'])
  })

  it('health is ok when ${title} answers', async () => {
    const v = vendor()
    expect(await ${name}.health?.(v.client('system:probe'))).toEqual({ ok: true })
    expect(v.calls.map(c => [c.method, c.url.pathname, c.ranAs])).toEqual([
      ['GET', '/me', 'system:probe'],
    ])
  })

  it('health asks for a reconnect when ${title} refuses the connection', async () => {
    const v = fakeVendor({ hosts: ${name}.hosts, routes: { 'GET /me': new Response('no', { status: 401 }) } })
    expect(await ${name}.health?.(v.client())).toMatchObject({ ok: false, needsReconnect: true })
  })

  it('the read tool calls only declared hosts, as the person it runs for', async () => {
    const v = vendor()
    const tools = toolsOf(v.client('person'))
    expect(tools.list_items?.sideEffects).toBeUndefined()
    const out = JSON.parse((await tools.list_items?.handler?.({} as never, undefined as never)) ?? '{}')
    expect(out.items).toHaveLength(1)
    expect(v.calls.every(c => ${name}.hosts.includes(c.url.hostname))).toBe(true)
    expect(v.callsAs('person')).toHaveLength(1)
  })

  it('the tool that changes something starts by asking, and sends what it was given', async () => {
    const v = vendor()
    const tools = toolsOf(v.client('person'))
    expect(tools.create_item?.sideEffects).toBe(true)
    expect(tools.create_item?.requiresApproval).toBe(true)
    await tools.create_item?.handler?.({ name: 'Second' } as never, undefined as never)
    expect(v.calls[0]).toMatchObject({ method: 'POST', body: '{"name":"Second"}', ranAs: 'person' })
  })
})
`
}

function configSource({ id, title }) {
  return `/**
 * The operator's ${title} app, as config: the names of the two secrets the deployment holds when
 * its OAuth app is the one every organisation uses (an organisation may bring its own instead).
 * Spread it into the unit's contract: \`config: { ...${camel(id)}Config }\`. Values are
 * secrets: \`.dev.vars\` locally, \`pnpm provision\` in a deployment, never a toml or git.
 */
import { z } from 'zod'

export const ${camel(id)}Config = {
  ${upper(id)}_CLIENT_ID: z.string().optional(),
  ${upper(id)}_CLIENT_SECRET: z.string().optional(),
} as const
`
}

/** The block `.dev.vars.example` gains for an OAuth integration. */
export function devVarsBlock(id, title = titleOf(id)) {
  return `
# --- ${title} (\`pnpm integration new ${id}\`) ---------------------------------------------
# The operator's OAuth app for ${title}: one app every organisation uses. Leave unset where each
# organisation brings its own. Register the callback \`<APP_URL>/api/integrations/callback\`.
# ${upper(id)}_CLIENT_ID=
# ${upper(id)}_CLIENT_SECRET=
`
}

/** The new permission an integration's tools ask for, where the unit declares none. */
function accessSource({ title, subject }) {
  return `/** Who may use ${title}'s data in this app. TODO: name it after what the app's pages show of it. */
export const ${subject.name} = '${subject.value}'
`
}

const GRANTS = name =>
  `grants: { owner: can => can('manage', ${name}), admin: can => can('manage', ${name}), support: can => can('read', ${name}), member: can => can('read', ${name}) },`

/**
 * Where a unit's parts go: a domain's folder and its contracts in `packages/shared`, or a plugin's package.
 * `exists(rel)` answers for a repo-relative path. A unit that is neither is refused, naming
 * `--new-domain`, which creates it.
 */
export function placesOf(unit, exists, { create = false } = {}) {
  if (!UNIT_PATTERN.test(unit)) throw new ScaffoldError(`"${unit}" is not a domain or plugin id`)
  const plugin = `packages/plugin-${unit}`
  if (exists(plugin))
    return {
      kind: 'plugin',
      dir: `${plugin}/src`,
      server: `${plugin}/src/server.ts`,
      contracts: `${plugin}/src/contracts`,
      contractsImport: file => `../contracts/${file}`,
      tests: `${plugin}/tests/config`,
      testkit: '@rocketflare/kit-testkit/integrations',
      fromTest: {
        integration: id => `../../src/integrations/${id}`,
        contracts: file => `../../src/contracts/${file}`,
      },
    }
  if (!create && !exists(`apps/web/src/${unit}`))
    throw new ScaffoldError(
      `No domain "${unit}" under apps/web/src and no plugin at ${plugin}. Name one with --in <domain|plugin>, or add --new-domain to create the domain "${unit}" for it.`
    )
  const contracts = file => `@rocketflare/shared/${unit}/${file}`
  return {
    kind: 'domain',
    dir: `apps/web/src/${unit}`,
    server: `apps/web/src/${unit}/index.ts`,
    contracts: `packages/shared/src/${unit}`,
    contractsImport: contracts,
    tests: `apps/web/tests/${unit}/config`,
    testkit: '@testkit/integrations',
    fromTest: { integration: id => `@/${unit}/integrations/${id}`, contracts },
  }
}

/** The permissions a unit's contract lists as its `subjects`: `{ name, file }`, the file of its contracts. */
function declaredSubjects(source) {
  const list = source?.match(/^\s*subjects: \[([^\]]*)\]/m)?.[1] ?? ''
  return list
    .split(',')
    .map(x => x.trim())
    .filter(x => /^\w+$/.test(x))
    .flatMap(name => {
      if (new RegExp(`^export const ${name}\\b`, 'm').test(source)) return [{ name, file: 'index' }]
      const from = new RegExp(`^import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\./([\\w/-]+)'`, 'm')
      const file = source.match(from)?.[1]
      return file ? [{ name, file }] : []
    })
}

/**
 * `source` with an import and one property of the unit's object: a list it has gains the entry, else the
 * property goes after the line `anchor` finds. Null when that line is missing, or the property is there
 * and is no plain list.
 */
export function addProperty(source, { importLine, anchor, property }) {
  if (!source) return null
  const [, name, entry] = property.match(/^(\w+): (?:\[(\w+)\],)?/)
  let body
  if (new RegExp(`^ {2}${name}:`, 'm').test(source)) {
    const list = source.match(new RegExp(`^ {2}${name}: \\[([\\w\\s,]*)\\]`, 'm'))
    if (!list || !entry) return null
    const entries = [...list[1].split(',').map(x => x.trim()), entry].filter(Boolean)
    body = source.replace(list[0], `  ${name}: [${entries.join(', ')}]`)
  } else {
    const found = source.match(anchor)
    if (!found) return null
    const at = found.index + found[0].length
    body = `${source.slice(0, at)}\n  ${property}${source.slice(at)}`
  }
  const first = body.search(/^import\b/m)
  return first === -1
    ? `${importLine}\n${body}`
    : `${body.slice(0, first)}${importLine}\n${body.slice(first)}`
}
const SHARED_LINE = /^ {2}shared: \w+,$/m
const ID_LINE = /^ {2}id: .+,$/m

const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/
const TITLE_PATTERN = /^[^'`\\$\r\n]{1,60}$/

/** A new domain's two files and the two app-owned lists that wire it (`domains.md`, "Five lists"). */
function domainParts({ unit, id, title, subject }) {
  const shared = `${camel(unit)}Shared`
  const server = camel(unit)
  const integration = `${camel(id)}Integration`
  return {
    files: [
      {
        path: `packages/shared/src/${unit}/index.ts`,
        content: `/**
 * \`${unit}\`: an app domain, shared half. Written by \`pnpm integration new ${id} --new-domain\`; the
 * domain's own contracts (zod schemas, subjects, events, flags) join it as it grows.
 */
import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'

/** Who may use ${title}'s data in this app. TODO: name it after what the app's pages show of it. */
export const ${subject.name} = '${subject.value}'

export const ${shared} = {
  id: '${unit}',
  label: '${title}',
  subjects: [${subject.name}],
} as const satisfies SharedDomain
`,
      },
      {
        path: `apps/web/src/${unit}/index.ts`,
        content: `/**
 * \`${unit}\`: an app domain, server half. Written by \`pnpm integration new ${id} --new-domain\`.
 * Rules: \`.claude/rules/kit/domains.md\`.
 */
import { ${shared}, ${subject.name} } from '@rocketflare/shared/${unit}/index'
import { defineDomain } from '@rocketflare/kit-sdk/domain'
import { ${integration} } from './integrations/${id}'

export const ${server} = defineDomain({
  id: '${unit}',
  shared: ${shared},
  integrations: [${integration}],
  ${GRANTS(subject.name)}
})
`,
      },
    ],
    edits: [
      {
        path: 'apps/web/src/app.ts',
        marker: `./${unit}'`,
        update: src =>
          addToList(src, {
            list: 'APP_DOMAINS',
            importLine: `import { ${server} } from './${unit}'`,
            entry: server,
          }),
      },
      {
        path: 'packages/shared/src/app.ts',
        marker: `./${unit}/index'`,
        update: src =>
          addToList(src, {
            list: 'SHARED_DOMAINS',
            importLine: `import { ${shared} } from './${unit}/index'`,
            entry: shared,
          }),
      },
    ],
  }
}

/** Add an import and an entry to `export const <list> = [...] as const`, keeping what is there. */
export function addToList(src, { list, importLine, entry }) {
  const re = new RegExp(`(^export const ${list} = \\[)([^\\]]*)(\\] as const)`, 'm')
  const m = src.match(re)
  if (!m) {
    throw new ScaffoldError(
      `Cannot find \`export const ${list} = [...] as const\` to add ${entry} to. Add \`${importLine}\` and ${entry} to the list by hand.`
    )
  }
  const items = m[2]
    .split(',')
    .map(x => x.trim())
    .filter(Boolean)
  const list2 = [...items, entry].join(', ')
  const lines = src.split('\n')
  let at = -1
  lines.forEach((l, n) => {
    if (/^import\b/.test(l)) at = n
  })
  const withList = src.replace(re, `$1${list2}$3`)
  const out = withList.split('\n')
  out.splice(at + 1, 0, importLine)
  return out.join('\n')
}

/**
 * The plan for one integration. `exists` tells whether a repo-relative path is there and `read` gives
 * its text (null when it is not); `unit` is the domain or plugin id. With `newDomain` a missing domain is created: its server and shared halves,
 * and its line in `apps/web/src/app.ts` and `packages/shared/src/app.ts` (a domain with no UI,
 * tables or commands needs no more of the five lists). Throws `ScaffoldError` for a bad id, an
 * unknown unit, or a file already there.
 */
export function planIntegration({
  id,
  auth = 'apikey',
  unit,
  exists,
  read = () => null,
  newDomain = false,
  title = titleOf(id),
  host = `api.${id.replace(/_/g, '-')}.example.com`,
  loginHost = `login.${id.replace(/_/g, '-')}.example.com`,
}) {
  if (!ID_PATTERN.test(id)) {
    throw new ScaffoldError(
      `"${id}" is not an integration id: lower case, starting with a letter, "-" or "_" inside (at most 48).`
    )
  }
  if (!AUTH_KINDS.includes(auth)) {
    throw new ScaffoldError(`--auth is ${AUTH_KINDS.join(' or ')}, not "${auth}"`)
  }
  if (!TITLE_PATTERN.test(title)) {
    throw new ScaffoldError(
      '--title is the name people read (at most 60 characters, no quotes, backslash or "$").'
    )
  }
  for (const [flag, value] of [
    ['--host', host],
    ['--login-host', loginHost],
  ]) {
    if (!HOST_PATTERN.test(value)) {
      throw new ScaffoldError(`${flag} is a bare host name such as api.acme.com, not "${value}".`)
    }
  }
  const at = placesOf(unit, exists, { create: newDomain })
  const fresh = at.kind === 'domain' && !exists(at.dir)
  const contract = `${at.contracts}/index.ts`
  const [declared] = declaredSubjects(read(contract))
  const own = unit === id.replace(/_/g, '-') ? id : `${unit}-${id}`
  const subject = {
    name: declared?.name ?? `${upper(own)}_SUBJECT`,
    value: pascal(own),
    file: declared?.file ?? (fresh ? 'index' : `${id}-access`),
  }
  const integration = `${camel(id)}Integration`
  const created = fresh ? domainParts({ unit, id, title, subject }) : null
  const files = [
    ...(created?.files ?? []),
    {
      path: `${at.dir}/integrations/${id}.ts`,
      content: integrationSource({
        id,
        auth,
        title,
        host,
        loginHost,
        subject: { ...subject, from: at.contractsImport(subject.file) },
      }),
    },
    {
      path: `${at.tests}/${id}-integration.test.ts`,
      content: testSource({
        id,
        title,
        testkit: at.testkit,
        importPath: at.fromTest.integration(id),
        subject: { ...subject, from: at.fromTest.contracts(subject.file) },
      }),
    },
  ]
  const edits = [...(created?.edits ?? [])]
  const notes = []
  /** One property a unit's file gains, or the note that says to add it. */
  const wire = (file, steps, marker) => {
    const missing = []
    let source = read(file)
    for (const step of steps) {
      const next = addProperty(source, step)
      if (next) source = next
      else missing.push(step)
    }
    if (missing.length < steps.length)
      edits.push({
        path: file,
        marker,
        update: now => steps.reduce((text, step) => addProperty(text, step) ?? text, now),
      })
    for (const { property, importLine } of missing)
      notes.push(`In ${file}, add \`${property}\` to the unit (\`${importLine}\`).`)
  }
  if (created) {
    notes.push(
      `Created the domain "${unit}" (${at.server}, ${contract}) and listed it in apps/web/src/app.ts and packages/shared/src/app.ts. It has no UI, tables or commands yet; the other three lists (\`app-ui.ts\`, \`app-schema.ts\`, \`apps/cli/src/app.ts\`) get a line when it does.`
    )
  } else {
    const steps = [
      {
        anchor: SHARED_LINE,
        property: `integrations: [${integration}],`,
        importLine: `import { ${integration} } from './integrations/${id}'`,
      },
    ]
    if (!declared) {
      files.push({
        path: `${at.contracts}/${subject.file}.ts`,
        content: accessSource({ title, subject }),
      })
      wire(
        contract,
        [
          {
            anchor: ID_LINE,
            property: `subjects: [${subject.name}],`,
            importLine: `import { ${subject.name} } from './${subject.file}'`,
          },
        ],
        subject.name
      )
      steps.push({
        anchor: SHARED_LINE,
        property: GRANTS(subject.name),
        importLine: `import { ${subject.name} } from '${at.kind === 'plugin' ? './contracts' : at.contracts.replace('packages/shared/src', '@rocketflare/shared')}/${subject.file}'`,
      })
    }
    wire(at.server, steps, `./integrations/${id}'`)
  }
  notes.push(
    declared
      ? `Its tools ask for \`${subject.name}\`, the unit's first permission. Ask for the one of the page that shows the same data.`
      : `Its tools ask for a new permission, \`${subject.name}\`. Where a page of the app shows the same data, ask for that page's instead.`
  )
  let devVars = null
  if (auth === 'oauth2') {
    files.push({
      path: `${at.contracts}/${id}-config.ts`,
      content: configSource({ id, title }),
    })
    devVars = {
      path: 'apps/web/.dev.vars.example',
      append: devVarsBlock(id, title),
      marker: `${upper(id)}_CLIENT_ID`,
    }
    const step = {
      anchor: ID_LINE,
      property: `config: { ...${camel(id)}Config },`,
      importLine: `import { ${camel(id)}Config } from './${id}-config'`,
    }
    const written = created?.files.find(f => f.path === contract)
    if (written) written.content = addProperty(written.content, step) ?? written.content
    else wire(contract, [step], `${camel(id)}Config`)
    if (at.kind === 'plugin')
      notes.push(
        `List ${upper(id)}_CLIENT_ID and ${upper(id)}_CLIENT_SECRET in packages/plugin-${unit}/plugin.json \`vars\`, each with \`"secret": true\`.`
      )
  }
  if (at.kind === 'plugin')
    notes.push(`\`pnpm plugin export ${unit} --in-place\`, then \`pnpm plugin check ${unit}\`.`)
  const taken = files.filter(f => exists(f.path)).map(f => f.path)
  if (taken.length > 0) {
    throw new ScaffoldError(
      `Not overwriting ${taken.join(', ')}. Delete it first, or pick another id.`
    )
  }
  return { id, auth, unit, dir: at.dir, files, edits, devVars, notes }
}

/**
 * Write a plan under `root` with `fs`; the `.dev.vars.example` block is added once, and each list
 * edit once (its marker). Returns what it wrote and edited.
 */
export function writePlan(plan, root, fs) {
  const written = []
  for (const file of plan.files) {
    const abs = path.join(root, file.path)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, file.content, { flag: 'wx' })
    written.push(file.path)
  }
  for (const edit of plan.edits ?? []) {
    const abs = path.join(root, edit.path)
    const current = fs.readFileSync(abs, 'utf8')
    if (current.includes(edit.marker)) continue
    fs.writeFileSync(abs, edit.update(current))
    written.push(edit.path)
  }
  if (plan.devVars) {
    const abs = path.join(root, plan.devVars.path)
    const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : ''
    if (!current.includes(plan.devVars.marker)) {
      fs.writeFileSync(
        abs,
        current + (current.endsWith('\n') || !current ? '' : '\n') + plan.devVars.append
      )
      written.push(plan.devVars.path)
    }
  }
  return written
}

/**
 * Format what was written the way `pnpm lint` wants it (`biome check --write`: layout and import
 * order), so a new file passes the gate as it stands. Only TypeScript files, from `cwd`. Returns an
 * empty string when it ran (`args` are extra biome flags), else why it did not (the caller says so; the files are still right).
 */
export function formatWritten(files, { cwd, run, args = [] }) {
  const ts = files.filter(f => f.endsWith('.ts'))
  if (ts.length === 0) return ''
  try {
    run('pnpm', ['exec', 'biome', 'check', '--write', '--no-errors-on-unmatched', ...args, ...ts], {
      cwd,
    })
    return ''
  } catch (error) {
    const said = [error?.stdout, error?.stderr].map(x => String(x ?? '').trim()).find(Boolean)
    return `biome did not accept the new files${said ? `:\n${said}` : ''}\nFix them, or run \`pnpm lint:fix\`.`
  }
}
