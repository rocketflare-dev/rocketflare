/**
 * `search_knowledge` — every agent's read access to the tenant's knowledge base: the same
 * hybrid `searchChunks` the `/search` page uses, bound to the run's `AccessScope` — the run's
 * tenant AND the requesting person's group visibility, never a model-supplied one. A document the
 * requester may not read is not in the corpus this tool searches.
 *
 * The shape of the answer is the whole design here — a model can only reason about what the tool
 * hands back, so:
 *
 * - **Passages come back whole** (up to `PASSAGE_MAX_CHARS`, above the ~3 200-char chunk size)
 *   inside a total `RESPONSE_MAX_CHARS` budget. Truncating every hit to a snippet was the old
 *   behaviour and it starved the model: it saw a third of each passage and had no way to know.
 *   Anything the budget drops is REPORTED (`omitted`), never silently cut.
 * - **Hits are grouped by document and say where in it they sit**: `documentId` and title on the
 *   group, and per passage `passage` (n of `documentPassages`) plus `charOffset` — the exact
 *   `get_document` offset to read around the match. "Read more of this one" is then a mechanical
 *   next call, not a guess, and the model can attribute a claim to a place, not just a file.
 * - **The ranking is nearest-neighbour, not a relevance threshold.** Dense search always returns
 *   the closest passages, so an off-topic query gets the least-unrelated ones rather than nothing.
 *   Every non-empty answer therefore carries `note`, telling the model to judge the text and
 *   discard passages that do not answer the question — the alternative, an arbitrary score cut-off
 *   over an uncalibrated RRF score, would hide good hits as readily as bad ones.
 * - **An empty result is still information**: the answer carries the documents that DO exist
 *   (`knowledgeBase`), so the model re-queries with the right vocabulary instead of concluding the
 *   knowledge base is empty. `list_documents` (`list-documents.ts`) is the same view on demand.
 *
 * `get_document` (`get-document.ts`) reads what search found; `buildAgentTools` in `index.ts` is
 * what the runtime puts on `ctx.tools`.
 */
import { KNOWLEDGE_TOOLS, SEARCH_MAX_LIMIT } from '@rocketflare/shared/ai/embeddings'
import type { FactHitGroup } from '@rocketflare/shared/ai/knowledge-facts'
import type { GroupRef } from '@rocketflare/shared/groups'
import type { Actions, Subjects } from '@rocketflare/shared/permissions'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import { z } from 'zod'
import type { AppConfig } from '../../../../config'
import type { Database } from '../../../../db/client'
import type { DomainRoles } from '../../../../permissions/domains'
import type { Platform } from '../../../../platform/types'
import type { AccessScope } from '../../access'
import type { Tool } from '../../ai/agent-loop'
import { AiNotConfiguredError } from '../../ai/errors'
import { searchKnowledgeChunks } from '../../ai/retrieval'
import { FACTS_NOTE, factsForQuery } from '../../knowledge/lookup'
import { type KnowledgeBaseEntry, listKnowledgeDocuments } from './list-documents'

export const SEARCH_KNOWLEDGE_TOOL = KNOWLEDGE_TOOLS.search
/**
 * Per passage: a whole ~3 200-char chunk fits, but no more. The budgets below are the compromise
 * between "the model can actually read the material" and "the transcript stays inside a small
 * model's context": the zero-key floor is Workers AI Mistral Small, and a tool result of
 * ~4 000 tokens per turn compounds over a loop until the next call stalls. Raise them for a
 * long-context provider; do not raise them and keep the Workers AI floor.
 */
export const PASSAGE_MAX_CHARS = 3_400
/** Total passage text in one answer (~2 200 tokens) — hits past it are dropped and reported. */
export const RESPONSE_MAX_CHARS = 9_000
/** Passages per call when the model does not say. */
export const SEARCH_KNOWLEDGE_DEFAULT_LIMIT = 8
/** Documents listed back when a search finds nothing, so the model can re-aim. */
export const EMPTY_RESULT_DOCUMENTS = 20

