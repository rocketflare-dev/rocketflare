---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In Settings, AI tool connections and MCP server open the Integrations group, in that order, where they were under AI. The rest of the group is in alphabetical order.

- People, Groups and Domains are under a heading of their own, People and access. API keys is under Integrations, after MCP server.
- Integrations is the last heading, after any a unit adds (App, or one of its own).
- The first item under AI is called Providers, not AI again. Its address is the same, `?tab=ai`. Agent models comes next, before Prompts, with an icon of its own.
- The section list beside a page of settings is denser: 28px a row, where it was 34. A touch screen keeps its 44px rows. Its headings are darker and larger.

## How to apply

- In the app's edited `apps/web/src/ui/pages/settings/tabs.ts`, give the `ai` tab `label: 'Providers'`, unless the app chose its own word. <!-- applies: edited apps/web/src/ui/pages/settings/tabs.ts -->
- In the app's edited `apps/web/src/ui/pages/settings/tabs.ts`, give the `mcp` tab `group: 'Integrations'`, unless the app chose its own grouping. <!-- applies: edited apps/web/src/ui/pages/settings/tabs.ts -->
- In the app's edited `apps/web/src/ui/pages/settings/SettingsLayout.tsx`, hand `groupTabs` the core and unit tabs of every other group, then the AI tool connections tab, then the core tabs of the Integrations group, then the integrations, connections and plugin tabs of that group sorted by label. <!-- applies: edited apps/web/src/ui/pages/settings/SettingsLayout.tsx -->
- In the app's edited `apps/web/src/ui/pages/settings/tabs.ts`, give `people`, `groups` and `domains` `group: 'People and access'` and move `api-keys` after `mcp`, with `group: 'Integrations'`. A unit's tab about people may name the same group. <!-- applies: edited apps/web/src/ui/pages/settings/tabs.ts -->

## Conflicts to expect

- `apps/web/src/ui/pages/settings/SettingsLayout.tsx` → the order handed to `groupTabs` → take the release's, and keep the app's own tabs in it.

## Verify

- Settings lists AI tool connections first under Integrations, then MCP server where the deployment ships it, then the rest by name.
