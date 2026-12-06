# Settings UI (`/settings`)

One page, `SettingsLayout` with `URLTabs`
(`?tab=general|people|groups|domains|api-keys|ai|prompts|agent-models|usage|mcp`), behind
`RequireGuard guard="admin"`. `groups` and `domains` render only for `manage Group`, `agent-models` and
`usage` only for `manage AiConfig`, `mcp` only with the `mcp` flag AND `manage McpSettings` — a tab you cannot save from is worse than no tab. `ai` and
`prompts` degrade to read-only inside; owner-only content (slug, delete org) gates inside its tab.
Installed plugins append tabs LAST via `settingsTabs(ctx)`; a plugin tab's own `guard`
(`PluginSettingsTab`, a `NavGuard`) is checked with `useNavGuard` like a core tab's, so a
`{ feature }` tab is absent where the organisation lacks the flag.

## AI (`AI.tsx`, `AiConfigModal.tsx`, `hooks/useAiConfig.ts`, `hooks/useAiConfigForm.ts`)

- `AiConfigModal` lays out `useAiConfigForm`, which holds the form's state and every rule below
  (presets, the kept key, validation, Test connection); a rule changes there, not in the page.

- The providers catalog (`GET /api/ai/config/providers`) has NO shared schema, so
  `useAiConfig.ts` carries a permissive `passthrough` one. `presetsFor`, `THINKING_*` come from
  `@rocketflare/kit-contracts/ai/config`.
- The label is the upsert key `(tenant, scope, label)` — read-only on edit (renaming would create a
  second row). `apiKey` is write-only: blank on edit keeps the stored key (`hasCredential`);
  switching provider on edit requires a new key. `serviceTier: ''` clears. "Set default" re-posts
  the row with `isDefault: true` and no `apiKey`.
- A member (`read AiConfig` / `read Prompt`) has no nav path to `/settings`, so the read-only
  rendering of the AI and Prompts tabs is exercised component-level in tests only.

## Agent models (`AgentModels.tsx`, `hooks/useAgentModels.ts`)

- `GET /api/ai/agent-models` is the whole truth (every prompt key, its assignment, and the effective
  provider/model/source the server computed) — the page never re-derives it.
- Override modal: pick a chat `ai_configs` row (`configsForScope(configs, 'chat')`; blank = keep the
  default config) and/or type a model; validated with `upsertAgentModelRequestSchema` (at least
  one), and `PUT` sends ONLY the set fields (the PUT replaces the row, so a blank model clears it).
  "Use default" is `DELETE` — absence is the default.
- Source badges: `agent` (assignment), `tenant`, `platform`, `none` (→ EmptyState linking
  `/settings?tab=ai`).

## Groups (`Groups.tsx`, `GroupMembersModal.tsx`, `hooks/useGroups.ts`, `hooks/useInUseDelete.ts`)

