---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-integrations/./registry#describeIntegration
    change: compatible
---

## What changed

An integration whose app the operator never set up can be turned on and connected once an organisation saves its own app in Settings.

- Settings said "The person who runs this app has not set this one up yet" and hid Turn on even after an organisation saved its own client id and secret. The overview's `available` now counts them, for that organisation only.
- An outbound webhook of such an integration is sent too. It was skipped with nothing said.

## How to apply

None.

## Conflicts to expect

None.

## Verify

- With an integration's operator secrets unset, save your own app under Configuration in Settings → Integrations: Turn on (or Connect) appears.
- `pnpm gate` passes.
