/**
 * The neutral side never names the AI binding: kit-ai, the files that hand models on, and the AI routes.
 * Moved from `packages/kit-platform-cloudflare/tests/config/platform-ai.test.ts` (kit 1.6): it reads files across the kit's packages and the checkout's
 * routes, a claim about the kit's tree rather than the package over the fixture app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

// ---- The neutral side never names the binding ------------------------------------------------

const REPO = path.resolve(__dirname, '../../../../..')
const ts_ = { match: /\.ts$/ }

/** kit-core's job handlers, each in the area that owns its job (kit-ai's are in the package). */
const CORE_JOB_HANDLERS = [
  'kit-core/email/email-send',
  'kit-core/events/event-deliver',
  'kit-core/org/tenant-purge',
].map(key => kitFile(key))

/**
 * Every kit file that reads the hosted models or the converter, or hands them on, repo-relative:
 * kit files by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`), the app's routes by path.
 */
const NEUTRAL_FILES = [
  kitFile('kit-core/platform/types'),
  // All of kit-ai: its services, the knowledge tools, its job handlers and the AG-UI router.
  ...kitFiles('kit-ai', ts_),
  kitFile('kit-agents/definition'),
  kitFile('kit-agents/runtime/internal/runtime'),
  kitFile('kit-agents/runtime/internal/replay'),
  kitFile('kit-agents/governance/inventory'),
  kitFile('kit-core/home/home'),
  kitFile('kit-mcp/internal/tools'),
  kitFile('kit-mcp/authorization'),
  kitFile('kit-core/files/upload-targets'),
  kitFile('kit-agents/runtime/internal/agent-run-body'),
  ...CORE_JOB_HANDLERS,
  'apps/web/src/api/routes/chat.ts',
  'apps/web/src/api/routes/ai-config.ts',
  'apps/web/src/api/routes/ai-documents.ts',
  'apps/web/src/api/routes/ai-agent-models.ts',
]
const CLOUDFLARE_AI = kitFile('kit-platform-cloudflare/ai')

/** Module specifiers, type names, and `x.AI` reads in a file — from its AST, so prose never counts. */
function referencesOf(file: string) {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(REPO, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const modules: string[] = []
  const types: string[] = []
  const aiReads: string[] = []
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
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'AI') {
      aiReads.push(node.getText(source))
    }
    if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && node.name.text === 'AI') {
      aiReads.push(`${node.name.text}?:`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { modules, types, aiReads }
}

describe('the AI services are platform-neutral', () => {
  it('the guard sees the binding where there is one', () => {
    const cf = referencesOf(CLOUDFLARE_AI)
    expect(cf.types).toContain('Ai')
    expect(cf.aiReads.length).toBeGreaterThan(0)
  })

  it.each(NEUTRAL_FILES)(
    '%s names no Ai type, reads no .AI, imports no Cloudflare module',
    file => {
      const { modules, types, aiReads } = referencesOf(file)
      expect(modules.filter(m => m.startsWith('cloudflare:'))).toEqual([])
      // The Cloudflare implementation in place or as its package, by name or by a relative path.
      expect(
        modules.filter(m => /(^|\/)(platform\/cloudflare|kit-platform-cloudflare)(\/|$)/.test(m))
      ).toEqual([])
      expect(types.filter(t => t === 'Ai' || t === 'AiEnv' || t === 'WorkersAiBinding')).toEqual([])
      expect(aiReads).toEqual([])
    }
  )

  it('the AI implementation loads outside the Workers runtime', () => {
    // `pnpm seed`, the replay script and the plugin API reach `cloudflarePlatform` under Node.
    const text = readFileSync(path.join(REPO, CLOUDFLARE_AI), 'utf8')
    expect(text).not.toMatch(/from 'cloudflare:workers'/)
  })
})
