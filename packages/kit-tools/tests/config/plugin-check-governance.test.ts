/**
 * Plugin check's governance half (`../../src/plugins/internal/plugin-lib.mjs`): the trifecta
 * (`fail`), an `mcp.withoutApproval` that does not hold (`fail`) and an agent's ceiling (`warn`) under the ids the plugin matrix counts, and the trifecta
 * read statically from the `defineTool` calls of a builder the stub context could not call.
 */

import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { chatContextFindings, untiedContextTools } from '../../src/dev/tool-egress'
import {
  declaredToolEgress,
  governanceProblems,
  staticTrifectaFindings,
} from '../../src/plugins/internal/plugin-lib.mjs'

describe('plugin check — governance', () => {
  it('fails a trifecta and warns for an agent ceiling, under the ids the matrix counts', () => {
    const problems = governanceProblems({
      governance: [
        { kind: 'trifecta', unit: 'web', unitKind: 'plugin', message: 'm' },
        { kind: 'autonomy', unit: 'sales', unitKind: 'domain', agent: 'sales.q', message: 'n' },
        { kind: 'mcp_approval', unit: 'web', unitKind: 'plugin', tool: 'post', message: 'o' },
      ],
    })
    expect(problems.map(p => [p.severity, p.id, p.file])).toEqual([
      ['fail', 'web:trifecta', 'apps/web/src/plugins/web/'],
      ['warn', 'sales:autonomy:sales.q', 'apps/web/src/sales/'],
      ['fail', 'web:mcp-approval:post', 'apps/web/src/plugins/web/'],
    ])
    expect(governanceProblems(null)).toEqual([])
  })

  it('fails a chat context that lists a tool nobody has, unless a declaration shows it', () => {
    const context = (kind: string, tools?: string[]) => ({ kind, ...(tools && { tools }) })
    const units = [
      {
        id: 'decks',
        kind: 'plugin',
        chatContexts: [
          context('decks.deck', ['deck_read', 'deck_raed', 'web_search']),
          context('decks.deck'),
          context('other.deck'),
        ],
      },
    ]
    const governance = chatContextFindings(units as never, new Set(['deck_read']))
    expect(governanceProblems({ governance }).map(p => [p.severity, p.id])).toEqual([
      ['fail', 'decks:chat-context:deck_raed'],
      ['fail', 'decks:chat-context:web_search'],
      ['fail', 'decks:chat-context:decks.deck'],
      ['fail', 'decks:chat-context:other.deck'],
    ])
    expect(governanceProblems({ governance }, webDeclarations()).map(p => p.id)).not.toContain(
      'decks:chat-context:web_search'
    )
  })

  it('warns of a tool that acts in a chat context with nothing to tie it to the open record', () => {
    const tool = (name: string, field: string, extra: object = {}) => ({
      name,
      egress: false,
      sideEffects: true,
      schema: z.object({ [field]: z.string() }),
      ...extra,
    })
    const context = (name: string, extra: object = {}) => ({
      kind: `decks.${name}`,
      ref: z.object({ deckId: z.string() }),
      ...extra,
    })
    const names = (chatContexts: object[]) =>
      governanceProblems({
        governance: untiedContextTools(
          [{ id: 'decks', kind: 'plugin', chatContexts }] as never,
          [
            {
              unit: { id: 'decks' },
              tools: [
                tool('deck_edit', 'deckId'),
                tool('deck_drop', 'id'),
                tool('deck_move', 'id', { ownContextCheck: 'compares id with the open deck' }),
                tool('deck_read', 'id', { sideEffects: false }),
                tool('deck_either', 'x', {
                  schema: z.union([z.object({ a: z.string() }), z.object({ deckId: z.string() })]),
                }),
              ],
            },
            { unit: { id: 'mail' }, tools: [tool('mail_send', 'to')] },
          ] as never
        ),
      }).map(p => [p.severity, p.id])
    // Its unit's own, where it lists none; its list, whoever's; nothing that acts when it only reads.
    expect(names([context('deck')])).toEqual([['warn', 'decks:chat-context-tie:deck_drop']])
    expect(names([context('deck', { tools: ['deck_edit', 'mail_send'] })])).toEqual([
      ['warn', 'decks:chat-context-tie:mail_send'],
    ])
    expect(names([context('deck', { readOnly: true })])).toEqual([])
  })

  // A builder that reads its settings row before it builds throws under the stub context (as a
  // web-fetching plugin does), so the values show none of its tools: its defineTool calls are
  // judged instead, so the trifecta check does not miss it.
  const webSource = `
    export const search = defineTool({ name: 'web_search', egress: true, readsContent: false, schema })
    export const fetchPage = defineTool({ name: 'web_fetch', egress: true, schema })
  `
  const webDeclarations = () => [
    { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(webSource) },
  ]

  it('judges the trifecta from the defineTool calls of a builder the stub could not call', () => {
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [{ kind: 'plugin', unit: 'web', error: 'no database' }],
      governance: [],
    }
    const findings = staticTrifectaFindings(report, webDeclarations())
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ kind: 'trifecta', unit: 'web', unitKind: 'plugin' })
    expect(findings[0]?.message).toMatch(/web_fetch/)
    expect(governanceProblems(report, webDeclarations()).map(p => [p.severity, p.id])).toEqual([
      ['fail', 'web:trifecta'],
    ])
  })

  it('reads a source rule and a recorded acceptance off the defineTool calls', () => {
    const source = `
      defineTool({ name: 'web_search', egress: true, readsContent: true,
        egressAccepted: 'the query goes to the search provider', schema })
      defineTool({ name: 'fetch_page', egress: true, readsContent: true,
        egressGuard: { urlInput: 'url', urlFrom: ['user', WEB_SEARCH_TOOL] }, schema })
      defineTool({ name: 'empty', egress: true, egressAccepted: '', schema })
    `
    expect(declaredToolEgress(source).map(t => [t.name, t.answered])).toEqual([
      ['web_search', true],
      ['fetch_page', true],
      ['empty', false],
    ])
    const declarations = [
      { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(source) },
    ]
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [{ kind: 'plugin', unit: 'web', error: 'no database' }],
      governance: [],
    }
    // Only the acceptance with no reason is left to break it.
    expect(staticTrifectaFindings(report, declarations)[0]?.message).toMatch(/\(empty\)/)
  })

  it('reports a statically read egress tool that meets content only in chat’s set', () => {
    const source = `defineTool({ name: 'hook_post', egress: true, readsContent: false, schema })`
    const declarations = [
      { pluginId: 'hook', kind: 'plugin', file: 'h.ts', tools: declaredToolEgress(source) },
    ]
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [],
      governance: [],
    }
    expect(staticTrifectaFindings(report, declarations)[0]?.message).toMatch(/chat's/)
    // With nothing anywhere that returns content, there is no trifecta to report.
    expect(staticTrifectaFindings({ tools: [], unreadable: [] }, declarations)).toEqual([])
  })

  it('is quiet where approval gates the egress, or the value check already judged the unit', () => {
    const approved = `defineTool({ name: 'web_fetch', egress: true, requiresApproval: true, schema })`
    const declarations = [
      { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(approved) },
    ]
    const report = { tools: [], unreadable: [], governance: [] }
    expect(staticTrifectaFindings(report, declarations)).toEqual([])
    const judged = {
      tools: [{ kind: 'plugin', unit: 'web', tool: 'web_fetch', egress: true }],
      unreadable: [],
      governance: [{ kind: 'trifecta' as const, unit: 'web', message: 'm' }],
    }
    expect(staticTrifectaFindings(judged, webDeclarations())).toEqual([])
  })
})
