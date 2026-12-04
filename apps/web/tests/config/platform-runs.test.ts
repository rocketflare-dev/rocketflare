/**
 * The run-engine members of the platform seam (`platform.runs`, `platform.versionId`), without a
 * database — what is Cloudflare's alone and the neutral side's guards; what every engine promises
 * (start, replay, waits, status, terminate) is the conformance suite's
 * (`platform-runs-conformance.test.ts`):
 *
 * - the Cloudflare builder (and the app's `kit.platform`) yields `runs` from the
 *   `AGENT_RUN_WORKFLOW` binding — `runs` IS the binding, so the binding fake records every call —
 *   and `versionId` from `CF_VERSION_METADATA`; neither without its binding;
 * - the generated binding type stays the typed Workflow (the class `worker.ts` declares from the
 *   factory), never `any`; the run body's platform is required;
 * - a guard, over the AST, that the neutral run-engine files name no Workflow type, read no
 *   `AGENT_RUN_WORKFLOW` / `CF_VERSION_METADATA`, and import nothing from `platform/cloudflare/` or
 *   `cloudflare:` — and that the Cloudflare side does, so the guard can see what it looks for.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { AgentRunParams } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AgentRunDeps } from '@rocketflare/kit-agents/runtime/internal/agent-run-body'
import { EMPTY_PLATFORM, type RunEngine } from '@rocketflare/kit-core/platform/types'
import type { RecordingRunEngine } from '@rocketflare/kit-core/testing/internal/runs'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import ts from 'typescript6'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  cloudflareRuns,
  cloudflareVersionId,
} from '../../../../packages/kit-platform-cloudflare/src/runs'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'

describe('Cloudflare: the platform builder, runs and versionId', () => {
  it('yields runs from the Workflow binding, and runs is the binding itself', async () => {
    const env = createTestEnv({ CF_VERSION_METADATA: { id: 'v-123', tag: '', timestamp: '' } })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.runs).toBe(env.AGENT_RUN_WORKFLOW)
      expect(platform.versionId).toBe('v-123')
    }
    const runs = cloudflarePlatform(env, loadConfig(env)).runs
    await runs?.create({ id: 'r1', params: { runId: 'r1', tenantId: 't1' } })
    expect(stubs(env).workflow?.created).toEqual([
      { id: 'r1', params: { runId: 'r1', tenantId: 't1' } },
    ])
  })

  it('yields neither without its binding', () => {
    const env = createTestEnv({ AGENT_RUN_WORKFLOW: undefined, CF_VERSION_METADATA: undefined })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.runs).toBeNull()
      expect(platform.versionId).toBeNull()
    }
    expect(cloudflareRuns({})).toBeNull()
    expect(cloudflareVersionId({})).toBeNull()
    expect(EMPTY_PLATFORM.runs).toBeNull()
    expect(EMPTY_PLATFORM.versionId).toBeNull()
  })

  it('every other member is built as before, beside them', () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.jobs).toBe(env.JOBS_QUEUE)
    expect(platform.ai).toBe(env.AI)
    expect(platform.realtime).not.toBeNull()
    expect(platform.storage).not.toBeNull()
    expect(platform.rateLimiter).not.toBeNull()
    expect(platform.locks).not.toBeNull()
  })

  it('the neutral recording engine is a RunEngine', () => {
    expectTypeOf<RecordingRunEngine>().toMatchTypeOf<RunEngine<AgentRunParams>>()
  })
})

describe('the types', () => {
  it('the generated AGENT_RUN_WORKFLOW binding is the typed Workflow, not any', () => {
    // `wrangler types` writes `Workflow<Parameters<AgentRunWorkflow['run']>[0]['payload']>` from
    // the class `worker.ts` declares; a `const` export (or a circular host) would make it `any`.
    expectTypeOf<Cloudflare.Env['AGENT_RUN_WORKFLOW']>().not.toBeAny()
    expectTypeOf<Cloudflare.Env['AGENT_RUN_WORKFLOW']>().toEqualTypeOf<
      Workflow<Readonly<AgentRunParams>>
    >()
  })

  it('the run body takes its platform as a required dependency', () => {
    expectTypeOf<AgentRunDeps['platform']>().not.toBeNullable()
    // @ts-expect-error — `platform` is required: a caller without one passes nulls explicitly.
    const deps: AgentRunDeps = { env: {} as never, config: {} as never }
    expect(deps).toBeDefined()
  })
})

// ---- The neutral side never names the engine's binding -----------------------------------------

const REPO = path.resolve(__dirname, '../../../..')

/** Every kit file that starts, wakes, cancels or reads a run, or drives the run body. */
const NEUTRAL_FILES = [
  'kit-core/platform/types',
  'kit-core/platform/host',
  'kit-agents/runtime/internal/agent-run-body',
  'kit-agents/runs/internal/runs',
  'kit-agents/runtime/internal/runtime',
  'kit-agents/runtime/children',
  'kit-agents/runtime/versions',
  'kit-agents/definition',
  'kit-agents/interrupts/asks',
  'kit-agents/runs/run-reads',
  'kit-agents/runs/run-actions',
  'kit-agents/runs/triggers',
  'kit-core/admin/internal/admin',
  'kit-core/admin/admin-console',
  'apps/web/src/api/routes/agents.ts',
  'apps/web/src/api/routes/admin.ts',
]

const BINDINGS = new Set(['AGENT_RUN_WORKFLOW', 'CF_VERSION_METADATA'])
const WORKFLOW_TYPES = new Set([
  'Workflow',
  'WorkflowStep',
  'WorkflowEvent',
  'WorkflowEntrypoint',
  'WorkflowInstance',
  'WorkerVersionMetadata',
])

/** Module specifiers, type names, and binding reads in a file — from its AST, so prose never counts. */
function referencesOf(file: string) {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(REPO, fileOf(file)), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const modules: string[] = []
  const types: string[] = []
  const reads: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      modules.push(node.moduleSpecifier.text)
    }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      types.push(node.typeName.text)
    }
    if (ts.isExpressionWithTypeArguments(node) && ts.isIdentifier(node.expression)) {
      types.push(node.expression.text)
    }
    if (ts.isPropertyAccessExpression(node) && BINDINGS.has(node.name.text)) {
      reads.push(node.getText(source))
    }
    if (
      ts.isPropertySignature(node) &&
      ts.isIdentifier(node.name) &&
      BINDINGS.has(node.name.text)
    ) {
      reads.push(`${node.name.text}?:`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { modules, types, reads }
}

describe('the run engine is platform-neutral', () => {
  it('the guard sees the binding and the Workflow types where they are', () => {
    const cf = referencesOf('kit-platform-cloudflare/runs')
    expect(cf.types).toContain('Workflow')
    expect(cf.reads.length).toBeGreaterThan(0)
    const adapter = referencesOf('kit-platform-cloudflare/agent-run')
    expect(adapter.modules).toContain('cloudflare:workers')
    expect(adapter.types).toContain('WorkflowStep')
  })

  it.each(NEUTRAL_FILES)(
    '%s names no Workflow type, reads no run binding, imports no Cloudflare module',
    file => {
      const { modules, types, reads } = referencesOf(file)
      expect(modules.filter(m => m.startsWith('cloudflare:'))).toEqual([])
      // The Cloudflare implementation in place or as its package, by name or by a relative path.
      expect(
        modules.filter(m => /(^|\/)(platform\/cloudflare|kit-platform-cloudflare)(\/|$)/.test(m))
      ).toEqual([])
      expect(types.filter(t => WORKFLOW_TYPES.has(t))).toEqual([])
      expect(reads).toEqual([])
    }
  )
})
