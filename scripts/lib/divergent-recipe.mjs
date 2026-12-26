/**
 * The divergent copy's recipe (`pnpm kit:divergent`, `scripts/divergent.mjs`): every choice a real
 * app has made that the kit's gate must survive, in the order they are applied to a fresh copy.
 * Kit-only.
 *
 * Each divergence is `{ id, reason, source, apply(copyRoot, ctx), needs?, expect?, blocked? }`:
 *   - `source` is where the choice was met: a field report row (`F<n>` a fix, `U<n>` an upgrade,
 *     `P<n>` a plugin, `N<n>` a note) or `app` (a choice the kit documents as the app's);
 *   - `expect` lists the warn-classified kit checks the choice must trigger: each must print its
 *     `⚠ [kit-check] <id>` line in the copy's gate (it warns, it never fails);
 *   - `absent` lists the kit checks the choice must NOT trigger: a wiring the kit owns that the
 *     choice must not lose (a warning in an app, so only this catches it going silent);
 *   - `needs` lists the divergences it builds on (`--only` brings them along);
 *   - `blocked` names the missing seam when the choice cannot be made without editing the kit to
 *     fake it: printed, never applied.
 *
 * THE RULE: every failure in the field over a legitimate app choice joins this list in the commit
 * that fixes it (`.claude/rules/kit-maintainer.md`). A divergence the copy's gate fails on is a kit
 * defect: fix the kit, never the recipe.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as gates from './note-gates.mjs'

/** The copy's slug: hyphenated, where a value built from the wrong form of the name bites. */
export const SLUG = 'field-desk'
export const SNAKE = 'field_desk'
/** The app's own domain. */
export const DOMAIN = 'dispatch'
/** How many generated source files the larger tree adds (F94: scan budgets grow with the tree). */
export const EXTRA_FILES = 1500

// ---------------------------------------------------------------------------------------------
// The context every `apply` gets

/**
 * Helpers over the copy at `root`: commands, files, the commit after each divergence and the
 * finishing pass (install, migrations, format). Every edit throws when its anchor is missing, so a
 * kit change that moves an anchor fails the recipe loudly instead of applying half of it.
 * @param {string} root
 * @param {{ env?: NodeJS.ProcessEnv, log?: string }} [options]
 */
export function recipeContext(root, { env = process.env, log } = {}) {
  const state = { schemaChanged: false, installNeeded: false, typesNeeded: false }
  const abs = rel => path.join(root, rel)
  const note = text => {
    if (log) writeFileSync(log, `${text}\n`, { flag: 'a' })
  }
  const run = (cmd, args, { allowFail = false, input } = {}) => {
    note(`$ ${cmd} ${args.join(' ')}`)
    const r = spawnSync(cmd, args, {
      cwd: root,
      env,
      encoding: 'utf8',
      input,
      maxBuffer: 256 * 1024 * 1024,
    })
    note(`${r.stdout ?? ''}${r.stderr ?? ''}`)
    if (r.status !== 0 && !allowFail) {
      const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n')
      throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}\n${tail}`)
    }
    return r
  }
  const read = rel => readFileSync(abs(rel), 'utf8')
  const write = (rel, text) => {
    mkdirSync(path.dirname(abs(rel)), { recursive: true })
    writeFileSync(abs(rel), text)
  }
  /** Replace each `[from, to]` once; a `from` that is not there throws. */
  const edit = (rel, ...subs) => {
    let text = read(rel)
    for (const [from, to] of subs) {
      const at = typeof from === 'string' ? text.indexOf(from) : text.search(from)
      if (at < 0) throw new Error(`${rel}: anchor not found: ${String(from).slice(0, 80)}`)
      text = text.replace(from, typeof to === 'function' ? to : () => to)
    }
    write(rel, text)
  }
  const ctx = {
    root,
    state,
    run,
    read,
    write,
    edit,
    exists: rel => existsSync(abs(rel)),
    remove: rel => rmSync(abs(rel), { recursive: true, force: true }),
    /** Insert `text` before a `// kit:divergent <slot>` marker line (its indent is kept). */
    slot: (rel, name, text) => {
      const marker = new RegExp(`^([ \\t]*)// kit:divergent ${name}$`, 'm')
      edit(rel, [
        marker,
        (line, indent) =>
          `${text
            .split('\n')
            .map(l => (l ? indent + l : l))
            .join('\n')}\n${line}`,
      ])
    },
    /**
     * `pnpm db:generate --name <name>`, required to write a migration. drizzle-kit asks when one
     * diff both drops and creates tables, and the copy has no terminal to answer on (db:generate
     * then fails, `unansweredGenerate`), so each removal generates its own migration before
     * anything is added. The count stays: "nothing to migrate" passes db:generate, and here a
     * migration was expected.
     */
    generate: name => {
      // db:generate runs `dotenv -e .dev.vars`; a throwaway local URL, nothing secret.
      if (!ctx.exists('apps/web/.dev.vars')) {
        write('apps/web/.dev.vars', `DATABASE_URL=postgresql://test:test@localhost:5433/${SNAKE}\n`)
      }
      const sql = () => readdirSync(abs('apps/web/migrations')).filter(f => f.endsWith('.sql'))
      const before = sql().length
      run('pnpm', ['db:generate', '--name', name], { input: '' })
      if (sql().length === before) {
        throw new Error(`pnpm db:generate --name ${name} wrote no migration (see the log)`)
      }
    },
    commit: message => {
      run('git', ['add', '-A'])
      run('git', [
        '-c',
        'user.name=kit-divergent',
        '-c',
        'user.email=kit-divergent@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--quiet',
        '--no-verify',
        '--allow-empty',
        '-m',
        message,
      ])
    },
    /** What every divergence leaves to the end: the install, the types, the migration, the format. */
    finish: async () => {
      if (state.installNeeded) run('pnpm', ['install', '--no-frozen-lockfile'])
      if (state.typesNeeded) run('pnpm', ['types'])
      if (state.schemaChanged) ctx.generate('divergent')
      run('pnpm', ['lint:fix'], { allowFail: true })
      ctx.commit('kit:divergent: install, migrations, format')
    },
  }
  return ctx
}

// ---------------------------------------------------------------------------------------------
// The app's own domain, as source text

const DOMAIN_SHARED = `/**
 * \`dispatch\`: the app's own domain, shared half. Field jobs handed to crews.
 */

import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'
import type { FeatureDefinition } from '../features'

export const DISPATCH_ID = 'dispatch'
export const DISPATCH_FLAG = 'dispatch'
export const DISPATCH_SUBJECT = 'DispatchTicket'
// kit:divergent constants

export const dispatchTicketSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: z.coerce.date(),
})
export type DispatchTicket = z.infer<typeof dispatchTicketSchema>

export const dispatchShared = {
  id: DISPATCH_ID,
  label: 'Dispatch',
  subjects: [DISPATCH_SUBJECT],
  // kit:divergent shared
  features: {
    [DISPATCH_FLAG]: {
      label: 'Dispatch',
      description: 'Field jobs and the crews they are handed to.',
      defaultState: 'on',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    } satisfies FeatureDefinition,
    // kit:divergent features
  },
} as const satisfies SharedDomain
`

const DOMAIN_SCHEMA = `/** \`dispatch\`'s tables. Imported relatively: drizzle-kit resolves no tsconfig path. */

import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
} from '@rocketflare/kit-sdk/schema-symbols'
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core'
// kit:divergent schema-imports

export const dispatchTickets = pgTable(
  'dispatch_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    title: text('title').notNull(),
    ...timestamps(),
  },
  table => [
    index('dispatch_tickets_tenant_created_idx').on(table.tenantId, table.createdAt),
    tenantIsolation('dispatch_tickets'),
  ]
)

export type DispatchTicketRow = typeof dispatchTickets.$inferSelect
// kit:divergent tables
`

const DOMAIN_TICKETS = `/** The domain's queries: plain \`(db, tenantId, …)\` functions. */

import type { Database } from '@rocketflare/kit-sdk/types'
import { desc, eq } from 'drizzle-orm'
import { type DispatchTicketRow, dispatchTickets } from '../db/schema'

export async function listTickets(db: Database, tenantId: string): Promise<DispatchTicketRow[]> {
  return db
    .select()
    .from(dispatchTickets)
    .where(eq(dispatchTickets.tenantId, tenantId))
    .orderBy(desc(dispatchTickets.createdAt))
    .limit(50)
}
`

