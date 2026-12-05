/**
 * Kit-internal 0.x names an app imported, and the public 1.0 form that does the same job, as data:
 * the hint an `import-internal`, `import-private` or `import-gone` item shows beside the ladder. The
 * rewriter knows that a name is not public; it cannot know which public API replaced a helper of
 * another shape (a test driving `claimStep`/`executeRun`/`finishStep` by hand is `runAgent` from the
 * test kit). Beside `known-obsolete.mjs`, which does the same for whole edits.
 *
 * Each entry: the 0.x `names`, the public form to `use`, the 1.0 ledger rows that prove it is
 * public (`ledger`: `<package>/<module>#<export>`, each `tier: public` in `docs/ledger/`; a test
 * checks them), and `from`, where the finding came from. A new entry comes from a replant or an
 * inventory that found the names. Kit repository only (`kitOnly`).
 */

export const PUBLIC_FORMS = Object.freeze([
  {
    id: 'agent-run-steps',
    names: ['claimStep', 'executeRun', 'finishStep'],
    use: '`runAgent` from `@testkit/integration`: it claims, executes and settles a run the way the Workflow does',
    ledger: ['kit-testkit/./integration#runAgent'],
    from: 'the inventories of several copies: tests driving an agent run step by step',
  },
  {
    id: 'enqueue-job',
    names: ['enqueueJob', 'enqueueJobs', 'JobContext'],
    use: "the context's `ctx.enqueue(input)` / `ctx.enqueueMany(inputs)` (`BackgroundMethods`), and a handler's context type `JobCtx`, from `@rocketflare/kit-sdk/jobs`",
    ledger: ['kit-sdk/./jobs#BackgroundMethods', 'kit-sdk/./jobs#JobCtx'],
    from: 'the inventories of several copies: routes and services enqueuing through the producer',
  },
  {
    id: 'search-chunks',
    names: ['searchChunks', 'searchKnowledgeChunks'],
    use: '`searchKnowledge(ctx, input)` from `@rocketflare/kit-sdk/knowledge` (through `@/plugins/api` in a plugin): the scope-checked search over the knowledge base',
    ledger: ['kit-sdk/./knowledge#searchKnowledge'],
    from: 'the inventories of several copies: own tools searching the knowledge base',
  },
  {
    id: 'access-scope',
    names: ['fullAccessScope', 'accessScopeOf', 'accessScopeForUser'],
    use: "the context's `ctx.scope` (`AccessScope`): a route's `requestCtx(c).scope`, a tool's `ctx.scope`, already the requester's",
    ledger: [
      'kit-sdk/./http#RequestCtx',
      'kit-sdk/./http#requestCtx',
      'kit-sdk/./access#AccessScope',
    ],
    from: 'the inventories of several copies: own queries building a visibility scope by hand',
  },
])

/** The public forms for the names an import item names: `[{ id, names, use }]`, empty when none. */
export function publicFormsOf(names, table = PUBLIC_FORMS) {
  const wanted = new Set(names ?? [])
  return table
    .filter(e => e.names.some(n => wanted.has(n)))
    .map(e => ({ id: e.id, names: e.names.filter(n => wanted.has(n)), use: e.use }))
}
