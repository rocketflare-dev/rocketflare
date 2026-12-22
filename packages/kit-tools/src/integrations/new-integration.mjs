/**
 * `pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>]`: what it writes, as
 * data. `planIntegration` is pure (it reads only whether a path exists, through the `exists` it is
 * handed) and `writePlan` writes it, refusing to overwrite a file.
 *
 * One new integration is:
 *
 * - `<unit>/integrations/<id>.ts`: a `defineIntegration` with `hosts`, its auth, a `health`, one read
 *   tool and one write tool that needs approval, every URL the integration's own and pinned;
 * - its test (`apps/web/tests/<domain>/config/` for a domain, `<plugin>/tests/config/` for a plugin): a test over `@testkit/integrations`' fake
 *   vendor, which passes as written (it asserts the host pinning, who each call ran as, and the
 *   approval);
 * - for OAuth, `packages/shared/src/<unit>/<id>-config.ts`: the operator's app secret names, as the
 *   config shape the unit's shared contract spreads into `config`, and a block in
 *   `apps/web/.dev.vars.example` naming them (commented: a secret is never a default).
 *
 * The unit is a domain (`apps/web/src/<unit>/`) or a plugin (`apps/web/src/plugins/<unit>/`). What
 * it cannot do for you is printed as `notes`: list the integration in the unit's `integrations`
 * slot and spread the config into its shared `config`.
 */
import path from 'node:path'

export const AUTH_KINDS = Object.freeze(['apikey', 'oauth2'])

/** The kit's integration id pattern (`INTEGRATION_ID_PATTERN`). */
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/
const UNIT_PATTERN = /^[a-z][a-z0-9-]{0,47}$/

const camel = id => id.replace(/[-_]+([a-z0-9])/g, (_, c) => c.toUpperCase())
const upper = id => id.replace(/-/g, '_').toUpperCase()
const title = id =>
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

/** The integration source, for `auth` (`apikey` or `oauth2`). */
function integrationSource({ id, auth }) {
  const name = `${camel(id)}Integration`
  const host = `api.${id.replace(/_/g, '-')}.example.com`
  const login = `login.${id.replace(/_/g, '-')}.example.com`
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
          help: 'TODO: where to find it in ${title(id)} (for example Settings, then API keys).',
        },
      ],
      place: 'bearer',
    }),`
  const imports =
    auth === 'oauth2' ? 'defineIntegration, oauth2Auth' : 'apiKeyAuth, defineIntegration'
  return `/**
 * ${title(id)}: written by \`pnpm integration new ${id}\`. Everything marked TODO is yours.
 *
 * The kit holds the credentials sealed, attaches them, pins every call to \`hosts\`, refreshes what
 * expires and records who each call ran as. This file only says what ${title(id)} is and what the app
 * does with it. Rules: \`.claude/rules/kit/integrations.md\`.
 */
