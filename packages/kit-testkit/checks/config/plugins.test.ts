/**
 * The "well-formed plugin" suite over what this app has installed: the handful of properties the
 * HOST depends on and which no plugin author can verify for the combination of plugins a particular
 * app has installed — ids are namespaces, query-key roots carry the plugin's id, nothing reaches
 * INTO a plugin except through its published entries, a plugin's UI entry imports nothing heavy,
 * mounts, upload targets, public sites, email local parts and events are its own. The rules, over
 * fixtures, and the closed sets at the type level are kit-only
 * (`apps/web/tests/kit-only/plugin-rules.test.ts`).
 *
 * A kit check (the always tier): harm, it fails in every app; what an app may have decided about a
 * plugin (a page it does not mount) warns there. With no plugins installed it is vacuous. The plugins are read from the units the app composes (`testApp()`), never its barrels.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { type AnyAgentDefinition, createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import { integrationEventName } from '@rocketflare/kit-contracts/integrations'
import { isPluginId, offeredRoleProblem } from '@rocketflare/kit-contracts/plugins/types'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import { outsideMountProblems } from '@rocketflare/kit-core/http/outside-mounts'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { AnyServerPlugin, AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { installedPluginFindings } from '@rocketflare/kit-tools/plugins/internal/installed-rules'
import { routeClaimProblems } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestEnv } from '../../src/fixtures/bindings'
import { composes } from '../../src/fixtures/composition'
import { kitChoice } from '../../src/fixtures/kit-checks'
import {
  deepImportIssue,
  emailHandlerIssues,
  eventDeclarationIssues,
  headerItemIssues,
  installedPluginAnchors,
  isPluginFile,
  MAX_UPLOAD_TARGET_BYTES,
  PLUGIN_IMPORT_ENFORCEMENT,
  pluginIdOfPath,
  pluginImportFindings,
  publicMountIssues,
  publicMountOptionIssues,
  publicSiteClaims,
  publicSiteIssues,
  queryKeyRootIssues,
  RESERVED_PLUGIN_IDS,
  staticImports,
  uiEntryIssues,
  uploadTargetIssues,
} from '../../src/fixtures/plugins'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

// A plugin unit is its server plugin with `id` and `kind` (the app's `pluginUnit`); a UI unit, its
// UI plugin likewise; a domain unit carries the same slots.
type ServerSlots = AnyServerPlugin & { readonly id: string; readonly kind: string }
type UiSlots = AnyUiPlugin & { readonly id: string; readonly kind: string }
let units: readonly CoreUnit[] = []
let uiUnits: readonly UiSlots[] = []
let agentList: readonly AnyAgentDefinition[] = []
let config: (env: object) => AppConfig = () => {
  throw new Error('read before the app loaded')
}
beforeAll(async () => {
  const app = await loadTestApp()
  units = app.kit.units
  uiUnits = (await app.kitUi()).units as unknown as readonly UiSlots[]
  config = env => app.kit.config(env as never)
  const directory = (await composes('kit:agents'))
    ? agentDirectoryOf(app.kit.units)
    : createAgentDirectory({})
  agentList = directory
    .keys()
    .map(key => directory.get(key))
    .filter((a): a is AnyAgentDefinition => a !== undefined)
})
/** The installed server plugins, as units. */
const serverPlugins = (): ServerSlots[] =>
  units.filter(u => u.kind === 'plugin') as unknown as ServerSlots[]
/** The installed UI plugins, as units. */
const uiPlugins = (): UiSlots[] => uiUnits.filter(u => u.kind === 'plugin')
/** Every plugin and domain unit. */
const serverUnits = (): ServerSlots[] =>
  units.filter(u => u.kind !== 'kit') as unknown as ServerSlots[]
/** Every installed agent's definition. */
const agents = (): AnyAgentDefinition[] => [...agentList]

// ---- the same helpers, against what is actually installed ----------------------------------------

const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => /\.tsx?$/.test(f))
  // `git ls-files` reads the INDEX, so a file deleted on disk and not yet staged is still listed.
  // `pnpm plugin remove --apply` deletes three directories and the gate runs BEFORE any `git add`,
  // so without this filter the scan dies with ENOENT on a file the tool correctly removed.
  .filter(f => existsSync(path.join(REPO_ROOT, f)))

