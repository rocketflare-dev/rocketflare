---
breaking: false
migrations:
  - "knowledge_facts gains a partial index on (tenant_id, value_ref)"
  - "tenant_feature_overrides gains source ('platform' by default)"
  - "documents gains facts_read_hash, facts_read_with and facts_queued_at"
  - "documents gains written_at, filled from created_at in 0088"
  - "knowledge_facts gains valid_from_set (false by default)"
  - "knowledge_facts gains set_by and decision (null)"
  - "0087 also marks the documents that hold facts as read"
  - "0087 also repairs facts that name a merged or promoted entity"
areas: [api, shared, ui, db, docs]
touches_surfaces: [feature-knowledge]
requires_surfaces: []
manual: true
exports:
  - row: kit-contracts/./ai/knowledge-facts#DocumentFactGroup
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#Fact
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#KnowledgeReviewItem
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#entityCardSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#factReviewResponseSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#knowledgeReviewListSchema
    change: compatible
  - row: kit-contracts/./routes/knowledge#entityCardRoute
    change: compatible
  - row: kit-contracts/./routes/knowledge#listKnowledgeReviewRoute
    change: compatible
  - row: kit-ui/./hooks/useKnowledge#useEntityCard
    change: compatible
  - row: kit-ai/./knowledge/documents/documents#getDocument
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#toDocument
    change: compatible
  - row: kit-contracts/./ai/embeddings#documentFacetsSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#documentListQuerySchema
    change: compatible
  - row: kit-contracts/./routes/documents#documentFacetsRoute
    change: compatible
  - row: kit-contracts/./routes/documents#getDocumentRoute
    change: compatible
  - row: kit-ui/./hooks/useDocuments#DOCUMENT_POLL_MS
    change: compatible
  - row: kit-ui/./hooks/useDocuments#DocumentsFilters
    change: compatible
  - row: kit-ui/./hooks/useDocuments#documentQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useDocument
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useDocumentFacets
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#FactHit
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#FactHitGroup
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#chatEntityCardSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#entityCardsFromFactGroups
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#mentionedFactsResponseSchema
    change: compatible
  - row: kit-contracts/./routes/knowledge#mentionedFactsRoute
    change: compatible
  - row: kit-ui/./hooks/useKnowledge#useMentionedFacts
    change: compatible
  - row: kit-ai/./knowledge/documents/documents#listDocuments
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#KnowledgeEntitySummary
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#documentFactsResponseSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#knowledgeEntityListSchema
    change: compatible
  - row: kit-contracts/./routes/documents#listDocumentsRoute
    change: compatible
  - row: kit-contracts/./routes/knowledge#documentFactsRoute
    change: compatible
  - row: kit-contracts/./routes/knowledge#listKnowledgeEntitiesRoute
    change: compatible
  - row: kit-ui/./components/knowledge/FactParts#FactDoubt
    change: compatible
  - row: kit-ui/./hooks/useDocuments#documentsQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useDocuments#documentsResponseSchema
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useDocuments
    change: compatible
  - row: kit-ui/./hooks/useKnowledge#useDocumentFacts
    change: compatible
  - row: kit-ui/./hooks/useKnowledge#useKnowledgeEntities
    change: compatible
  - row: kit-agents/./schema#agentRunDecisions
    change: compatible
  - row: kit-ai/./config#aiConfig
    change: compatible
  - row: kit-ai/./knowledge/schema#documents
    change: compatible
  - row: kit-ai/./knowledge/schema#knowledgeValueJudgements
    change: compatible
  - row: kit-ai/./knowledge/unit#kitKnowledgeUnit
    change: compatible
  - row: kit-ai/./schema#documents
    change: compatible
  - row: kit-ai/./schema#knowledgeValueJudgements
    change: compatible
  - row: kit-contracts/./ai/agui#kitCustomPayloadSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#LookupFactsResult
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./identity/auth#sessionResponseSchema
    change: compatible
  - row: kit-contracts/./plugins/api#FeatureDefinition
    change: compatible
  - row: kit-contracts/./registry/agents#AGENT_RUN_EVENT_DATA
    change: compatible
  - row: kit-contracts/./registry/agents#buildAgentContracts
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./registry/features#CORE_FEATURE_FLAGS
    change: compatible
  - row: kit-contracts/./registry/features#FeatureFlagEvaluationBase
    change: compatible
  - row: kit-contracts/./registry/features#buildFeatureContracts
    change: compatible
  - row: kit-contracts/./registry/jobs#CORE_JOB_VARIANTS
    change: compatible
  - row: kit-contracts/./registry/jobs#buildJobSchemas
    change: compatible
  - row: kit-contracts/./registry/jobs#knowledgeExtractPayloadSchema
    change: compatible
  - row: kit-contracts/./routes/admin#enterSupportRoute
    change: compatible
  - row: kit-contracts/./routes/admin#leaveSupportRoute
    change: compatible
  - row: kit-contracts/./routes/admin#listFlagOverridesRoute
    change: compatible
  - row: kit-contracts/./routes/agents#getAgentRunRoute
    change: compatible
  - row: kit-contracts/./routes/invitations#acceptInvitationRoute
    change: compatible
  - row: kit-contracts/./routes/session#devLoginRoute
    change: compatible
  - row: kit-contracts/./routes/session#getSessionRoute
    change: compatible
  - row: kit-contracts/./routes/session#selectTenantRoute
    change: compatible
  - row: kit-core/./http/types#AuthContext
    change: compatible
  - row: kit-core/./schema#tenantFeatureOverrides
    change: compatible
  - row: kit-sdk/./schema-symbols#documents
    change: compatible
  - row: kit-sdk/./ui-kit#NavGuard
    change: compatible
  - row: kit-sdk/./ui-wiring#NavGuard
    change: compatible
  - row: kit-testkit/./fixtures/knowledge-facts#seedDocument
    change: compatible
  - row: kit-testkit/./fixtures/knowledge-facts#seedFact
    change: compatible
  - row: kit-testkit/./integration#makeSession
    change: compatible
  - row: kit-ui/./hooks/useAuth#sessionQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useFeatureFlags#useFlagOverrides
    change: compatible
  - row: kit-ui/./hooks/useInvitations#useAcceptInvitation
    change: compatible
  - row: kit-ui/./hooks/useNavGuard#NavGuard
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#ingestFile
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#ingestText
    change: compatible
  - row: kit-ai/./knowledge/facts/facts-admin#reviewFactAs
    change: compatible
  - row: kit-ai/./knowledge/schema#knowledgeFacts
    change: compatible
  - row: kit-ai/./schema#knowledgeFacts
    change: compatible
  - row: kit-cli/./commands/docs#runDocsIngest
    change: compatible
  - row: kit-cli/./commands/facts#runFactsSettle
    change: compatible
  - row: kit-contracts/./ai/embeddings#documentSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#ingestDocumentResponseSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#ingestTextRequestSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#retryDocumentResponseSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#searchResponseSchema
    change: compatible
  - row: kit-contracts/./ai/embeddings#uploadDocumentFieldsSchema
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#FactReviewAction
    change: compatible
  - row: kit-contracts/./ai/knowledge-facts#factReviewRequestSchema
    change: compatible
  - row: kit-contracts/./routes/documents#ingestDocumentRoute
    change: compatible
  - row: kit-contracts/./routes/documents#retryDocumentRoute
    change: compatible
  - row: kit-contracts/./routes/documents#searchDocumentsRoute
    change: compatible
  - row: kit-contracts/./routes/documents#setDocumentVisibilityRoute
    change: compatible
  - row: kit-contracts/./routes/knowledge#reviewFactRoute
    change: compatible
  - row: kit-sdk/./knowledge#PluginIngestFileInput
    change: compatible
  - row: kit-sdk/./knowledge#PluginIngestTextInput
    change: compatible
  - row: kit-ui/./components/knowledge/FactParts#FactItem
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useIngestText
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useRetryDocument
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useSearch
    change: compatible
  - row: kit-ui/./hooks/useDocuments#useUploadDocument
    change: compatible
  - row: kit-ui/./hooks/useGroups#useSetDocumentVisibility
    change: compatible
  - row: kit-ui/./hooks/useKnowledge#useReviewFact
    change: compatible
