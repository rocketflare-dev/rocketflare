---
breaking: false
migrations: []
areas: [api, shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#AgentMeta
    change: compatible
---

## What changed

An agent can say where its question is answered, and the notification that a run waits opens there.

- `AgentMeta.askLink` takes the run's input and answers a path in this app: the conversation the question is shown in, say. The reminder uses it too.
- An agent without one, or an answer that is not a path in this app, opens the run page as before.

## How to apply

- An agent of the app's own whose question is answered on another page than its run: give it `askLink`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- An agent with `askLink`, waiting: click its notification in the bell, and the page it names opens.
