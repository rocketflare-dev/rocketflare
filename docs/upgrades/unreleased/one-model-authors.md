---
breaking: false
migrations: []
areas: [tooling, api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./dev/tool-egress#ToolEgressApp
    change: compatible
  - row: kit-tools/./dev/tool-egress#toolEgressReport
    change: compatible
---

## What changed

`pnpm plugin check` holds a plugin that connects an outside service to the kit's integrations, and `pnpm integration new` writes one that passes, in a domain or in a plugin's package.

- `pnpm plugin check` **fails** a plugin that seals a service's API key or token itself, starts a tool that changes something on Always allow with no reason stated, or has an integration whose tools read the plugin's own records with no permission asked. It **warns** of an integration with no logo or no permission sentences, and of a settings tab that connects a service
- `plugin.json` `shapeExceptions` takes three more rules, `vendor-credential` and `connect-tab` (with `file`) and `unasked-change` (with `tool`), each with its reason
- The role-name warning now reads a plugin's scaffold in the app too, as it always said it did
- `pnpm integration new` writes a placeholder logo, permission sentences, one tool that reads and one that changes something, each offered on a permission, and a test for each. It works in `packages/plugin-<id>/`, and adds its lines to the unit's files where it can
- A key a service refused is answered in the integration's own words, from its `health`, where they were always "The service refused that key"
- A settings tab with `content: null`, kept so an old address still works, no longer leaves an empty section on the integration's page

## How to apply

- Run `pnpm plugin check` and upgrade each plugin it says seals a key or token, or connects a service in its own settings tab: `pnpm plugin upgrade <id>`. Where no release does yet, the plugin keeps working and the check keeps failing. <!-- applies: grep packages/plugin-*/src/**/*.ts sealSecret -->
- In an integration of the app's own, write a refused key's `health` message as something a person can act on (which service, what to do): they now read it. Never put the vendor's own answer in it. <!-- applies: grep apps/**/*.ts apiKeyAuth -->

## Conflicts to expect

- `apps/web/src/ui/pages/settings/SettingsLayout.tsx` → a tab with no content draws no section on an integration's page → keep the kit's filter around any change of the app's own

## Verify

- `pnpm plugin check`
- Settings → Integrations → connect with a wrong key: the message names the service
