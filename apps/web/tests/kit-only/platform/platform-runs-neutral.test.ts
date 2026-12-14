/**
 * The run engine's neutral side never names the engine's binding.
 * Moved from `packages/kit-platform-cloudflare/tests/config/platform-runs.test.ts` (kit 1.6): it reads files across the kit's packages and the checkout's
 * routes, a claim about the kit's tree rather than the package over the fixture app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

// ---- The neutral side never names the engine's binding -----------------------------------------

const REPO = path.resolve(__dirname, '../../../../..')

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
  'kit-agents/runs/internal/triggers',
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
