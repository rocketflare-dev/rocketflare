---
breaking: false
migrations: []
areas: [api, shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./integrations#integrationDescriptorSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewResponseSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationOverviewRoute
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useIntegrationOverview
    change: compatible
---

## What changed

An integration's page in Settings says in words whether it is on, off or not set up, beside the button that changes it, and asks first for the app it cannot work without.

- A strip across the card says On, Off or Not set up, and what that means for people. An AI tool connection has the same one.
- Where the operator configured no app for an integration's sign-in, "First, add your app" comes first with its form open, and nothing offers a provided app that does not exist. The descriptor says so with `needsOwnApp`.
- An AI tool connection's page is in tabs, Tools and Details, as an integration with tools is.

## How to apply

- A test of the app's own that looks for "Turned off" on an integration's card, or for "Technical details" on an AI tool connection without opening Details: look in the group named "On or off", or open the tab. <!-- applies: grep apps/web/tests/** Turned off|Technical details -->

## Conflicts to expect

None.

## Verify

- Settings → Integrations → any integration shows On, Off or Not set up under its name.
