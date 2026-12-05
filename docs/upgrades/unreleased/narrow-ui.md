---
breaking: true
migrations: []
areas: [ui, api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-ui stops exporting 84 names nothing outside it imported, before the 1.0 ledger makes every public export a promise, and the plugin API now exports 16 types its own signatures already used.

- Measured over every page, the shell, the vendored plugin, the SDK's plugin UI entries, the test kit and the seven published plugins' `uses`. No page, route or plugin entry changes and no signature changes; the UI build does the same work.
- Unexported (each still used inside its module): the default exports that duplicated a named one (`ConnectionBanner`, `LoadingIndicator`, `NotificationsBell`, `OrgSwitcher`, `PendingInvitationsBanner`, `ProtectedRoute`, `UserMenu`, `WebSocketStatus`); query-option factories no page reads (`aiConfigsQueryOptions`, `aiProvidersQueryOptions`, `aiReadinessQueryOptions`, `aiUsageSummaryQueryOptions`, `agentModelsQueryOptions`, `conversationsQueryOptions`, `conversationQueryOptions`, `promptsQueryOptions`); helpers and constants (`useAuth`'s `isPublicPath`, `PUBLIC_PATHS`, `replaceSession`, `SESSION_STALE_TIME`, `signedOutUrl`; `ProtectedRoute`'s `isAdminPath`; `GoogleIcon`, `MicrosoftIcon`, `PROVIDER_LABELS`; `toolLabel`, `STATS_POLL_MS`, `statsPollInterval`, `formatUsage`, `documentIdFromHref`, `clientLabel`, `mayAnswer`, `isOpenFact`, `entityListParams`, `actorWords`, `highlightTerms`, `gateUnit`, `KNOWLEDGE_FACTS_FEATURE`, `DEGRADED_AFTER_MS`, `FLASH_MS`, `HOME_STALE_MS`, `TIMELINE_WINDOW_GROUPS`, `TOOL_RESULT_MAX_CHARS`, `AI_NOT_CONFIGURED`, `ErrorFallback`) and types (`PlacedHeaderItem`, `PlacedHomeCard`, `AgentContracts`, `FeatureContracts`, `RateAnswerInput`, `RunChatTurnOptions`).
- Deleted (read by nothing): the response-schema aliases `activityResponseSchema`, `accessRequestsResponseSchema`, `adminTenantsResponseSchema`, `adminUsersResponseSchema`, `invitationsResponseSchema`, `membersResponseSchema`, `notificationsResponseSchema`, `conversationsResponseSchema`, `interruptInboxResponseSchema` (each was its route's `.response`), `agentRunsResponseSchema` and `usePreferences`. `apiKeysResponseSchema` is no longer exported.
- Re-exports dropped: `SideNav` keeps `NavConfig`, `NavGroup` and `NavItem` (the functions are `lib/nav-config`'s); `api-client` no longer re-exports `showToast`; `components/shared` no longer re-exports `LoadingIndicator`; `useInvitations` keeps only `useInviteMember` of `usePendingInvitations`' names and no longer re-exports `PendingInvitation` / `pendingInvitationSchema`; `useProfile` no longer re-exports `LinkedProviders` / `linkedProvidersSchema`; `useAiConfig` keeps `AiProviderInfo` only; `useGroups` no longer re-exports `ResourceVisibility`; `useNavigationEntries` no longer re-exports `PluginSettingsTab`; `AbilityContext` no longer re-exports `AppAbility`.
- `@rocketflare/shared/linked-providers` is no longer read outside the contracts (only `routes/auth` uses it).
- Added to `@/plugins/api` (types only): `ToolCallInfo`, `EgressGuard`, `InterruptRequest`, `ToolLoopExhaustion`, `ToolLoopStep`, `ToolCallToAuthorize`, `ToolAuthorization`, `StreamingToolCall`, `ChatMessage`, `StopReason`, `AgentEvent`, `OnceOptions`, `MapOptions`, `UsageInput`, `PluginEmailMessage`, `SearchKnowledgeContext`.
- No deprecated export was removed: kit-ui's two (`showSuccessToast`, `api.postForm`) are named by published plugins and stay deprecated.

## How to apply

- Take the kit's versions of the files this release touches under `apps/web/src/ui/` (not `pages/`), `apps/web/src/plugins/api/{index,ai,email}.ts`, `apps/web/src/api/services/ai/{agent-loop,usage}.ts`, `packages/kit-agents/src/definition.ts`, the tests `tests/ui/{sidenav,route-pins-areas}.test.tsx`, and regenerate `docs/plugin-surface.json` with `node packages/kit-tools/bin/plugin-api-doc.mjs`.
- Run `pnpm --filter @rocketflare/web typecheck`. A copy's own page or component that imported one of these names fails there with "has no exported member" or "declares … locally, but it is not exported" (TS2305 / TS2459 / TS2614), naming it. Replace it:
  - a default import of a frame component → the named import (`import { UserMenu } from '@/ui/components/UserMenu'`);
  - `showToast` from `@/ui/lib/api-client` → `@/ui/components/shared` (or `@/ui/components/shared/Toast`);
  - `LoadingIndicator` from `@/ui/components/shared` → `@/ui/components/LoadingIndicator`;
  - `activeNavTarget`, `composeNav`, `filterNavConfig`, `isPathActive`, `isNavGroup`, `DEFAULT_NAV_ANCHOR`, `PluginNavGroup` from `SideNav` → `@/ui/lib/nav-config`;
  - `usePendingInvitations` / `pendingInvitationsQueryOptions` from `useInvitations` → `@/ui/hooks/usePendingInvitations`;
  - `PluginSettingsTab` from `useNavigationEntries` → `@/ui/components/plugin-slots`;
  - a contract re-exported by a hook (`PendingInvitation`, `pendingInvitationSchema`, `LinkedProviders`, `linkedProvidersSchema`, `AiProvidersResponse`, `aiProvidersResponseSchema`, `aiProviderInfoSchema`, `ResourceVisibility`, `AppAbility`) → its contract module (`@rocketflare/shared/tenants`, `…/ai/config`, `…/groups`, `…/kit/permissions`);
  - a hook's `…ResponseSchema` → the route contract's `.response` (`listMembersRoute.response`);
  - any other name, the first answer that fits: a re-export → import it from the module that declares it; a type alias of a zod schema or a route contract → `z.infer<typeof schema>`, or the contract's `RouteResponse<typeof route>` / `RouteBody<typeof route>`; any other type → type the value where it is used (never `Parameters<typeof fn>`, which moves when the function does); a module's own helper → copy it into the copy's own code, or keep `export` on it in the kit file as a recorded patch (`pnpm kit:own <package> patch`; `localEdits` on 0.x).

## Conflicts to expect

- A copy that edited one of these kit-ui files (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on `export` keywords and import lines → keep the copy's edit and take the dropped `export` unless the copy's own code imports that name; then keep it exported and say so in the entry.
- A copy whose page imported a removed name → no patch conflict, a typecheck error → the replacements above.

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes.
- `pnpm test ui packages/kit-ui/tests/ui/sidenav.test.tsx` passes.
- `node packages/kit-tools/bin/plugin-api-doc.mjs` reports the surface up to date.
- `pnpm gate` passes.
