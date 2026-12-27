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
  - row: kit-integrations/./define#OAuth2Auth
    change: compatible
  - row: kit-sdk/./integrations#OAuth2Auth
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
- `pnpm integration new --new-plugin` creates the package of a plugin of the app's own. The write tool it writes has an approval card, a second test asks for it in chat and approves it, members are granted both tools, and support is left for the author to decide. `--help` prints the usage
- `oauth2Auth({ scopeSeparator: ',' })` for a service that wants commas between scopes, an organisation's extra ones included
- The test kit has `callToolInChat` (`@testkit/integration`), which asks for a tool in chat and answers its approval, and `integrationTestEnv` (`@testkit/integrations`)
- `pnpm plugin add packages/plugin-<id>` lays in a skill the app's own plugin declared since it was added, and `pnpm plugin check` **fails** while one is missing
- `pnpm plugin check` no longer fails two integrations whose tools share a name: the kit puts the integration's id before each
- `pnpm test --kit plugin-<id>` runs that plugin's tests alone, where it refused the app's own and ran everything for another. A name that is no package is refused
- `pnpm map`'s briefs say what to read when a ticket connects an outside service or changes a plugin

## How to apply

- Run `pnpm plugin check` and upgrade each plugin it says seals a key or token, or connects a service in its own settings tab: `pnpm plugin upgrade <id>`. Where no release does yet, the plugin keeps working and the check keeps failing. <!-- applies: grep packages/plugin-*/src/**/*.ts sealSecret -->
- In an integration of the app's own, write a refused key's `health` message as something a person can act on (which service, what to do): they now read it. Never put the vendor's own answer in it. <!-- applies: grep apps/**/*.ts apiKeyAuth -->
- Where `pnpm plugin check` says a skill of the app's own plugin is missing: commit, then `pnpm plugin add packages/plugin-<id> --apply`. <!-- applies: grep packages/plugin-*/plugin.json "skills" -->

## Conflicts to expect

- `apps/web/src/ui/pages/settings/SettingsLayout.tsx` → a tab with no content draws no section on an integration's page → keep the kit's filter around any change of the app's own

## Verify

- `pnpm plugin check`
- Settings → Integrations → connect with a wrong key: the message names the service