export const searchKnowledgeInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .describe('What to look for, in natural language — a question or a phrase, not keywords'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SEARCH_MAX_LIMIT)
    .optional()
    .describe(
      `How many passages to return (default ${SEARCH_KNOWLEDGE_DEFAULT_LIMIT}, max ${SEARCH_MAX_LIMIT})`
    ),
  documentId: z
    .string()
    .uuid()
    .optional()
    .describe('Search inside ONE document only — a documentId from an earlier result'),
})
export type SearchKnowledgeInput = z.infer<typeof searchKnowledgeInputSchema>

/** One matching passage, whole unless it exceeded `PASSAGE_MAX_CHARS`. */
export interface SearchKnowledgePassage {
  /** 1-based position in the fused ranking (1 = best match). */
  rank: number
  /** Which passage of the document this is, 1-based (`passage of totalPassages`). */
  passage: number
  /** Character offset of this passage in the document — pass it to get_document to read around it. */
  charOffset: number | null
  /** The headings the passage sits under (`Pricing › Annual plans`) — absent when none. */
  section?: string
  /** Page of the source document — absent when unknown. */
  page?: number
  score: number
  text: string
  /** Set when the passage was longer than the per-passage budget — read the rest with get_document. */
  truncated?: true
}

/** Hits for one document, in rank order. */
export interface SearchKnowledgeDocument {
  documentId: string
  title: string
  /** Passages this document is split into, so `passage 3` reads as "3 of 12". */
  totalPassages: number
  /**
   * Set for a PLATFORM document (the app's own guide, shared by every workspace): it is not in
   * this workspace's knowledge base, so `get_document` cannot open it — the passages are all of it
   * the model can read.
   */
  platform?: true
  matchingPassages: number
  passages: SearchKnowledgePassage[]
}

/** What the tool hands back to the model (JSON-encoded). */
export interface SearchKnowledgeResult {
  query: string
  /** Documents with at least one matching passage, best match first. */
  documents: SearchKnowledgeDocument[]
  passagesReturned: number
  /** Always present with results: the ranking is nearest-neighbour, so relevance is the model's call. */
  note?: string
  /** Passages that matched but did not fit the answer budget — narrow the query or ask again. */
  omitted?: number
  /** What to do next, in one sentence — present when the result needs a follow-up. */
  hint?: string
  /** Only when nothing matched: what the knowledge base actually holds. */
  knowledgeBase?: KnowledgeBaseEntry[]
  /**
   * Knowledge facts (D43) about the entities the query names — present only for a tenant with
   * the `knowledge-facts` flag and when the query mentions a known entity.
   */
  facts?: FactHitGroup[]
  /** How to state `facts` — present with them. */
  factsNote?: string
}

/** The slice of `AgentContext` the tools need — structural so tests pass `{ db, cfg, env, scope }`. */
/**
 * Who is behind a tool call, as the caller already knows it: the person's role in the tenant, the
 * admin-level flag (owner, admin, support or a global admin — the same test the request context
 * uses) and their groups with the name of each group's type. Their OWN facts, read-only; a tool
 * uses them to scope (a semantic layer's security context), never to grant.
 */
export interface ToolRequester {
  userId: string
  /** The TENANT role. A unit's own role is `ToolCtx.unitRole`, which a domain grant may raise. */
  role: MembershipRole | null
  /** Admin-level in the TENANT (owner, admin, support or a global admin). */
  isAdmin: boolean
  groups: readonly GroupRef[]
  /** Per-unit roles raised by domain grants; absent or `{}` = the tenant role everywhere. */
  domainRoles?: DomainRoles
  /**
   * The units this person may open (`AuthContext.domains`) — present only when some installed
   * unit is closed to them, restricted to groups or turned off. Absent = every unit is open. Only
   * these units' tools and knowledge sources reach their chat, agent runs and MCP client.
   */
  domains?: readonly string[]
}

