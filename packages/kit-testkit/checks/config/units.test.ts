/**
 * The boundary check over this app's units — its installed plugins and its own domains
 * (docs/CONCEPTS.md §20). Two halves:
 *
 * - **from source** (`packages/kit-tools/src/plugins/internal/units.mjs`, the same findings `pnpm plugin check` prints): ids,
 *   `dependsOn` edges and cycles, table namespaces and collisions, and the import walk. A `fail`
 *   fails here; a `warn` (another unit's table used directly, a plugin import `dependsOn` does not
 *   list, an import of a kit-internal module from any of the app's code) is printed and passes.
 * - **from the evaluated lists** (`units/server.ts`, `units/ui.ts`, `@rocketflare/shared/units`):
 *   the namespaces only a module can answer — job types, events, routes, query keys, agent and
 *   prompt keys — strict for every unit and never shared between two, plugins and domains alike.
 *
 * It runs over whatever units this checkout has, so an app with no domains passes trivially.
 *
 * A kit check (the always tier). A boundary a plugin or the kit crosses, a namespace two units
 * share, a cron no toml triggers: harm, it fails in every app. A boundary between the app's OWN
 * domains (an undeclared edge, a reach past a domain's public.ts) is the app's design to make, so
 * in an app it is a `⚠ [kit-check] units` line, as is a stale public-function inventory; the kit
 * fails on both.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { eventNameProblem } from '@rocketflare/kit-contracts/plugins/types'
import type { ServerUnit } from '@rocketflare/kit-sdk/plugin-types'
import { beforeAll, describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'
import {
  declaresTenancy,
  parseToml,
  publicFunctionsJson,
  publicUnitOf,
  readUnits,
  scheduledEntries,
  subHourlyCronProblem,
  UNIT_DOORS_FILE,
  unitFindings,
} from '../../src/fixtures/units'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')
const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
const units = readUnits(REPO_ROOT, { manifest })
const findings = unitFindings(REPO_ROOT, { manifest, units })

/** A unit's shared half, as the app's contracts carry it. */
interface SharedHalf {
  readonly id: string
  readonly jobs?: readonly { shape: { type: unknown } }[]
  readonly events?: Readonly<Record<string, unknown>>
  readonly agentKeys?: readonly string[]
  readonly promptKeys?: readonly string[]
}
/** A unit's UI half, as the app's UI assembly carries it. */
interface UiHalf {
  readonly id: string
  readonly kind?: string
  readonly dependsOn?: readonly string[]
  readonly queryKeys?: Readonly<Record<string, unknown>>
}

/** Every unit the app assembles, the kit's included: what the cron dispatcher runs. */
let assembled: Parameters<typeof scheduledEntries>[0] = []
/** The app's plugins and domains (not the kit's units), their shared and UI halves. */
let serverUnits: readonly ServerUnit[] = []
let sharedUnits: readonly SharedHalf[] = []
let uiUnits: readonly UiHalf[] = []
beforeAll(async () => {
  const app = await loadTestApp()
  assembled = app.kit.units as unknown as typeof assembled
  serverUnits = app.kit.units.filter(u => u.kind !== 'kit') as unknown as readonly ServerUnit[]
  const ids = new Set(serverUnits.map(u => u.id))
  sharedUnits = (app.kit.contracts.units as unknown as readonly SharedHalf[]).filter(s =>
    ids.has(s.id)
  )
  uiUnits = ((await app.kitUi()).units as unknown as readonly UiHalf[]).filter(
    u => u.kind === 'plugin' || u.kind === 'domain'
  )
})

// Straight to stderr, not console.warn: Vitest drops a passing test's console output under its
// agent reporter, so a coding agent running the gate would never see these warnings.
const warn = (line: string) => process.stderr.write(`${line}\n`)

const kindOf = (id: string) => units.find(u => u.id === id)?.kind
/** A boundary between two of the app's own domains: its design to make, an opinion. */
const betweenDomains = (f: (typeof findings)[number]) =>
  kindOf(f.unit) === 'domain' &&
  ['undeclared-dependency', 'ui-door-from-server', 'internal-import'].includes(f.kind) &&
  /\bthe domain '/.test(f.problem)
