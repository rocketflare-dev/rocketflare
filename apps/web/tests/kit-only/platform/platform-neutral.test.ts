/**
 * The neutral side of the platform never names Cloudflare. For a file of a kit package the boundary
 * scan holds it (`../kit-boundaries.test.ts`: no `cloudflare:` module, no Cloudflare type, no
 * binding read, no import of kit-platform-cloudflare); it does not judge the app's routes, so the
 * routes that reach a model, a run, a store or a rate limit are held here. Two more the scan does
 * not hold: a binding read by a computed name, in the files that hand storage on, and that the
 * Cloudflare implementations load outside the Workers runtime.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')
/** A kit key's or an app path's text (`packages/kit-tools/src/repository/kit-files.mjs`), wherever the file is. */
const source = (file: string) => readFileSync(path.join(REPO, fileOf(file)), 'utf8')

const ROUTES = [
  'admin',
  'agents',
  'ai-agent-models',
  'ai-config',
  'ai-documents',
  'auth/magic-link',
  'chat',
  'files',
  'tenant',
  'tenants',
  'uploads',
].map(name => `apps/web/src/api/routes/${name}.ts`)

/** The Cloudflare types, the bindings, and the names only the Cloudflare implementations use. */
const CLOUDFLARE_NAMES = new Set([
  ...['Ai', 'AiEnv', 'WorkersAiBinding', 'AI'],
  ...['Workflow', 'WorkflowStep', 'WorkflowEvent', 'WorkflowEntrypoint', 'WorkflowInstance'],
  ...['WorkerVersionMetadata', 'AGENT_RUN_WORKFLOW', 'CF_VERSION_METADATA'],
  ...['R2Bucket', 'R2Object', 'R2Objects', 'R2ObjectBody', 'R2Conditional', 'FILES'],
  ...['createR2Storage', 'presignUrl', 'onlyIf', 'Cloudflare'],
  ...['KVNamespace', 'RateLimitKv', 'RATE_LIMIT_KV'],
])

/** What a file names of Cloudflare's, read from its AST, so prose never counts. */
function cloudflareIn(file: string): string[] {
  const tree = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      // The Cloudflare implementation in place or as its package, by name or by a relative path.
      /^cloudflare:|(^|\/)(platform\/cloudflare|kit-platform-cloudflare)(\/|$)/.test(
        node.moduleSpecifier.text
      )
    ) {
      found.push(node.moduleSpecifier.text)
    }
    if (ts.isIdentifier(node) && CLOUDFLARE_NAMES.has(node.text)) found.push(node.text)
    if (ts.isElementAccessExpression(node) && /\benv$/.test(node.expression.getText(tree))) {
      found.push(node.getText(tree))
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

describe('the neutral side of the platform', () => {
  it('the guard sees the modules, types and bindings where they are', () => {
    expect(cloudflareIn('kit-platform-cloudflare/ai')).toEqual(expect.arrayContaining(['Ai', 'AI']))
    expect(cloudflareIn('kit-platform-cloudflare/runs')).toContain('Workflow')
    expect(cloudflareIn('kit-platform-cloudflare/agent-run')).toEqual(
      expect.arrayContaining(['cloudflare:workers', 'WorkflowStep'])
    )
  })

  it.each(ROUTES)('%s names no Cloudflare module, type or binding', file => {
    expect(cloudflareIn(file)).toEqual([])
  })

  it.each([
    'kit-core/platform/types',
    'kit-core/files/internal/storage',
    'kit-core/files/uploads',
    'kit-core/files/upload-targets',
    'kit-core/org/tenant-purge',
    'kit-ai/knowledge/documents/document-convert',
  ])('%s reads no binding by a computed name', file => {
    expect(source(file)).not.toMatch(/\benv\[/)
  })
})

describe('the Cloudflare implementations', () => {
  // `pnpm seed`, the replay script and the plugin API reach `cloudflarePlatform` under Node.
  it.each([
    'kit-platform-cloudflare/ai',
    'kit-platform-cloudflare/storage',
    'kit-platform-cloudflare/internal/sigv4',
    'kit-platform-cloudflare/internal/rate-limits',
  ])('%s loads outside the Workers runtime', file => {
    expect(source(file)).not.toMatch(/from 'cloudflare:workers'/)
  })

  it('the rate limits import nothing at run time', () => {
    expect(source('kit-platform-cloudflare/internal/rate-limits')).not.toMatch(/^import (?!type )/m)
  })
})
