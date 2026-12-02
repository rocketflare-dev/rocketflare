/**
 * The platform conformance suites (`tests/kit/conformance/platform/*.ts`) are run by every runtime
 * that implements the platform, this one's Cloudflare implementation and in-memory fakes among
 * them. So a suite reaches nothing but the neutral interface it proves, the kit's contracts, the
 * neutral adapters a caller reads a hosted model through, the marker and the test libraries: no
 * runtime, no fake, no app module. Everything runtime- or app-specific arrives through the
 * implementation object a run file hands in.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const DIR = path.resolve(__dirname, '../kit/conformance/platform')

/** What a platform suite may import. */
const ALLOWED = new Set([
  'vitest',
  'zod',
  '@rocketflare/shared/kit/jobs',
  '@rocketflare/shared/ai/config',
  '@rocketflare/shared/ai/embeddings',
  '@rocketflare/shared/kit/realtime',
  '@/platform/types',
  // The kit's Workers AI adapters: written against `ModelRuntime` alone (`platform-ai.test.ts`
  // holds them to it), they are how every caller reads a hosted model's answer.
  '@/api/services/ai/client',
  '@/api/services/ai/errors',
  '@/api/services/ai/rerank',
  '@/api/services/ai/types',
  '../index',
])

function importsOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(DIR, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text)
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

const SUITES = readdirSync(DIR).filter(f => f.endsWith('.ts'))

describe('the platform conformance suites import only the neutral seam', () => {
  it('finds the suites', () => {
    expect(SUITES).toEqual(
      expect.arrayContaining([
        'ai.ts',
        'converter.ts',
        'email.ts',
        'jobs.ts',
        'limits.ts',
        'realtime.ts',
        'runs.ts',
        'storage.ts',
        'switches.ts',
      ])
    )
  })

  it.each(SUITES)('%s', file => {
    expect(importsOf(file).filter(specifier => !ALLOWED.has(specifier))).toEqual([])
  })
})
