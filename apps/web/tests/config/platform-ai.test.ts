/**
 * The AI members of the platform seam (`platform.ai`, `platform.converter`), without a database.
 * What every implementation answers (the chat, stream, embeddings and rerank shapes the adapters
 * read; a conversion, its error answer and its outage) is the conformance suites'
 * (`@testkit/conformance/platform/{ai,converter}`, run by `platform-{ai,converter}-conformance`).
 * Here:
 *
 * - Cloudflare: the builder (and the app's `kit.platform`) yields both from the `AI` binding — `ai`
 *   IS the binding, so the binding fake records every call — and neither without it, which is the
 *   zero-spend switch (no `[ai]`) and local dev under `DEV_WORKERS_AI=off`; a binding without
 *   `toMarkdown` gives models but no converter; the converter declares exactly the `convert`-kind
 *   upload types and calls `toMarkdown` ON the binding;
 * - kit-ai over the neutral fakes: `convertToText`'s branches, and the adapters refusing a missing
 *   runtime;
 * - a guard, over the AST, that the neutral AI files name no `Ai` type, read no `.AI` and import
 *   nothing from `platform/cloudflare/`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  createChatClient,
  createEmbeddingsClient,
} from '@rocketflare/kit-ai/models/internal/client'
import {
  createWorkersAiRerankClient,
  RerankError,
} from '@rocketflare/kit-ai/models/internal/rerank'
import { DOCUMENT_UPLOAD_TYPES } from '@rocketflare/kit-contracts/ai/embeddings'
import { EMPTY_PLATFORM } from '@rocketflare/kit-core/platform/types'
import {
  RecordingConverter,
  RecordingModelRuntime,
} from '@rocketflare/kit-core/testing/internal/models'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  createTestEnv,
  RecordingAi,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  ConversionFailedError,
  canConvert,
  convertToText,
} from '../../../../packages/kit-ai/src/knowledge/documents/convert'
import {
  cloudflareAi,
  cloudflareConverter,
  WORKERS_AI_CONVERTER_TYPES,
} from '../../../../packages/kit-platform-cloudflare/src/ai'

describe('Cloudflare: the platform builder, ai and converter', () => {
  it('yields both from the AI binding, and ai is the binding itself', async () => {
    const env = createTestEnv()
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.ai).toBe(env.AI)
      expect(platform.converter).not.toBeNull()
    }
    const platform = cloudflarePlatform(env, loadConfig(env))
    await platform.ai?.run('@cf/x', { text: ['a'] })
    expect(stubs(env).ai?.runs).toEqual([{ model: '@cf/x', inputs: { text: ['a'] } }])
  })

  it('yields neither without the binding (no [ai], DEV_WORKERS_AI=off)', () => {
    const env = createTestEnv({ AI: undefined })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.ai).toBeNull()
      expect(platform.converter).toBeNull()
    }
    expect(cloudflareAi({})).toBeNull()
    expect(cloudflareConverter({})).toBeNull()
    expect(EMPTY_PLATFORM.ai).toBeNull()
    expect(EMPTY_PLATFORM.converter).toBeNull()
  })

  it('a binding that only runs models gives models but no converter', () => {
    const runOnly = { run: async () => ({}) } as unknown as Ai
    expect(cloudflareAi({ AI: runOnly })).toBe(runOnly)
    expect(cloudflareConverter({ AI: runOnly })).toBeNull()
  })

  it('the converter declares exactly the convert-kind upload types and calls toMarkdown on the binding', async () => {
    const convertTypes = Object.entries(DOCUMENT_UPLOAD_TYPES)
      .filter(([, t]) => t.kind === 'convert')
      .map(([type]) => type)
    expect([...WORKERS_AI_CONVERTER_TYPES].sort()).toEqual(convertTypes.sort())

    const binding = new RecordingAi()
    const converter = cloudflareConverter({ AI: binding as unknown as Ai })
    expect(converter?.contentTypes).toBe(WORKERS_AI_CONVERTER_TYPES)
    const blob = new Blob(['hello'], { type: 'application/pdf' })
    const out = await converter?.convert({ name: 'a.pdf', blob })
    expect(out).toMatchObject({ format: 'markdown', data: '# a.pdf\n\nhello' })
    // The method is called ON the binding: the fake's `this` (its record) is intact.
    expect(binding.conversions).toEqual([{ name: 'a.pdf', type: 'application/pdf', size: 5 }])
  })
})

describe('the neutral side over the neutral fakes', () => {
  it('convertToText decodes text inline and converts a binary type through platform.converter', async () => {
    const converter = new RecordingConverter()
    const text = await convertToText(
      { converter },
      { name: 'a.txt', contentType: 'text/plain', blob: new Blob(['plain']) }
    )
    expect(text).toEqual({ text: 'plain', format: 'text' })
    expect(converter.conversions).toEqual([])

    const pdf = new Blob(['body'], { type: 'application/pdf' })
    const converted = await convertToText(
      { converter },
      { name: 'b.pdf', contentType: 'application/pdf', blob: pdf }
    )
    expect(converted).toEqual({ text: '# b.pdf\n\nbody', format: 'markdown' })
    expect(converter.conversions).toHaveLength(1)
  })

  it('no converter: canConvert is false and a binary type fails permanently, as without the binding', async () => {
    expect(canConvert({ converter: null })).toBe(false)
    expect(canConvert({ converter: new RecordingConverter() })).toBe(true)
    await expect(
      convertToText(
        { converter: null },
        { name: 'b.pdf', contentType: 'application/pdf', blob: new Blob(['x']) }
      )
    ).rejects.toThrow(
      new ConversionFailedError('Document conversion is not configured on this server')
    )
  })

  it('a format: error answer is a permanent ConversionFailedError', async () => {
    const converter = new RecordingConverter()
    converter.answer = async d => ({
      name: d.name,
      mimeType: 'application/pdf',
      format: 'error',
      error: 'corrupt',
    })
    await expect(
      convertToText(
        { converter },
        { name: 'b.pdf', contentType: 'application/pdf', blob: new Blob(['x']) }
      )
    ).rejects.toThrow('Conversion failed: corrupt')
  })

  it('the adapters refuse a missing runtime', async () => {
    expect(() =>
      createEmbeddingsClient({ provider: 'workers_ai', model: '@cf/baai/bge-m3', ai: null })
    ).toThrow('The AI binding is not configured')
    expect(() => createChatClient({ provider: 'workers_ai', ai: null })).toThrow(
      'The AI binding is not configured'
    )
    expect(() => createWorkersAiRerankClient({ ai: null })).toThrow(RerankError)
  })

  it('the reranker runs the Workers AI rerank model by default', async () => {
    const ai = new RecordingModelRuntime()
    await createWorkersAiRerankClient({ ai }).rerank('q', ['a', 'b'])
    expect(ai.runs.at(-1)?.model).toBe('@cf/baai/bge-reranker-base')
  })
})

// ---- The neutral side never names the binding ------------------------------------------------

const REPO = path.resolve(__dirname, '../../../..')
const ts_ = { match: /\.ts$/ }

/** kit-core's job handlers, each in the area that owns its job (kit-ai's are in the package). */
const CORE_JOB_HANDLERS = [
  'kit-core/activity/activity-record',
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
  kitFile('kit-mcp/tools'),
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
