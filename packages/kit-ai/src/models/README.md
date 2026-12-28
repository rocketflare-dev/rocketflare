# kit-ai: models (`models/`)

Which model an organisation gets, and the adapters that call one. The engines behind `ctx.decide` are in
`packages/kit-ai/src/decisions/` and are resolved here.

## Resolution (`internal/resolve.ts`)

- **`resolveChat`, `resolveEmbeddings`, `resolveDecisions` and `resolveRerank` choose every model a call
  uses.** Outside them only the settings services read `ai_configs` and `agent_models`. Never rebuild the
  chain in a route. The order for chat:
  the prompt's assigned model, the organisation's default row, the platform's key, Workers AI. For
  embeddings: the organisation's, Workers AI, `EMBEDDINGS_API_KEY`. For decisions: the organisation's row,
  `TYPESAFE_API_KEY`, the model it assigned to the call's fallback prompt, Clef, the chat chain
- **Ask a decision model about one item at a time.** With several unrelated items in one state it mixes them
  up and is confident about it: `askEach`, or the facts judge's one question a request
- With no client it throws `AiNotConfiguredError` (503). Resolve before any row is written or any stream
  opens
- **While a cost cap applies, a platform-billed model with no price is refused**: the cap could not count
  it
- **A `privacy: 'strict'` call never falls through to a model that cannot offer it.** Workers AI cannot, so
  neither can Clef
- To compare the embeddings model only, call `resolveEmbeddingsModel`, which decrypts nothing
- A test answers it with `overrideResolveChatForTests` / `overrideResolveDecisionsForTests`, never
  `vi.mock`

## The adapters (`internal/client.ts`)

- **What a model accepts is data**: `modelTraits(provider, model)` in
  `packages/kit-contracts/src/ai/internal/models.ts`. Never branch on a model id anywhere else. An
  unrecognised id gets the newest generation's rules
- Each adapter recovers once from a refusal the traits misjudged and remembers it for the client's life.
  Correct the trait; do not add a second retry
- **Per-tenant request defaults (reasoning, service tier) are applied in the adapter**, never at a call
  site. A call's own `reasoning` wins over the config's
- The Claude API takes no `temperature`. A compatible vendor takes one only where its traits say so
- **A `reasoning` block goes back unmodified, and only to the provider that produced it.** It is kept in
  checkpoints and never written to chat history. Transcripts are append-only: editing an earlier turn
  invalidates its signature
- A cross-cutting concern is a wrapper around the client (`traceChatClient`, `tapUsage`,
  `guardImages`), never a fork of an adapter
- `@anthropic-ai/sdk` loads on the first call: keep it out of module scope
- An image is checked by `guardImages` before any request. A trace records its type and size, never its
  bytes or URL. Never fetch an image URL here: it is handed to the provider

**Workers AI**

- Answers arrive in two envelopes, `{ response, tool_calls }` or OpenAI's `choices`: read both through
  `readWorkersAiPart`. Streamed tool calls are fragments keyed by `index`
- `WORKERS_AI_TOOL_CHOICE_MODELS` (`providers.ts`) decides both what the picker may offer and which
  models get a real `tool_choice` and streamed tools. Its comment says how to derive an entry again;
  price every addition. A picker is a list of offers, never validation: a stored model that left it keeps
  working
- GLM sometimes writes its call markup as text (`parseToolCallMarkup`), Llama 4 a pythonic call
  `[name(key=value)]` (`parsePythonicToolCall`), and other models the call as JSON in prose
  (`recoverForcedToolCall`)
- A call cannot be aborted, so it is raced against a deadline. The binding throws with no status: map a
  new retryable code in `internal/errors.ts`, or the run fails for good
- Never send null content. A schema refusal retries once with a flattened transcript, except one that
  holds an image, which flattening would drop

## The reranker (`internal/rerank.ts`)

Every score is in [0, 1], best first: a batch with any score outside that range is logits and goes
through `toUnitScores`. `applyRerank` never throws: a failure or a timeout leaves the list as it was.
Workers AI's `bge-reranker-base` ignores what comes after its 512th token, so a longer passage is scored in parts
and keeps its best.

## Settings (`configs.ts`, `agent-models.ts`)

- A saved key is write-only: it is encrypted in the service and leaves as `hasCredential`
- A change of embeddings model calls each unit's `onEmbeddingsModelChanged` after the commit. Never import
  the knowledge context here
- The connection test limits itself by client IP before it checks the ability: keep that order
- Nothing on the request path imports `internal/deterministic-embedding.ts` (the seed and tests only)

## Adding a provider or a model

- **A provider:** a value in `AI_PROVIDERS`, appended last
  (`packages/kit-contracts/src/ai/config.ts`), mirrored in `tables/ai-configs.ts`; a `PROVIDERS` entry;
  an adapter branch; a case in `packages/kit-ai/tests/config/ai-client.test.ts`. A vendor on an existing
  wire format is a preset only
- **A model:** its traits, a row in `packages/kit-contracts/tests/config/model-traits.test.ts`, and its
  price in `packages/kit-contracts/src/ai/pricing.ts`