const line = (f: (typeof findings)[number]) =>
  `${f.file}${f.line ? `:${f.line}` : ''} — ${f.problem}\n  fix: ${f.fix}`

describe('the boundary check, from source', () => {
  it('finds no boundary a plugin or the kit crosses', () => {
    const fails = findings.filter(f => f.severity === 'fail' && !betweenDomains(f))
    expect(fails.map(line)).toEqual([])
  })

  it('finds no boundary one of the app’s domains crosses into another (warns in an app)', () => {
    const between = findings.filter(f => f.severity === 'fail' && betweenDomains(f))
    expect(kitChoice('units', between.map(line))).toEqual([])
  })

  it('reports direct use of another unit’s tables, kit-internal imports and outside mounts, without failing', () => {
    for (const w of findings.filter(f => f.severity === 'warn')) {
      warn(`⚠ [kit-check] units: ${w.file}${w.line ? `:${w.line}` : ''} — ${w.problem}\n  ${w.fix}`)
    }
    expect(
      findings.every(
        f =>
          f.severity === 'fail' ||
          f.kind === 'table-use' ||
          f.kind === 'kit-internal-import' ||
          f.kind === 'outside-mount'
      )
    ).toBe(true)
  })
})

describe('the public functions the inventory lists', () => {
  it('match the source: every definePublic export and every unit that imports it', () => {
    const written = readFileSync(path.join(REPO_ROOT, UNIT_DOORS_FILE), 'utf8')
    const stale = written !== publicFunctionsJson(REPO_ROOT, { manifest, units })
    expect(
      kitChoice(
        'units',
        stale
          ? [
              `${UNIT_DOORS_FILE} is out of date — run: node packages/kit-tools/bin/unit-doors.mjs, and commit it`,
            ]
          : []
      )
    ).toEqual([])
  })
})

describe('every unit’s cron tasks', () => {
  it('run only on an expression both tomls already trigger', () => {
    // The kit's units, plugins and domains alike: the dispatcher looks a tick's tasks up by its
    // exact expression, so a task on one no toml triggers never runs. `scheduledEntries` is what
    // the dispatcher reads, so a kit unit's hourly task is judged where the app moved it
    // (`createKitAgentsUnit(…, { sweepCron })`).
    const crons = (file: string) =>
      new Set(
        (
          parseToml(readFileSync(path.join(REPO_ROOT, 'apps/web', file), 'utf8')) as {
            triggers?: { crons?: string[] }
          }
        ).triggers?.crons ?? []
      )
    const missing: string[] = []
    for (const file of ['wrangler.toml', 'wrangler.staging.toml']) {
      const declared = crons(file)
      for (const entry of scheduledEntries(assembled)) {
        if (declared.has(entry.cron)) continue
        missing.push(
          `${entry.unit} (${entry.kind}): cron '${entry.cron}' (${entry.tasks.map(t => t.name).join(', ')}) is not in ${file}\n` +
            "  fix: add it to [triggers] crons in both tomls, or, for the kit's hourly tasks, move them with the agents' sweepCron"
        )
      }
    }
    expect(missing).toEqual([])
  })
})