const DOMAIN_ROUTES = `/** \`/api/dispatch\`: the tickets, read. Mounted behind the domain's flag. */

import { createRouter, requestCtx } from '@rocketflare/kit-sdk/http'
import { DISPATCH_SUBJECT } from '@rocketflare/shared/dispatch/index'
import { listTickets } from './tickets'

export const dispatchRouter = createRouter()

dispatchRouter.get('/tickets', async c => {
  const ctx = requestCtx(c)
  ctx.guard('read', DISPATCH_SUBJECT)
  return c.json({ items: await listTickets(ctx.db, ctx.tenantId) })
})
`

const DOMAIN_SEED = `/** \`pnpm seed\` turns the domain on for the seeded organisation and opens one ticket. */

import type { SeedCtx } from '@rocketflare/kit-sdk/db'
import { DISPATCH_FLAG } from '@rocketflare/shared/dispatch/index'
import { dispatchTickets } from '../db/schema'

export async function seed(ctx: SeedCtx): Promise<void> {
  await ctx.setFeature?.(DISPATCH_FLAG)
  await ctx.db
    .insert(dispatchTickets)
    .values({ id: ctx.demoId('ticket:first'), tenantId: ctx.tenantId, title: 'Survey the depot' })
    .onConflictDoNothing()
  ctx.log('dispatch on, one ticket')
}
`

/** `domains-own-order`'s second domain: the least a domain can be, a shared half and a server half. */
const ALERTS_SHARED = `/** \`alerts\`: a second domain of the app's own, shared half. */

import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'

export const alertsShared = {
  id: 'alerts',
  label: 'Alerts',
} as const satisfies SharedDomain
`
const ALERTS_SERVER = `/** \`alerts\`: a second domain of the app's own, server half. */

import { defineDomain } from '@rocketflare/kit-sdk/domain'
import { alertsShared } from '@rocketflare/shared/alerts/index'

export const alerts = defineDomain({ id: 'alerts', shared: alertsShared })
`
const DOMAIN_SERVER = `/** \`dispatch\`: the app's own domain, server half. */

import { requireFeature } from '@rocketflare/kit-sdk/auth'
import { defineDomain } from '@rocketflare/kit-sdk/domain'
import {
  DISPATCH_FLAG,
  DISPATCH_ID,
  DISPATCH_SUBJECT,
  dispatchShared,
} from '@rocketflare/shared/dispatch/index'
import { dispatchRouter } from './server/routes'
import { seed } from './server/seed'
// kit:divergent imports

export const dispatch = defineDomain({
  id: DISPATCH_ID,
  shared: dispatchShared,
  mounts: [['/api/dispatch', dispatchRouter, requireFeature(DISPATCH_FLAG)]],
  // A header of the domain's own on every response (U4).
  responseHeaders: { 'X-Dispatch': 'on' },
  grants: {
    owner: can => can('manage', DISPATCH_SUBJECT),
    admin: can => can('manage', DISPATCH_SUBJECT),
    support: can => can('read', DISPATCH_SUBJECT),
    member: can => {
      can('read', DISPATCH_SUBJECT)
      can('create', DISPATCH_SUBJECT)
    },
    // kit:divergent grants
  },
  hooks: {
    seed: (db, ctx) => seed({ db, ...ctx }),
  },
  // kit:divergent slots
})
`

const DOMAIN_UI = `/** \`dispatch\`'s UI half: one lazy page and its nav item, behind the domain's flag. */
import { TruckIcon } from '@heroicons/react/24/outline'
import { defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { DISPATCH_FLAG, DISPATCH_ID, dispatchShared } from '@rocketflare/shared/dispatch/index'
import { lazy } from 'react'

const DispatchPage = lazy(() => import('./pages/DispatchPage'))

const GUARD: NavGuard = { feature: DISPATCH_FLAG }

export const dispatchUi = defineDomainUi({
  id: DISPATCH_ID,
  shared: dispatchShared,
  routes: [{ path: '/dispatch', Component: DispatchPage, guard: GUARD }],
  nav: [{ items: [{ to: '/dispatch', label: 'Dispatch', icon: TruckIcon, guard: GUARD }] }],
})
`

const DOMAIN_PAGE = `/** The dispatch board. */
export default function DispatchPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold leading-tight">Dispatch</h1>
      <p className="text-secondary">Field jobs and the crews they are handed to.</p>
    </div>
  )
}
`

const OWN_HOME = `/** Home: the desk. The app's own page, not the kit's (F38, F53). */
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { Link } from 'react-router'

export default function Home() {
  const { user } = useAuth()
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold leading-tight">
        {user?.name ? \`Morning, \${user.name}\` : 'Morning'}
      </h1>
      <p className="text-secondary">Today's field jobs are on the dispatch board.</p>
      <Link className="link" to="/dispatch">
        Open the dispatch board
      </Link>
    </div>
  )
}
`

const OWN_NAV = `/** The app's own side nav (F38): its own groups, Home relabelled, no search and no activity. */
import type { NavConfig } from '@rocketflare/kit-ui/components/shell/SideNav'
import { KIT_NAV } from '@rocketflare/kit-ui/navigation/kit-nav'

export const NAV: NavConfig = [
  { items: [{ ...KIT_NAV.home, label: 'Desk' }, KIT_NAV.agents] },
  { label: 'Office', items: [KIT_NAV.settings] },
  { label: 'Platform', items: [KIT_NAV.admin] },
]
`

const OWN_BRAND_MARK = `/** The desk's mark: a clipboard glyph, one colour, drawn in the text colour. */
export function BrandMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={\`flex-none \${className}\`}
      role="img"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4h6v3H9z" />
      <path d="M8.5 12h7M8.5 16h5" strokeLinecap="round" />
    </svg>
  )
}
`

const OWN_BRAND = `/** The desk's brand: its own mark, and no sign-in panel (it has no artwork). */
import type { KitBrand } from '@rocketflare/kit-ui/kit-ui'
import { BRAND } from '@/brand'
import { BrandMark } from './BrandMark'

export const brand: KitBrand = {
  ...BRAND,
  loginPanelArt: 'none',
  Mark: BrandMark,
}
`

const ASSIGN_AGENT = `/**
 * \`dispatch.assign-crew\`: hands tickets to a crew. Started only by the domain's own code
 * (\`startedBy: 'unit'\`), with a form of its own (\`ui/forms/AssignCrewForm.tsx\`): its input is a
 * list of ids, which the schema form does not render. It calls no model.
 */
import type { PluginAgent } from '@rocketflare/kit-sdk/ai'
import { agentCtx } from '@rocketflare/kit-sdk/ai'
import {
  type AssignCrewInput,
  type AssignCrewOutput,
  assignCrewInputSchema,
  assignCrewOutputSchema,
  DISPATCH_ASSIGN_AGENT,
  DISPATCH_ASSIGN_PROMPT,
} from '@rocketflare/shared/dispatch/index'

export const assignCrewPrompt = {
  key: DISPATCH_ASSIGN_PROMPT,
  title: 'Assign a crew',
  description: 'The dispatch domain’s crew assignment. It decides by rule; the prompt is unused.',
  variables: ['appName', 'tenantName'],
  defaultText: 'You hand field tickets to a crew inside {{appName}}.',
}

export const assignCrewAgent: PluginAgent<AssignCrewInput, AssignCrewOutput> = {
  meta: {
    key: DISPATCH_ASSIGN_AGENT,
    title: 'Assign a crew',
    description: 'Hands the chosen tickets to one crew.',
    inputSchema: assignCrewInputSchema,
    outputSchema: assignCrewOutputSchema,
    promptKey: DISPATCH_ASSIGN_PROMPT,
    exclusive: false,
    startedBy: 'unit',
  },
  run: async runtime => ({ assigned: agentCtx(runtime).input.ticketIds.length }),
}
`

const ASSIGN_FORM = `/** The crew assignment's own form: a crew and the tickets, one id per line. */
import type { AgentFormProps } from '@rocketflare/kit-sdk/ui-wiring'
import type { AssignCrewDraft } from '@rocketflare/shared/dispatch/index'

export default function AssignCrewForm({
  value,
  onChange,
  disabled,
}: AgentFormProps<AssignCrewDraft>) {
  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Crew</span>
        <input
          className="input input-sm w-full"
          value={value.crew}
          disabled={disabled}
          onChange={e => onChange({ ...value, crew: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Tickets, one id per line</span>
        <textarea
          className="textarea w-full text-sm"
          rows={4}
          value={value.tickets}
          disabled={disabled}
          onChange={e => onChange({ ...value, tickets: e.target.value })}
        />
      </label>
    </div>
  )
}
`

