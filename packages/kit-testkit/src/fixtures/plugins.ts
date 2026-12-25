/**
 * The pure rules a well-formed plugin obeys, factored out of `packages/kit-testkit/checks/config/plugins.test.ts`
 * so the suite can both exercise them with fixtures and run them over whatever is installed.
 *
 * They are string functions on purpose: the checks that matter here are structural (what a file
 * imports, how deep a specifier reaches), and a structural rule that cannot be unit-tested with a
 * fixture is one that quietly stops meaning anything the moment no plugin is installed — which is
 * the default state.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { eventNameProblem } from '@rocketflare/kit-contracts/plugins/types'
import { KIT_EVENTS } from '@rocketflare/kit-contracts/registry/agents'
import { unitEntityProblem } from '@rocketflare/kit-contracts/registry/realtime'
import { UPLOAD_TARGET_PATTERN } from '@rocketflare/kit-contracts/uploads'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import { MAX_PUBLIC_MOUNT_BODY_BYTES } from '@rocketflare/kit-core/http/middleware/body-limit'
import { SITE_AUTH_PREFIX } from '@rocketflare/kit-core/http/middleware/internal/public-site-paths'
import { PUBLIC_SITE_HOST } from '@rocketflare/kit-core/http/middleware/public-sites'
import {
  isForbiddenCspSource,
  reachesAdminBundle,
  SITE_ASSETS_PATH,
} from '@rocketflare/kit-core/http/middleware/security-headers'
import type {
  AnyServerPlugin,
  PluginPublicMountOptions,
  PublicSiteCsp,
  PublicSiteFormPath,
} from '@rocketflare/kit-sdk/plugin-types'
import {
  DECLARED_ENTRIES,
  normaliseModulePath,
  PLUGIN_ROOTS,
  pluginAppFolder,
  pluginEntriesUnder,
  pluginIdOfPath,
  RESERVED_PLUGIN_IDS,
  resolveSpecifier,
  staticImports,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import {
  domainSiteResources,
  type EnvName,
  type PluginResources,
  pluginParityIssues,
  readPluginResources,
} from '@rocketflare/kit-tools/provision/internal/plugin-resources'
import { pluginSurfaces, readManifest } from '@rocketflare/kit-tools/repository/internal/manifest'
import { parseToml } from '@rocketflare/kit-tools/repository/internal/toml-lite'

export type { StaticImport } from '@rocketflare/kit-tools/plugins/internal/surface'
/**
 * The import walk and the entry vocabulary live in `packages/kit-tools/src/plugins/internal/surface.mjs` and are re-exported
 * here unchanged.
 *
 * They were defined in this file, and the same logic was then written a second time in
 * `packages/kit-tools/bin/plugin-api-doc.mjs` — so the suite and the tooling could disagree about what a plugin
 * imports, which is precisely the duplication-drift the observed-compatibility work exists to
 * remove. One definition, two readers. Everything below is the RULE (what is allowed), which is
 * this file's own business.
 */
export {
  DECLARED_ENTRIES,
  normaliseModulePath,
  pluginIdOfPath,
  RESERVED_PLUGIN_IDS,
  resolveSpecifier,
  staticImports,
}

/**
 * The barrels: the ONE place a plugin's inner files may be named from outside, because writing
 * those lines is precisely what installing a plugin is.
 */
export const BARRELS = [
  'apps/web/src/plugins/server.ts',
  'apps/web/src/plugins/ui.ts',
  'apps/web/src/plugins/schema.ts',
  'apps/web/src/plugins/worker-exports.ts',
  'packages/shared/src/plugins/index.ts',
  'apps/cli/src/plugins/index.ts',
]

/**
 * What a plugin's `ui.ts` may import AT RUNTIME. Type-only imports are unrestricted — they are
 * erased, so they cannot weigh anything — and everything else must be on this list, which is the
 * eager shell plus the lazy loader itself. A page is never on it.
 */
/**
 * A plugin package's contracts and the engine's UI half, by package name: what a UI assembly
 * (`scaffold.assembly.ui`) imports from its own engine. Both ship in the main bundle, so the
 * engine's `src/ui/index.ts` is held to this same rule as a UI entry of its own.
 */