---

## What changed

Where knowledge facts are on, an organisation's admin sees them in Settings, may turn them off there and can have the documents already stored read, Cloudflare's Clef answers an agent's typed questions without a key, search ranks long passages better, an agent can ask which records name a person, and Agents moves from the side nav into Settings.

- Settings has a Knowledge heading with a Facts page, where the flag is on in Admin: what facts are collected about, what they cost, and a switch for whoever holds `manage AiConfig` to turn them off for their organisation and on again. An organisation cannot turn on what Admin has off, and does not see the page. The routes are `GET /api/ai/knowledge` and `PUT /api/ai/knowledge/facts`.
- The same page reads the documents stored before facts were on, after a confirmation that names how many. The route is `POST /api/ai/knowledge/facts/read`, the job `knowledge.backfill`, and the daily cap holds.
- "Read all again" there reads every document again, after naming how many and the likely cost. "Read again" on a document's Facts tab reads that one, for whoever may edit it (`POST /api/knowledge/documents/:id/facts/read`).
- The documents list is one line per document, with search, filters (kind, who added it, state) and sorting, and says while documents are being indexed or read for facts. `GET /api/ai/documents` answers `progress`, each item's `owner` and, while facts are on, `facts` (read or not, how many, how many need a person); `GET /api/ai/documents/:id` answers `facts` too. An app that edited `routes/ai-documents.ts` passes `reading` to both and returns `progress`.
- The Knowledge pages use the full width. Something's page shows one line per fact, with the passages and buttons in a pane beside the list; To review puts the two sides next to each other. Paste text and Upload file are buttons above the documents.
- The Facts view opens with a box for each kind of thing, how many there are and what links the kinds; choosing one shows its table, whose columns are that kind's own facts. An entity's page opens with what it names and what names it, each a link to its own page. The routes are `GET /api/knowledge/map` and `GET /api/knowledge/entities/:type/:id/connections`, and `GET /api/knowledge/entities` answers `columns` when one `type` is asked for. An app that rewrote `routes/knowledge.ts` adds both handlers.
- Where several values do not disagree, the pages lead with the one a person confirmed.
- `pnpm dev` says so when `APP_URL` in `.dev.vars` names another port than the app runs on: uploads then went to the wrong address.
- Chat, agents and MCP are told which values a person rejected, or a later one replaced (`settled` in `lookup_facts` and `search_knowledge`). Before, a passage that still said a rejected value was reported as a disagreement. The chat prompt says so too: an app or organisation that overrides it adds the sentence on `settled` from the default.
- The facts card under an answer has one line per fact, says once what several documents say, and marks what a person confirmed.
- A document counts as not read when the fact types, or the model that reads them, changed since it was read. Nothing is read by itself.
- Reading unchanged text again keeps a fact a person confirmed or rejected, even when the new reading misses it. It used to be deleted.
- On Workers AI, with no model chosen, facts are read by DeepSeek V4.1 Flash at low effort and no longer by GLM 4.7 Flash, which often found none. Cloudflare lists it at about five times the price per input token and three times per output token.
- Seven Workers AI models that Cloudflare withdrew on 20 November 2026 are gone from the pickers: DeepSeek V4 Flash and V4 Pro, Kimi K2.6 and K2.7 Code, Nemotron 3 120B, GLM 5.2 and GLM 5.3 Flash. Settings → AI says so on a stored configuration that names one, with a model to move to. DeepSeek V4.1 Flash is new in the picker.
- `ctx.decide` and the facts judge now ask Cloudflare's Clef through the `AI` binding when there is no TypeSafe key, instead of the chat model. It is billed as Workers AI use. An organisation's decisions row, a TypeSafe key and a model assigned to `agent-decide` or `knowledge-decide` still come first, and a call with `privacy: 'strict'` or `requireConfigured` never reaches it.
- A decision Clef answered has `method: 'clef'`, a third value beside `typesafe` and `llm_self_report`.
- `ctx.decide.sift` on Jev or Clef sends one request an item, and is still recorded as one decision.
- A unit's settings tab joins the Knowledge heading with `group: 'Knowledge'`.
- `FeatureDefinition.organisationMayOptOut` lets an organisation's own admins turn a flag off for themselves. Only `knowledge-facts` sets it. A settings tab's guard for such a flag is `{ featureOffered: '<key>' }`.
- In a single-tenant app, setting a flag's state in Admin clears the organisation's own choice.
- Agents is a section of Settings, under AI. `/agents` and every address below it stay, for the same people: a member without Settings still opens a run from Home or a notification.
- The count of questions waiting on you moves from Agents to Settings in the side nav, and to Agents inside it.
- Workers AI's reranker ignored the end of a long passage. It now scores one in parts, which costs a few more tokens a search.
- Merging or promoting a knowledge entity now also moves the facts that name it, so two sides that name one person stop disagreeing.
- `lookup_facts` also answers `referencedBy`, the facts that name the entity it found, one step back and only from documents the reader may see.
- `lookup_facts` with `asOf` failed on the `postgres` driver.
- A document has a date it was written (`documents.written_at`), and facts are dated by it. It is "Written" when uploading or pasting and on the document's own page, `writtenOn` on both routes, `PUT /api/ai/documents/:id/written`, `rf docs ingest --written`, and `writtenAt` for a plugin's `ingestDocument` and `ingestDocumentFile`. With none given it is the day the document arrived. A synced item whose text changed takes the new day; before, facts kept the day it was first added. Changing the date moves the document's facts and marks it as not up to date with them.
- `POST /api/knowledge/facts/:id/review` takes the action `replace`, with an optional `since`, and the CLI has `rf facts replace <id> --since`: of two values that disagree, this one is true now and the others were until then. The old value keeps its history, and comes back if the new one is rejected.
- A fact can be changed by hand: whoever may settle it presses Change on its page or on To review, types the value (a date, an amount of money, a name or a choice, as the fact is declared) and says whether the old one was never right or was right until a day. Sources that disagree are settled with the same form, and the "Use this one" and "Not right" buttons are gone from both pages. The pages say who set a value, and Undo takes back the last decision on a fact. A document that says something else later goes to To review; reading an old one again never undoes the change. The actions are `change` and `undo` on `POST /api/knowledge/facts/:id/review`, and chat, agents and MCP are told who set a value (`setBy`).
- The CLI has `facts change <id> <value> [--since <date>]` and `facts undo <id>`.
- How to choose and describe the facts an app collects is a rule of its own, `.claude/rules/kit/knowledge-facts.md`, which loads with a domain's `entity-types.ts`.
- `pnpm eval` scores `knowledge · facts` for the entity types an app registers, when its corpus names them. Before, only the kit's sample types were read.
- Search has no filter that lists every document or every source. The answer of `POST /api/ai/documents/search` carries `documents`, so the results name documents beyond the first page. `sourceOptions` is deprecated.

