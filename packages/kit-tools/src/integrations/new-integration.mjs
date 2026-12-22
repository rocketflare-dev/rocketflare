/**
 * `pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain] [--title] [--host]`: what it writes, as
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
 * With `--new-domain` the domain is created as well: `apps/web/src/<unit>/index.ts`, its shared half
 * `packages/shared/src/<unit>/index.ts`, and one line in each of the two lists a domain with no UI,
 * tables or commands needs (`apps/web/src/app.ts`, `packages/shared/src/app.ts`). Chosen over only
 * printing the steps because the two lists are one-line arrays an edit cannot get wrong, and the
 * trial's failure was a developer hand-assembling five files from the rule.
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

/** The integration source, for `auth` (`apikey` or `oauth2`). */
function integrationSource({ id, auth, title, host, loginHost }) {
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
import type { Tool } from '@rocketflare/kit-sdk/ai'
import { ${imports}, type IntegrationClient } from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'

/** The one place the vendor's address is written; every call below uses it, so it stays pinned. */
const API = 'https://${host}'

export const ${name} = defineIntegration({
  id: '${id}',
  title: '${title}',
  // One plain sentence: what connecting it lets the app do. People read this on the card.
  description: 'TODO: what connecting ${title} lets this app do.',
  // The allow-list. Every other host is refused before a byte is sent.
  hosts: ['${host}'${auth === 'oauth2' ? `, '${login}'` : ''}],
  auth: [
${authBlock}
  ],
  ownership: 'both',
  // What a connection may do, as plain sentences.
  permissions: ['Can read items in ${title}', 'Can create items in ${title}, after someone approves'],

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

  tools: (_ctx, client: IntegrationClient) => [
    {
      // Exposed as \`${id}_list_items\`: the kit adds the id.
      name: 'list_items',
      description: 'List items in ${title}',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        const res = await client.fetch(\`\${API}/items\`)
        return JSON.stringify({ status: res.status, items: res.ok ? await res.json() : [] })
      },
    } satisfies Tool,
    {
      name: 'create_item',
      description: 'Create an item in ${title}',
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

function testSource({ id, importPath, title }) {
  const name = `${camel(id)}Integration`
  return `/**
 * ${title}'s integration against \`@testkit/integrations\`' fake vendor: no network, no database.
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

function configSource({ id, title }) {
  return `/**
 * The operator's ${title} app, as config: the names of the two secrets the deployment holds when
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
export function devVarsBlock(id, title = titleOf(id)) {
  return `
# --- ${title} (\`pnpm integration new ${id}\`) ---------------------------------------------
# The operator's OAuth app for ${title}: one app every organisation uses. Leave unset where each
# organisation brings its own. Register the callback \`<APP_URL>/api/integrations/callback\`.
# ${upper(id)}_CLIENT_ID=
# ${upper(id)}_CLIENT_SECRET=
`
}

/**
 * Where a unit lives: a domain's folder, else a plugin's. `exists(rel)` answers for a repo-relative
 * path. A unit that is neither is refused, naming `--new-domain`, which creates it.
 */
export function unitDirOf(unit, exists) {
  if (!UNIT_PATTERN.test(unit)) throw new ScaffoldError(`"${unit}" is not a domain or plugin id`)
  for (const dir of [`apps/web/src/${unit}`, `apps/web/src/plugins/${unit}`]) {
    if (exists(dir)) return dir
  }
  throw new ScaffoldError(
    `No domain or plugin "${unit}" under apps/web/src. Name one with --in <domain|plugin>, or add --new-domain to create the domain "${unit}" for it.`
  )
}

const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/
const TITLE_PATTERN = /^[^'`\\$\r\n]{1,60}$/

/** A new domain's two files and the two app-owned lists that wire it (`domains.md`, "Five lists"). */
function domainParts({ unit, id, title }) {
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

export const ${shared} = {
  id: '${unit}',
  label: '${title}',
} as const satisfies SharedDomain
`,
      },
      {
        path: `apps/web/src/${unit}/index.ts`,
        content: `/**
 * \`${unit}\`: an app domain, server half. Written by \`pnpm integration new ${id} --new-domain\`.
 * Rules: \`.claude/rules/kit/domains.md\`.
 */
import { ${shared} } from '@rocketflare/shared/${unit}/index'
import { defineDomain } from '@rocketflare/kit-sdk/domain'
import { ${integration} } from './integrations/${id}'

export const ${server} = defineDomain({
  id: '${unit}',
  shared: ${shared},
  integrations: [${integration}],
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
 * The plan for one integration. `exists` tells whether a repo-relative path is there; `unit` is the
 * domain or plugin id. With `newDomain` a missing domain is created: its server and shared halves,
 * and its line in `apps/web/src/app.ts` and `packages/shared/src/app.ts` (a domain with no UI,
 * tables or commands needs no more of the five lists). Throws `ScaffoldError` for a bad id, an
 * unknown unit, or a file already there.
 */
export function planIntegration({
  id,
  auth = 'apikey',
  unit,
  exists,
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
  let dir
  let created = null
  if (newDomain && !exists(`apps/web/src/${unit}`) && !exists(`apps/web/src/plugins/${unit}`)) {
    if (!UNIT_PATTERN.test(unit) || unit.includes('rocketflare')) {
      throw new ScaffoldError(`"${unit}" is not a legal domain id`)
    }
    dir = `apps/web/src/${unit}`
    created = domainParts({ unit, id, title })
  } else {
    dir = unitDirOf(unit, exists)
  }
  // A domain's tests live in `apps/web/tests/<domain>/<tier>/`, a plugin's inside the plugin.
  const isPlugin = dir.startsWith('apps/web/src/plugins/')
  const files = [
    ...(created?.files ?? []),
    {
      path: `${dir}/integrations/${id}.ts`,
      content: integrationSource({ id, auth, title, host, loginHost }),
    },
    {
      path: isPlugin
        ? `${dir}/tests/config/${id}-integration.test.ts`
        : `apps/web/tests/${unit}/config/${id}-integration.test.ts`,
      content: testSource({
        id,
        title,
        importPath: isPlugin ? `../../integrations/${id}` : `@/${unit}/integrations/${id}`,
      }),
    },
  ]
  const notes = created
    ? [
        `Created the domain "${unit}" (${dir}/index.ts, packages/shared/src/${unit}/index.ts) and listed it in apps/web/src/app.ts and packages/shared/src/app.ts. It has no UI, tables or commands yet; the other three lists (\`app-ui.ts\`, \`app-schema.ts\`, \`apps/cli/src/app.ts\`) get a line when it does.`,
      ]
    : [
        `List it in ${dir}: add \`integrations: [${camel(id)}Integration]\` to the unit (import it from './integrations/${id}').`,
      ]
  let devVars = null
  if (auth === 'oauth2') {
    files.push({
      path: `packages/shared/src/${unit}/${id}-config.ts`,
      content: configSource({ id, title }),
    })
    devVars = {
      path: 'apps/web/.dev.vars.example',
      append: devVarsBlock(id, title),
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
  return { id, auth, unit, dir, files, edits: created?.edits ?? [], devVars, notes }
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