const TOP_NAV = `/** The desk's own top nav, in the header: the side nav is off (\`shell: { sideNav: false }\`). */
import { NavLink } from 'react-router'

const LINKS = [
  { to: '/', label: 'Desk', end: true },
  { to: '/dispatch', label: 'Dispatch', end: false },
]

export function TopNav() {
  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      {LINKS.map(link => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) => \`btn btn-ghost btn-sm \${isActive ? 'btn-active' : ''}\`}
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  )
}
`

/** The tomls, both. */
const TOMLS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']

/** A `[vars]` line's value, rewritten in both tomls. */
function setVar(ctx, name, value) {
  for (const toml of TOMLS) {
    ctx.edit(toml, [new RegExp(`^${name} = "[^"]*"`, 'm'), `${name} = "${value}"`])
  }
}

/** Add a line to `.env.test`, or replace the variable's line. */
function setEnvTest(ctx, name, value) {
  const rel = 'apps/web/.env.test'
  const text = ctx.read(rel)
  const re = new RegExp(`^${name}=.*$`, 'm')
  ctx.write(
    rel,
    re.test(text) ? text.replace(re, `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`
  )
}

/** A cron expression added to both tomls' `[triggers] crons`. */
function addCron(ctx, expr, comment) {
  for (const toml of TOMLS) {
    ctx.edit(toml, [/^crons = \[\n/m, line => `${line}  "${expr}",  # ${comment}\n`])
  }
}

// ---------------------------------------------------------------------------------------------
// The recipe

/** @type {import('./divergent-recipe.d.mts').Divergence[]} */
export const DIVERGENCES = [
  {
    id: 'rename-hyphenated',
    reason:
      'A hyphenated slug (`field-desk` → `field_desk`) and a CLI bin that is not the slug: a value built from the wrong form of the name fails only in a copy.',
    source: 'F19, F3, F5',
    required: true,
    apply: (_root, ctx) => {
      ctx.run('node', [
        'packages/kit-tools/bin/rename.mjs',
        SLUG,
        'Field Desk',
        '--domain',
        'example.com',
        '--force',
        '--skip-install',
      ])
      ctx.run('pnpm', ['install', '--no-frozen-lockfile'])
      ctx.run('node', ['packages/kit-tools/bin/plugin-api-doc.mjs'])
      ctx.run('pnpm', ['lint:fix'], { allowFail: true })
      ctx.edit('apps/cli/package.json', [
        /"bin": \{\n\s*"[^"]+":/,
        m => m.replace(/"[^"]+":$/, '"fdesk":'),
      ])
      ctx.state.installNeeded = true
    },
  },
  {
    id: 'examples-removed',
    reason:
      'Every example removed with the one command the kit gives (`pnpm examples remove --all --apply`).',
    source: 'F5',
    required: true,
    apply: (_root, ctx) => {
      ctx.run('pnpm', ['examples', 'remove', '--all', '--apply'])
      ctx.generate('remove-examples')
      ctx.state.installNeeded = true
    },
  },
  {
    id: 'features-removed',
    reason: 'The optional features chat and knowledge removed by their recipes.',
    source: 'F5',
    needs: ['examples-removed'],
    apply: (_root, ctx) => {
      ctx.run('pnpm', ['examples', 'remove', 'feature-chat', 'feature-knowledge', '--apply'])
      ctx.generate('remove-features')
    },
  },
  {
    id: 'integrations-dropped',
    reason:
      'The integrations unit left out of `src/kit.ts`, with the `integrations` flag off in both tomls (`FEATURES_DISABLED`): the `kit-units` check accepts a dropped kit unit whose feature the deployment does not ship. Its config slice stays: the routes the app keeps read it.',
    source: 'app (a kit unit left out, its feature off)',
    apply: (_root, ctx) => {
      ctx.edit(
        'apps/web/src/kit.ts',
        ["import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'\n", ''],
        ['  kitIntegrationsUnit,\n', '']
      )
      setVar(ctx, 'FEATURES_DISABLED', 'integrations')
    },
  },
  {
    id: 'evals-removed',
    reason:
      'The developer-run evals removed (`feature-evals`: apps/evals, the rf-evals skill and the eval scripts); it has no recipe, so by its surface paths.',
    source: 'F5 (bindings-registry :113)',
    apply: (_root, ctx) => {
      // The kit's surfaces: `kit.json` from 1.6.0, `.rocketflare.json` in a tree from before.
      let lists
      try {
        lists = JSON.parse(ctx.read('packages/kit-tools/kit.json'))
      } catch {
        lists = JSON.parse(ctx.read('.rocketflare.json'))
      }
      const surface = lists.surfaces.find(s => s.id === 'feature-evals')
      if (!surface) throw new Error('the kit lists no feature-evals surface')
      for (const p of surface.paths) ctx.remove(p.replace(/\/\*\*$/, ''))
      const pkg = JSON.parse(ctx.read('package.json'))
      for (const name of Object.keys(pkg.scripts)) {
        if (name === 'eval' || name.startsWith('eval:')) delete pkg.scripts[name]
      }
      ctx.write('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
      ctx.state.installNeeded = true
    },
  },
  {
    id: 'agents-removed',
    reason: 'The agent runtime removed (`feature-agents`).',
    source: 'app (CONCEPTS §20: optional features)',
    blocked:
      'the agent runtime is not separable from what it governs: removing the agents unit, its pages, routes and CLI commands leaves the Worker’s `AgentRunWorkflow` export and `[[workflows]]` binding (kit-platform-cloudflare’s agent-run imports kit-agents), the kit routes outside the surface that read its directory and tables (budget-overrides, domain-grants, feedback, traces, evals), the settings “Agents and tools” tab calling `/api/agents/inventory`, and kit-mcp’s view of its tables; its ten tables cannot be dropped while those read them. Needs the governance/runtime split before feature-agents can carry a `remove` recipe',
    apply: () => {},
  },
  {
    id: 'own-domain',
    reason:
      'The app’s own domain (`dispatch`): shared contracts, a table, a route behind its flag, a seed hook, a lazy page and a nav item.',
    source: 'F31, F54',
    apply: (_root, ctx) => {
      ctx.write(`packages/shared/src/${DOMAIN}/index.ts`, DOMAIN_SHARED)
      ctx.write(`apps/web/src/${DOMAIN}/index.ts`, DOMAIN_SERVER)
      ctx.write(`apps/web/src/${DOMAIN}/db/schema.ts`, DOMAIN_SCHEMA)
      ctx.write(`apps/web/src/${DOMAIN}/server/tickets.ts`, DOMAIN_TICKETS)
      ctx.write(`apps/web/src/${DOMAIN}/server/routes.ts`, DOMAIN_ROUTES)
      ctx.write(`apps/web/src/${DOMAIN}/server/seed.ts`, DOMAIN_SEED)
      ctx.write(`apps/web/src/${DOMAIN}/ui/index.ts`, DOMAIN_UI)
      ctx.write(`apps/web/src/${DOMAIN}/ui/pages/DispatchPage.tsx`, DOMAIN_PAGE)
      ctx.edit(
        'packages/shared/src/app.ts',
        [
          /^export const SHARED_DOMAINS = \[[^\]]*\]/m,
          'export const SHARED_DOMAINS = [dispatchShared]',
        ],
        [
          /\nexport const SHARED_DOMAINS/,
          m => `\nimport { dispatchShared } from './dispatch/index'\n${m}`,
        ]
      )
      ctx.edit(
        'apps/web/src/app.ts',
        [/^export const APP_DOMAINS = \[[^\]]*\]/m, 'export const APP_DOMAINS = [dispatch]'],
        [/\nexport const APP_DOMAINS/, m => `\nimport { dispatch } from './dispatch'\n${m}`]
      )
      ctx.edit(
        'apps/web/src/app-ui.ts',
        [
          /^export const APP_DOMAIN_UIS = \[[^\]]*\]/m,
          'export const APP_DOMAIN_UIS = [dispatchUi]',
        ],
        [/\nexport const APP_DOMAIN_UIS/, m => `\nimport { dispatchUi } from './dispatch/ui'\n${m}`]
      )
      const schema = ctx.read('apps/web/src/app-schema.ts')
      ctx.write(
        'apps/web/src/app-schema.ts',
        `${schema.trimEnd()}\nexport * from './dispatch/db/schema'\n`
      )
      ctx.state.schemaChanged = true
    },
  },
  {
    id: 'domains-own-order',
    reason:
      'A second domain of the app’s own (`alerts`), listed after `dispatch`: the order of `APP_DOMAINS` is written by hand, while Biome sorts the imports a check reads.',
    source: 'app (CONCEPTS §20: APP_DOMAINS is written by hand)',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      ctx.write('packages/shared/src/alerts/index.ts', ALERTS_SHARED)
      ctx.write('apps/web/src/alerts/index.ts', ALERTS_SERVER)
      ctx.edit(
        'packages/shared/src/app.ts',
        [
          'export const SHARED_DOMAINS = [dispatchShared]',
          'export const SHARED_DOMAINS = [dispatchShared, alertsShared]',
        ],
        [
          /\nexport const SHARED_DOMAINS/,
          m => `\nimport { alertsShared } from './alerts/index'\n${m}`,
        ]
      )
      ctx.edit(
        'apps/web/src/app.ts',
        ['export const APP_DOMAINS = [dispatch]', 'export const APP_DOMAINS = [dispatch, alerts]'],
        [/\nexport const APP_DOMAINS/, m => `\nimport { alerts } from './alerts'\n${m}`]
      )
    },
  },
  {
    id: 'app-table-serial-naive',
    reason:
      'An app table with a serial id and a naive timestamp: an opinion on app tables, so it warns.',
    source: 'F5 (schema-invariants :58, :105)',
    needs: ['own-domain'],
    expect: ['schema-invariants'],
    apply: (_root, ctx) => {
      const rel = `apps/web/src/${DOMAIN}/db/schema.ts`
      ctx.slot(rel, 'schema-imports', "import { serial, timestamp } from 'drizzle-orm/pg-core'")
      ctx.slot(
        rel,
        'tables',
        [
          "/** The crews' radio log: an integer id and the wall-clock time the crew read out. */",
          'export const dispatchRadioLog = pgTable(',
          "  'dispatch_radio_log',",
          '  {',
          "    id: serial('id').primaryKey(),",
          '    tenantId: tenantRef(tenants),',
          "    heardAt: timestamp('heard_at').notNull(),",
          "    entry: text('entry').notNull(),",
          '  },',
          "  () => [tenantIsolation('dispatch_radio_log')],",
          ')',
        ].join('\n')
      )
    },
  },
  {
    id: 'sub-hourly-cron',
    reason:
      'A domain cron every five minutes (a mailbox pickup): the app’s choice, so it warns about the cost.',
    source: 'F28, F70, U4',
    needs: ['own-domain'],
    expect: ['units'],
    apply: (_root, ctx) => {
      const rel = `apps/web/src/${DOMAIN}/index.ts`
      ctx.slot(rel, 'imports', "import { perTenantTask } from '@rocketflare/kit-sdk/jobs'")
      ctx.slot(
        rel,
        'slots',
        [
          'scheduledTasks: {',
          "  '*/5 * * * *': [",
          "    perTenantTask('dispatch.poll', async ctx => {",
          "      ctx.logger.info({ tenantId: ctx.tenantId }, 'dispatch: polled the crews')",
          '    }),',
          '  ],',
          '  // kit:divergent crons',
          '},',
        ].join('\n')
      )
      addCron(ctx, '*/5 * * * *', 'dispatch: poll the crews (the domain’s own)')
    },
  },
  {
    id: 'gated-flags',
    reason:
      'An environment-gated flag of the app’s own, shipped by FEATURES_ENABLED in both tomls and the test env.',
    source: 'F33, F37, F40',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      const rel = `packages/shared/src/${DOMAIN}/index.ts`
      ctx.slot(rel, 'constants', "export const DISPATCH_BOARD_FLAG = 'dispatch-board'")
      ctx.slot(
        rel,
        'features',
        [
          '[DISPATCH_BOARD_FLAG]: {',
          "  label: 'Dispatch board',",
          "  description: 'The live board, shipped where FEATURES_ENABLED names it.',",
          "  defaultState: 'off',",
          "  defaultRolloutUnit: 'tenant',",
          '  environmentGated: true,',
          '} satisfies FeatureDefinition,',
        ].join('\n')
      )
      setVar(ctx, 'FEATURES_ENABLED', 'dispatch-board')
      setEnvTest(ctx, 'FEATURES_ENABLED', 'dispatch-board')
    },
  },
  {
    id: 'app-exemptions',
    reason:
      'The app’s own exemptions in apps/web/src/kit-checks.ts, each matching real source: an all-tenants retention cron (unscopedAllowlist) and a job payload with free text (jobPayloadAllowlist).',
    source: 'app (field reports)',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      const shared = `packages/shared/src/${DOMAIN}/index.ts`
      ctx.slot(shared, 'constants', "export const DISPATCH_DIGEST_JOB = 'dispatch.digest'")
      ctx.slot(
        shared,
        'shared',
        [
          'jobs: [',
          '  z.object({',
          '    type: z.literal(DISPATCH_DIGEST_JOB),',
          '    // The crew lead’s one-line digest: written by them, for the queue only.',
          '    payload: z.object({ tenantId: z.string().uuid(), summary: z.string() }),',
          '  }),',
          '],',
        ].join('\n')
      )
      ctx.write(
        `apps/web/src/${DOMAIN}/server/sweep.ts`,
        [
          '/** The retention prune: tickets older than a year go, in every organisation, in one statement. */',
          '',
          "import type { ScheduledTask } from '@rocketflare/kit-sdk/jobs'",
          "import { lt } from 'drizzle-orm'",
          "import { dispatchTickets } from '../db/schema'",
          '',
          'const YEAR = 365 * 86_400_000',
          '',
          'export const sweepOldTickets: ScheduledTask = {',
          "  name: 'dispatch.sweep',",
          '  allTenants: true,',
          '  async run(ctx) {',
          '    await ctx.db',
          '      .delete(dispatchTickets)',
          '      .where(lt(dispatchTickets.createdAt, new Date(Date.now() - YEAR)))',
          '  },',
          '}',
          '',
        ].join('\n')
      )
      ctx.write(
        `apps/web/src/${DOMAIN}/server/digest.ts`,
        [
          '/** `dispatch.digest`: logs the crew lead’s digest. */',
          '',
          "import { type JobHandler, jobCtx } from '@rocketflare/kit-sdk/jobs'",
          "import type { DISPATCH_DIGEST_JOB } from '@rocketflare/shared/dispatch/index'",
          '',
          'export const handleDigest: JobHandler<typeof DISPATCH_DIGEST_JOB> = async (job, raw) => {',
          "  jobCtx(raw).logger.info({ tenantId: job.payload.tenantId }, 'dispatch: digest')",
          '}',
          '',
        ].join('\n')
      )
      const server = `apps/web/src/${DOMAIN}/index.ts`
      ctx.edit(server, [
        '  DISPATCH_FLAG,\n  DISPATCH_ID,',
        '  DISPATCH_DIGEST_JOB,\n  DISPATCH_FLAG,\n  DISPATCH_ID,',
      ])
      ctx.slot(server, 'imports', "import { handleDigest } from './server/digest'")
      ctx.slot(server, 'imports', "import { sweepOldTickets } from './server/sweep'")
      ctx.slot(server, 'slots', 'jobHandlers: { [DISPATCH_DIGEST_JOB]: handleDigest },')
      if (/\/\/ kit:divergent crons$/m.test(ctx.read(server))) {
        ctx.slot(server, 'crons', "'0 4 * * *': [sweepOldTickets],")
      } else {
        ctx.slot(server, 'slots', "scheduledTasks: { '0 4 * * *': [sweepOldTickets] },")
      }
      ctx.edit('apps/web/src/kit-checks.ts', [
        'export default defineKitChecks({})',
        [
          'export default defineKitChecks({',
          '  unscopedAllowlist: {',
          "    'src/dispatch/server/sweep.ts':",
          "      'the yearly retention prune spans every organisation by design: it deletes expired rows and acts for no one',",
          '  },',
          '  jobPayloadAllowlist: {',
          "    'dispatch.digest.summary':",
          "      'the crew lead writes the digest for the queue alone; it is stored nowhere else and holds no customer data',",
          '  },',
          '})',
        ].join('\n'),
      ])
    },
  },
  {
    id: 'shared-imports-sdk-types',
    reason:
      'An app plugin’s contracts in packages/shared name `PluginContext` from `@rocketflare/kit-sdk/types` (listed under `sharedImports`): the shared program then typechecks `KitSchema`, every kit package’s schema, with no schema registered, so a table importing a runtime module fails it.',
    source: '1.15 upgrade rehearsal (7× TS2345 from kit-integrations’ tables)',
    apply: (_root, ctx) => {
      ctx.write(
        'packages/shared/src/plugins/field-notes.ts',
        [
          '/** The field-notes plugin’s contracts: what its handlers are handed, by name. */',
          "import type { PluginContext } from '@rocketflare/kit-sdk/types'",
          '',
          "export type FieldNotesContext = Pick<PluginContext, 'db' | 'config' | 'logger'>",
          '',
        ].join('\n')
      )
      const pkg = JSON.parse(ctx.read('packages/shared/package.json'))
      pkg.dependencies = { ...pkg.dependencies, '@rocketflare/kit-sdk': 'workspace:*' }
      ctx.write('packages/shared/package.json', `${JSON.stringify(pkg, null, 2)}\n`)
      const entry = [
        '  sharedImports: {',
        "    '@rocketflare/kit-sdk': 'the field-notes plugin’s contracts name its handler context, by type only',",
        '  },',
      ].join('\n')
      const checks = ctx.read('apps/web/src/kit-checks.ts')
      if (checks.includes('defineKitChecks({})')) {
        ctx.edit('apps/web/src/kit-checks.ts', [
          'defineKitChecks({})',
          `defineKitChecks({\n${entry}\n})`,
        ])
      } else {
        ctx.edit('apps/web/src/kit-checks.ts', [
          'defineKitChecks({\n',
          `defineKitChecks({\n${entry}\n`,
        ])
      }
      ctx.state.installNeeded = true
    },
  },
  {
    id: 'kit-route-behind-own-flag',
    reason:
      'A kit route mounted behind an environment-gated flag of the app’s own that its deployment ships on (`requireFeature` on the mount), named to the route conformance check under `routeFeatures` in apps/web/src/kit-checks.ts: without it every case behind the gate answered 404 feature_disabled.',
    source: 'issue #453',
    needs: ['gated-flags'],
    apply: (_root, ctx) => {
      const rel = `packages/shared/src/${DOMAIN}/index.ts`
      ctx.slot(rel, 'constants', "export const DISPATCH_GRANTS_FLAG = 'dispatch-grants'")
      ctx.slot(
        rel,
        'features',
        [
          '[DISPATCH_GRANTS_FLAG]: {',
          "  label: 'Domain grants',",
          "  description: 'Who may use each domain, shipped on where FEATURES_ENABLED names it.',",
          "  defaultState: 'on',",
          "  defaultRolloutUnit: 'tenant',",
          '  environmentGated: true,',
          '} satisfies FeatureDefinition,',
        ].join('\n')
      )
      setVar(ctx, 'FEATURES_ENABLED', 'dispatch-board,dispatch-grants')
      setEnvTest(ctx, 'FEATURES_ENABLED', 'dispatch-board,dispatch-grants')
      ctx.edit('apps/web/src/api/index.ts', [
        "    ['/api/domain-grants', domainGrantsRouter],",
        "    ['/api/domain-grants', domainGrantsRouter, requireFeature('dispatch-grants')],",
      ])
      ctx.edit('apps/web/src/kit-checks.ts', [
        'export default defineKitChecks({',
        [
          'export default defineKitChecks({',
          '  routeFeatures: {',
          "    'dispatch-grants': 'Every deployment ships domain grants, mounted behind this flag',",
          '  },',
        ].join('\n'),
      ])
    },
  },
  {
    id: 'agents-sweep-cron',
    reason:
      'The agents unit’s sweep every ten minutes (`createKitAgentsUnit(…, { sweepCron })`), the kit’s hourly trigger dropped from both tomls: lost runs settled and approvers reminded sooner.',
    source: 'F70, U4',
    expect: ['units'],
    apply: (_root, ctx) => {
      ctx.edit('apps/web/src/kit.ts', [
        'createKitAgentsUnit(agentDirectory, AGENT_PROMPTS),',
        "createKitAgentsUnit(agentDirectory, AGENT_PROMPTS, { sweepCron: '*/10 * * * *' }),",
      ])
      for (const toml of TOMLS) {
        ctx.edit(toml, [
          /^ {2}"16 \* \* \* \*",.*\n(?: +#.*\n){2}/m,
          '  "*/10 * * * *",  # every ten minutes: settle lost agent runs, remind approvers\n',
        ])
      }
    },
  },
  {
    id: 'no-index',
    reason:
      'An internal tool kept out of search engines everywhere: `NO_INDEX = "true"` in both tomls, beside its domain’s own response header.',
    source: 'U4',
    needs: ['own-domain'],
    apply: (_root, ctx) => setVar(ctx, 'NO_INDEX', 'true'),
  },
  {
    id: 'own-brand',
    reason:
      'Its own brand: a one-colour mark, no sign-in drawing (`loginPanelArt: "none"`, `LoginArt.tsx` deleted), its own tagline, and `LOGIN_PANEL_ART` / `APP_TAGLINE` in both tomls.',
    source: 'F24, F29',
    apply: (_root, ctx) => {
      ctx.write('apps/web/src/ui/brand/BrandMark.tsx', OWN_BRAND_MARK)
      ctx.write('apps/web/src/ui/brand/index.ts', OWN_BRAND)
      ctx.remove('apps/web/src/ui/brand/LoginArt.tsx')
      setVar(ctx, 'LOGIN_PANEL_ART', 'none')
      setVar(ctx, 'APP_TAGLINE', 'Field jobs, handed to the right crew.')
    },
  },
  {
    id: 'agent-own-form',
    reason:
      'A domain agent with a form of its own (`agentForms`: a list of ids the schema form cannot render) that only the domain starts (`startedBy: "unit"`).',
    source: 'F25, F56',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      const shared = `packages/shared/src/${DOMAIN}/index.ts`
      ctx.slot(
        shared,
        'constants',
        [
          "export const DISPATCH_ASSIGN_AGENT = 'dispatch.assign-crew'",
          "export const DISPATCH_ASSIGN_PROMPT = 'dispatch-assign-crew'",
          'export const assignCrewInputSchema = z.object({',
          '  crew: z.string().min(1),',
          '  ticketIds: z.array(z.string().uuid()).min(1),',
          '})',
          'export type AssignCrewInput = z.infer<typeof assignCrewInputSchema>',
          'export const assignCrewOutputSchema = z.object({ assigned: z.number().int() })',
          'export type AssignCrewOutput = z.infer<typeof assignCrewOutputSchema>',
          '/** The form’s draft: the tickets as typed, one id per line; parsed into the input. */',
          'export const assignCrewDraftSchema = z',
          '  .object({ crew: z.string(), tickets: z.string() })',
          '  .transform(d => ({',
          '    crew: d.crew.trim(),',
          "    ticketIds: d.tickets.split('\\n').map(s => s.trim()).filter(Boolean),",
          '  }))',
          '  .pipe(assignCrewInputSchema)',
          'export type AssignCrewDraft = z.input<typeof assignCrewDraftSchema>',
        ].join('\n')
      )
      ctx.slot(
        shared,
        'shared',
        'agentKeys: [DISPATCH_ASSIGN_AGENT],\npromptKeys: [DISPATCH_ASSIGN_PROMPT],'
      )
      ctx.write(`apps/web/src/${DOMAIN}/server/assign-agent.ts`, ASSIGN_AGENT)
      ctx.write(`apps/web/src/${DOMAIN}/ui/forms/AssignCrewForm.tsx`, ASSIGN_FORM)
      const server = `apps/web/src/${DOMAIN}/index.ts`
      ctx.edit(server, [
        '  DISPATCH_FLAG,\n  DISPATCH_ID,',
        '  DISPATCH_ASSIGN_AGENT,\n  DISPATCH_ASSIGN_PROMPT,\n  DISPATCH_FLAG,\n  DISPATCH_ID,',
      ])
      ctx.slot(
        server,
        'imports',
        "import { assignCrewAgent, assignCrewPrompt } from './server/assign-agent'"
      )
      ctx.slot(
        server,
        'slots',
        'agents: { [DISPATCH_ASSIGN_AGENT]: assignCrewAgent },\nprompts: { [DISPATCH_ASSIGN_PROMPT]: assignCrewPrompt },'
      )
      const ui = `apps/web/src/${DOMAIN}/ui/index.ts`
      ctx.edit(
        ui,
        [
          "import { defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'",
          "import { type AgentForm, defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'",
        ],
        [
          "import { DISPATCH_FLAG, DISPATCH_ID, dispatchShared } from '@rocketflare/shared/dispatch/index'",
          [
            'import {',
            '  assignCrewDraftSchema,',
            '  DISPATCH_ASSIGN_AGENT,',
            '  DISPATCH_FLAG,',
            '  DISPATCH_ID,',
            '  dispatchShared,',
            "} from '@rocketflare/shared/dispatch/index'",
          ].join('\n'),
        ],
        [
          "const DispatchPage = lazy(() => import('./pages/DispatchPage'))",
          "const DispatchPage = lazy(() => import('./pages/DispatchPage'))\nconst AssignCrewForm = lazy(() => import('./forms/AssignCrewForm'))",
        ],
        [
          '  nav: [',
          [
            '  agentForms: {',
            '    [DISPATCH_ASSIGN_AGENT]: {',
            "      initial: { crew: '', tickets: '' },",
            '      schema: assignCrewDraftSchema,',
            '      Component: AssignCrewForm,',
            '    } as AgentForm,',
            '  },',
            '  nav: [',
          ].join('\n'),
        ]
      )
    },
  },
  {
    id: 'single-tenancy',
    reason: 'One organisation (`TENANCY_MODE = "single"`) in both tomls and the test env.',
    source: 'F39, F40, P5',
    apply: (_root, ctx) => {
      setVar(ctx, 'TENANCY_MODE', 'single')
      setEnvTest(ctx, 'TENANCY_MODE', 'single')
    },
  },
  {
    id: 'own-roles',
    reason:
      'Roles of its own: a reviewer `like: member`, a contractor confined to the domain’s API (`confinedTo`, `unitGrantsAs: null`), and a member narrowed with `withCells`.',
    source: 'F89, F91, F96, F97, N5, P4',
    needs: ['own-domain'],
    // docs/roles-table.md, the review aid, left as the kit wrote it: an opinion, so it warns.
    expect: ['roles-table'],
    apply: (_root, ctx) => {
      ctx.edit('packages/shared/src/units.ts', [
        'export const APP_ROLES = defineRoles({})',
        [
          'export const APP_ROLES = defineRoles({',
          "  reviewer: { label: 'Reviewer', rank: 150, like: 'member', tone: 'accent' },",
          '  contractor: {',
          "    label: 'Contractor',",
          '    rank: 110,',
          "    like: 'member',",
          '    unitGrantsAs: null,',
          '    idp: false,',
          "    confinedTo: ['/api/dispatch'],",
          '  },',
          '})',
        ].join('\n'),
      ])
      ctx.slot(
        `apps/web/src/${DOMAIN}/index.ts`,
        'grants',
        "contractor: can => can('read', DISPATCH_SUBJECT),"
      )
      ctx.edit(
        'apps/web/src/kit.ts',
        [
          'const roles = withAppRoles(kitRoles, contracts.roles)',
          "const roles = withCells(withAppRoles(kitRoles, contracts.roles), 'member', { ApiKey: [] })",
        ],
        ['type RoleMatrix, withAppRoles }', 'type RoleMatrix, withAppRoles, withCells }']
      )
    },
  },
  {
    id: 'early-access-cohort',
    reason: 'A role that sees flags ahead of their rollout (`aheadOfRollout`).',
    source: 'F51, U3',
    needs: ['own-roles'],
    apply: (_root, ctx) => {
      ctx.edit('packages/shared/src/units.ts', [
        'buildKitContracts(CONTRACT_UNITS, APP_ROLES)',
        "buildKitContracts(CONTRACT_UNITS, APP_ROLES, { aheadOfRollout: ['reviewer'] })",
      ])
    },
  },
  {
    id: 'cohort-holds-owners',
    reason:
      'Its owners in the early-access cohort: a flag the organisation has not overridden is on for them, so a route check that asks for one off as an owner must ask the cohort first. The copy removes knowledge, whose D11 and N1 met it; kit-testkit’s `tests/api/route-conformance-cohort.test.ts` runs them over a cohort holding owners.',
    source: 'R4 (1.6 upgrade rehearsal)',
    needs: ['early-access-cohort'],
    apply: (_root, ctx) => {
      ctx.edit('packages/shared/src/units.ts', [
        "{ aheadOfRollout: ['reviewer'] }",
        "{ aheadOfRollout: ['reviewer', 'owner'] }",
      ])
    },
  },
  {
    id: 'own-themes',
    reason:
      'Its own themes through the themes seam: both renamed, a third (high contrast) added, its own body face and a serif heading.',
    source: 'F5 (theme-names :69, :115), F20, F41, U2',
    apply: (_root, ctx) => {
      const list = ctx.read('apps/web/src/ui/themes.ts')
      const names = [...list.matchAll(/name: '([^']+)'/g)].map(m => m[1])
      if (names.length !== 2) throw new Error(`ui/themes.ts names ${names.length} themes, not 2`)
      const [light, dark] = names
      const rename = rel => {
        let text = ctx.read(rel)
        text = text.replaceAll(light, 'desk-day').replaceAll(dark, 'desk-night')
        ctx.write(rel, text)
      }
      for (const rel of [
        'apps/web/src/ui/themes.ts',
        'apps/web/src/shared/theme-tokens.css',
        'apps/web/src/ui/theme.css',
      ])
        rename(rel)
      ctx.edit('apps/web/src/ui/themes.ts', [
        "{ name: 'desk-night', label: 'dark mode', dark: true },",
        "{ name: 'desk-night', label: 'dark mode', dark: true },\n  { name: 'desk-contrast', label: 'high contrast' },",
      ])
      // The third theme starts as a copy of the day theme's blocks, renamed.
      const tokens = ctx.read('apps/web/src/shared/theme-tokens.css')
      const dayPlugin = /@plugin "daisyui\/theme" \{\n {2}name: "desk-day";[\s\S]*?\n\}\n/.exec(
        tokens
      )?.[0]
      if (!dayPlugin) throw new Error('theme-tokens.css: no desk-day DaisyUI block')
      ctx.write(
        'apps/web/src/shared/theme-tokens.css',
        `${tokens.trimEnd()}\n\n/* High contrast: the day theme, its own name. */\n${dayPlugin
          .replace('"desk-day"', '"desk-contrast"')
          .replace(/\n {2}default: true;/, '')
          .replace(/--color-base-content: [^;]+;/, '--color-base-content: oklch(0.1 0 0);')}`
      )
      const theme = ctx.read('apps/web/src/ui/theme.css')
      const dayBlock = /\[data-theme="desk-day"\] \{[\s\S]*?\n\}\n/.exec(theme)?.[0]
      if (!dayBlock) throw new Error('theme.css: no desk-day block')
      ctx.write(
        'apps/web/src/ui/theme.css',
        `${theme.trimEnd()}\n\n${dayBlock.replace('"desk-day"', '"desk-contrast"')}`
      )
      ctx.edit(
        'apps/web/src/shared/theme-tokens.css',
        [
          /--font-sans: [^;]+;/,
          '--font-sans: "Atkinson Hyperlegible", ui-sans-serif, system-ui, sans-serif;',
        ],
        ['--font-heading: var(--font-sans);', '--font-heading: Georgia, "Times New Roman", serif;']
      )
    },
  },
  {
    id: 'own-nav-home',
    reason: 'Its own nav (Home relabelled, no search or activity) and its own Home page.',
    source: 'F38, F53, F5 (SideNav pins)',
    apply: (_root, ctx) => {
      ctx.write('apps/web/src/ui/nav.ts', OWN_NAV)
      ctx.write('apps/web/src/ui/pages/Home.tsx', OWN_HOME)
    },
  },
  {
    id: 'no-side-nav',
    reason:
      'No side nav (`createKitUi({ shell: { sideNav: false } })`): its own top nav in the header, the tenant footer beside it.',
    source: 'F38, F53',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      ctx.edit('apps/web/src/ui/kit.ts', [
        '  themes,\n})',
        '  themes,\n  shell: { sideNav: false },\n})',
      ])
      ctx.write('apps/web/src/ui/TopNav.tsx', TOP_NAV)
      ctx.edit(
        'apps/web/src/ui/App.tsx',
        [
          'headerCenter={<PluginHeaderSlot plugins={kitUi.units} placement="center" />}',
          [
            'headerCenter={',
            '        <>',
            '          <TopNav />',
            '          <PluginHeaderSlot plugins={kitUi.units} placement="center" />',
            '        </>',
            '      }',
          ].join('\n'),
        ],
        [
          "import { kitUi } from '@/ui/kit'",
          "import { kitUi } from '@/ui/kit'\nimport { TopNav } from '@/ui/TopNav'",
        ]
      )
    },
  },
  {
    id: 'own-seed',
    reason: 'Its own seed entry: its own name and no example agents; the domain seeds its own row.',
    source: 'app',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      ctx.write(
        'apps/web/scripts/seed.ts',
        [
          '/** The desk’s seed: the kit’s seed library over this app’s units; the dispatch domain adds its ticket. */',
          '',
          "import { getScriptDatabase } from '@rocketflare/kit-core/db/client'",
          "import { runSeed } from '@rocketflare/kit-tools/seed/seed'",
          "import { devAccounts } from '@rocketflare/kit-ui/components/identity/dev-accounts'",
          "import { BRAND } from '../src/brand'",
          "import { registeredSchema } from '../src/db/registered-schema'",
          "import { kit } from '../src/kit'",
          "import { serverUnits } from '../src/units/server'",
          '',
          'void runSeed({',
          '  openDatabase: url => getScriptDatabase(url, process.env, registeredSchema),',
          '  units: serverUnits,',
          '  composedUnits: kit.units,',
          '  contracts: kit.contracts,',
          "  appName: 'Field Desk (local)',",
          '  appSlug: BRAND.slug,',
          '  devAccounts: devAccounts(BRAND.devAccountDomain),',
          '})',
          '',
        ].join('\n')
      )
    },
  },
  {
    id: 'provisioned-bindings',
    reason:
      'Provisioned as a real app is: Hyperdrive (`DATABASE_DRIVER = "postgres"`) and Cloudflare Email Sending (`[[send_email]] EMAIL`) in both tomls, the binding types regenerated.',
    source: 'F23, F30',
    expect: ['driver-seam'],
    apply: (_root, ctx) => {
      TOMLS.forEach((toml, i) => {
        ctx.edit(
          toml,
          [
            /^# {3}\[\[hyperdrive\]\]\n# {3}binding = "HYPERDRIVE"\n# {3}id = "<id>"\n# {3}localConnectionString = "[^"]*"\n/m,
            `[[hyperdrive]]\nbinding = "HYPERDRIVE"\nid = "${String(i + 1).repeat(32)}"\nlocalConnectionString = "postgresql://dev:dev@localhost:5432/${SNAKE}"\n`,
          ],
          [/^# {3}\[\[send_email\]\]\n# {3}name = "EMAIL"\n/m, '[[send_email]]\nname = "EMAIL"\n']
        )
      })
      setVar(ctx, 'DATABASE_DRIVER', 'postgres')
      setVar(ctx, 'EMAIL_SENDER', 'cloudflare')
      ctx.state.typesNeeded = true
    },
  },
  {
    id: 'staging-names',
    reason:
      'A staging Worker named off the kit’s `-staging` convention: a naming opinion, so it warns.',
    source: 'F5 (wrangler-parity :285, :296)',
    expect: ['wrangler-parity'],
    apply: (_root, ctx) => {
      // The Worker's name and its relay's SELF binding to itself, together (the binding is harm).
      const rel = 'apps/web/wrangler.staging.toml'
      const text = ctx.read(rel)
      if (!text.includes(`name = "${SLUG}-staging"`)) throw new Error(`${rel}: no ${SLUG}-staging`)
      ctx.write(rel, text.replaceAll(`"${SLUG}-staging"`, `"${SLUG}-stage"`))
    },
  },
  {
    id: 'no-staging',
    reason:
      'Deploys production alone: no staging is ever provisioned, so `wrangler.staging.toml` keeps its `<PLACEHOLDER>` ids, named under `unprovisionedEnvironments` in `apps/web/src/kit-checks.ts` with the reason. Production is provisioned (its ids written). Under `REQUIRE_PROVISIONED=1` the wrangler-parity check must pass (the `require-provisioned` check below): only staging’s placeholders are excused.',
    source: 'replant 1.6.1 (wrangler-parity under REQUIRE_PROVISIONED=1)',
    apply: (_root, ctx) => {
      ctx.edit('apps/web/wrangler.toml', [/id = "<KV_RATE_LIMIT_ID>"/, `id = "${'a'.repeat(32)}"`])
      if (!/"<[A-Z0-9_]+>"/.test(ctx.read('apps/web/wrangler.staging.toml'))) {
        throw new Error('apps/web/wrangler.staging.toml holds no <PLACEHOLDER> id')
      }
      ctx.edit('apps/web/src/kit-checks.ts', [
        'export default defineKitChecks({',
        [
          'export default defineKitChecks({',
          '  unprovisionedEnvironments: {',
          "    staging: 'the desk deploys production alone: no staging environment is provisioned',",
          '  },',
        ].join('\n'),
      ])
    },
  },
  {
    id: 'own-vite-config',
    reason:
      'Its own `vite.config.ts` in the 1.5 shape, kept by the upgrader as the app edited it: a plugin of its own on `index.html` and no line of theme wiring. The theme list must still reach the built page (`uiBuildReport` writes it), so no theme-list warning may print.',
    source: 'R3 (1.6 upgrade rehearsal)',
    needs: ['own-themes'],
    absent: ['theme-list'],
    apply: (_root, ctx) => {
      const rel = 'apps/web/vite.config.ts'
      if (/applyThemeList|themeListPlugin|from '\.\/src\/ui\/themes'/.test(ctx.read(rel))) {
        throw new Error(`${rel} names the theme list: the 1.5 shape the field kept does not`)
      }
      ctx.edit(rel, [
        '    pageIdentityPlugin(),\n',
        [
          '    pageIdentityPlugin(),',
          "    // The desk's own: which build served the page.",
          '    {',
          "      name: 'desk-build-stamp',",
          '      transformIndexHtml: (html: string) =>',
          '        html.replace(\'</head>\', \'  <meta name="desk-build" content="1" />\\n  </head>\'),',
          '    },',
          '',
        ].join('\n'),
      ])
    },
  },
  {
    id: 'driver-pin',
    reason:
      'Pins `postgres` 3.4.x (Hyperdrive) as documented: a pnpm override in `pnpm-workspace.yaml` and the same version in `apps/web/package.json`, with its own `vite.config.ts` naming no driver in `resolve.dedupe`. The Worker must bundle the pin (`uiBuildReport` dedupes the drivers, and the build fails on another copy), and kit-core’s code must typecheck and test on it. A pin in `apps/web/package.json` alone gives `drizzle-orm` two copies, one per driver version, and fails the typecheck: the reason the pin is an override.',
    source: 'F30 (driver pins)',
    needs: ['own-vite-config'],
    apply: (_root, ctx) => {
      const vite = ctx.read('apps/web/vite.config.ts')
      if (/dedupe:[^\]]*(postgres|neondatabase)/.test(vite)) {
        throw new Error('apps/web/vite.config.ts dedupes a driver: the app’s own config does not')
      }
      ctx.edit('apps/web/package.json', [/"postgres": "[^"]+"/, '"postgres": "3.4.7"'])
      ctx.edit('pnpm-workspace.yaml', [/^overrides:\n/m, 'overrides:\n  postgres: 3.4.7\n'])
      ctx.state.installNeeded = true
    },
  },
  {
    id: 'own-vitest-config',
    reason:
      'Its own `vitest.config.ts` from before 1.6, kept by the upgrader: the `driver` project names only `tests/driver/**`. The kit’s driver checks must run all the same (the test kit’s config adds them, saying so).',
    source: 'R5 (1.6 upgrade rehearsal)',
    expect: ['always-tier'],
    apply: (_root, ctx) => {
      // The kit's three-line include, from testDirs, back to the 1.5 literal.
      ctx.edit('apps/web/vitest.config.ts', [
        / {10}include: testDirs\(import\.meta\.dirname, 'driver'\)[^\n]*\n[^\n]*\n {10}\),/,
        "          include: ['tests/driver/**/*.{test,spec}.ts'],",
      ])
    },
  },
  {
    id: 'moved-test-ports',
    reason:
      'The test database moved off :5433 (another project holds it): the copy runs its own test servers.',
    source: 'F52, F60',
    apply: (_root, ctx) => {
      ctx.edit(
        'apps/web/docker-compose.test.yml',
        ['"5433:5432"', '"5743:5432"'],
        ['"4433:4444"', '"4743:4444"']
      )
      const env = ctx.read('apps/web/.env.test')
      if (!env.includes('localhost:5433')) throw new Error('.env.test: no localhost:5433')
      ctx.write('apps/web/.env.test', env.replaceAll('localhost:5433', 'localhost:5743'))
    },
  },
  {
    id: 'own-guidance',
    reason: 'Its own root CLAUDE.md, with no `@KIT.md` on line 1.',
    source: 'F5 (guidance-split :29)',
    apply: (_root, ctx) => {
      ctx.write(
        'CLAUDE.md',
        '# Field Desk\n\nDispatch for field crews. The kit’s guidance is in `KIT.md`: read it first.\n\n@KIT.md\n'
      )
    },
  },
  {
    id: 'own-design',
    reason:
      'A design of its own (`/rf-design`) in docs/design/, with a stage `pnpm map` can start.',
    source: 'app',
    apply: (_root, ctx) => {
      ctx.write(
        'docs/design/04-stages.md',
        '# Stages\n\n## Stage 1: Dispatch\n\n**Goal**: a crew gets its jobs.\n\n**Done when**:\n- A dispatcher assigns a ticket to a crew\n'
      )
    },
  },
  {
    id: 'replanted-own-folder',
    reason: 'A replant record in .rocketflare.json and the app’s own code in a folder of its own.',
    source: 'exit job',
    apply: (_root, ctx) => {
      ctx.write(
        `apps/web/src/${SLUG}/lib/own.ts`,
        'export const own = (n: number): number => n + 1\n'
      )
      const m = JSON.parse(ctx.read('.rocketflare.json'))
      m.replanted = { from: '0.51.4', at: '2026-12-04', legacyRole: `${SNAKE}_app_legacy` }
      ctx.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
    },
  },
  {
    id: 'larger-tree',
    reason: `A larger tree (${EXTRA_FILES} more source files): whole-tree scans take a budget that grows with it.`,
    source: 'F43, F50, F94',
    needs: ['own-domain'],
    apply: (_root, ctx) => {
      for (let i = 1; i <= EXTRA_FILES; i++) {
        const n = String(i).padStart(4, '0')
        ctx.write(
          `apps/web/src/${DOMAIN}/catalog/part-${n}.ts`,
          `/** Catalogue part ${n}. */\nexport const part${n} = { id: ${i}, label: 'Part ${n}' } as const\n`
        )
      }
    },
  },
  {
    id: 'edited-kit-core',
    reason: 'A kit-core file edited in place (no seam carried the change).',
    source: 'F2, F41, F45',
    apply: (_root, ctx) => {
      const rel = 'packages/kit-core/src/config.ts'
      ctx.write(
        rel,
        `${ctx.read(rel).trimEnd()}\n\n/** The desk's own addition. */\nexport const deskConfigMarker = 1\n`
      )
    },
  },
  {
    id: 'edited-kit-ui',
    reason: 'A kit-ui file edited in place (no seam carried the change).',
    source: 'F41, F45',
    apply: (_root, ctx) => {
      const rel = 'packages/kit-ui/src/kit-ui.tsx'
      ctx.write(
        rel,
        `${ctx.read(rel).trimEnd()}\n\n/** The desk's own addition. */\nexport const deskUiMarker = 1\n`
      )
    },
  },
]

