---
breaking: false
migrations: []
areas: [api, shared, ui, docs]
touches_surfaces: [feature-knowledge]
requires_surfaces: []
manual: true
exports:
  - row: kit-agents/./unit#createKitAgentsUnit
    change: compatible
  - row: kit-ai/./chat/unit#kitChatUnit
    change: compatible
  - row: kit-contracts/./ai/embeddings#SearchFilters
    change: compatible
  - row: kit-contracts/./ai/embeddings#searchRequestSchema
    change: compatible
  - row: kit-core/./unit#createKitCoreUnit
    change: compatible
  - row: kit-core/./units/units#CoreUnit
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-ui/./components/documents/knowledge-search#SearchUrlState
    change: compatible
  - row: kit-ui/./components/documents/knowledge-search#searchRequestInput
    change: compatible
---

## What changed

Search is part of the kit: a box in the top bar (⌘K) and one results page find pages, commands, records, facts, documents, people, agents and your own chats.

- The box opens on ⌘K or Ctrl-K and answers as you type. It lists a document whose title or words match; the results page, still at `/search`, also searches by meaning and reranks. Search left the side nav.
- A search that names something facts are kept about opens with what is known about it, while facts are on.
- `GET /api/search` answers every kind a reader may see, each unit's list under its own heading. A list that fails or takes over two seconds is named in `unanswered`.
- A unit adds its own things with `searchLists` on its server half and commands with the UI extension `search.commands`.
- `POST /api/ai/documents/search` takes three more filters: `writtenFrom`, `writtenTo`, and `about`, the documents a fact about one thing was read from. With facts off, `about` is a 404.
- `/chat?q=` opens a new chat with the words in the message box, unsent.
- An app that changed its search page keeps it at `/search`, and it goes on working; the box in the top bar leads to it. Moving to the kit's page can wait.
- The two notices about documents that need indexing again moved from the Search page to Knowledge.
- The `global-search` plugin is deprecated. Installed, it keeps its own box and the kit hides its own, so nothing changes until you remove it.

## How to apply

- To replace the `global-search` plugin with the kit's search, first move what other units declare for it, then run `pnpm plugin remove global-search`, read the plan and apply it. <!-- applies: exists apps/web/src/plugins/global-search -->
- Move each `extensions['global-search.providers']` entry to `searchLists` on the same unit. `kind` becomes `<unit id>.<name>`, `label` and `guard` stay, and `search` (or the provider's own method) becomes `find(ctx, { q, limit, signal })`, which returns `{ id, title, detail, label?, date?, href }`. `claimsSources` has no equivalent: a synced record's document is also listed under Documents. <!-- applies: exists apps/web/src/plugins/global-search -->
- Move each `extensions['global-search.commands']` entry to `extensions['search.commands']` on the same unit's UI half. <!-- applies: exists apps/web/src/plugins/global-search -->
- Ask each organisation that saved a re-ranker under Settings → Re-ranking to choose it again under Settings → AI: the kit's reranker is the only one, and the plugin's sealed key is not carried over. <!-- applies: exists apps/web/src/plugins/global-search -->
- After `pnpm plugin remove global-search`, generate the migration that drops `global_search_settings`. It deletes the saved re-ranker choices and keys. <!-- applies: exists apps/web/src/plugins/global-search -->
- Point the app's own links to `/search/all?q=` at `/search?q=`. <!-- applies: exists apps/web/src/plugins/global-search -->
- In the app's edited `apps/web/src/api/index.ts`, mount `['/api/search', searchRouter]` from `./routes/search`. <!-- applies: edited apps/web/src/api/index.ts; done: apps/web/src/api/index.ts searchRouter -->
- In the app's edited `apps/web/src/ui/App.tsx`, render `<SearchTrigger />` in `headerCenter`, and, unless the app keeps its own search page, route `/search` to `@/ui/pages/SearchPage` without a guard. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx SearchTrigger -->
- Keep the app's own search page: in `apps/web/src/ui/App.tsx`, `SearchPage` is imported from `@/ui/pages/documents/SearchPage` and its `/search` route is inside `<RequireGuard guard={KNOWLEDGE_GUARD}>`. <!-- applies: edited apps/web/src/ui/pages/documents/SearchPage.tsx; done: apps/web/src/ui/App.tsx ui/pages/documents/SearchPage' -->
- Move from the app's own search page when it suits you, not in this upgrade. Tell the person what the kit's page adds: people, records, facts, agents and chats beside documents, a filter for when a document was written, and later improvements. To try it, import `SearchPage` from `@/ui/pages/SearchPage` in `apps/web/src/ui/App.tsx`. To move, bring over what the app changed (its own things as `searchLists`), then delete `apps/web/src/ui/pages/documents/SearchPage.tsx`. <!-- applies: info -->
- To keep Search in the side nav, put `KIT_NAV.search` back in `apps/web/src/ui/nav.ts`. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/ui/pages/documents/SearchPage.tsx` → no longer shipped → an edited one stays, at `/search`; an unedited one is deleted, and `apps/web/src/ui/pages/SearchPage.tsx` takes its place.

## Verify

- Press ⌘K as an admin and as a member: a member finds no people.
- Open `/search?q=` with a word from a document.
- `pnpm gate` passes.