describe('the app’s domains', () => {
  const domainsOf = () => serverUnits.filter(u => u.kind === 'domain')
  const staticDomains = units.filter(u => u.kind === 'domain')

  it('publish only functions wrapped for their own id, so each refuses while its domain is off', async () => {
    const domains = domainsOf()
    const src = path.join(WEB_ROOT, 'src')
    for (const id of readdirSync(src)) {
      if (!domains.some(d => d.id === id)) continue
      const file = path.join(src, id, 'public.ts')
      let exports: Record<string, unknown>
      try {
        exports = await import(/* @vite-ignore */ pathToFileURL(file).href)
      } catch {
        continue
      }
      for (const [name, value] of Object.entries(exports)) {
        if (typeof value !== 'function' || /^[A-Z]/.test(name)) continue
        expect(publicUnitOf(value), `${id}/public.ts ${name}`).toBe(id)
      }
    }
  })

  it('are the domains app.ts lists, each in a directory named after its id', () => {
    // As sets: the source is read in import order, which Biome sorts, while `APP_DOMAINS` keeps
    // the order the app wrote (`pnpm examples add` appends), and that order is the app's choice.
    const ids = (list: readonly { id: string }[]) => list.map(d => d.id).sort()
    expect(ids(domainsOf())).toEqual(ids(staticDomains))
  })

  it('declare at runtime the same edges the source says', () => {
    for (const d of domainsOf()) {
      const read = staticDomains.find(s => s.id === d.id)
      expect(d.dependsOn, d.id).toEqual(read?.dependsOn)
    }
  })

  it('claim in a UI half no edge their server half lacks', () => {
    const domains = domainsOf()
    for (const ui of uiUnits.filter(u => u.kind === 'domain')) {
      const server = domains.find(d => d.id === ui.id)
      for (const id of ui.dependsOn ?? [])
        expect(server?.dependsOn, `${ui.id} → ${id}`).toContain(id)
    }
  })

  it('have a shared half for every server half, and a UI half only for a domain that exists', () => {
    const domains = domainsOf()
    const shared = new Set(sharedUnits.map(s => s.id))
    for (const d of domains) expect(shared.has(d.id), d.id).toBe(true)
    const ids = new Set(domains.map(d => d.id))
    for (const ui of uiUnits.filter(u => u.kind === 'domain'))
      expect(ids.has(ui.id), ui.id).toBe(true)
  })

  it('may run crons more often than hourly, with a warning that it costs money', () => {
    // A domain or a plugin may poll every few minutes when its work needs it (a mailbox pickup).
    // It is the app's choice, so it passes; the warning names the cost (`pnpm plugin check` says
    // the same for a plugin).
    for (const unit of serverUnits) {
      for (const expr of Object.keys(unit.scheduledTasks ?? {})) {
        const sub = subHourlyCronProblem(expr)
        if (sub) warn(`⚠ [kit-check] units: ${unit.id}: ${sub.problem}\n  fix: ${sub.fix}`)
      }
    }
  })

  it('run their cron tasks per organisation, or say they span every one', () => {
    // A per-tenant task never runs where its unit is off; an `allTenants` one skips by hand. The
    // type requires the choice, so only an untyped or cast task can fail here — and the scheduler
    // refuses such a task wherever its unit is off (`dispatchScheduled`). Every unit with cron
    // tasks is held to it: an app domain, a published plugin, and a plugin the app wrote itself
    // (an older one, written before the rule, is the usual case).
    const plain: string[] = []
    for (const unit of serverUnits) {
      for (const tasks of Object.values(unit.scheduledTasks ?? {})) {
        for (const task of tasks) {
          if (declaresTenancy(task)) continue
          plain.push(
            `${unit.id} (${unit.kind}): cron task '${task.name}' is neither perTenantTask(...) nor allTenants: true\n` +
              "  fix: perTenantTask(name, fn) from '@rocketflare/kit-sdk/jobs', or mark a task that must span " +
              'every organisation allTenants: true and skip ctx.tenantsOff in it. This holds for ' +
              "every unit — a plugin this app wrote itself too (edit it in place); a published plugin's " +
              'is fixed by its next release (`pnpm plugin upgrade <id>`)'
          )
        }
      }
    }
    expect(plain).toEqual([])
  })
})

/** A job schema's literal `type`. */
const jobType = (job: { shape: { type: unknown } }) =>
  String((job.shape.type as { value: unknown }).value)

/** `[owner, value]` pairs whose value two units both claim. */
function shared<T>(pairs: Array<[string, T]>): string[] {
  const holders = new Map<T, Set<string>>()
  for (const [owner, value] of pairs) {
    const set = holders.get(value) ?? new Set()
    set.add(owner)
    holders.set(value, set)
  }
  return [...holders]
    .filter(([, owners]) => owners.size > 1)
    .map(([value, owners]) => `${String(value)}: ${[...owners].join(', ')}`)
}