- Group TYPES on the left, that type's groups on the right, `GroupMembersModal` for membership.
- **Deleting quotes the 409** (`useInUseDelete`, the counts read by kit-ui's `display/group-in-use.ts`). Deleting a type or group that still controls access answers
  `group_in_use` with one count per restrictable resource (core `documents` plus one per installed
  plugin — read the keys generically, never as a fixed pair); the confirm shows the counts, says
  the content narrows to its owner and administrators (never opens), and only then offers "Delete
  anyway" (`?force=1`).
- People has a Groups column + Edit groups (`MemberGroupsModal`, `useSetMemberGroups`); the profile
  shows a read-only "Your groups" (hidden when in none).
- Freshness is the generic nudge: one `['groups']` family (the root `entity.changed { entity:
  'groups' }` names), and `access.changed` (sent to the affected people only) invalidates
  `['auth'] ['documents'] ['groups']` plus every installed plugin's `realtimeRoots`. No hook here
  touches the socket.

## Domains (`DomainAccess.tsx`, `hooks/useDomainGrants.ts`)

- `GET /api/domain-grants` is the whole truth: the units (domains and plugins, with `dependsOn`)
  and every grant. Two columns: a left sub-nav (`DomainNav.tsx`: Overview, then domains, then
  plugins, each a `Link` to `?tab=domains&unit=<id>`, `aria-current="page"` on the shown one, its
  markers — grants count, budget lowered, Off — said in its `aria-label`) and the ONE view it
  selects. `unit` is pushed, not replaced, so the back button walks the selections; an unknown
  `unit` shows an EmptyState back to the overview. Below `lg` the list is hidden and a select
  above the content does the same job. The rows copy the Groups type list (no shared sub-nav
  component exists).
- The overview (no `unit`): the lead sentence, a summary (off / has grants / budget lowered, each
  unit a link) and the diagram. A unit's view: its grants (role select PUTs at once, the bin
  DELETEs), an add form offering only groups without a grant there, and the data flows in words
  both ways (`dependsOn`, and which units read from this one; a domain's edge may point at a
  plugin; each named unit a link). Flows are shown, never edited or gated. A selection made from
  inside the view (a chip, a flow link) moves focus to `#domain-view`, because the control that
  made it is gone.
- On the overview, `DomainFlows.tsx` draws the same flows when there is at least one edge:
  kit-ui's `display/domain-flows.ts` (pure, tested) puts readers first and orders each layer by its readers; the
  layers are flex boxes (columns in a wide panel, rows under `@xl`) and the arrows an
  `aria-hidden` SVG drawn from the chips' measured boxes. Domain chips `tone-primary`, plugin
  chips dashed; off dimmed and struck. Hover/focus traces a chip and outlines its sub-nav entry;
  click opens the unit. No graph library — keep it that way.
- Each unit's view also holds its two organisation-wide controls from `settings` (one per unit):
  "Who can open it" (`tenant` / `groups`, the declared default marked) and the kill switch, both
  `PATCH /api/domain-grants/:domain` at once, refetching the grants and the session. Turning off a
  unit others read from (`dependsOn` pointing at it) asks first in a `ConfirmModal` naming them.
- With no grants the page says everyone keeps their organisation role; no success toasts.
- Key `queryKeys.groups.domainGrants` is under `['groups']` on purpose (group delete cascades).
- Each unit's view ends with its budget (`hooks/useBudgetOverrides.ts`, `GET /api/budget-overrides`,
  key `queryKeys.ai.budgets`): the cap in force, today's spend and active runs, the ceiling, and two
  inputs that PUT a lower override (blank = none; above the ceiling is refused in the form and by
  the API), plus Remove override. A unit the budget overview does not list shows no budget.

## MCP (`Mcp.tsx`, `hooks/useMcp.ts`)

- The server decides what is exposed (`exposed` on each `/api/mcp/tools` row); the page never
  re-derives it. The switch and the two radio groups PUT at once; the chosen groups and the
  selected tools keep a draft and PUT the whole list on Save. "Enable all" confirms first.
- The URL shown is `organisationServerUrl` (`/mcp/t/<slug>`) under multi-tenancy — claude.ai keeps
  one connector per URL — and `serverUrl` under single. Every name comes from `serverName`
  (`APP_NAME`); `mcp-settings.test.tsx` bans `/rocketflare/i` from the rendered page.
- Copy shows "Copied" on the button, never a toast (toasts are for errors) — here, on API keys and
  on an invitation's Copy link; Resend reads "Sent" the same way.
- **Connected clients** and Profile → **Connected apps** share `components/mcp/McpConnectionsTable`
  (`show: 'person' | 'organisation'`). A revoke refetches both lists; errors toast, success does not.

## Tests

`tests/ui/`: `ai-settings`, `prompts-settings`, `agent-models-settings`, `usage-settings`, `mcp-settings`, `profile-connected-apps`, `people`,
`api-keys`, `domain-access` (grants list/add/role/remove, data flows, empty state), `groups` (list/create flows, the 409 confirm, the `AccessPicker` empty-selection
warning).