const UI_ENTRY_PACKAGE_ALLOWED = /^@[a-z0-9-]+\/plugin-[a-z0-9]+(?:-[a-z0-9]+)*\/(?:ui|contracts)$/

const UI_ENTRY_ALLOWED = [
  'react',
  '@heroicons/react/24/outline',
  '@rocketflare/shared/',
  '@rocketflare/kit-sdk/plugin-types',
  // The WIRING half of the UI kit: the nav/route/guard vocabulary, `withPages`, and nothing that
  // renders. Its components half (`@rocketflare/kit-sdk/ui-kit`) is deliberately absent — that is
  // for a lazy PAGE.
  '@rocketflare/kit-sdk/ui-wiring',
]

// ---- pure helpers ------------------------------------------------------------------------------

/**
 * The published entries of a plugin: its server API, its UI, its shared contracts and its CLI
 * commands. Everything else in a plugin is private, which is what lets its semver cover a
 * knowable surface.
 */
export function isPluginEntry(repoPath: string): boolean {
  const p = normaliseModulePath(repoPath)
  const id = pluginIdOfPath(repoPath)
  if (!id) return false
  for (const root of PLUGIN_ROOTS) {
    if (pluginEntriesUnder(root, id).includes(p)) return true
  }
  return false
}

/**
 * One message when `importer` reaches past a plugin's published entry, else null. Importing from
 * INSIDE the same plugin is always fine, the app of its own it brought (`apps/<id>/`) included, and
 * so is a barrel line.
 */
export function deepImportIssue(importer: string, specifier: string): string | null {
  const target = resolveSpecifier(importer, specifier)
  if (!target) return null
  const targetPlugin = pluginIdOfPath(target)
  if (!targetPlugin) return null
  if (pluginIdOfPath(importer) === targetPlugin) return null
  if (importer.startsWith(pluginAppFolder(targetPlugin))) return null
  if (BARRELS.includes(importer)) return null
  if (isPluginEntry(target)) return null
  return `${importer} imports ${specifier} — reach a plugin only through its entry (${targetPlugin}, ${targetPlugin}/ui)`
}

/**
 * Dynamic `import(...)` specifiers, and how many of them load on demand: wrapped in
 * `lazy(() => …)`, or a loader, `load: () => import(…)` (`SlotLoader`: a route's, a Home card's or
 * a header item's), which the host calls only to render or preload the entry.
 */