export interface AgentToolContext {
  db: Database
  cfg: AppConfig
  /**
   * The invocation's bindings, handed through untouched to a plugin's tools (`toolCtx(ctx).env`).
   * Kit tools never read a binding from it: they use `platform`.
   */
  env: object
  /** What the kit's tools run on: the hosted models (knowledge search's embedder and reranker). */
  platform: Pick<Platform, 'ai'>
  /**
   * What this run may READ — the tenant AND the requesting person's groups. Built at EXECUTE
   * time from `agent_runs.requestedByUserId`, not snapshotted at enqueue, so a run started before
   * someone left a group does not read on their old access. A run with no requesting user
   * ("system") gets tenant-visible documents only.
   */
  scope: AccessScope
  /**
   * The requester's CASL grant, from their current membership. A plugin gates a tool on it
   * (`ctx.can('manage', SUBJECT)`); `scope.bypass` is row visibility and answers a different
   * question. Absent, or a run with no requester: every check is `false`.
   */
  can?: (action: Actions, subject: Subjects) => boolean
  /**
   * Ceiling on one `get_document` window, in characters — the CALLER's budget, not the tool's.
   * Absent means the agent-run ceiling (`GET_DOCUMENT_MAX_CHARS`); the chat path passes far less,
   * because there a tool result shares one context window with the whole thread.
   */
  maxDocumentChars?: number
  /**
   * URLs the requester wrote (`./requester-urls.ts`): the chat person's own messages, or a run's
   * input when a person submitted it. Absent = none — a tool that fetches the web then reads only
   * URLs its own search returned.
   */
  requesterUrls?: ReadonlySet<string>
  /**
   * The reader's effective feature flags, when the caller already has them (chat: the request's
   * `auth.features`). Absent: `buildAgentTools` reads the tenant's.
   */
  features?: readonly string[]
  /** The person behind the call (`ToolRequester`); absent for a run nobody started. */
  requester?: ToolRequester
  /**
   * For work nobody requested (a system run): the units turned off for the tenant, whose tools and
   * knowledge sources stay out. A requester's own `domains` already leave them out, so this is
   * read only without one.
   */
  unitsOff?: ReadonlySet<string>
  /**
   * The unit whose `tools(ctx)` builder this context was handed to — stamped by `pluginTools`, so
   * `toolCtx(ctx).unitRole` is the requester's role in THAT unit. Absent for core tools.
   */
  unitId?: string
}

export interface SearchKnowledgeToolOptions {
  /**
   * PLATFORM sources this reader's search also covers — the union of the installed plugins'
   * `knowledgeSources(scope)`, computed by `buildAgentTools`. Absent or empty = the workspace's
   * own documents only, exactly as before.
   */
  platformSources?: readonly string[]
  /** Add the `facts` block (the tenant has the `knowledge-facts` flag). */
  facts?: boolean
}

