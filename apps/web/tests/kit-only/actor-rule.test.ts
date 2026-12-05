/**
 * The actor rule (`scripts/lib/kit-actor-rule.mjs`): no public function of a server package or a
 * server-side plugin entry touches a tenant's data without an actor. The judging itself on fixture
 * programs, one case each; then this checkout against its baseline and its exemptions, which is
 * what `pnpm kit:boundaries` enforces. Kit tooling, so kit-only.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  actorLineKey,
  checkActorRule,
  DEPRECATED_REASON,
  judgeFunctions,
  measureActorRule,
  readActorBaseline,
  updatedActorBaseline,
} from '../../../../scripts/lib/kit-actor-rule.mjs'
import { loadTypeScript } from '../../../../scripts/lib/ledger-hash.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

type Exemption = { file: string; name: string; kind: string; reason: string }

// ---------------------------------------------------------------- fixtures

const ACTOR = `
export interface PersonActor { kind: 'person'; userId: string }
export interface SystemActor { kind: 'system'; unit: string }
export interface PublicActor { kind: 'public' }
export type Actor = PersonActor | SystemActor | PublicActor
`
const DB = `
export interface KitDatabase { select(): unknown; insert(): unknown; transaction(): unknown }
export interface AuthContext { ability: unknown; actor?: import('./actor').PersonActor }
export interface Context<E> { env: E; var: { db: KitDatabase; auth: AuthContext } }
export type AppContext = Context<{ ok: true }>
`
/** The fixture module's functions, by case; `deprecatedTag` toggles the old form's JSDoc. */
const mod = ({ deprecatedTag = true } = {}) => `
import type { Actor } from './actor'
import type { AppContext, AuthContext, KitDatabase } from './db'
import type { Actor as Impostor } from './impostor'

export async function looseArgs(db: KitDatabase, tenantId: string) { return [db, tenantId] }

export async function scopePicksActor(scope: { db: KitDatabase; tenantId: string; auth: Pick<AuthContext, 'ability' | 'actor'> }) { return scope }

export async function scopePicksAbilityOnly(scope: { db: KitDatabase; tenantId: string; auth: Pick<AuthContext, 'ability'> }) { return scope }

export async function constructs(db: KitDatabase, tenantId: string): Promise<Actor> { return { kind: 'person', userId: tenantId } }

export function viaCarrierAlias(c: AppContext, run: { tenantId: string }) { return [c, run] }

export function takesImpostor(db: KitDatabase, tenantId: string, actor: Impostor) { return [db, tenantId, actor] }

${deprecatedTag ? '/** @deprecated Use `scopePicksActor`. */\n' : ''}export async function oldForm(db: KitDatabase, tenantId: string) { return [db, tenantId] }

export async function touchesNothing(name: string) { return name }

export async function readsOnly(db: KitDatabase, tenantId: string) { return db.select() }
`
const IMPOSTOR = `export interface Actor { kind: 'person'; userId: string }\n`

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** Judge the fixture module with `exemptions`, every function public. */
function judge(exemptions: Exemption[] = [], options: { deprecatedTag?: boolean } = {}) {
  const ts = loadTypeScript()
  const root = mkdtempSync(path.join(tmpdir(), 'rf-actor-rule-'))
  dirs.push(root)
  mkdirSync(path.join(root, 'src'))
  const files = {
    'src/actor.ts': ACTOR,
    'src/db.ts': DB,
    'src/impostor.ts': IMPOSTOR,
    'src/mod.ts': mod(options),
  }
  for (const [rel, text] of Object.entries(files)) writeFileSync(path.join(root, rel), text)
  const program = ts.createProgram(
    Object.keys(files).map(f => path.join(root, f)),
    {
      strict: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      types: [],
    }
  )
  const checker = program.getTypeChecker()
  const actorSf = program.getSourceFile(path.join(root, 'src/actor.ts'))
  const actorMod = actorSf && checker.getSymbolAtLocation(actorSf)
  if (!actorMod) throw new Error('fixture actor module missing')
  const actorSymbols = new Set(checker.getExportsOfModule(actorMod))
  const modSf = program.getSourceFile(path.join(root, 'src/mod.ts'))
  if (!modSf) throw new Error('fixture module missing')
  const result = judgeFunctions({
    ts,
    checker,
    sourceFiles: [{ sf: modSf, file: 'src/mod.ts', group: 'kit-core' }],
    actorSymbols,
    exemptions,
    isCarrierDeclaration: (name: string, d: { getSourceFile(): { fileName: string } }) =>
      name === 'Context' && d.getSourceFile().fileName.endsWith('src/db.ts'),
  })
  const of = (name: string) => {
    const f = result.functions.find((x: { name: string }) => x.name === name)
    if (!f) throw new Error(`no fixture function ${name}`)
    return f
  }
  return { ...result, of }
}

const deprecatedExemption = (reason = `${DEPRECATED_REASON}: the old form`): Exemption => ({
  file: 'src/mod.ts',
  name: 'oldForm',
  kind: 'deprecated',
  reason,
})