describe('installed plugins', () => {
  it('declares header items unique, kebab-case, placed center or end, with a finite order', () => {
    expect(uiPlugins().flatMap(p => headerItemIssues(p.shared.id, p.header ?? []))).toEqual([])
  })

  it('every installed plugin’s policy names one of its own login methods, in development', async () => {
    const dev = config(createTestEnv({ APP_ENV: 'development' }))
    for (const plugin of serverPlugins()) {
      if (!plugin.ssoPolicy) continue
      const declared = new Set((plugin.loginMethods?.(dev) ?? []).map(m => m.id))
      // The reference plugin's probe address; a real plugin's policy answers null for it.
      const answer = await plugin.ssoPolicy({} as never, 'probe@sso-required.example.test', {
        config: dev,
      })
      if (answer) expect(declared, plugin.shared.id).toContain(answer.methodId)
    }
  })
  it('the barrels agree on what is installed', () => {
    // A plugin may ship only a UI half or only a server half, so these are not equal sets — but an
    // id in either barrel must be a legal id, and must appear at most once in each.
    for (const barrel of [serverPlugins(), uiPlugins()]) {
      const ids = barrel.map(p => p.shared.id)
      expect(new Set(ids).size, ids.join(', ')).toBe(ids.length)
      for (const id of ids) {
        expect(isPluginId(id), id).toBe(true)
        expect(RESERVED_PLUGIN_IDS.has(id), `${id} is a barrel filename`).toBe(false)
      }
    }
  })

  it('is whole in this app: wired, installed, with what it requires and tool names of its own', () => {
    const findings = installedPluginFindings(REPO_ROOT)
    const line = (f: (typeof findings)[number]) =>
      `${f.key}: ${f.file} ${f.problem}\n  fix: ${f.fix}`
    for (const f of findings.filter(f => f.severity === 'warn'))
      process.stderr.write(`⚠ [kit-check] plugins: ${line(f)}\n`)
    const fails = findings.filter(f => f.severity === 'fail')
    expect(kitChoice('plugins', fails.filter(f => f.choice).map(line))).toEqual([])
    expect(fails.filter(f => !f.choice).map(line)).toEqual([])
  })

  it('claims only routes of its own, clear of the kit’s and of every other plugin’s', () => {
    // The rule `pnpm plugin check` runs over the source, here over the values the app composes.
    const anchors = installedPluginAnchors(REPO_ROOT)
    const claims = serverPlugins().map(p => {
      const at = { file: anchors.get(p.shared.id) ?? '', line: null }
      return {
        id: p.shared.id,
        apiPrefixes: (p.apiPrefixes ?? []).map(path => ({ path, ...at })),
        mounts: [
          ...(p.mounts ?? []).map(m => ({ key: 'mounts' as const, prefix: m[0], ...at })),
          ...(p.publicMounts ?? []).map(m => ({
            key: 'publicMounts' as const,
            prefix: m[0],
            ...at,
          })),
          ...(p.outsideMounts ?? []).map(m => ({
            key: 'outsideMounts' as const,
            prefix: m.path,
            ...at,
          })),
        ],
      }
    })
    expect(
      routeClaimProblems(claims).map(p => `${p.id}: ${p.file} ${p.problem}\n  fix: ${p.fix}`)
    ).toEqual([])
  })

  it('declares each outside mount with a reason, clear of every other unit', () => {
    // The kit's own routes are checked when the app is built (`createApp`), which every API test
    // does; here, the plugins against one another.
    const units = serverPlugins().map(p => ({ ...p, id: p.shared.id }))
    expect(outsideMountProblems(units, [])).toEqual([])
  })

  it('mounts its public routes only under /api/hooks/<id>', () => {
    const issues = serverPlugins().flatMap(p =>
      publicMountIssues(
        p.shared.id,
        (p.publicMounts ?? []).map(m => m[0]),
        (p.mounts ?? []).map(m => m[0])
      )
    )
    expect(issues).toEqual([])
  })

  it('declares upload targets under its own id, each once, within a single PUT', () => {
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 1024 }])).toEqual([])
    expect(uploadTargetIssues('orders', [{ id: 'avatars', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'billing.receipt', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.a.b', maxBytes: 1 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.Receipt', maxBytes: 1 }])).toHaveLength(1)
    expect(
      uploadTargetIssues('orders', [
        { id: 'orders.receipt', maxBytes: 1 },
        { id: 'orders.receipt', maxBytes: 1 },
      ])
    ).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 0 }])).toHaveLength(1)
    expect(uploadTargetIssues('orders', [{ id: 'orders.receipt', maxBytes: 1.5 }])).toHaveLength(1)
    expect(
      uploadTargetIssues('orders', [
        { id: 'orders.receipt', maxBytes: MAX_UPLOAD_TARGET_BYTES + 1 },
      ])
    ).toHaveLength(1)
    expect(serverPlugins().flatMap(p => uploadTargetIssues(p.shared.id, p.uploadTargets))).toEqual(
      []
    )
  })

  it('declares public-mount guards within the host ceilings (the app’s PUBLIC_BODY_MAX_BYTES)', () => {
    const ceiling = config(createTestEnv()).PUBLIC_BODY_MAX_BYTES
    const issues = serverPlugins().flatMap(p => [
      ...(p.publicMounts ?? []).flatMap(([prefix, , options]) =>
        publicMountOptionIssues(p.shared.id, prefix, options, ceiling)
      ),
      // A public outside mount takes the same guards.
      ...(p.outsideMounts ?? []).flatMap(m =>
        m.access === 'public' ? publicMountOptionIssues(p.shared.id, m.path, m, ceiling) : []
      ),
    ])
    expect(issues).toEqual([])
  })

  it('claims only well-formed public site hosts, forms and CSP sources', () => {
    const cfg = config(createTestEnv())
    expect(
      publicSiteIssues(
        publicSiteClaims(serverUnits() as never, cfg),
        new URL(cfg.APP_URL).hostname,
        cfg.PUBLIC_BODY_MAX_BYTES
      )
    ).toEqual([])
  })

  it('claims each inbound email local part at most once', () => {
    const issues = emailHandlerIssues(
      serverPlugins().map(p => ({
        id: p.shared.id,
        localParts: (p.emailHandlers ?? []).map(h => h.localPart),
      }))
    )
    expect(issues).toEqual([])
    // The rule itself, on a fixture: a kit with no email plugin installed proves nothing above.
    expect(
      emailHandlerIssues([
        { id: 'a', localParts: ['receipts', '*'] },
        { id: 'b', localParts: ['receipts', 'Bills', 'x+y', '*'] },
      ])
    ).toEqual([
      "b: email local part 'receipts' is already handled by a",
      "b: email local part 'Bills' must be lower-case with no '+', '@' or space",
      "b: email local part 'x+y' must be lower-case with no '+', '@' or space",
      "b: email local part '*' is already handled by a",
    ])
  })

  // Over every unit, not only plugins: an agent's trigger may name a domain's event, and a domain
  // handles another unit's events exactly as a plugin does.
  it('declares its events under its own id, once, and subscribes only to declared ones', () => {
    const issues = eventDeclarationIssues({
      // A unit's own events under its id, then each integration's under the integration's id
      // (`<integration id>.<name>`): the names kit-core's event registry holds.
      declared: [
        ...serverUnits().map(u => ({ id: u.id, events: Object.keys(u.shared.events ?? {}) })),
        ...serverUnits().flatMap(u =>
          (u.integrations ?? []).map(i => ({
            id: i.id,
            events: Object.keys(i.events ?? {}).map(name => integrationEventName(i.id, name)),
          }))
        ),
      ],
      handlers: serverUnits().flatMap(u =>
        (u.eventHandlers ?? []).map(h => ({ owner: u.id, event: h.event, name: h.name }))
      ),
      agentEvents: agents().flatMap(a => [
        ...(a.triggers ?? []).map(t => ({
          agentKey: a.meta.key,
          event: t.event,
          kind: 'trigger' as const,
        })),
        ...(a.bindable ?? []).map(b => ({
          agentKey: a.meta.key,
          event: b.event,
          kind: 'bindable' as const,
          unitOnly: a.meta.startedBy === 'unit',
        })),
      ]),
    })
    expect(issues).toEqual([])
  })

  it('lists in plugin.json "events" exactly the events its shared entry declares', () => {
    const anchors = installedPluginAnchors(REPO_ROOT)
    for (const plugin of serverPlugins()) {
      const recorded = anchors.get(plugin.shared.id)
      // A plugin the barrels wire is installed, so its surface names its manifest: tree or package.
      expect(recorded, plugin.shared.id).toBeDefined()
      const anchor = path.join(REPO_ROOT, recorded as string)
      const manifest = JSON.parse(readFileSync(anchor, 'utf8')) as { events?: string[] }
      expect([...(manifest.events ?? [])].sort(), plugin.shared.id).toEqual(
        Object.keys(plugin.shared.events ?? {}).sort()
      )
    }
  })

  it('lists in plugin.json "roles" exactly the roles its shared entry offers, under its id', () => {
    const anchors = installedPluginAnchors(REPO_ROOT)
    for (const { shared } of serverPlugins()) {
      const anchor = path.join(REPO_ROOT, anchors.get(shared.id) as string)
      const manifest = JSON.parse(readFileSync(anchor, 'utf8')) as { roles?: string[] }
      const offered = Object.keys(shared.roles ?? {})
      expect([...(manifest.roles ?? [])].sort(), shared.id).toEqual(offered.sort())
      expect(offered.map(key => offeredRoleProblem(shared.id, key)).filter(Boolean)).toEqual([])
    }
  })

  it('answers personAttributes for roles it offers itself, and no other', () => {
    for (const { shared, personAttributes } of serverUnits()) {
      const offered = Object.keys(shared.roles ?? {})
      const foreign = Object.keys(personAttributes ?? {}).filter(role => !offered.includes(role))
      expect(foreign, shared.id).toEqual([])
    }
  })

  it('namespaces every query-key root it declares', () => {
    const issues = uiPlugins().flatMap(p =>
      queryKeyRootIssues(p.shared.id, Object.keys(p.queryKeys ?? {}))
    )
    expect(issues).toEqual([])
  })

  it('is never reached past its published entry', () => {
    const issues: string[] = []
    for (const file of tracked) {
      const source = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      // Every path to a plugin has `plugin` in it, in the importing file's own path or in the
      // specifier: a file with neither reaches none, and is not parsed.
      if (!file.includes('plugin') && !source.includes('plugin')) continue
      for (const { specifier } of staticImports(source)) {
        const issue = deepImportIssue(file, specifier)
        if (issue) issues.push(issue)
      }
    }
    expect(issues).toEqual([])
  })

  it('keeps the feature resolver off the barrel, which reads plugins before createRouter exists', () => {
    const file = kitFile('kit-core/features/internal/resolve')
    const targets = staticImports(readFileSync(path.join(REPO_ROOT, file), 'utf8')).map(i =>
      importTarget(file, i.specifier)
    )
    expect(targets).not.toContain('apps/web/src/plugins/server.ts')
  })

  it('keeps every UI entry free of pages and heavy dependencies', () => {
    const indexes = tracked.filter(
      f => pluginIdOfPath(f) !== null && /\/(ui\.ts|ui\/index\.ts)$/.test(f)
    )
    // A plugin that sorts its files declares its UI MOUNT (`scaffold.mounts.ui`): the route table
    // its entry imports statically, so it ships in the main bundle under the same rule. A plugin
    // with a UI ASSEMBLY (`scaffold.assembly.ui`, its `ui.ts`) ships the assembly and the engine
    // files it imports statically (a tree plugin's `ui/engine.ts`) in the main bundle: the same rule for each.
    const anchors = installedPluginAnchors(REPO_ROOT)
    const manifests = [...new Set(indexes.map(f => anchors.get(pluginIdOfPath(f) as string)))]
      .filter((f): f is string => typeof f === 'string')
      .filter(f => existsSync(path.join(REPO_ROOT, f)))
    const scaffolds = manifests.map(
      f => JSON.parse(readFileSync(path.join(REPO_ROOT, f), 'utf8'))?.scaffold
    )
    const mounts = scaffolds
      .map(s => s?.mounts?.ui)
      .filter((f): f is string => typeof f === 'string' && tracked.includes(f))
    const assembled = scaffolds
      .map(s => s?.assembly?.ui)
      .filter((f): f is string => typeof f === 'string' && tracked.includes(f))
      .flatMap(f =>
        staticImports(readFileSync(path.join(REPO_ROOT, f), 'utf8'))
          .filter(i => !i.typeOnly && i.specifier.startsWith('.'))
          .map(i => importTarget(f, i.specifier))
          .filter((t): t is string => typeof t === 'string' && tracked.includes(t))
      )
    const entries = [...new Set([...indexes, ...mounts, ...assembled])]
    const issues = entries.flatMap(f =>
      uiEntryIssues(f, readFileSync(path.join(REPO_ROOT, f), 'utf8'))
    )
    expect(issues).toEqual([])
  })

  it('reaches the host only through a declared entry', () => {
    /**
     * **One group, and every installed plugin is in it.** The rule used to have two tiers, keyed
     * on a plugin declaring `requires.pluginApi`, because the gate's second pass installed
     * `defaultPlugins` at refs older than the surface. That field is gone — compatibility is
     * measured from a plugin's `uses` against the kit's ledger — and with it the tier, so there is
     * nothing here a released plugin cannot satisfy by being re-exported.
     */
    const issues: string[] = []
    const files = tracked.filter(isPluginFile)
    const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8')
    for (const id of new Set(files.map(f => pluginIdOfPath(f) as string))) {
      for (const f of pluginImportFindings(
        files.filter(file => pluginIdOfPath(file) === id),
        read
      ))
        issues.push(f.message)
    }

    if (PLUGIN_IMPORT_ENFORCEMENT !== 'fail') {
      if (issues.length > 0) {
        console.warn(`\nplugin import rule (warn-only):\n${issues.map(i => `  ${i}`).join('\n')}\n`)
      }
      return
    }

    expect(
      issues,
      'A plugin imports only from declared entries and receives everything else as injected ' +
        'context. Each line below carries its replacement.'
    ).toEqual([])
  })
})
