---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: [feature-agents, feature-chat, feature-knowledge, example-agent-summarize-text, example-agent-research-topic, example-agent-triage-research]
requires_surfaces: []
manual: true
---

## What changed

The kit's pages are now layout and choices: their server calls, access rules, form state and reusable parts moved into `ui/hooks`, `ui/lib` and `ui/components`, with no visible or behavioural change.

- Agents: the run timeline, the action panel and its interrupts, the schema form builders (`SchemaForm`, `JsonForm`, `FieldSet`, `schemaFields`, `types`), `RunsTable`, `RunStatusBadge`, `RunInputSummary`, `agentMetrics`, `issues` and `rowLink` moved from `ui/pages/agents/` to `ui/components/agents/` (`run/timeline/*` → `timeline/*`, `run/ActionRequiredPanel` and `run/interrupts/*` → `interrupts/*`, `run/RunInputSummary` and `run/inputSummary` → the folder's root). `outputs/citationSources.ts` is `hooks/useCitationSources.ts`. New: `hooks/useLiveRun.ts` (the run page's stream cadence), `hooks/useMayAnswer.ts` (the approver policy), `lib/home-runs.ts` (Home's agent figures, which `HomeRuns.tsx` no longer exports).
- Knowledge: the add forms are `components/documents/IngestTextForm.tsx` and `UploadDocumentForm.tsx`, the group picker's rule `hooks/useShareableGroups.ts`, Search's pure parts `lib/knowledge-search.ts` (`SearchPage.tsx` no longer exports them).
- Chat: the inspector is `components/ai/ChatStatsPanel.tsx`, Home's hand-over `hooks/useHandOver.ts` (was `pages/chat/handOver.ts`).
- Members and settings: `hooks/useMemberAccess.ts` over `lib/member-access.ts` (who may change, remove or invite whom; slug and delete), `hooks/useDraft.ts`, `hooks/useAiConfigForm.ts` (the AI provider form's rules), `hooks/useFlash.ts`, `hooks/useInUseDelete.ts` with `lib/group-in-use.ts`, `hooks/useUnitHref.ts`; `pages/settings/domain-flows.ts` is `lib/domain-flows.ts`.
- Home and auth: `hooks/useRefreshHome` (in `useHome.ts`), `hooks/useArrivals.ts`; `hooks/useSignIn.ts`, `hooks/useOAuthConsent.ts` (and `queryKeys.oauthConsent`), `hooks/useCliSignIn.ts`, `useInvitationDetails` in `useInvitations.ts`; admin's approve form is `useApproveAccessRequest` in `useAdminAccessRequests.ts`.
- `plugins/types.ts` now takes `AgentForm` from `ui/components/agents/forms/types`; `@/plugins/api/ui` still exports the same names, so plugins need nothing.
- `.claude/rules/kit/ui.md` → Conventions gains "A page is layout and choices", and `components/agents/**` joins the places that may import `components/ai/Markdown`.

## How to apply

- A copy that kept the kit's pages: take the moved and new files and each page's new version, then fix any import of an old path in the copy's own code with the moves listed above (TypeScript names every one).
- A copy that rewrote a page: keep its page. Point its imports at the new homes; where it holds a rule the kit moved (an access check, a form's state), consider calling the kit's hook instead.
- An app test importing a moved file changes only its import line: `tests/config/run-timeline.test.ts`, `seed-run-events.test.ts`, `schema-fields-nullable.test.ts`, `packages/kit-agents/tests/api/agent-run-routes.test.ts`, `agent-runs.test.ts`, `packages/kit-ui/tests/ui/run-timeline-group.test.tsx`, `run-tool-result-cards.test.tsx`, `home-runs.test.tsx`, `home.test.tsx`, `chat-hand-over.test.tsx`, `chat-stats-panel.test.tsx`, `domain-flows.test.tsx`.
- Take the new tests: `tests/ui/members-access.test.tsx`, `member-access-rules.test.tsx`, `ai-config-form.test.tsx`, `oauth-consent.test.tsx`, and the added cases in `run-page`, `documents-page`, `cli-confirm`, `login` and `admin-access-requests`.
- Take `.claude/rules/kit/ui.md`, `apps/web/src/ui/CLAUDE.md`, `pages/agents/CLAUDE.md`, `pages/documents/CLAUDE.md`, `pages/chat/CLAUDE.md`, `pages/settings/CLAUDE.md` and `docs/CONCEPTS.md` §7.

## Conflicts to expect

A page the copy edited → the kit's version is the same page with its logic replaced by a hook or component call → keep the copy's layout and copy, take the calls. A copy edit inside a moved file (for example the timeline or a form builder) → re-apply it at the new path.

## Verify

- `pnpm typecheck` names no missing module.
- `pnpm test ui` passes, including `members-access`, `oauth-consent` and `documents-page`.
- The Agents, a run, Knowledge, Search, Chat, Settings → People and AI providers, and sign-in pages look and behave as before.