import type { Tool } from '@rocketflare/kit-sdk/ai'
import { ${imports}, type IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'

/** The one place the vendor's address is written; every call below uses it, so it stays pinned. */
const API = 'https://${host}'

export const ${name} = defineIntegration({
  id: '${id}',
  title: '${title(id)}',
  // One plain sentence: what connecting it lets the app do. People read this on the card.
  description: 'TODO: what connecting ${title(id)} lets this app do.',
  // The allow-list. Every other host is refused before a byte is sent.
  hosts: ['${host}'${auth === 'oauth2' ? `, '${login}'` : ''}],
  auth: [
${authBlock}
  ],
  ownership: 'both',
  // What a connection may do, as plain sentences.
  permissions: ['Can read items in ${title(id)}', 'Can create items in ${title(id)}, after someone approves'],

  // Runs when a connection is made, from Test connection, and about hourly for an idle one.
  health: async client => {
    const res = await client.fetch(\`\${API}/me\`)
    if (res.ok) return { ok: true }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        code: 'refused',
        message: '${title(id)} did not accept the connection.',
        needsReconnect: true,
      }
    }
    return { ok: false, code: \`status_\${res.status}\`, message: '${title(id)} did not answer as expected.' }
  },

  tools: (_ctx, client: IntegrationClient) => [
    {
      // Exposed as \`${id}_list_items\`: the kit adds the id.
      name: 'list_items',
      description: 'List items in ${title(id)}',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        const res = await client.fetch(\`\${API}/items\`)
        return JSON.stringify({ status: res.status, items: res.ok ? await res.json() : [] })
      },
    } satisfies Tool,
    {
      name: 'create_item',
      description: 'Create an item in ${title(id)}',
      schema: z.object({ name: z.string().min(1).max(200) }),
      egress: true,
      sideEffects: true,
      // A write waits for someone to approve it. Say so, rather than rely on the default.
      requiresApproval: true,
      handler: async input => {
        const res = await client.fetch(\`\${API}/items\`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        })
        return JSON.stringify({ status: res.status })
      },
    } satisfies Tool<{ name: string }>,
  ],
})
`
}

function testSource({ id, importPath }) {
  const name = `${camel(id)}Integration`
  return `/**
 * ${title(id)}'s integration against \`@testkit/integrations\`' fake vendor: no network, no database.
 * Written by \`pnpm integration new ${id}\`; it passes as written, and grows with the integration.
 *
 * \`fakeVendor\` fails the test at once on a call to a host that is not in \`hosts\`, and records each
 * call with who it ran as. For the cases that need the database (tenant isolation, calls over MCP),
 * copy \`tenantIsolationCases\` and \`overMcpCases\` from the same module.
 */
import { fakeVendor } from '@testkit/integrations'
import { describe, expect, it } from 'vitest'
import { ${name} } from '${importPath}'

const routes = {
  'GET /me': { id: 'u1' },
  'GET /items': [{ id: 'i1', name: 'First' }],
  'POST /items': { id: 'i2' },
}
const vendor = () => fakeVendor({ hosts: ${name}.hosts, routes })

/** The tools the integration builds, by name. */
function toolsOf(client: ReturnType<ReturnType<typeof vendor>['client']>) {
  const tools = ${name}.tools?.({} as never, client) as readonly {
    name: string
    requiresApproval?: boolean
    sideEffects?: boolean
    handler?: (input: never, call: never) => Promise<string>
  }[]
  return Object.fromEntries(tools.map(t => [t.name, t]))
}

describe('${id} integration', () => {
  it('health is ok when ${title(id)} answers', async () => {
    const v = vendor()
    expect(await ${name}.health?.(v.client('system:probe'))).toEqual({ ok: true })
    expect(v.calls.map(c => [c.method, c.url.pathname, c.ranAs])).toEqual([
      ['GET', '/me', 'system:probe'],
    ])
  })

  it('health asks for a reconnect when ${title(id)} refuses the connection', async () => {
    const v = fakeVendor({ hosts: ${name}.hosts, routes: { 'GET /me': new Response('no', { status: 401 }) } })
    expect(await ${name}.health?.(v.client())).toMatchObject({ ok: false, needsReconnect: true })
  })

  it('the read tool calls only declared hosts, as the person it runs for', async () => {
    const v = vendor()
    const tools = toolsOf(v.client('person'))
    const out = JSON.parse((await tools.list_items?.handler?.({} as never, undefined as never)) ?? '{}')
    expect(out.items).toHaveLength(1)
    expect(v.calls.every(c => ${name}.hosts.includes(c.url.hostname))).toBe(true)
    expect(v.callsAs('person')).toHaveLength(1)
  })

  it('the write tool needs approval and sends what it was given', async () => {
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

function configSource({ id }) {
  return `/**
 * The operator's ${title(id)} app, as config: the names of the two secrets the deployment holds when
 * its OAuth app is the one every organisation uses (an organisation may bring its own instead).
 * Spread it into the unit's shared contract: \`config: { ...${camel(id)}Config }\`. Values are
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
export function devVarsBlock(id) {
  return `
# --- ${title(id)} (\`pnpm integration new ${id}\`) ---------------------------------------------
# The operator's OAuth app for ${title(id)}: one app every organisation uses. Leave unset where each
# organisation brings its own. Register the callback \`<APP_URL>/api/integrations/callback\`.
# ${upper(id)}_CLIENT_ID=
# ${upper(id)}_CLIENT_SECRET=
`
}

/**
 * Where a unit lives: a domain's folder, else a plugin's. \`exists(rel)\` answers for a repo-relative
 * path. A unit that is neither is refused, with what the caller may name.
 */
export function unitDirOf(unit, exists) {
  if (!UNIT_PATTERN.test(unit)) throw new ScaffoldError(`"${unit}" is not a domain or plugin id`)
  for (const dir of [`apps/web/src/${unit}`, `apps/web/src/plugins/${unit}`]) {
    if (exists(dir)) return dir
  }
  throw new ScaffoldError(
    `No domain or plugin "${unit}" under apps/web/src. Name one with --in <domain|plugin>.`
  )
}

/**
 * The plan for one integration. \`exists\` tells whether a repo-relative path is there; \`unit\` is the
 * domain or plugin id. Throws \`ScaffoldError\` for a bad id, an unknown unit, or a file already there.
 */
export function planIntegration({ id, auth = 'apikey', unit, exists }) {
  if (!ID_PATTERN.test(id)) {
    throw new ScaffoldError(
      `"${id}" is not an integration id: lower case, starting with a letter, "-" or "_" inside (at most 48).`
    )
  }
  if (!AUTH_KINDS.includes(auth)) {
    throw new ScaffoldError(`--auth is ${AUTH_KINDS.join(' or ')}, not "${auth}"`)
  }
  const dir = unitDirOf(unit, exists)
  // A domain's tests live in `apps/web/tests/<domain>/<tier>/`, a plugin's inside the plugin.
  const isPlugin = dir.startsWith('apps/web/src/plugins/')
  const files = [
    { path: `${dir}/integrations/${id}.ts`, content: integrationSource({ id, auth }) },
    {
      path: isPlugin
        ? `${dir}/tests/config/${id}-integration.test.ts`
        : `apps/web/tests/${unit}/config/${id}-integration.test.ts`,
      content: testSource({
        id,
        importPath: isPlugin ? `../../integrations/${id}` : `@/${unit}/integrations/${id}`,
      }),
    },
  ]
  const notes = [
    `List it in ${dir}: add \`integrations: [${camel(id)}Integration]\` to the unit (import it from './integrations/${id}').`,
  ]
  let devVars = null
  if (auth === 'oauth2') {
    files.push({
      path: `packages/shared/src/${unit}/${id}-config.ts`,
      content: configSource({ id }),
    })
    devVars = {
      path: 'apps/web/.dev.vars.example',
      append: devVarsBlock(id),
      marker: `${upper(id)}_CLIENT_ID`,
    }
    notes.push(
      `Spread \`${camel(id)}Config\` (packages/shared/src/${unit}/${id}-config.ts) into the unit's shared \`config\`.`
    )
  }
  const taken = files.filter(f => exists(f.path)).map(f => f.path)
  if (taken.length > 0) {
    throw new ScaffoldError(
      `Not overwriting ${taken.join(', ')}. Delete it first, or pick another id.`
    )
  }
  return { id, auth, unit, dir, files, devVars, notes }
}

/** Write a plan under \`root\` with \`fs\`; the \`.dev.vars.example\` block is added once. */
export function writePlan(plan, root, fs) {
  const written = []
  for (const file of plan.files) {
    const abs = path.join(root, file.path)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, file.content, { flag: 'wx' })
    written.push(file.path)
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
