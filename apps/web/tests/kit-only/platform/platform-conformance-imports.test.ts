/**
 * The platform conformance suites (`packages/kit-testkit/src/conformance/platform/*.ts`) are run by every runtime
 * that implements the platform, this one's Cloudflare implementation and in-memory fakes among
 * them. So a suite reaches nothing but the neutral interface it proves, the kit's contracts, the
 * neutral adapters a caller reads a hosted model through, the marker and the test libraries: no
 * runtime, no fake, no app module. Everything runtime- or app-specific arrives through the
 * implementation object a run file hands in.
 *
 * Moved from kit-testkit's `tests/config/` (kit 1.6): it resolves the suites' imports against the
 * kit's tree, by package and subpath.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')
const DIR = path.join(REPO, 'packages/kit-testkit/src/conformance/platform')
const DIR_REL = path.relative(REPO, DIR).split(path.sep).join('/')

/** The libraries a platform suite may import, by name. */
const LIBRARIES = new Set(['vitest', 'zod'])

/**
 * The files a platform suite may import, by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`), so
 * the list holds wherever the packages are and however the import is spelled.
 */
const ALLOWED_MODULES = [
  'kit-contracts/registry/jobs',
  'kit-contracts/ai/config',
  'kit-contracts/ai/embeddings',
  'kit-contracts/registry/realtime',
  'kit-core/platform/types',
  // The kit's Workers AI adapters: written against `ModelRuntime` alone (`platform-ai.test.ts`
  // holds them to it), they are how every caller reads a hosted model's answer.
  'kit-ai/models/internal/client',
  'kit-ai/models/internal/errors',
  'kit-ai/models/internal/rerank',
  'kit-ai/models/types',
]
/** The suites' own marker module, beside them. */
const ALLOWED = new Set([
  ...ALLOWED_MODULES.map(key => kitFile(key)),
  importTarget(`${DIR_REL}/x.ts`, '../index'),
])

/** What `specifier` reaches from a suite: its file, or the specifier itself for a library. */
const reached = (file: string, specifier: string) =>
  LIBRARIES.has(specifier)
    ? specifier
    : (importTarget(`${DIR_REL}/${file}`, specifier) ?? `unresolved ${specifier}`)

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

  it('resolves every allowed module', () => {
    expect([...ALLOWED].every(Boolean)).toBe(true)
  })

  it.each(SUITES)('%s', file => {
    expect(
      importsOf(file).filter(specifier => {
        const target = reached(file, specifier)
        return !LIBRARIES.has(target) && !ALLOWED.has(target)
      })
    ).toEqual([])
  })
})
