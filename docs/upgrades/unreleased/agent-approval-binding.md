---
breaking: false
migrations: []
areas: [ai, agents, ui, security]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Agent runs stop once their requester loses access, and approvals bind to the arguments that run: chat cards show the parsed input field for field, and an approver's edit is judged by `authorizeTool`.

- An agent run whose requester was removed from the organisation or blocked no longer goes on as its unit: at its next attempt, queued or resumed, it settles `cancelled` with the reason `requester_lost_access` before any model call or tool, and its open asks expire.
- A chat turn parses a gated tool call's input with the tool's schema before it asks: the ask stores, digests and shows that parsed value, and Approve runs exactly it. A call whose input does not parse asks nothing and is refused as invalid.
- The chat approval card lists every field the call runs with (the 12-field cap is gone, each value is still capped at 280 characters); `moreFields` in `GET /api/chat/conversations/:id/approvals/:approvalId` is always 0, and the card no longer renders "and N more fields".
- Approve refuses (409 `approval_unavailable`, `details.reason: input_changed`) an ask whose stored input, parsed by the tool's schema today, no longer matches what was shown.
- In `runToolLoop`, when an approver edited a gated call's arguments, `authorizeTool` is asked again about the edited input immediately before the handler; a refusal is the error result the model reads, and the handler does not run.

## How to apply

- Treat a run that ends `cancelled` with the reason `requester_lost_access` in the app's own run pages, notifications or tests as the requester having left, not as a person cancelling it. <!-- applies: grep **/*.ts* tenant_suspended|domain_unavailable -->
- Update the app's own tests that expected a run to succeed after its requester was removed or blocked: it now ends `cancelled`. <!-- applies: grep **/*.test.ts blockedAt|/api/members/ -->
- Update the app's own UI tests that expected the chat approval card to show "and N more fields": the card lists every field instead. <!-- applies: grep **/*.test.tsx more fields? -->
- Make an agent's `authorizeTool` accept an input as the tool's schema parsed it, as well as the model's raw input: it is now also asked about an approver's edited arguments. <!-- applies: grep **/*.ts authorizeTool -->
- Chat asks still pending when the release deploys may answer 409 `input_changed` on Approve if the model's input carried fields the tool's schema drops; the person asks again. <!-- applies: info -->

## Conflicts to expect

- packages/kit-agents/src/runtime/internal/runtime.ts → `executeRun` settles a lost requester's run before the version check → keep the kit's gate and re-make the app's edit around it.
- packages/kit-ai/src/tool-loop/agent-loop.ts → `runStreamingChat` asks with the parsed input and `executeToolUse` takes the turn and judges an edited input → take the kit's and re-make the app's edit.
- packages/kit-ai/src/chat/internal/approvals.ts → `APPROVAL_MAX_FIELDS` is removed and `approvalFields` lists every field → take the kit's.
- packages/kit-ui/src/components/chat/ApproveToolCallCard.tsx → the "and N more fields" line is removed → take the kit's and re-make the app's styling.

## Verify

- `pnpm test --kit kit-agents api packages/kit-agents/tests/api/security/lost-requester-run.test.ts` passes.
- `pnpm test --kit kit-ai api packages/kit-ai/tests/api/security/chat-approval-binding.test.ts packages/kit-ai/tests/api/security/edited-approval-authorize.test.ts` passes.
- `pnpm gate` passes.
