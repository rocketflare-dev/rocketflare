# kit-ai: the tool loop (`tool-loop/`)

Part of `@rocketflare/kit-ai` (the package guide is `packages/kit-ai/README.md`). The loop that
calls a model with tools, and what it checks before each call: the tool context, egress, the
autonomy tiers and limits, which surface offers which tool. This is not where a tool goes: a tool
lives with what it serves (`knowledge/tools/` for the kit's built-ins, a domain's or a plugin's
unit for the rest; `.claude/rules/kit/tools.md`).

## The modules

| File | What |
|---|---|
| `agent-loop.ts` | the loop and its building blocks (below): `cachedSystem`, `withRollingCacheBreakpoints`, `Tool`, `callStructuredTool`, `runToolLoop`, `parseToolLoopCheckpoint`, `runStreamingChat`, the approval gate |
| `internal/context.ts` | `AgentToolContext` and `ToolSourceUnit`, what a tool builder is handed (the tools barrel re-exports them). In inference so no context imports a later one |
| `internal/surfaces.ts` | `offeredOn`: `Tool.surfaces`, and never a terminal or approval-gated tool on `mcp` |
| `internal/egress.ts` | the `egress` VALUE check: `readToolEgress(units)` calls each unit's `tools(ctx)` with `stubToolContext()` (every flag on, `can` always true, a database that throws) and reads `egress` / `readsContent` off the returned values, so an `as Tool` cast hides nothing. A unit is `{ kind, id, tools(ctx) }`, handed in by the caller (`knowledge/tools/internal/tool-units.ts` assembles them); a builder that throws is `unreadable`, never guessed. `apps/web/scripts/tool-egress.ts` prints it for `pnpm plugin check`; `packages/kit-testkit/checks/config/tool-egress.test.ts` unions it with every unit's static `defineTool` read and FAILS a tool without an answer |
| `internal/egress-required.ts` | the runtime half: `refuseUnansweredEgress` throws `ToolEgressUnansweredError` (`tool_egress_unanswered`, naming the tools and their units). `buildAgentTools` calls it on the whole list, so chat, agent runs (settled `failed`, never retried) and the MCP server refuse alike |
| `internal/egress-guard.ts` | the source rule on an egress tool (`Tool.egressGuard`) and the recorded acceptance (`Tool.egressAccepted`), pure: `judgeEgressCall` (no URL, a credential in the URL, unsourced), `sourcedUrls` (the person's URLs, plus `url` values in successful results of listed tools that carry an acceptance, never the guarded tool's own), `transcriptCalls`, `urlCredentialProblem`. `runToolLoop` refuses a credential in `authorize` and gates an unsourced URL in `collectGates` (`onReject: 'tell_model'`); `runStreamingChat` answers `egress_refused` (`opts.egress` carries the window's provenance); `toolsFor('mcp')` refuses through `guardMcpEgress` |
| `internal/requester-urls.ts` | the URLs the REQUESTER wrote (`ToolCtx.requesterUrls`, the `'user'` source of a source rule), so text arriving from elsewhere cannot point a guarded tool at an address the person never asked for |
| `internal/governance.ts` | the autonomy tier (`suggest` / `approve` / `act`) and the trifecta (a `readsContent` tool plus an egress tool with no approval, source rule or acceptance in one set: refused, `AgentTrifectaError` before a loop's first turn, `refuseChatTrifecta` in chat), computed from each tool's facts: one pure judge for the gate, the runtime and the inventory. `admitAgentTools` is what the runtime's `ctx.admission` runs: a loop above `meta.maxAutonomy` throws `AgentAutonomyExceededError` (the run `failed`, `agent_autonomy_exceeded`); a set holding the trifecta throws `AgentTrifectaError`. Under an organisation's autonomy limit, `tightenTools` makes every write or egress tool ask a person (applied by the admission to the tools a loop runs and to the set it judges) |
| `internal/surface-limits.ts` | a unit's autonomy limit on chat and MCP (no agent, nobody to ask): `toolsFor('chat' \| 'mcp')` and kit-sdk's `streamChat` read `unitAutonomyLimits` (remembered for the invocation, `forgetUnitAutonomyLimits` on every limit write; started beside the build when a unit contributes tools, applied only when the set holds an ungated write or egress tool; MCP reads it with the member), and `limitSurfaceTools` swaps each such tool's handler of a limited unit for a refusal: in chat a JSON `autonomy_limited` result, on MCP a 403 `autonomy_limited` |
| `tables/` | `autonomy_limits`: an organisation lowering one agent's or one unit's tier (kit-agents administers it) |

## The loop (`agent-loop.ts`)

- `Tool`: a zod schema and an optional handler (no handler means a terminal tool).
  `callStructuredTool`: a forced tool, one retry; `StructuredOutputError.issues` is the zod issues,
  or `{ reason, stopReason, text }` when there was no call.
- `runToolLoop`. **`admission` is REQUIRED**: a `ToolLoopAdmission`, a class with a private field
  so a literal never type-checks, checked again at run time (`ToolLoopAdmission.is`). None means
  `ToolLoopNotAdmittedError` (`tool_loop_unadmitted`) before anything is recorded or sent. Its
  `admit(tools, key)` judges the loop's own tools before the first turn, and `toolsToRun` hands back
  the handlers that run (audited, tightened).
- It is resumable: `onCheckpoint` fires BEFORE a turn's tools run and after, and `resume`
  continues, so `maxTurns` and usage are run-wide. `parseToolLoopCheckpoint` turns storage into a
  `ToolLoopCheckpoint` or **null**, never a throw.
- **The journal** (`journal`: a `ToolLoopJournal` → `ToolLoopRecord`, `key` defaulting to
  `tool-loop`) records each model turn (`toolLoopRequestHash` over the transcript and tool names,
  `toolLoopSystemHash`), served when `accept` agrees (default: the same request hash), with
  recorded `injected` steering re-applied and `beforeTurn` not asked again; and each tool result by
  `toolCallId` as it settles, served on a retry. `Tool.sideEffects` writes `started` first, and a
  `started`-only record settles as `UNKNOWN_OUTCOME_RESULT` unless `Tool.durable`. The salvage is
  turn `SALVAGE_TURN` (0). Served work emits no `onEvent` unless `reemitServed` (replay);
  `onStep` gets `served: true`. Handlers receive `ToolCallInfo { toolCallId, idempotencyKey }`.
  `parseRecordedModelTurn` answers null on a bad row, never a throw.
- `policy`: `maxTurns`, `maxToolCalls`, `maxConcurrentToolCalls` (default 4; a cap of 1 is
  sequential), `maxDurationSeconds`, `repeatedFailureLimit`, counted across attempts (active time in
  the checkpoint's `activeMs`, the rest from the transcript), then `onExhaustion`: `'final-answer'`
  forces ONE call to the single terminal tool (`salvaged: true`), `'fail'` throws
  `ToolLoopExhaustedError`. No policy keeps the old behaviour. `authorizeTool` refuses a call by
  rule BEFORE the gates are collected.
- **The approval gate:** `Tool.requiresApproval` / `requiresApprovalWhen` / `approvalMessage` /
  `allowEdits` / `onReject`; `InterruptRequested` and `InterruptDeclinedError`; `approvals`,
  `onInterrupt`, `runApproved` and `beforeTurn` on `RunToolLoopOptions`; `stopReason:
  'interrupt'`; `appendUserText` (never two consecutive user turns: Anthropic rejects them, and
  naive steering produces exactly that). The gate scans the WHOLE turn after the assistant message
  is pushed and before any handler runs, checkpoints, then raises. `resumePendingToolCalls`
  answers a parked checkpoint's trailing `tool_use` blocks through **the same** `executeToolUses`.
  `runHandler` rethrows `InterruptRequested` and ONLY that. `ToolApproval.approvedCall` binds a
  go-ahead to the shown tool and arguments, once per attempt.
- `runStreamingChat` is the chat engine. It deliberately does not park: chat has no host that can
  park a turn, so it drops every tool that declares a gate before the model sees the list.

## Rules

- **A gated tool is gated by the LOOP, never its handler.** Never fork `executeToolUses`, or the
  gate is bypassed on resume.
- **A tool call a RULE forbids is `authorizeTool`**, not a check in the handler.
- **A loop's limits are a `policy`**, never a hand-rolled turn counter or salvage.
- **Every tool answers whether it can send data out** (`egress`); a tool without an answer is
  refused at build time and fails `packages/kit-testkit/checks/config/tool-egress.test.ts`.
- How an agent drives the loop (journal, checkpoint, admission, approvals) is kit-agents'
  `packages/kit-agents/src/runtime/README.md`.

## Tests

Under `packages/kit-ai/tests/config/`: `agent-loop.test.ts`, `agent-tool-loop-interrupt.test.ts`,
`agent-concurrent-tools.test.ts`, `agent-policy.test.ts`, `egress-guard.test.ts`,
`tool-egress.test.ts`, `tool-governance.test.ts` and `tool-surfaces.test.ts`. The journal is
kit-agents': `packages/kit-agents/tests/config/agent-loop-journal.test.ts`. In an app the gate
never runs them; run them over an app with
`pnpm test --kit kit-ai config packages/kit-ai/tests/config/agent-loop.test.ts`. The
app's own checks over its units are `packages/kit-testkit/checks/config/tool-egress.test.ts` and
`packages/kit-testkit/checks/config/tool-governance.test.ts`, which the gate always runs.