// ---------------------------------------------------------------------------------------------
// Checks over the finished copy, before its gate

/**
 * What the copy's tree must hold beyond its gate, each `{ id, reason, run(copyRoot, { workDir }) }`
 * returning `{ problems, lines }` (no problem is a pass). Run after the recipe and its finishing
 * pass, before the gate, whatever `--only` selected.
 *
 * `kit:divergent` cannot express an upgrade (the copy is this tree, not an older release's), so a
 * scaffold the upgrade merges or leaves as a suggestion is proven by the rehearsal runner's fixture
 * apps (`scripts/rehearse-upgrade.mjs`, `apps/web/tests/kit-only/rehearse-upgrade.test.ts`).
 */
export const CHECKS = [
  {
    id: 'require-provisioned',
    reason:
      'The deploy-time wrangler-parity run (`REQUIRE_PROVISIONED=1`, as CI runs it before a deploy) passes on the copy that never provisions staging (`no-staging`): staging’s placeholders excused, production’s none.',
    run: copyRoot => {
      const checks = readFileSync(path.join(copyRoot, 'apps/web/src/kit-checks.ts'), 'utf8')
      if (!checks.includes('unprovisionedEnvironments')) {
        return { problems: [], lines: ['skipped: no-staging was not applied'] }
      }
      const r = spawnSync('pnpm', ['test', 'config', 'wrangler-parity'], {
        cwd: copyRoot,
        env: { ...process.env, REQUIRE_PROVISIONED: '1' },
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
      const tests = out.match(/Tests +[^\n]+/)?.[0] ?? 'no test count'
      return r.status === 0
        ? { problems: [], lines: [`wrangler-parity under REQUIRE_PROVISIONED=1: ${tests}`] }
        : {
            problems: [
              `wrangler-parity under REQUIRE_PROVISIONED=1 failed:\n${out.trim().split('\n').slice(-25).join('\n')}`,
            ],
            lines: [],
          }
    },
  },
  {
    id: 'gated-steps',
    reason:
      'The copy’s upgrade plan from the release it is on to the next, over the pending fragments: every step condition reads, and a step whose condition the copy does not meet (or an `info` one) is no item, while each step left to do is one.',
    run: (copyRoot, { workDir }) => {
      const from = JSON.parse(readFileSync(path.join(copyRoot, '.rocketflare.json'), 'utf8')).kit
        ?.version
      if (!from) return { problems: ['.rocketflare.json names no kit.version'], lines: [] }
      const version = gates.nextVersion(from)
      const base = gates.releaseAt(from, path.join(workDir, 'base'))
      const target = gates.targetTree(path.join(workDir, 'target'), version, from)
      const plan = gates.planOver({ root: copyRoot, base, target, work: path.join(workDir, 'w') })
      const summary = gates.noteSummary(plan, version)
      const problems = gates.gatedStepProblems(plan, version)
      // The copy is this tree under the last release's version, so a file changed since reads as the app's
      // edit and `edited <that file>` is true: `info` is as good a proof that conditions are read.
      const gated = (summary.byState['not-applicable'] ?? 0) + (summary.byState.info ?? 0)
      if (gated === 0) {
        problems.push('no step was gated out on the copy: the conditions were not evaluated')
      }
      const states = Object.entries(summary.byState)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ')
      return {
        problems,
        lines: [
          `${from} → ${version}: ${summary.steps} steps (${states}), ${summary.items} item(s)`,
        ],
      }
    },
  },
]

// ---------------------------------------------------------------------------------------------

/**
 * The divergences a run applies: every one (none blocked) with no `only`; else the required ones,
 * the named ones and, transitively, what they need. Unknown or blocked ids are an error.
 * @param {string[]} only
 * @returns {{ ids: string[] } | { error: string }}
 */
export function selectDivergences(only = [], recipe = DIVERGENCES) {
  const byId = new Map(recipe.map(d => [d.id, d]))
  const unknown = only.filter(id => !byId.has(id))
  if (unknown.length) return { error: `unknown divergence(s): ${unknown.join(', ')}` }
  const blocked = only.filter(id => byId.get(id).blocked)
  if (blocked.length) return { error: `blocked divergence(s): ${blocked.join(', ')}` }
  if (only.length === 0) return { ids: recipe.filter(d => !d.blocked).map(d => d.id) }
  const want = new Set(recipe.filter(d => d.required).map(d => d.id))
  const add = id => {
    if (want.has(id)) return
    want.add(id)
    for (const need of byId.get(id).needs ?? []) add(need)
  }
  for (const id of only) add(id)
  for (const id of [...want]) for (const need of byId.get(id).needs ?? []) add(need)
  return { ids: recipe.filter(d => want.has(d.id)).map(d => d.id) }
}

/** Every `⚠ [kit-check] <id>` the gate's output printed. */
export function expectedWarnings(output) {
  return new Set([...String(output).matchAll(/⚠ \[kit-check\] ([a-z0-9-]+)/g)].map(m => m[1]))
}

/** The expected ids the output did not print. */
export function missingWarnings(expected = [], seen = new Set()) {
  return expected.filter(id => !seen.has(id))
}

/** The ids that must not print (`absent`) and did. */
export function unexpectedWarnings(absent = [], seen = new Set()) {
  return absent.filter(id => seen.has(id))
}