export function dynamicImportShape(source: string): { total: number; lazy: number } {
  return {
    total: [...source.matchAll(/\bimport\s*\(/g)].length,
    lazy:
      [...source.matchAll(/\blazy\s*\(\s*\(\)\s*=>\s*import\s*\(/g)].length +
      [...source.matchAll(/\bload\s*:\s*\(\)\s*=>\s*import\s*\(/g)].length,
  }
}

/**
 * Everything wrong with a plugin's UI entry. Two rules, one reason: this file is imported by the
 * eager shell (`App.tsx`, `SideNav`), so anything it pulls in at runtime is in the main bundle for
 * every reader, including the ones who never open the plugin.
 */
export function uiEntryIssues(file: string, source: string): string[] {
  const issues: string[] = []
  for (const { specifier, typeOnly } of staticImports(source)) {
    if (typeOnly) continue
    if (specifier.startsWith('.') && !specifier.includes('/pages/')) continue
    if (UI_ENTRY_ALLOWED.some(a => (a.endsWith('/') ? specifier.startsWith(a) : specifier === a)))
      continue
    if (UI_ENTRY_PACKAGE_ALLOWED.test(specifier)) continue
    issues.push(`${file} imports ${specifier} at runtime — the UI entry ships in the main bundle`)
  }
  const { total, lazy } = dynamicImportShape(source)
  if (total !== lazy) {
    issues.push(
      `${file}: every page or slot's code must be reached as load: () => import(...) or lazy(() => import(...)) (${lazy}/${total})`
    )
  }
  return issues
}

/** Roots a plugin declares that do not carry its namespace. */
export function queryKeyRootIssues(id: string, roots: readonly string[]): string[] {
  return roots
    .filter(r => unitEntityProblem(id, r) !== null)
    .map(r => `${id}: query-key root '${r}'`)
}

/**
 * A plugin's top-bar items (`UiPlugin.header`): each id a non-empty kebab-case word unique within
 * the plugin (the React key is `<plugin id>:<id>`), a placement the shell renders, a finite order.
 */
export function headerItemIssues(
  id: string,
  items: readonly { id: string; placement?: string; order?: number }[]
): string[] {
  const issues: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!/^[a-z][a-z0-9-]*$/.test(item.id)) issues.push(`${id}: header item id '${item.id}'`)
    if (seen.has(item.id)) issues.push(`${id}: header item '${item.id}' declared twice`)
    seen.add(item.id)
    if (item.placement !== undefined && item.placement !== 'center' && item.placement !== 'end') {
      issues.push(`${id}: header item '${item.id}' placement '${item.placement}'`)
    }
    if (item.order !== undefined && !Number.isFinite(item.order)) {
      issues.push(`${id}: header item '${item.id}' order must be a finite number`)
    }
  }
  return issues
}

/**
 * Where a plugin may mount a route with NO auth. Only `/api/hooks/<its own id>` and beneath,
 * so the unauthenticated surface is one enumerable prefix per plugin; and no AUTHED mount may sit
 * under `/api/hooks` at all, so a reader can trust that everything there is public by design.
 */
export function publicMountIssues(
  id: string,
  publicPrefixes: readonly string[],
  authedPrefixes: readonly string[]
): string[] {
  const root = `/api/hooks/${id}`
  const issues = publicPrefixes
    .filter(p => p !== root && !p.startsWith(`${root}/`))
    .map(p => `${id}: public mount '${p}' is outside ${root}`)
  for (const p of authedPrefixes) {
    if (p === '/api/hooks' || p.startsWith('/api/hooks/')) {
      issues.push(`${id}: authed mount '${p}' is under /api/hooks, which is public by definition`)
    }
  }
  return issues
}

/** The largest single `PUT` R2 (and S3) accepts; a target above it could never be uploaded. */
export const MAX_UPLOAD_TARGET_BYTES = 5 * 1024 ** 3

/**
 * A plugin's `uploadTargets`: each id `<plugin id>.<name>` (so none can claim a core target or
 * another plugin's), each id once, and `maxBytes` a positive integer within a single `PUT`.
 */
export function uploadTargetIssues(
  id: string,
  targets: readonly { id: string; maxBytes: number }[] | undefined
): string[] {
  const issues: string[] = []
  const seen = new Set<string>()
  for (const target of targets ?? []) {
    const [owner, name, ...rest] = target.id.split('.')
    if (owner !== id || !name || rest.length > 0 || !UPLOAD_TARGET_PATTERN.test(target.id)) {
      issues.push(`${id}: upload target '${target.id}' must be '${id}.<name>'`)
    }
    if (seen.has(target.id)) issues.push(`${id}: upload target '${target.id}' is declared twice`)
    seen.add(target.id)
    if (!Number.isInteger(target.maxBytes) || target.maxBytes <= 0) {
      issues.push(`${id}: upload target '${target.id}' maxBytes must be a positive integer`)
    } else if (target.maxBytes > MAX_UPLOAD_TARGET_BYTES) {
      issues.push(
        `${id}: upload target '${target.id}' maxBytes exceeds a single PUT (${MAX_UPLOAD_TARGET_BYTES})`
      )
    }
  }
  return issues
}

/**
 * The guards a public mount may declare (`PluginPublicMount`'s third element). `rateLimit` is
 * `false` or two positive integers — a zero `max` would refuse everything, and a fractional one
 * reads as a limit it does not enforce; `bodyLimitBytes` is a positive integer no larger than
 * `ceiling` — the app's `PUBLIC_BODY_MAX_BYTES` (`loadConfig(env)`), 10 MiB when not handed one
 * (`MAX_PUBLIC_MOUNT_BODY_BYTES`) — so no plugin can make an unauthenticated prefix unbounded.
 */
export function publicMountOptionIssues(
  id: string,
  prefix: string,
  options: PluginPublicMountOptions | undefined,
  ceiling: number = MAX_PUBLIC_MOUNT_BODY_BYTES
): string[] {
  if (options === undefined) return []
  const at = `${id}: public mount '${prefix}'`
  const issues: string[] = []
  const positiveInt = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n > 0
  const { rateLimit, bodyLimitBytes } = options
  if (rateLimit !== undefined && rateLimit !== false) {
    if (!positiveInt(rateLimit.max)) issues.push(`${at}: rateLimit.max must be a positive integer`)
    if (!positiveInt(rateLimit.windowSeconds)) {
      issues.push(`${at}: rateLimit.windowSeconds must be a positive integer`)
    }
  }
  if (bodyLimitBytes !== undefined) {
    if (!positiveInt(bodyLimitBytes)) {
      issues.push(`${at}: bodyLimitBytes must be a positive integer`)
    } else if (bodyLimitBytes > ceiling) {
      issues.push(`${at}: bodyLimitBytes ${bodyLimitBytes} exceeds the ${ceiling}-byte ceiling`)
    }
  }
  return issues
}

/**
 * **One local part, one owner** (the `emailHandlers` slot). The dispatcher takes the first handler
 * whose local part matches, so a second plugin claiming `receipts` — or a second catch-all — is
 * silently dead code; the only place to see it is here. Local parts must also be in the form the
 * dispatcher compares against: lower-case, no `+tag`, no `@domain`.
 */
export function emailHandlerIssues(
  plugins: readonly { id: string; localParts: readonly string[] }[]
): string[] {
  const issues: string[] = []
  const owner = new Map<string, string>()
  for (const { id, localParts } of plugins) {
    for (const local of localParts) {
      if (local !== '*' && (local !== local.toLowerCase() || /[+@\s]/.test(local) || !local)) {
        issues.push(
          `${id}: email local part '${local}' must be lower-case with no '+', '@' or space`
        )
      }
      const prior = owner.get(local)
      if (prior) issues.push(`${id}: email local part '${local}' is already handled by ${prior}`)
      else owner.set(local, id)
    }
  }
  return issues
}

/** Everything the event rule reads, gathered from the barrels so the rule stays pure. */
export interface EventDeclarations {
  /** Each plugin's declared names (`SharedPlugin.events` keys). */
  declared: readonly { id: string; events: readonly string[] }[]
  /** Each subscription: `owner` is the id of the unit that declares the handler. */
  handlers: readonly { owner: string; event: string; name: string }[]
  /**
   * Each agent's `triggers` and `bindable` entries; `unitOnly` when the agent is
   * `meta.startedBy: 'unit'`.
   */
  agentEvents: readonly {
    agentKey: string
    event: string
    kind: 'trigger' | 'bindable'
    unitOnly?: boolean
  }[]
}

const HANDLER_NAME_RE = /^[a-z][a-z0-9-]*$/

/**
 * **Declared, namespaced, once; subscribed only to what is declared**. A name outside its
 * plugin's `<id>.` or inside `kit.` is refused, and so is one two plugins declare — the host keeps
 * the first, so the second plugin's emits would validate against the other's schema. A handler, a
 * trigger or a binding naming an event nobody declares never fires: that is the "undeclared" case,
 * and it is only visible here. Handler names are part of each delivery's id, so they are unique
 * per owner and well formed. The kit's own events (`KIT_EVENTS`) are declared too: a unit
 * subscribes to them, never declares one. An agent only its unit starts (`startedBy: 'unit'`)
 * declares no binding: a binding lets a subject's stored choice (a form block's) start it, which
 * `startBoundAgent` refuses anyway — so the declaration is a mistake, said here. A trigger is the
 * unit's own start and stays allowed.
 */
export function eventDeclarationIssues(d: EventDeclarations): string[] {
  const issues: string[] = []
  const owner = new Map<string, string>(Object.keys(KIT_EVENTS).map(name => [name, 'the kit']))
  for (const { id, events } of d.declared) {
    for (const name of events) {
      const problem = eventNameProblem(id, name)
      if (problem) issues.push(`${id}: event ${problem}`)
      const prior = owner.get(name)
      if (prior) issues.push(`${id}: event '${name}' is already declared by ${prior}`)
      else owner.set(name, id)
    }
  }
  const seen = new Set<string>()
  for (const h of d.handlers) {
    if (!owner.has(h.event)) {
      issues.push(`${h.owner}: handler '${h.name}' subscribes to undeclared event '${h.event}'`)
    }
    if (!HANDLER_NAME_RE.test(h.name)) {
      issues.push(`${h.owner}: handler name '${h.name}' must match ${HANDLER_NAME_RE.source}`)
    }
    const key = `${h.owner}:${h.name}`
    if (seen.has(key)) issues.push(`${h.owner}: handler name '${h.name}' is used twice`)
    seen.add(key)
  }
  for (const a of d.agentEvents) {
    if (!owner.has(a.event)) {
      issues.push(`agent ${a.agentKey}: ${a.kind} names undeclared event '${a.event}'`)
    }
    if (a.kind === 'bindable' && a.unitOnly) {
      issues.push(
        `agent ${a.agentKey}: bindable on '${a.event}', but startedBy: 'unit' — a binding lets a form's stored choice start it; drop one`
      )
    }
  }
  return issues
}

/** One plugin's `publicSites`, evaluated against a config so the rule below stays pure. */
export interface PublicSiteClaim {
  id: string
  /** `null` is the dormant answer: a config problem, not a malformed declaration. */
  hosts: readonly string[] | null
  forms?: readonly PublicSiteFormPath[]
  /** What `csp(host, config, '/')` returned, for each claimed host. */
  csp?: readonly PublicSiteCsp[]
}

/** The claims of every plugin and domain that declares `publicSites`. */
export function publicSiteClaims(
  plugins: readonly AnyServerPlugin[],
  config: AppConfig
): PublicSiteClaim[] {
  return plugins.flatMap(plugin => {
    const site = plugin.publicSites
    if (!site) return []
    const hosts = site.hosts(config)
    const { csp } = site
    return [
      {
        id: plugin.shared.id,
        hosts,
        forms: site.forms,
        csp: csp ? (hosts ?? []).map(host => csp(host, config, '/')) : [],
      },
    ]
  })
}

/**
 * What a plugin's public hosts must obey. A host is lowercase DNS with no port, claimed by one
 * plugin only and never the app's own. A form path is exact and absolute, outside the kit's own
 * `/__auth/`, with the same guards as
 * a public mount (under `ceiling`, the app's `PUBLIC_BODY_MAX_BYTES`). A CSP source may not reopen
 * what the public policy closes (`isForbiddenCspSource`).
 */
export function publicSiteIssues(
  claims: readonly PublicSiteClaim[],
  appHost?: string,
  ceiling: number = MAX_PUBLIC_MOUNT_BODY_BYTES
): string[] {
  const issues: string[] = []
  const owner = new Map<string, string>()
  for (const { id, hosts, forms, csp } of claims) {
    for (const host of hosts ?? []) {
      if (!PUBLIC_SITE_HOST.test(host)) {
        issues.push(`${id}: public site host '${host}' must be lowercase with no scheme or port`)
      }
      if (host === appHost) issues.push(`${id}: public site host '${host}' is the app's own host`)
      const prior = owner.get(host)
      if (prior) issues.push(`${id}: public site host '${host}' is already claimed by ${prior}`)
      else owner.set(host, id)
    }
    for (const form of forms ?? []) {
      if (!/^\/(?!\/)[^?#*:\s]*$/.test(form.path)) {
        issues.push(`${id}: public site form path '${form.path}' must be an exact absolute path`)
      }
      if (form.path.startsWith(SITE_AUTH_PREFIX)) {
        issues.push(
          `${id}: public site form path '${form.path}' is under ${SITE_AUTH_PREFIX}, the kit's own`
        )
      }
      issues.push(
        ...publicMountOptionIssues(
          id,
          form.path,
          { rateLimit: form.rateLimit, bodyLimitBytes: form.bodyLimitBytes },
          ceiling
        )
      )
    }
    for (const [index, declared] of (csp ?? []).entries()) {
      const host = hosts?.[index]
      for (const source of declared.scriptSrc ?? []) {
        if (host && !isForbiddenCspSource(source) && reachesAdminBundle(source, host)) {
          issues.push(
            `${id}: public site csp scriptSrc source '${source}' reaches ${host}/assets/, the admin bundle; site scripts load from ${SITE_ASSETS_PATH}`
          )
        }
      }
      for (const [directive, sources] of Object.entries(declared)) {
        for (const source of (sources ?? []) as readonly string[]) {
          if (isForbiddenCspSource(source)) {
            issues.push(`${id}: public site csp ${directive} source '${source}' is forbidden`)
          }
        }
      }
    }
  }
  return issues
}

// ---- the plugin import rule --------------------------------------------------------------------

/**
 * **A plugin imports only from declared entries, and receives everything else as injected context.**
 *
 * That sentence is the whole rule, and it is why there is no per-symbol allow-list here and no
 * exceptions list. The measurement this came from found 128 distinct (module, symbol) pairs across
 * 55 core modules, and the answer to that is not a longer table — a table of 128 exceptions is the
 * sprawl written down rather than fixed. Nearly every one of those symbols already took an
 * execution context as its first argument, so nearly every one became a method on a context
 * (kit-sdk).
 *
 * `deepImportIssue` above guards core→plugin and plugin→plugin. This guards the third direction —
 * **plugin→core** — which is the one that actually breaks: it is what makes a plugin's semver
 * meaningless, because the plugin is pinned to core internals nobody promised to keep.
 */

/**
 * The rule itself lives in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, so `pnpm plugin check` and this suite
 * apply ONE definition: the predicate is `isDeclaredForPlugins`, the places a plugin could reach
 * include the app's scripts, and every module specifier counts — a `typeof import('…')` included.
 */
export {
  HOST_FILES_DIR,
  hostDirIdOf,
  isPluginFile,
  PLUGIN_HOST_ROOTS,
  pluginImportCrossing,
  pluginImportFindings,
  pluginImportIssue,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'

/**
 * Whether the rule FAILS the suite or only reports.
 *
 * **Failing, for every plugin — there is no longer a tier to opt into.** It used to key on a
 * plugin declaring `requires.pluginApi`, because the gate's second pass installed the CI plugins
 * at refs that predated the surface and could not retroactively be changed. That tier went with
 * the field: a plugin now declares what it USES, the host emits what it provides, and the two are
 * compared directly — so there is nothing left here a released plugin cannot satisfy by being
 * re-exported.
 *
 * Setting this to `'warn'` turns the whole rule into a report again — one line, and it says
 * exactly what it costs.
 */
export const PLUGIN_IMPORT_ENFORCEMENT: 'warn' | 'fail' = 'fail'

/**
 * Each plugin this checkout has installed (the manifest, with its git-ignored sidecar for a
 * `--local` install) and the platform resources its `plugin.json` declares: bindings, vars, API
 * prefixes, public sites.
 */
export function installedPlugins(repoRoot: string): PluginResources[] {
  return readPluginResources(repoRoot, installedSurfaces(repoRoot))
}

/**
 * Each installed plugin's manifest, by id, as a repo path: the surface's anchor, which is
 * `apps/web/src/plugins/<id>/plugin.json` for a tree plugin and the `plugin.json` at the package's
 * root for a plugin package. Ask here rather than spell either path, so a check holds for both shapes.
 */
export function installedPluginAnchors(repoRoot: string): Map<string, string> {
  return new Map(installedSurfaces(repoRoot).map(s => [s.id, s.anchor]))
}

/** Each installed plugin's release, by id, as the manifest records it (null for a local one). */
export function installedPluginVersions(repoRoot: string): Map<string, string | null> {
  return new Map(installedSurfaces(repoRoot).map(s => [s.id, s.source?.version ?? null]))
}

/**
 * What the gate's plugin rule finds in the app's two tomls for the installed plugins: a binding or
 * var a plugin declares that a toml lacks, account-scoped names that do not differ by environment,
 * and, with `requireProvisioned`, every placeholder still left outside the `unprovisioned`
 * environments. Empty when they agree.
 */
export function installedPluginTomlIssues(
  repoRoot: string,
  options: { requireProvisioned?: boolean; unprovisioned?: readonly EnvName[] } = {}
): string[] {
  const read = (file: string) =>
    parseToml(readFileSync(path.join(repoRoot, 'apps/web', file), 'utf8')) as Record<
      string,
      unknown
    >
  const production = read('wrangler.toml')
  const staging = read('wrangler.staging.toml')
  return pluginParityIssues(
    String(production.name),
    [...installedPlugins(repoRoot), ...domainSiteResources(repoRoot)],
    { production, staging },
    options
  )
}

type InstalledSurface = { id: string; kind: string; anchor: string; source?: { version?: string } }
const installedSurfaces = (repoRoot: string) =>
  pluginSurfaces(readManifest(repoRoot).manifest) as InstalledSurface[]