describe('every unit’s namespaces, plugins and domains together', () => {
  it('has unique ids across plugins and domains', () => {
    expect(shared(serverUnits.map(u => [u.kind, u.id] as [string, string]))).toEqual([])
    const ids = serverUnits.map(u => u.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('namespaces every job type, event, agent key and prompt key with the unit id', () => {
    const issues: string[] = []
    for (const s of sharedUnits) {
      for (const job of s.jobs ?? []) {
        const type = jobType(job)
        if (!type.startsWith(`${s.id}.`)) issues.push(`${s.id}: job type '${type}'`)
      }
      for (const name of Object.keys(s.events ?? {})) {
        const problem = eventNameProblem(s.id, name)
        if (problem) issues.push(`${s.id}: event ${problem}`)
      }
      if (!serverUnits.some(u => u.id === s.id && u.kind === 'domain')) continue
      for (const key of s.agentKeys ?? []) {
        if (!key.startsWith(`${s.id}.`)) {
          issues.push(
            `${s.id}: agent key '${key}' must start with '${s.id}.' (an agent key takes a dot)`
          )
        }
      }
      for (const key of s.promptKeys ?? []) {
        if (!key.startsWith(`${s.id}-`)) {
          issues.push(
            `${s.id}: prompt key '${key}' must start with '${s.id}-' (a prompt key takes a hyphen)`
          )
        }
      }
    }
    expect(issues).toEqual([])
  })

  // A path outside /api/<id> is refused unless declared as an outside mount (`outsideMounts`, with
  // a reason), which the app checks when it is built and the check above lists as a warning.
  it('mounts a domain’s routes under /api/<id> only, unless declared outside', () => {
    const issues: string[] = []
    for (const u of serverUnits.filter(x => x.kind === 'domain')) {
      for (const [prefix] of u.mounts ?? []) {
        if (prefix !== `/api/${u.id}` && !prefix.startsWith(`/api/${u.id}/`)) {
          issues.push(`${u.id}: mount '${prefix}'`)
        }
      }
      for (const [prefix] of u.publicMounts ?? []) {
        if (prefix !== `/api/hooks/${u.id}` && !prefix.startsWith(`/api/hooks/${u.id}/`)) {
          issues.push(`${u.id}: public mount '${prefix}'`)
        }
      }
    }
    expect(issues).toEqual([])
  })

  it('roots every query-key family of a domain at <id>:', () => {
    const issues: string[] = []
    for (const u of uiUnits.filter(x => x.kind === 'domain')) {
      for (const root of Object.keys(u.queryKeys ?? {})) {
        if (!root.startsWith(`${u.id}:`)) issues.push(`${u.id}: query-key root '${root}'`)
      }
    }
    expect(issues).toEqual([])
  })

  it('never lets two units claim one job type, event, mount, query-key root or agent key', () => {
    expect(
      shared(
        sharedUnits.flatMap(s => (s.jobs ?? []).map(j => [s.id, jobType(j)] as [string, string]))
      )
    ).toEqual([])
    expect(
      shared(
        sharedUnits.flatMap(s =>
          Object.keys(s.events ?? {}).map(e => [s.id, e] as [string, string])
        )
      )
    ).toEqual([])
    expect(
      shared(
        serverUnits.flatMap(u => [
          ...(u.mounts ?? []).map(([p]) => [u.id, p] as [string, string]),
          ...(u.outsideMounts ?? []).map(m => [u.id, m.path] as [string, string]),
        ])
      )
    ).toEqual([])
    expect(
      shared(
        uiUnits.flatMap(u => Object.keys(u.queryKeys ?? {}).map(r => [u.id, r] as [string, string]))
      )
    ).toEqual([])
    expect(
      shared(sharedUnits.flatMap(s => (s.agentKeys ?? []).map(k => [s.id, k] as [string, string])))
    ).toEqual([])
  })
})
