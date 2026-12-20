# `@rocketflare/kit-testkit/fixtures/agent-runs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/agent-runs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A run of a real agent, step by step, in-process.

**Functions:** [`answerRun`](#answerrun) · [`continueRun`](#continuerun) · [`decideWithShapes`](#decidewithshapes) · [`listReplayableRuns`](#listreplayableruns) · [`liveReplayWarnings`](#livereplaywarnings) · [`parkOnAsk`](#parkonask) · [`readRun`](#readrun) · [`recordingVersionProblem`](#recordingversionproblem) · [`replayRun`](#replayrun) · [`startRun`](#startrun)

**Interfaces:** [`AnswerRunOptions`](#answerrunoptions) · [`ContinueRunOptions`](#continuerunoptions) · [`ReplayOptions`](#replayoptions) · [`ReplayResult`](#replayresult) · [`RunRef`](#runref) · [`StartRunOptions`](#startrunoptions)

**Types:** [`ReplayMode`](#replaymode)

## answerRun

function.

Answer what a parked run is waiting on, as the resolve route does, then un-park it so `continueRun` picks it up.

```ts
async function answerRun(db: AgentsDatabase, options: AnswerRunOptions)
```

## AnswerRunOptions

interface.

```ts
interface AnswerRunOptions extends RunRef
```

- `userId: string` — The person answering.
- `payload?: unknown` — The answer (an approval's `{ approved: true }`, a form's values).
- `status?: 'resolved' | 'cancelled'` — `cancelled` declines.
- `interruptId?: string` — Answer only this ask.

Inherited from [`RunRef`](#runref).

## continueRun

function.

The Workflow's execute step, once, over a claimed run.

```ts
function continueRun( env: TestEnv, db: AgentsDatabase, ref: RunRef, options: ContinueRunOptions = {} )
```

## ContinueRunOptions

interface.

```ts
interface ContinueRunOptions
```

- `agents?: AgentDirectory` — The agents the run was started against (the default is the app's, as for `startRun`).
  - `keys(): readonly string[]` — Every installed agent key, in the registry's order (core first, then each unit's).
  - `get(agentKey: string): Def | undefined` — The agent's definition; `undefined` for a key no installed unit declares.
  - `unitOf(agentKey: string): string` — The unit that owns an agent.
- `logger?: Logger`

## decideWithShapes

function. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

`sift` and `pick` on top of any raw decide — the runtime's, or replay's, which serves recorded answers.

```ts
function decideWithShapes( raw: (key: string, request: DecisionRequest, options?: ModelCallOptions) => Promise<Decision> ): AgentDecide
```

## listReplayableRuns

function. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

The settled runs of one agent in one tenant, newest first.

```ts
async function listReplayableRuns( db: AgentsDatabase, query: { tenantId: string; agentKey: AgentKey; since?: Date; limit?: number; runId?: string } ): Promise<AgentRunRow[]>
```

## liveReplayWarnings

function. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

What a LIVE replay should be told before it starts.

```ts
async function liveReplayWarnings( db: AgentsDatabase, cfg: AgentsConfig, platform: Pick<Platform, 'ai'>, tenantId: string, options: { workerHasAi: boolean } ): Promise<string[]>
```

## parkOnAsk

function.

Park a running run on an ask of `spec` under `key`, as an agent's `ctx.ask` does.

```ts
async function parkOnAsk( db: AgentsDatabase, ref: RunRef & { key: string; spec: AgentInterruptSpec } )
```

## readRun

function.

What a run has recorded, read back as the run pages read it.

```ts
async function readRun(db: AgentsDatabase, tenantId: string, runId: string)
```

## recordingVersionProblem

function.

Replay a recorded run (a file `pnpm web agent:replay <agent> --record <dir>` wrote) STRICTLY against today's agent, in a fresh organisation, and say whether its version must be bumped.

```ts
async function recordingVersionProblem( env: TestEnv, db: AgentsDatabase, recordingText: string, options: { agents?: AgentDirectory; logger?: Logger } = {} ): Promise<string | null>
```

## ReplayMode

type. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

`strict`.

```ts
type ReplayMode = 'strict' | 'live'
```

## ReplayOptions

interface. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

```ts
interface ReplayOptions
```

- `mode?: ReplayMode` — Default `strict`.
- `platform: Pick<Platform, 'ai' | 'storage' | 'jobs'>` — The hosted models a live replay resolves through, as the Worker would (`ai: null` = none), and the store and queue the agent's plugin context hands its tools (`storage()`, `emit`).
- `units: readonly CoreUnit[]` — The app's units (`kit.units`), as the Worker's run holds them.
- `contracts: KitContracts` — The app's contracts (`kit.contracts`), beside `units`.
- `rows?: RecordRows` — Replay these rows (a recording's) instead of reading the run's from the database.
  - `decisions: AgentRunDecisionRow[]`
  - `effects: { key: string; result: unknown; at: Date }[]`
  - `interrupts: AgentRunInterruptRow[]`
  - `steering: AgentRunEventRow[]`
  - `turns: AgentRunTurnRow[]`
- `logger: Logger`

## ReplayResult

interface. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

```ts
interface ReplayResult
```

- `runId: string`
- `agentKey: string`
- `recordedStatus: AgentRunStatus`
- `replayStatus: ReplayStatus`
- `error?: string` — The agent's error, when the replay failed (redacted, one line).
- `verdict: 'match' | 'differs' | 'incomplete'` — `match`.
- `outputDiff: JsonDiffEntry[]`
- `decisions: ReplayDecision[]`
- `turns: ReplayTurn[]` — Every tool-loop model turn the replay took, and where its answer came from.
- `orderDrift?: { recorded: string[]; replayed: string[] }` — Set when today's code asks its top-level `once` / `decide` keys in a different order from the run — both lists hold only the keys both sides asked, in each side's order.
- `misses: { kind: ReplayMissKind; key: string }[]`
- `writes: string[]` — Writes the agent attempted and the replay refused — information, not a failure.
- `reran: string[]` — `once` keys a live replay ran again (`{ replay: 'rerun' }`).
- `events: AgentEvent[]`
- `artifacts: string[]`
- `liveUsage?: TokenUsage` — Live only.

## replayRun

function. Declared in `packages/kit-agents/src/runtime/internal/replay.ts`.

Replay one settled run with `agent` — the registry's, or a candidate with the same key.

```ts
async function replayRun( db: AgentsDatabase, cfg: AgentsConfig, env: RuntimeEnv, run: AgentRunRow, agent: AnyAgentDefinition, options: ReplayOptions ): Promise<ReplayResult>
```

## RunRef

interface.

A run's two ids.

```ts
interface RunRef
```

- `runId: string`
- `tenantId: string`

## startRun

function.

Queue a run as the start route does and claim it as the Workflow's first step does (unless `claim: false`).

```ts
async function startRun(env: TestEnv, db: AgentsDatabase, options: StartRunOptions)
```

## StartRunOptions

interface.

```ts
interface StartRunOptions
```

- `agents?: AgentDirectory` — The agents to run against.
  - `keys(): readonly string[]` — Every installed agent key, in the registry's order (core first, then each unit's).
  - `get(agentKey: string): Def | undefined` — The agent's definition; `undefined` for a key no installed unit declares.
  - `unitOf(agentKey: string): string` — The unit that owns an agent.
- `tenantId: string`
- `agentKey: string`
- `input: unknown`
- `userId?: string | null` — Who the run is for; its tools answer what this person may read.
- `subject?: RunSubject | null` — The record the run is about (`{ type: '<unit id>:<name>', id }`); none by default.
- `logger?: Logger` — The steps' logger, for a test asserting what a step logs.
- `claim?: boolean` — Claim it too, as the Workflow's first step does.