describe('the actor rule judges by type', () => {
  it('fails a function taking (db, tenantId) and no actor', () => {
    expect(judge().of('looseArgs')).toMatchObject({ touches: true, judged: true, fails: true })
  })

  it("passes the same over a scope that picks 'actor'", () => {
    expect(judge().of('scopePicksActor')).toMatchObject({ touches: true, fails: false })
  })

  it("fails a scope that picks only 'ability'", () => {
    expect(judge().of('scopePicksAbilityOnly')).toMatchObject({ fails: true })
  })

  it('passes a constructor: its return type is an Actor', () => {
    expect(judge().of('constructs')).toMatchObject({ fails: false, constructor: true })
  })

  it('passes a carrier reached through an alias (AppContext = Context<…>)', () => {
    expect(judge().of('viaCarrierAlias')).toMatchObject({ fails: false, carrier: true })
  })

  it('fails a different type that is only CALLED Actor: identity, not name', () => {
    expect(judge().of('takesImpostor')).toMatchObject({ fails: true })
  })

  it('does not judge a function that touches no tenant data', () => {
    expect(judge().of('touchesNothing')).toMatchObject({ touches: false, judged: false })
  })
})

describe('exemptions are checked before they exempt', () => {
  it('a deprecated old form passes while it is named with its reason', () => {
    const r = judge([deprecatedExemption()])
    expect(r.of('oldForm')).toMatchObject({ fails: false, exempt: true })
    expect(r.problems).toEqual([])
    expect(r.stale).toEqual([])
  })

  it('and fails once its @deprecated tag is removed: the exemption cannot outlive its reason', () => {
    const r = judge([deprecatedExemption()], { deprecatedTag: false })
    expect(r.of('oldForm')).toMatchObject({ fails: true })
    expect(r.problems.join('\n')).toMatch(/oldForm says deprecated, and .* no @deprecated tag/)
  })

  it('a deprecated exemption whose reason does not say "carried to the plugin majors" exempts nothing', () => {
    const r = judge([deprecatedExemption('kept for now')])
    expect(r.of('oldForm')).toMatchObject({ fails: true })
    expect(r.problems).toHaveLength(1)
  })

  it('an exemption with no reason exempts nothing and is a problem', () => {
    const r = judge([{ file: 'src/mod.ts', name: 'looseArgs', kind: 'by-design', reason: ' ' }])
    expect(r.of('looseArgs')).toMatchObject({ fails: true })
    expect(r.problems).toEqual(['exemption src/mod.ts#looseArgs has no reason'])
  })

  it('a read-only exemption holds only over a body that writes nothing', () => {
    const reads = judge([
      { file: 'src/mod.ts', name: 'readsOnly', kind: 'read-only', reason: 'configuration' },
    ])
    expect(reads.of('readsOnly')).toMatchObject({ exempt: true })
    expect(reads.problems).toEqual([])
  })

  it('an exemption naming a function that passes is stale', () => {
    const r = judge([
      {
        file: 'src/mod.ts',
        name: 'scopePicksActor',
        kind: 'by-design',
        reason: 'no longer needed',
      },
    ])
    expect(r.stale).toHaveLength(1)
  })
})

describe('the baseline only shrinks', () => {
  const measure = {
    functions: [
      { file: 'a.ts', name: 'still', judged: true, fails: true },
      { file: 'a.ts', name: 'new', judged: true, fails: true },
      { file: 'a.ts', name: 'internal', judged: false, fails: true },
    ],
    stale: [],
    problems: [],
  }

  it('fails a judged failure not on it, and reports a line that no longer fails', () => {
    const check = checkActorRule(measure, ['a.ts#still', 'a.ts#fixed'])
    expect(check.failures).toEqual(['a.ts#new'])
    expect(check.fixed).toEqual(['a.ts#fixed'])
  })

  it('--update removes the fixed line and never adds the new one', () => {
    const check = checkActorRule(measure, ['a.ts#still', 'a.ts#fixed'])
    expect(updatedActorBaseline(check, ['a.ts#still', 'a.ts#fixed'])).toEqual(['a.ts#still'])
  })

  it('keys a baseline line by package and subpath, so a moved file keeps its line', () => {
    const before = 'apps/web/src/api/services/agents/audit.ts#exportAudit'
    const after = 'packages/kit-agents/src/governance/audit.ts#exportAudit'
    expect(actorLineKey(before)).toBe('kit-agents/governance/audit#exportAudit')
    expect(actorLineKey(after)).toBe(actorLineKey(before))
    const measure = {
      functions: [{ file: after.split('#')[0], name: 'exportAudit', judged: true, fails: true }],
      stale: [],
      problems: [],
    } as unknown as Parameters<typeof checkActorRule>[0]
    const check = checkActorRule(measure, [before])
    expect(check.failures).toEqual([])
    expect(check.fixed).toEqual([])
    expect(updatedActorBaseline(check, [before])).toEqual([after])
  })
})

// ---------------------------------------------------------------- this checkout

describe('this checkout', () => {
  let measure: ReturnType<typeof measureActorRule>
  beforeAll(() => {
    measure = measureActorRule({ repoRoot: REPO_ROOT })
  })

  it('has no public function without an actor beyond its baseline, and no stale line', () => {
    const check = checkActorRule(measure, readActorBaseline(REPO_ROOT))
    expect(check.failures).toEqual([])
    expect(check.fixed).toEqual([])
  })

  it('has no stale or unconfirmed exemption', () => {
    expect(measure.stale).toEqual([])
    expect(measure.problems).toEqual([])
  })

  it("judges the plugin barrel's own functions, not only the packages'", () => {
    const own = measure.functions.filter(
      (f: { file: string }) => f.file === 'apps/web/src/plugins/api/index.ts'
    )
    expect(own.find((f: { name: string }) => f.name === 'searchKnowledge')).toMatchObject({
      judged: true,
      fails: false,
    })
  })
})
