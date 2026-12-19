---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#PluginSettingsTab
    change: compatible
  - row: kit-sdk/./ui-wiring#PluginSettingsTab
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#PluginSettingsTab
    change: compatible
  - row: kit-ui/./kit-ui#SettingsTabInfo
    change: compatible
---

## What changed

Settings is a grouped left nav instead of a wrapping row of tabs: Workspace, AI and Connections for the core sections, then each unit's under the group it names, Integrations for a plugin or App for a domain.

- `URLSectionNav` and `groupTabs` (`@rocketflare/kit-ui/components/shared`): sections in a left column under headings, `?tab=` as with `URLTabs`, one select on a narrow screen.
- A settings tab takes `group`: `SettingsTabInfo` (the app's `pages/settings/tabs.ts`) and `PluginSettingsTab` (a unit's `settingsTabs`).
- The connection test shows the provider's own message after a refused request (400), and an OpenAI call never asks for fewer than 16 output tokens, the Responses API's floor, which a non-reasoning model's test hit.

## How to apply

- Nothing to do for a unit: a tab with no `group` lands under Integrations or App; name one to file it elsewhere (`group: 'AI'` joins the core AI group). <!-- applies: info -->
- In the app's edited `apps/web/src/ui/pages/settings/SettingsLayout.tsx`, render `URLSectionNav` over `groupTabs([...coreTabs, ...unitTabs], 'Integrations')`, giving each core tab its `group` and each unit's tab `tab.group ?? (unit.kind === 'domain' ? 'App' : 'Integrations')`; widen the page to `max-w-6xl`. <!-- applies: edited apps/web/src/ui/pages/settings/SettingsLayout.tsx -->
- In the app's edited `apps/web/src/ui/pages/settings/tabs.ts`, give each core tab a `group`: Workspace (general, people, groups, domains, api-keys), AI (ai, prompts, agent-models, usage), Connections (mcp). <!-- applies: edited apps/web/src/ui/pages/settings/tabs.ts -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `/settings` shows the grouped nav, and `/settings?tab=ai` opens AI.
