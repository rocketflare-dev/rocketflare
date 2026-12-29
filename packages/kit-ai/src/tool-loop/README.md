# kit-ai: the tool loop (`tool-loop/`)

The loop that calls a model with tools, and what it checks before each call. Writing a tool:
`.claude/rules/kit/tools.md`. Driving the loop from an agent (journal, checkpoint, admission,
approvals): `.claude/rules/kit/agents.md`.

## The loop (`agent-loop.ts`)

- **`admission` is required**, and it is a class with a private field so that a literal cannot stand in
  for it. Never make it optional or add a way round it
- **A gated tool is gated by the loop, never by its handler.** The gate reads the whole turn before any
  handler runs, checkpoints, then raises. A resumed turn runs through the same `executeToolUses`: never
  fork it, or the gate is skipped on resume
- An approval covers the tool and the arguments the person was shown, once per attempt
- A call that a rule forbids is refused in `authorizeTool`, before the gates are collected; an approver's
  edited input is judged by it again, just before the handler runs
- `runHandler` rethrows `InterruptRequested` and nothing else; any other error is a result the model reads
- **A side effect is recorded as `started` before it runs.** A record that stayed `started` settles as an
  unknown outcome the model is told about, never as a second run, unless the tool is `durable`
- A journal answer is served only when the request hash agrees. A bad journal row or checkpoint parses to
  null, never to a throw
- Limits are a `policy` counted across attempts, never a turn counter in a caller
- Never push two user turns in a row: Anthropic refuses them. Use `appendUserText`
- **Tool cards (`internal/tool-cards.ts`) change what a turn is sent, never what the loop holds**: admission
  and `byName` keep the whole set. With no cards in play a request must stay exactly as it was, or runs in
  flight are asked again. What is loaded and which turns were free are read from the transcript, never kept,
  so a resume agrees; the cards must not change during a run, for the system prompt is hashed
- `runStreamingChat` cannot park, so it drops every tool that declares a gate before the model sees the
  list. A chat tool that needs approval is an agent's

## Egress and governance (`internal/`)

- **A tool that does not say whether it can send data out is refused**, in the gate (`egress.ts`) and at
  run time (`egress-required.ts`). A builder that throws is unreadable, never guessed
- **`governance.ts` is the one judge** for the gate, the runtime and the inventory: the autonomy tier, and
  the trifecta (a tool that reads content beside one that can send it out, with no approval, source rule
  or acceptance), which is refused before the first turn. Never copy its logic to a surface
- The source rule (`egress-guard.ts`) accepts a URL from the person, or from a listed tool's successful
  results, never the guarded tool's own. Text that arrived from elsewhere is not the person's:
  `requester-urls.ts` decides what is
- MCP has no transcript of ours to trace a URL to, so a tool with a source rule is refused there
- A terminal tool never reaches MCP, nor an approval-gated one unless its author wrote `mcp.withoutApproval`. That
  field answers for MCP alone: chat, agent runs and the trifecta never read it (`surfaces.ts`)
- Under an organisation's autonomy limit, a write or egress tool asks a person in a run and is refused in
  chat and on MCP, where nobody can be asked. Every write of a limit calls
  `forgetUnitAutonomyLimits`