## How to apply

- An app with documents already stored: copy the `UPDATE` at the end of the kit's `apps/web/migrations/0088_kit-document-dates.sql` into the generated migration, or every stored document counts as written on the day of the upgrade. <!-- applies: always -->
- An app that edited `apps/web/src/ui/pages/knowledge/EntityPage.tsx` passes `fields={card.fields}` to `FactOverview`, or every value is typed as text. <!-- applies: edited apps/web/src/ui/pages/knowledge/EntityPage.tsx -->
- An app that edited `apps/cli/src/cli.ts` adds the `facts change` and `facts undo` commands from the kit's. <!-- applies: edited apps/cli/src/cli.ts -->
- Entity types kept in another file than `entity-types.ts`: name it so, and the rule on designing them loads with it. <!-- applies: info -->
- A sync that knows when its item was last changed passes `writtenAt`. <!-- applies: info -->
- An app that rewrote `routes/ai-documents.ts` adds `PUT /:id/written`, and one that rewrote `routes/knowledge.ts` passes the whole review body to `reviewFactAs`. <!-- applies: edited apps/web/src/api/routes/knowledge.ts -->

- Generate and apply the migration: it adds one index and eight columns. <!-- applies: always -->
- An app that uses knowledge facts and has merged or promoted entities: copy the first two `UPDATE` statements of the kit's `apps/web/migrations/0087_kit-knowledge-facts.sql` into the generated migration, after its `CREATE INDEX`. They are safe to run twice. <!-- applies: exists apps/web/src/ui/pages/knowledge -->
- An app that has knowledge facts on: copy the last `UPDATE` of the kit's `apps/web/migrations/0087_kit-knowledge-facts.sql` too, or every document that already has facts is offered for reading again. <!-- applies: exists apps/web/src/ui/pages/knowledge -->
- An app that compares a `ctx.decide` probability with a threshold tuned on the chat model: check it again on Clef, or keep the chat model with `PLATFORM_DECISIONS_ENGINE = "chat"` in both tomls. <!-- applies: info -->
- A test that relied on the chat model answering a decision beside the `AI` stub: set `PLATFORM_DECISIONS_ENGINE: 'chat'` in its environment. <!-- applies: info -->
- Code that switches over every decision `method`, or every core job type, takes the new value. <!-- applies: info -->
- Release the app's CLI with the Worker: an older one refuses a run whose record holds a decision from Clef. <!-- applies: info -->
- To keep Agents in the side nav, put `KIT_NAV.agents` back in `apps/web/src/ui/nav.ts`; it works beside the Settings section. <!-- applies: info -->
- In the app's edited `apps/web/src/ui/nav.ts`, take `KIT_NAV.agents` out and give `KIT_NAV.settings` `activeOn: ['/agents']`, `badgeKey: 'agentsAwaiting'` and `badgeTone: 'warning'`, or leave both as they are to keep Agents there. <!-- applies: edited apps/web/src/ui/nav.ts; done: apps/web/src/ui/nav.ts badgeKey: 'agentsAwaiting' -->
- In the app's edited `apps/web/src/ui/App.tsx`, wrap the four `/agents` routes in `<Route element={<SettingsFrame />}>`, with `SettingsFrame` from `@/ui/pages/settings/SettingsFrame`. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx SettingsFrame -->
- A test of the app's own that finds Agents in the side nav: look for it in Settings. <!-- applies: info -->

- An organisation whose AI configuration or agent model names a withdrawn Workers AI model gets errors from it today: pick another in Settings → AI. <!-- applies: info -->
- An app that set its own model for `knowledge-extract` in the kit's code: drop that edit. <!-- applies: edited packages/kit-ai/src/prompts/internal/registry.ts -->

## Conflicts to expect

- `apps/web/src/ui/App.tsx` → the `/agents` routes are inside a layout route → keep the app's routes, wrap those four.
- `apps/web/src/ui/pages/settings/SettingsLayout.tsx` → takes `framed`, and two new sections → take the kit's, and re-make the app's edit.

## Verify

- Settings → AI names what answers decisions.
- Open Settings → Agents and Settings → Facts as an admin, and `/agents` as a member.
- `pnpm gate` passes.
