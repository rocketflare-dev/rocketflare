---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#buildAgentContracts
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./routes/agents#listAgentsRoute
    change: compatible
  - row: kit-ui/./hooks/useAgents#agentsQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAgents#useAgentList
    change: compatible
  - row: kit-ui/./display/activity-words#activitySentence
    change: compatible
  - row: kit-ui/./display/activity-words#activityGroupSentenceIn
    change: compatible
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
  - row: kit-ui/./navigation/nav-config#composeNav
    change: compatible
  - row: kit-ui/./hooks/useNavigationEntries#NavigationSources
    change: compatible
  - row: kit-sdk/./ui-kit#NavigationSources
    change: compatible
---

## What changed

The kit's screens say the app's word for an organisation, the Agents pages offer no Run for an agent only its own unit starts, and the empty Knowledge page names no example agent.

- `BRAND.words` (`{ organisation, organisations }`) reaches the kit's screens through `createKitUi({ brand })`; kit code reads it with `useOrgWords()` or `orgWords(words)` (`@rocketflare/kit-ui/display/words`). Absent, it is "organisation".
- `activitySentence` and `activityGroupSentenceIn` take the words as an optional last argument; `composeNav` takes the default anchor's label, so a unit's group still lands above the renamed "Organisation" nav group.
- The agents list carries `startedBy: 'unit'`. `/agents` and `/agents/:key` show "Starts on its own" in place of Run for such an agent, and Run only to a person who may `create AgentRun`; Home's first-run card never suggests one.
- The empty Knowledge page says "Paste text or upload a file below." and names no agent.

## How to apply

- To rename the organisation on the kit's screens, add `words: { organisation: '<word>', organisations: '<words>' }` to `BRAND` in `apps/web/src/brand.ts`.
- Where the app's nav labels its organisation group by hand, use `orgWords(BRAND.words).Organisation` (as the kit's `ui/nav.ts` does), or a unit's unanchored nav group lands at the end.
- Where an app page calls `activityGroupSentenceIn(group, roles)`, pass `useOrgWords()` as the third argument.

## Conflicts to expect

- `apps/web/src/brand.ts`, `apps/web/src/ui/nav.ts`, `ui/pages/home-links.ts` and `ui/pages/settings/tabs.ts`: an app that edited them gets the kit's change as a suggestion; take the `words` line and the `orgWords(BRAND.words)` reads.
- Kit pages under `apps/web/src/ui/pages/` the app edited: the suggestion swaps each "organisation" string for `words.*` from `useOrgWords()`.

## Verify

- `pnpm gate` passes.
- `pnpm test tests/kit-only/ui/app-words.test.tsx tests/kit-only/ui/agents-page.test.tsx` passes (kit repository).
- With `words` set in `BRAND`, `/select-tenant` reads "Choose a <word>" and the side nav's group is the capitalised word.
