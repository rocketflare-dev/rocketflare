# `@rocketflare/kit-testkit/fixtures/fixture-agents`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/fixture-agents.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Fixture agents for the kit's CORE tests — the runtime, the routes, the run pages — so that none of them borrows one of the example agents (`kind.

**Functions:** [`withFixtureShared`](#withfixtureshared)

**Constants:** [`FIXTURE_AGENT`](#fixture_agent) · [`FIXTURE_AGENT_B`](#fixture_agent_b) · [`FIXTURE_FLAG`](#fixture_flag) · [`fixtureServer`](#fixtureserver) · [`fixtureShared`](#fixtureshared)

**Interfaces:** [`FixtureServerPlugin`](#fixtureserverplugin) · [`SharedBarrelLike`](#sharedbarrellike)

## FIXTURE_AGENT

const.

An exclusive agent taking `{ text }`.

```ts
const FIXTURE_AGENT = KEY_A as string as AgentKey
```

## FIXTURE_AGENT_B

const.

A second exclusive agent taking `{ topic }` — for "another agent beside it".

```ts
const FIXTURE_AGENT_B = KEY_B as string as AgentKey
```

## FIXTURE_FLAG

const.

The fixture unit's own feature flag.

```ts
const FIXTURE_FLAG = FIXTURE_PLUGIN_ID
```

## fixtureServer

const.

The server half.

```ts
const fixtureServer: FixtureServerPlugin
```

## FixtureServerPlugin

interface.

A fixture server plugin as these fixtures build one.

```ts
interface FixtureServerPlugin
```

- `readonly shared: SharedPlugin`
  - `readonly id: string` — Matches `PLUGIN_ID_RE`; the namespace for everything below.
  - `readonly label: string` — Human name, for the plugin list and the install plan.
  - `readonly version?: string` — The plugin's own semver, mirrored from its `rocketflare-plugin.json`.
  - `readonly agentKeys?: readonly string[]` — Agent keys this plugin registers — `AGENT_KEYS` is the example agents' keys, then every unit's.
  - `readonly promptKeys?: readonly string[]` — Prompt registry keys this plugin owns; `ServerPlugin.prompts` must cover exactly these.
  - `readonly jobs?: readonly JobVariant[]` — Job envelope variants as DATA.
  - `readonly subjects?: readonly string[]` — CASL subjects this plugin adds, unioned into `Subjects`.
  - `readonly features?: Readonly<Record<string, FeatureDefinition>>` — Feature-flag definitions keyed by flag key, merged into `FEATURE_FLAGS`.
  - `readonly config?: ZodRawShape` — Extra `[vars]` / secrets, merged into the Worker's config schema (`apps/web/src/config.ts`).
  - `readonly realtimeRoots?: readonly string[]` — Query-key roots that `access.changed` should invalidate.
  - `readonly events?: Readonly<Record<string, ZodTypeAny>>` — Events this plugin EMITS, name → payload schema.
  - `readonly roles?: AddedRoles` — Tenant roles this plugin OFFERS (`defineRoles`), keyed `<id>_<name>` (`portal_member`), and listed in `plugin.json`'s `roles`.
- `readonly agents: Readonly<Record<string, AnyAgentDefinition>>`
- `readonly prompts: Readonly<Record<string, PromptDefinition>>`

## fixtureShared

const.

The shared half.

```ts
const fixtureShared: SharedPlugin
```

## SharedBarrelLike

interface.

The shared plugin barrel as a `vi.mock` factory receives it.

```ts
interface SharedBarrelLike
```

- `readonly sharedPlugins: readonly SharedPlugin[]`

## withFixtureShared

function.

`@rocketflare/shared/plugins` with the fixture plugin appended.

```ts
function withFixtureShared<B extends SharedBarrelLike>(actual: B): B
```
