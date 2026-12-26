---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
---

## What changed

Chat knows what day it is for the person, an approved tool call that failed is shown as failed with the reason, and Connect works on an integration nobody has set up before.

- Every chat turn tells the model today's date and the person's time zone: the browser's, else the organisation's setting. It gives the day, not the time, so the prompt cache holds. A plugin's own `streamChat` prompt is unchanged.
- A tool call a person approved in chat counts as failed when the tool answers `{ error }`, not only when it throws. A tool that says so another way sets `isFailure`.
- A remote MCP server that refuses a call is said to have refused it, and the model reads the server's reason, marked as untrusted. Before, every refusal read "did not answer". The reason is never logged.
- A server that needs a confirmation the app cannot show (MCP form elicitation) is named as that, and the model is told not to try again.
- Connect in Settings → Integrations turns on an integration that has never been set up. Before, it was refused as turned off until an admin turned it off and on.

## How to apply

- A tool of the app's own that answers `{ error }` for something that is not a failure, and asks for approval: set `isFailure: () => false` on it. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- In chat, ask "what is the date today?": the answer is today's date.