export function searchKnowledgeTool(
  ctx: AgentToolContext,
  options: SearchKnowledgeToolOptions = {}
): Tool<SearchKnowledgeInput> {
  const platformSources = options.platformSources?.length ? options.platformSources : undefined
  return {
    name: SEARCH_KNOWLEDGE_TOOL,
    mcp: { title: 'Search the knowledge base' },
    description: `Search this workspace's knowledge base — everything people uploaded or pasted — and get back the matching PASSAGES in full, grouped by the document they came from and located within it (\`passage\` n of \`totalPassages\`, and a \`charOffset\` you can hand to get_document to read around the match). Results are the CLOSEST passages, not a relevance filter: read them and discard any that do not answer the question, then search again with different wording. Use it before answering any question about the organisation's own material. Narrow to one document with \`documentId\`, read a whole document with \`get_document\`, or see what exists with \`list_documents\`. When nothing matches, the answer lists the documents that do exist so you can re-aim.${options.facts ? ' When the query names a known entity, the answer also carries `facts` about it, each with a `state`: when two facts are `conflicting`, or passages give different values, the sources disagree — say so and give each value with its document, never pick one silently.' : ''}`,
    schema: searchKnowledgeInputSchema,
    // The query goes to the app's own embeddings model and reranker, which are part of the app,
    // not outside it: nothing leaves the organisation.
    egress: false,
    readsContent: true,
    async handler(input) {
      let hits: Awaited<ReturnType<typeof searchKnowledgeChunks>>['hits']
      try {
        ;({ hits } = await searchKnowledgeChunks(ctx.db, ctx.cfg, ctx.platform, ctx.scope, {
          query: input.query,
          limit: input.limit ?? SEARCH_KNOWLEDGE_DEFAULT_LIMIT,
          documentId: input.documentId,
          ...(platformSources ? { platformSources } : {}),
        }))
      } catch (err) {
        if (err instanceof AiNotConfiguredError) {
          return JSON.stringify({
            query: input.query,
            error: 'knowledge_search_unavailable',
            hint: 'This workspace has no embeddings provider configured, so the knowledge base cannot be searched. Answer from the information you were given and say the knowledge base could not be consulted.',
          })
        }
        throw err
      }

      // Spend the budget in rank order: a low-ranked passage is dropped whole and counted.
      const byDocument = new Map<string, SearchKnowledgeDocument>()
      let spent = 0
      let omitted = 0
      let passagesReturned = 0
      for (const hit of hits) {
        const truncated = hit.text.length > PASSAGE_MAX_CHARS
        const text = truncated ? `${hit.text.slice(0, PASSAGE_MAX_CHARS)}…` : hit.text
        if (spent + text.length > RESPONSE_MAX_CHARS && passagesReturned > 0) {
          omitted += 1
          continue
        }
        spent += text.length
        passagesReturned += 1
        const doc = byDocument.get(hit.documentId) ?? {
          documentId: hit.documentId,
          title: hit.title,
          totalPassages: hit.documentPassages,
          ...(hit.platform ? { platform: true as const } : {}),
          matchingPassages: 0,
          passages: [],
        }
        doc.matchingPassages += 1
        doc.passages.push({
          rank: hit.rank,
          passage: hit.seq + 1,
          charOffset: hit.charOffset,
          ...(hit.headingPath ? { section: hit.headingPath } : {}),
          ...(hit.page !== null ? { page: hit.page } : {}),
          score: Number(hit.score.toFixed(4)),
          text,
          ...(truncated ? { truncated: true as const } : {}),
        })
        byDocument.set(hit.documentId, doc)
      }

      const result: SearchKnowledgeResult = {
        query: input.query,
        documents: [...byDocument.values()],
        passagesReturned,
      }
      if (passagesReturned > 0) {
        result.note =
          'These are the closest passages to the query, not a relevance filter — read them and ignore any that do not answer the question. If none do, search again with different wording before concluding the knowledge base does not cover it.'
      }
      if (omitted > 0) {
        result.omitted = omitted
        result.hint = `${omitted} further passage(s) matched but did not fit this answer — ask a narrower question, or read a document from its passage's charOffset with get_document.`
      }
      if (!result.hint && [...byDocument.values()].some(d => d.platform)) {
        result.hint =
          'Documents marked platform are the app’s own guide, shared by every workspace — get_document cannot open them; quote the passages shown.'
      }
      const cut = [...byDocument.values()].flatMap(d => d.passages).some(p => p.truncated)
      if (cut && !result.hint) {
        result.hint =
          'A passage was longer than the budget and was cut — read the rest with get_document at its charOffset.'
      }
      if (options.facts) {
        const facts = await factsForQuery(ctx.db, ctx.scope, input.query)
        if (facts.length > 0) {
          result.facts = facts
          result.factsNote = FACTS_NOTE
        }
      }
      if (passagesReturned === 0 && !result.facts) {
        const knowledgeBase = await listKnowledgeDocuments(ctx, { limit: EMPTY_RESULT_DOCUMENTS })
        result.knowledgeBase = knowledgeBase.documents
        result.hint =
          knowledgeBase.total === 0
            ? 'The knowledge base is empty — nothing has been indexed for this workspace. Say so rather than answering from general knowledge.'
            : 'Nothing matched. Try the wording used in the document titles listed here, a broader phrase, or read a likely document with get_document.'
      }
      return JSON.stringify(result)
    },
  }
}
