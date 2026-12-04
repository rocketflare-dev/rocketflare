---
breaking: false
migrations: []
areas: [ui, shared, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The web app's agents, AI settings, chat, knowledge and documents hooks build every request from a route contract, and a stream contract now says which events end the stream.

- `packages/shared/src/routes/contract.ts`: a contract gains `stream` (`{ terminal, onClose, cursor? }`), required with `answer: 'sse'` and refused with any other; `defineRoute` is marked free of side effects, so a bundle keeps only the contracts it reads.
- New modules `routes/ai.ts`, `routes/chat.ts` and `routes/agents-stream.ts` (the run's AG-UI snapshot and stream, apart from `routes/agents.ts` so eager code never loads `@ag-ui/core`); `routes/agents.ts`, `routes/documents.ts` and `routes/knowledge.ts` gain the routes the web app calls. Forty-nine routes in all.
- `ai/config.ts` gains `aiProviderInfoSchema` / `aiProvidersResponseSchema` (the providers catalog, which `useAiConfig` used to declare itself; import both from `@rocketflare/shared/ai/config`, as the hook re-exports only the `AiProviderInfo` type); `kit/agents.ts` gains `agentRunStreamQuerySchema` and `agentRunRowQuerySchema`.
- The hooks `useAgents`, `useUnitInventory`, `useRunStream`, `useAiConfig`, `useAgentModels`, `usePrompts`, `useAiUsage`, `useChat`, `useDocuments`, `useKnowledge` and the stream clients `lib/aguiStream.ts` and `lib/runAguiStream.ts` call `callRoute` / `routeUrl` (`ui/lib/route-call.ts`). Their names, signatures, requests, query keys and invalidations are unchanged.
- The conformance suites `@testkit/conformance/routes/ai` and `…/chat` are new and `agents`, `documents` and `knowledge` cover every route a hook calls, both streams read to their terminal event. `RouteHost.send` takes `without: 'embeddings' | 'models' | 'runs'`, and `RouteHost.seed` gains `documentWithoutText`, `knowledgeContext`, `entities`, `promotable`, `pendingAsk`, `pastTheWindow` and `chatReply`; `expectStream` is the stream rule.

## How to apply

- Take the kit's `packages/shared/src/routes/`, `packages/shared/src/ai/config.ts` and `packages/shared/src/kit/agents.ts`.
- Take the kit's versions of the hooks and the two stream clients named above. Where the copy edited one, keep its edit and replace each `api.get|post|put|delete('/api/…', …, { schema })` with `callRoute(<route>, { params, query, body })`, passing the same toast options as the third argument.
- Take the kit's `apps/web/tests/kit/conformance/routes/` and `apps/web/tests/api/route-conformance.test.ts`. A copy that keeps its own host object adds the new seeds; `promotable` may answer `null` when the copy registers no entity type with a table.
- Take `packages/kit-ui/tests/ui/helpers/route-pins.tsx` and `apps/web/tests/ui/route-pins-*.test.tsx`.

## Conflicts to expect

- `packages/kit-ui/src/hooks/useAiConfig.ts` where the copy widened the providers schema → widen `aiProviderInfoSchema` in `packages/shared/src/ai/config.ts` instead, and import it from there; the hook re-exports only the `AiProviderInfo` type.
- `apps/web/tests/api/route-conformance.test.ts` where the copy edited the host → keep the copy's host and add the new `seed` members and the `without` environments.

## Verify

- `pnpm test ui route-pins-` and `pnpm test api apps/web/tests/api/route-conformance.test.ts` pass.
- `pnpm gate` passes.
