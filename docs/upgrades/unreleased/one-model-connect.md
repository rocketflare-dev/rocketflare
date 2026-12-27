---
breaking: false
migrations:
  - "environment and key_setting columns on integration_connections"
areas: [api, shared, ui, db, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./integrations#integrationConnectionSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationDescriptorSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#startIntegrationConnectionResponseSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#disconnectIntegrationConnectionRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationOverviewRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationConnectionsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#startIntegrationConnectionRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#startIntegrationMcpConnectionRoute
    change: compatible
  - row: kit-integrations/./connect#ConnectState
    change: compatible
  - row: kit-integrations/./connections#NewConnection
    change: compatible
  - row: kit-integrations/./connections#listConnectionsAs
    change: compatible
  - row: kit-integrations/./define#ApiKeyAuth
    change: compatible
  - row: kit-integrations/./define#IntegrationClient
    change: compatible
  - row: kit-integrations/./define#IntegrationDefinition
    change: compatible
  - row: kit-integrations/./define#IntegrationRevokeContext
    change: compatible
  - row: kit-integrations/./schema#integrationConnections
    change: compatible
  - row: kit-sdk/./integrations#ApiKeyAuth
    change: compatible
  - row: kit-sdk/./integrations#IntegrationClient
    change: compatible
  - row: kit-sdk/./integrations#IntegrationDefinition
    change: compatible
  - row: kit-sdk/./schema-symbols#integrationConnections
    change: compatible
  - row: kit-testkit/./integrations#ConnectOptions
    change: compatible
  - row: kit-testkit/./integrations#FakeVendor
    change: compatible
  - row: kit-ui/./display/integrations#ownerOf
    change: compatible
  - row: kit-ui/./display/integrations#problemSentence
    change: compatible
  - row: kit-ui/./hooks/useHome#homeSummaryQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useHome#useHomeSummary
    change: compatible
  - row: kit-ui/./hooks/useHomeConnections#useOutstandingConnections
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useIntegrationOverview
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useTurnOffIntegrationConnection
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMcpServerConnections
    change: compatible
---

## What changed

An integration that takes a sign-in or a key lets the person choose, and one refused with a 200, as GitHub does, asks to be reconnected.

An integration may also have settings an admin fills in, and a vendor whose sandbox and production are different hosts is declared as such.

- A token answer with an `error` and no access token is a refusal whatever its status, and `bad_refresh_token` means the sign-in is dead: the connection becomes "Reconnect needed" instead of failing with "did not answer". Only an `error` shaped like a code is kept.
- Where an integration declares both `oauth2Auth` and `apiKeyAuth`, Connect and Reconnect ask how, in Settings, My connections and the chat card. With no app set up for the sign-in the key is still offered: the descriptor stays `available` and says `signInUnavailable`. Reconnecting with a key deletes the sign-in's tokens, and the reverse.
- A key given in Settings, chat or the CLI now does what a sign-in does once the vendor accepts it: `identify` names the account, a declared webhook endpoint is made and `onConnected` runs. Before, a first sync never started.
- **A key given to a declared MCP integration is now tried before it is kept**, as one with a `health` check always was. A key the vendor refuses is refused; while the vendor cannot be reached the key is kept, and the card shows the problem.
- A `revoke` hook is given `app` (the id and secret the sign-in was made with, null for a key) and `fetch` (pinned to the integration's hosts, no credential attached), for a vendor whose revocation is signed by the app.
- A key is refused where the organisation limits which accounts connect (`policy.allowedDomains`), because a key does not say whose it is.
- Connecting with a key renews a connection that was turned off, as a sign-in does, instead of answering `already_connected`.
- Where the key is for a provider chosen in the integration's settings, it is asked for there as soon as one is picked, and one Save keeps both. Its page has no Connect button. The settings are under **Configuration**, where the page opens until they and the key are given.
- A connect refused for want of permissions now says the app may be registered without them, not only that somebody has to approve.
- `oauth2Auth` with no `operatorApp` now says `needsOwnApp` and is not `available` until the organisation saves its app: before, Connect was offered and failed.
- `settingsForm` on `defineIntegration` draws an admin form for the integration's `settings`: choices and short texts. `client.settings()` reads them. `pnpm cli integrations settings <id> [name=value]` does the same.
- `apiKeyAuth({ follows: { setting, values } })` is one key for the provider an admin chose, each with its own hosts and header. Choosing another deletes every key given for the old one, and calls reach the chosen provider's hosts alone.
- `environments` on `defineIntegration` names a vendor's sandbox and production, each with its address, hosts and sign-in. A config key picks the one new connections are made in, and a connection keeps its own: calls, refreshes, revocation and a sign-in already started. `client.environment` and `client.baseUrl` say which.
- `integration_connections` has `environment` and `key_setting`, null for every existing connection and for an integration that declares neither.

## How to apply

- An integration that starts to declare `environments`, or a key that follows a setting: its existing connections call nowhere and ask to be reconnected until a migration fills `environment` or `key_setting`. <!-- applies: info -->
- A hand-written `IntegrationClient` in a test needs `environment` and `settings()`; `fakeVendor` has both. <!-- applies: info -->
- A test that calls a `revoke` hook with a context written by hand needs `app` and `fetch`. <!-- applies: info -->
- Settings and My connections ask whether to sign in or use a key, for an integration that declares both. <!-- applies: info -->
- A connection whose vendor refuses with a 200 now asks to be reconnected. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
