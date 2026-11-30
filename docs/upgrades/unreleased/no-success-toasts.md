---
breaking: false
migrations: []
areas: [ui, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The UI no longer shows success toasts: every save, delete, copy, invite and queue action now shows its outcome in place, and only errors toast.

- Every `showSuccessToast` / `successMessage` is gone from `apps/web/src/ui/hooks/` (prompts, tenant, profile, members, invitations, API keys, AI config, agent models, documents, chat, agents, access requests, admin users and tenants). Both options are marked `@deprecated` in `ApiRequestOptions` and still work, so a plugin that passes them compiles.
- Copy on a new API key and an invitation's Copy link read "Copied" for two seconds; an invitation's Resend reads "Sent".
- The Knowledge add forms and the chat "Summarise now" button say what happened in a `role="status"` line; a failed upload still toasts an error.
- Group member and group deletes, member groups and the `example-feature` queue ping no longer toast; the reference plugin drops `showToast` from its `uses`.

## How to apply

- Port the files under `apps/web/src/ui/hooks/` that this release changes, and `apps/web/src/ui/lib/api-client.ts`.
- Port `apps/web/src/ui/pages/settings/{ApiKeys,People,Groups,GroupMembersModal,MemberGroupsModal}.tsx`, `apps/web/src/ui/pages/documents/DocumentsPage.tsx` and `apps/web/src/ui/pages/chat/ChatStatsPanel.tsx`, then run `pnpm design:lint`.
- Port `apps/web/src/plugins/example-feature/ui/pages/ExampleFeaturePage.tsx` and its `plugin.json`, if the example is still in the app.
- In your own code, remove `showSuccessToast` / `successMessage` and any `showToast(…, 'success')`, and make the outcome visible where the action happened.

## Conflicts to expect

None.

## Verify

- `pnpm test ui` passes.
- `grep -rn "showSuccessToast\|'success')" apps/web/src/ui apps/web/src/plugins` finds only `api-client.ts` and `Toast.tsx`.
