/**
 * The jobs consumer and producers never name a Cloudflare queue type.
 * Moved from `packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts` (kit 1.6): it reads files across the kit's packages and the checkout's
 * routes, a claim about the kit's tree rather than the package over the fixture app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

// ---- The neutral side never names a Cloudflare queue type ----------------------------------

const REPO = path.resolve(__dirname, '../../../../..')

/**
 * What `queueHandler` (the Cloudflare entry) calls, and every producer that takes a queue:
 * repo-relative, by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`).
 */
const NEUTRAL_FILES = [
  kitFile('kit-core/platform/types'),
  kitFile('kit-core/platform/host'),
  kitFile('kit-core/jobs/internal/consumer'),
  // The job handlers, each in the area that owns its job.
  ...[
    'kit-core/email/email-send',
    'kit-core/email/internal/outbox',
    'kit-core/events/event-deliver',
    'kit-core/org/tenant-purge',
    'kit-ai/chat/chat-compact',
    'kit-ai/knowledge/documents/document-contextualize',
    'kit-ai/knowledge/documents/document-convert',
    'kit-ai/knowledge/documents/document-index',
    'kit-ai/knowledge/documents/document-reembed',
    'kit-ai/knowledge/facts/knowledge-backfill',
    'kit-ai/knowledge/facts/knowledge-extract',
  ].map(key => kitFile(key)),
  kitFile('kit-core/jobs/internal/producer'),
  kitFile('kit-core/events/internal/emit'),
]

/** The Workers runtime's queue and invocation globals (`worker-configuration.d.ts`). */
const CLOUDFLARE_TYPES = new Set([
  'Queue',
  'MessageBatch',
  'Message',
  'MessageSendRequest',
  'QueueSendOptions',
  'QueueSendBatchOptions',
  'QueueRetryOptions',
  'ExecutionContext',
])

/** Every module specifier and every type name a file references, read from its AST. */
function referencesOf(file: string): { modules: string[]; types: string[] } {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(REPO, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const modules: string[] = []
  const types: string[] = []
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
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { modules, types }
}

describe('the jobs consumer and producers are platform-neutral', () => {
  it('the guard sees a Cloudflare type where there is one', () => {
    expect(referencesOf(kitFile('kit-platform-cloudflare/queue')).types).toContain('MessageBatch')
    expect(referencesOf(kitFile('kit-platform-cloudflare/jobs')).types).toContain('Queue')
  })

  it.each(NEUTRAL_FILES)(
    '%s imports no Workers module and names no Cloudflare queue type',
    file => {
      const { modules, types } = referencesOf(file)
      expect(modules.filter(m => m.startsWith('cloudflare:'))).toEqual([])
      // The Cloudflare implementation in place or as its package, by name or by a relative path.
      expect(
        modules.filter(m => /(^|\/)(platform\/cloudflare|kit-platform-cloudflare)(\/|$)/.test(m))
      ).toEqual([])
      expect(types.filter(t => CLOUDFLARE_TYPES.has(t))).toEqual([])
    }
  )
})
