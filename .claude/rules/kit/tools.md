---
paths:
  - packages/kit-ai/src/tool-loop/**
  - packages/kit-ai/src/knowledge/tools/**
  - packages/plugin-*/src/tools/**
  - apps/web/src/plugins/*/server.ts
  - packages/plugin-*/src/server.ts
  - packages/kit-mcp/src/**
  - packages/kit-tools/src/dev/**
  - apps/web/src/*/server/**/*tool*
  - apps/web/src/*/index.ts
---

# Writing a tool (chat, agent runs and MCP)

One `Tool` serves chat, agent runs and MCP. An MCP client is a model outside the app acting as one
person, so write every tool for it. Declare it in a domain's or a plugin's `tools(ctx)`, never by
editing `buildAgentTools`. MCP's known gaps: `docs/CONCEPTS.md` §19; trying it by hand: `/rf-mcp`.

## Who is asking

- **The tenant, person and rights come from `ToolCtx`, never from arguments**: `ctx.tenantId`,
  `ctx.requester` (`null` for a run nobody started), `ctx.can(…)`. No tenant, user or organisation
  input, and no "all organisations" tool
- Read restrictable rows through the visibility helpers: `searchKnowledge(ctx, …)`,
  `visibleDocuments(scope)`, or `sharedWithMyGroups` for your own. Never `fullAccessScope`, never a
  raw query over `documents`. A hidden row and an unknown id get the same answer
- **A tool that does what a page does calls the page's service**: type the service's parameter `PersonCtx`,
  call it with `requestCtx(c)` in the route and `ctx.asPerson()` in the tool's handler. Declare
  `surfaces: ['chat', 'mcp']`: an agent run has nobody to act as and gets 403 `tool_needs_person`. Never
  call it while building the list, never catch that 403 to do the work another way, and never write
  through `ctx.db` or `ctx.env` instead: only `asPerson()` holds a read-only MCP connection to reading.
  There, `SELECT … FOR UPDATE` counts as a write, and a write put in `defer` fails after the answer, in the
  log only: await what the answer reports
- **In chat a call that writes or may send data out runs a freshly built tool**, for the person as they are at
  that call: `tools(ctx)` is called again, so keep nothing a turn's calls share inside it
- Offer a write tool on `ctx.can('manage', YOUR_SUBJECT)`, never on `scope.bypass`, which is row
  visibility

## What it declares

- **`sideEffects: true`** if it writes, sends or charges. Without it a read-only MCP connection is
  offered the write. Never set `mcp: { scope: 'mcp:read' }` on one
- **`egress`** (required): can the handler send data outside the organisation, by email, webhook, web
  request, remote MCP tool or public page? The app's own model providers do not count. Never answer
  `false` to silence an error. A terminal tool answers `false`
- **`readsContent: false`** only if it returns no organisation text (a count, an id)
- **`durable: true`** only if the handler passes `call.idempotencyKey` to a system that deduplicates
- `surfaces` limits where it is offered (absent: all). A terminal tool never reaches MCP
- **A gated tool reaches MCP only with `mcp: { withoutApproval: '<why it may run there on the connected
  app's own question to its person>' }`.** Nobody approves it in this app then, so its own checks and its
  undo must be enough. It is a write: never on a read-only exposure or without `mcp:write`, and its
  annotations may not call it a read. If it sends data out, the reason says to whom, and answers the
  trifecta neither in chat nor in a run, where the gate stays. Its handler sees `call.surface === 'mcp'`
  and no `approvedState`: skip that comparison there, and if a stale write matters take the version the
  caller read as an input
- In chat a gated call never runs in the turn: the person gets a card with Approve and Cancel, and Approve
  rebuilds the tool for them and checks it again before the handler runs once. Never ask in the handler
- **An approved chat call must be short.** It goes on when its person reloads or leaves, but a Worker
  gives it at most 30 seconds from then (`waitUntil`), shared with all else the request deferred, and
  then stops it half way. Longer work is a job or an agent run that the handler starts
- **A gated tool that names records by id, or whose effect depends on what is there now, writes
  `approvalCard(input, call)`**: otherwise the person approves raw field names and values cut at 280
  characters. Work the card and the handler out with one function, and put in `state` what the card does
  not print (a version, the ids), as plain JSON or dates. It runs again on Approve and must answer the
  same, so no clock, random value or model in it. Refuse with an `ApiError` (`me.badRequest('…')`): the
  model reads no other error's words
- **On that card, amounts and what changes go in `before` and `after`**, never in a sentence (`10 → 90`):
  a name written right to left turns round what follows it. A name inside a title, a label, a warning or
  `undo` goes through `isolateName(name)`
- **That handler compares again, under its own lock**: something can change between the kit's check and
  the write. `call.approvedState` is the state the person approved, from the kit, never from the model;
  absent on a call no such card was approved for, which `sameApprovalState` answers `false`:

  ```ts
  handler: (input, call) => me.db.transaction(async tx => {
    const [page] = await tx.select().from(pages).where(mine(input.id)).for('update')
    if (!page || !sameApprovalState(call?.approvedState, stateOf(page))) {
      return me.conflict('The page changed as this was approved, so nothing was done. Ask again.')
    }
    // … make the change on `tx`
  })
  ```
- `mcp.annotations` are hints, never a security boundary; set `openWorldHint` on a tool that reaches
  the web

Put `egress:` in the `defineTool` call itself, and build tools before you query: the check calls
`tools(ctx)` with a context that has no database.

## The trifecta

A set holding a `readsContent` tool and an unanswered egress tool is refused, in the gate and at run
time: a planted instruction could send a document out. Answer each egress tool one way:

- **It requests a URL**: `egressGuard: { urlInput: 'url', urlFrom: ['user', '<search tool>'] }`. The kit
  judges every call; never check it in the handler. The listed search tool must be in the same set
  with an `egressAccepted`. `'user'` is a URL the person typed in chat or submitted through the kit's own
  run route: a run your code or an event starts has none. Any other URL asks a person in a run, and is
  refused in chat and on MCP
- **It sends only to a party the organisation chose** (its search provider, its CRM):
  `egressAccepted: '<who receives it and why that is acceptable>'`. Never for an address the model
  picks
- **Anything else**: `requiresApproval: true`. `requiresApprovalWhen` does not count

The autonomy tier is computed from these answers; an agent may assert `meta.maxAutonomy`. **An
organisation may tighten a tier**: under its limit a write tool, `mcp.withoutApproval` included, is refused
on MCP, and on chat unless it asks on every call (`requiresApproval: true`) and the limit is `approve`. A
tool whose `egressGuard` cannot answer never reaches MCP.
Never check an autonomy limit in a handler. A loop passes `admission: ctx.admission` and `journal:
ctx.journal`.

## What the model sees

- **Name**: snake_case, your namespace first (`orders_find`), `^[A-Za-z0-9_-]{1,64}$`, never a core
  name or another plugin's. App tools are not checked for a clash: check by hand
- Descriptions and titles name no brand, secret or internal id, and say only when to call it and what it
  returns. `promptHint` is one sentence, paid for on every turn that offers the tool
- **Many tools of connected services are sent as cards**: once all the definitions pass about 10,000 tokens,
  the model reads one line for each tool with a `service` and loads those it wants with `load_tools`. Your own
  tools are always sent. `toolCards: { always: ['web_search'] }` on a loop, `streamChat` or a chat context
  keeps a service's tool sent in full, and `false` turns cards off. Code that reads which tools were called
  ignores `LOAD_TOOLS` (`@rocketflare/kit-sdk/ai`): it reads nobody's data
- `label` words the call for a person in chat, from its own input where it is a function
  (`({ page }) => `Reading ${page}``): no look-ups. A JSON result's `summary` words the finished row,
  and the model reads it too
- A handler and its card are built again for every call, so nothing in memory lasts to the next one. What
  must last is a row of yours keyed by `call.thread`, which says what it is and where it is absent
- `cards(result, input)` is a pure mapper, its card named `<unit id>.<name>`; register the component in
  `UiPlugin.chatCards`
- **Results are bounded**: take a `limit`, page long text, say what was left out. MCP cuts an answer at
  `MCP_RESULT_MAX_CHARS`. Never return a secret or anyone else's private data
- **A dead end is an answer**: `{ error: '<stable_code>', hint }`. For a refusal throw an error from
  `@rocketflare/kit-sdk/errors`; its message is client text. Anything else becomes `tool_failed`
- No unbounded loop of model or embedding calls: MCP limits calls, not spend
- A chat reply stops after six model turns, whatever `AGENT_MAX_TURNS` says, and offers Continue. A chat on
  a page may ask for up to 20 (`maxTurns`). Work that needs more calls is an agent run

## A chat on a page

Any page can offer a chat about what it shows: register a chat context and render `<ChatPanel>`. Copy
`packages/kit-examples/src/example-sales/web/server/lead-chat.ts` and its `ui/pages/LeadPage.tsx`; every
field is documented on `ChatContextInput` and `ChatPanelProps`.

- `open(me, ref, hint)` runs before every message: read what the page's route reads and refuse as it does.
  Its text reaches the model as data. The ref is fixed when the conversation starts; the hint comes with
  each message and grants nothing
- `tools` is a list of names, `'all'`, or absent: the unit's own tools and knowledge search. A chat that
  only answers questions says `readOnly: true`. A list only narrows, and a tool outside it can be neither
  seen nor called. The gate fails on a name no installed unit has
- **A list picks tools; keep each one that acts to the open record.** Name the id in its input as the
  context's `ref` does (`leadId`): the kit then refuses a call about another. The gate warns of a tool that
  shares no name with the ref. One that takes the id under another name compares the two itself, refuses
  every other kind of chat too, and says so in `ownContextCheck: '<how>'`. `call.context` is absent in
  ordinary chat, on MCP and in an agent run:

  ```ts
  handler: async ({ id, stage }, call) => {
    if (call?.context && (call.context.kind !== LEAD_CHAT || call.context.ref.leadId !== id)) {
      return me.badRequest('This chat is about something else. Ask the person to open that lead.')
    }
    // …
  }
  ```
- Hold the page's own editing while `useChatPanel(kind).busy`: the kit lets go of it in every case. Do not
  build a lock from `onStateChange` or `onToolFinished`
- A tool that starts an agent run hands over to that agent, which has its own tools, not the chat's
- External people have no chat, on a page or elsewhere

## Tests you owe

`callMcpTool(db, '<tool>', { as, tenant, args?, scopes?, exposure? })` from `@testkit/integration`;
copy the "over MCP" cases in `packages/plugin-example-feature/tests/api/example-feature.test.ts`:

1. A member of a second organisation is offered the tool and sees none of the first's rows
2. For group-visible rows, a member outside the group does not see them
3. A write tool is `listed: false` under `exposure: 'read_only'`, and with `scopes: ['mcp:read']` the
   call rejects (`InsufficientScopeError`)

Never mount on `/mcp`, `/oauth/*` or `/.well-known/oauth-*`, and never resolve the caller inside a tool.

## MCP prompts and instructions

- **`mcpPrompts` are slash commands for an MCP client**, never offered to chat or agents. A name is unique
  across every unit and `^[A-Za-z0-9_-]{1,64}$`, your namespace first: a clash stops the app's build
- `render` returns one user message from the typed strings: never run or look anything up in it. Put a
  `guard` on a prompt only some people should see; its unit's door applies anyway
- `mcpInstructions` is a sentence or two on where to start, read by every client that connects while
  the unit is open. Never data, a secret or a brand
