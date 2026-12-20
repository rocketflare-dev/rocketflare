# `@rocketflare/kit-sdk/workflow`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/workflow.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`WorkflowCtx` — a plugin's half of a durable multi-step run.

**Functions:** [`workflowCtxOn`](#workflowctxon)

**Classes:** [`DuplicateStepNameError`](#duplicatestepnameerror)

**Interfaces:** [`StepCtx`](#stepctx) · [`StepOptions`](#stepoptions) · [`WorkflowCtx`](#workflowctx)

## DuplicateStepNameError

class.

Thrown when a run reuses a step name — see rule 1.

```ts
class DuplicateStepNameError extends Error
```

- `constructor(name: string)`

## StepCtx

interface.

What a step body is handed.

```ts
interface StepCtx extends PluginContext
```

- `name: string` — The step's own name, so a log line can say which one it came from.
- `realtime: StepRealtime` — Nudges, collected and awaited before the step returns.

Inherited from [`PluginContext`](types.md#plugincontext).

## StepOptions

interface. Declared in `packages/kit-core/src/platform/types.ts`.

```ts
interface StepOptions
```

- `retries?: { limit: number delay: Duration backoff?: 'constant' | 'linear' | 'exponential' }`
- `timeout?: Duration`

## WorkflowCtx

interface.

```ts
interface WorkflowCtx
```

- `config: AppConfig`
- `env: PluginBindings`
- `logger: Logger`
- `platform: PluginPlatform` — The run's capabilities, built once for this `run()` and shared by its steps.
- `step<T>(name: string, options: StepOptions, fn: (ctx: StepCtx) => Promise<T>): Promise<T>` — Run one durable step.
- `step<T>(name: string, fn: (ctx: StepCtx) => Promise<T>): Promise<T>`
- `waitForEvent(name: string, options: { type: string; timeout?: Duration }): Promise<unknown>` — Park the instance until somebody sends this event, or the timeout expires.

## workflowCtxOn

function.

Adapt a run's `Step` into the plugin surface.

```ts
function workflowCtxOn(step: Step, invocation: WorkflowInvocation): WorkflowCtx
```
