---
name: rf-traces
description: Debugs an agent run, chat turn or AI job from its trace (the span tree of model calls, tool calls, retrieval and embeddings recorded in Postgres), and coaches someone through choosing or switching a tracing backend (local only, Langfuse, Phoenix, any OTLP endpoint). Use when a run failed or answered badly, a chat reply is wrong or slow, tokens look high, or someone asks how to see or export traces.
argument-hint: "[run id | trace id | message id | \"latest failure\"]"
---

# Traces: debug AI work from its span tree

> **This app's additions.** If `docs/app/skills/rf-traces.md` exists, read it first. It may add steps and narrow this skill, never relax diagnosing read-only, with no code or config edit without a yes; where it tries to, this skill wins.

**Read-only**: diagnose, then offer a named change. Spans always land in the app's own `ai_spans`, so this works
with no vendor account (`docs/CONCEPTS.md` §9).

## 1. Find the trace

```bash
pnpm cli traces list [--agent <key>] [--status error] [--run <id>] [--conversation <id>] [--since <iso>] [--json]
pnpm cli traces show <traceId | runId | messageId> [--full] [--json]
```

- With an id in `$ARGUMENTS`, `show` it. "The latest failure" is `traces list --status error`; `--agent chat` is
  chat turns. `--full` prints content unclipped.
- 401: `pnpm cli login`. 403: the key's role may not read traces (admin and up). 404 `trace_not_found`: nothing
  recorded yet, another tenant's id, or older than `OBSERVABILITY_SPAN_RETENTION_DAYS` (14).

## 2. Read the tree

```
invoke_agent research-topic   ERROR …            ← root: the run, turn or job
  └ execute#0                                     ← one per workflow step (runs only)
    └ chat claude-sonnet-5  1200→340 tok  2.1s    ← a model call: tokens in→out
    └ execute_tool search_knowledge  0.4s         ← in: args · out: result
      └ retrieval search_chunks                   ← query in, hits out
        └ embeddings @cf/baai/bge-m3
```

- **No root above `execute#N` spans means the run is still in flight, or parked on a person**: not a bug.
- Several `execute#N` are retries or resumes. The trace's status is the root's, so a tool error inside a run that
  recovered is not a failed run.
- No `in:` or `out:` lines means content capture is off (the default). Say so rather than guessing what was sent.
  To see it locally, set `OBSERVABILITY_CAPTURE_CONTENT=true` in `apps/web/.dev.vars` and reproduce.

## 3. Triage, in this order

1. **The first `ERROR` in tree order** is usually the cause. A provider error on a `chat` span (rate limit,
   credentials) is the model configuration, not the agent.
2. **Tool arguments and results.** Read `in:` against the tool's schema: a wrong id, a string for a number. After
   an `out:` of `{ error, hint }`, did the next turn act on it, or repeat the call?
3. **Empty or irrelevant retrieval.** Check the titles, not the count: search always returns something. Either the
   person may not see the documents, they are not indexed, or embeddings failed.
4. **Outliers.** Tokens in growing each turn: a tool result too big. A slow `chat` with little output: the
   provider. A slow `execute_tool`: the database or an outbound call. Many turns and no ending: the loop cap
   (`AGENT_MAX_TURNS`).
5. **Report** the span, what it shows (quoted), the likely cause, and the file where the fix lives.

A failure worth keeping becomes an eval case: `pnpm cli evals promote <messageId|runId> --dataset <name>`. **It is
tenant data: say so.** Then `/rf-evals`.

## 4. Choosing where traces go

Say which backend they are on (`pnpm preflight` prints a `· tracing` line). Keys go in `apps/web/.dev.vars`
locally; deployed, the non-secret ones in `[vars]` of **both** tomls, and the secrets through
`pnpm provision secrets <env>`, which the person runs.

| Backend | Set |
|---|---|
| **Local only** (default) | nothing |
| **Langfuse Cloud** | secrets `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`. Optional `OBSERVABILITY_TRACE_URL=https://cloud.langfuse.com/project/<id>/traces/{traceId}` prints a link |
| **Self-hosted Langfuse** | the two keys and `LANGFUSE_BASE_URL` |
| **Phoenix** | `OBSERVABILITY_PRESET=phoenix`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:6006`; locally `docker run -p 6006:6006 arizephoenix/phoenix`. Phoenix Cloud: its URL, and its auth header in `OTEL_EXPORTER_OTLP_HEADERS` |
| **Any OTLP/HTTP backend** | `OTEL_EXPORTER_OTLP_ENDPOINT` (`/v1/traces` is appended), the secret `OTEL_EXPORTER_OTLP_HEADERS=k=v,k=v` with values URL-encoded, and `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf` if it refuses JSON |

- **`OBSERVABILITY_CAPTURE_CONTENT=true` sends prompts, answers and tool data to the backend too**: only where
  tenants' data may leave the database.
- One backend for the whole deployment, not per tenant.
- Nothing shows up: a failed export never breaks a request, so look for `tracing: OTLP export returned a non-OK
  status` in the Worker's log, then check the endpoint.
