---
breaking: false
migrations: []
areas: [api, shared, ui, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The trifecta is now refused, not warned about, and an egress tool can answer it with a kit-judged URL source rule (`egressGuard`) or a recorded acceptance (`egressAccepted`) instead of a person's approval.

- Breaking for a copy whose own tools, or an installed web-knowledge older than its 0.51-ready release, put an unanswered egress tool beside a content reader: `pnpm gate` and `pnpm plugin check` fail `<unit>:trifecta`, an agent loop with such a set fails before its first turn (event code `trifecta_refused`, never retried), and chat keeps the tool listed but it answers `{ error: 'trifecta_refused' }`. MCP is still not judged by the trifecta.
- `Tool.egressGuard: { urlInput, urlFrom }` (`apps/web/src/api/services/ai/egress-guard.ts`): the kit judges every call of a tool that requests a URL. It runs without approval only when the exact URL (normalised, no fragment) is one the person wrote (`'user'`) or a `url` value in a successful result of a listed tool that carries an acceptance, in the same run's loop or the chat window. Links in fetched content, the model's text, the system prompt and other tools' results never count. Any other URL asks a person once in an agent run (`onReject: 'tell_model'`); chat answers `{ error: 'egress_refused', reason, tool, url }`; MCP a 403 `egress_refused` tool error.
- A URL with a credential-like query parameter, a JWT, a long opaque value or a user:password is refused on every surface, before any approval. The kit has no tenant domain allowlist, so none is consulted.
- `Tool.egressAccepted: '<reason>'`: egress to a party the organisation chose. It answers the trifecta and shows with its reason in `GET /api/agents/inventory`, Settings → Domains and `rocketflare agents inventory`. An empty reason answers nothing.
- `TRIFECTA_ENFORCEMENT` is removed, with no switch to put the warning back; the inventory's `trifectaEnforcement` is always `refuse`. Contracts: `trifectaResultSchema.answered`, `inventoryToolSchema.egressGuard` / `egressAccepted` (all defaulted, so an older server still parses), `ERROR_CODES.egressRefused` / `trifectaRefused`, `ToolLoopJournal.requesterUrls`, `RunStreamingChatOptions.egress`.

## How to apply

- Port `apps/web/src/api/services/ai/egress-guard.ts` and the `Tool.egressGuard` / `egressAccepted` fields, the `authorize` / `collectGates` / approved-input changes in `runToolLoop`, and the guard in `runStreamingChat` (`agent-loop.ts`).
- Port `governance.ts` (`trifecta()` with `answered`, `AgentTrifectaError`, `refuseChatTrifecta` in place of `checkChatTools`), `guardMcpEgress` in `surface-limits.ts`, the `toolsFor` change in `tools/index.ts`, the `AgentTrifectaError` arm in `runtime.ts`, `requesterUrls` on the run journal (`runtime.ts`, `replay.ts`), `egress` in `chat-turn.ts` and `plugins/api/chat.ts`, and the inventory, shared-contract, UI and CLI changes.
- Port `scripts/lib/plugin-lib.mjs` (`declaredToolEgress` reads `answered`, `staticTrifectaFindings` honours it, `governanceProblems` makes `<unit>:trifecta` a failure) and `answered` in `tools/egress.ts`.
- Run `pnpm plugin upgrade web-knowledge` if it is installed: its 0.51-ready release gives `fetch_page` a source rule and `web_search` an acceptance. Until then chat refuses both tools and an agent run that holds them fails.
- Answer your own trifecta tools. Run `pnpm test config apps/web/tests/config/tool-governance.test.ts` and `pnpm plugin check`, then for each egress tool named: a tool that requests a URL gets `egressGuard: { urlInput: '<its url field>', urlFrom: ['user', '<the search tool, if any>'] }` (give that search tool an `egressAccepted`); a tool that sends only to a provider or system the organisation contracted gets `egressAccepted: '<who receives it and why>'`; anything else gets `requiresApproval: true`. Ask the person which applies; never answer `egress: false` or `readsContent: false` to silence it.
- Drop any provenance check your own fetch tool made in its handler: the kit's guard replaces it, and keeping both makes the tool refuse URLs the kit allowed.

## Conflicts to expect

`agent-loop.ts` if the copy changed `runToolLoop`'s gate or `runStreamingChat`'s handler loop; `tools/index.ts` if it appended tools in `toolsFor`. Keep the copy's additions and the new steps.

## Verify

- `pnpm test config apps/web/tests/config/egress-guard.test.ts apps/web/tests/config/tool-governance.test.ts` passes.
- `pnpm test api apps/web/tests/api/agent-autonomy.test.ts` passes.
- `pnpm plugin check` prints no `:trifecta` failure.
- `pnpm gate` passes.
