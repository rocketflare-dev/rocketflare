/**
 * Kit-internal 0.x names an app imported, and the public 1.0 form that does the same job, as data:
 * the hint an `import-internal`, `import-private` or `import-gone` item shows beside the ladder. The
 * rewriter knows that a name is not public; it cannot know which public API replaced a helper of
 * another shape (a test driving `claimStep`/`executeRun`/`finishStep` by hand is `runAgent` from the
 * test kit). Beside `known-obsolete.mjs`, which does the same for whole edits.
 *
 * Each entry: the 0.x `names`, the public form to `use`, the 1.0 ledger rows that prove it is
 * public (`ledger`: `<package>/<module>#<export>`, each `tier: public` in the ledger; a test
 * checks them), and `from`, where the finding came from. `modules`, when present, are the 0.x
 * modules (as a plugin imported them) the names were taken from: `plugin convert` leaves an import
 * of a module 1.0 no longer has with no names, and the forms of that module are its candidates. A
 * new entry comes from a replant or an inventory that found the names. Kit repository only
 * (`kitOnly`).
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
  {
    id: 'all-tables',
    names: ['allTables'],
    use: "`allTables(ctx.db)` from `@rocketflare/kit-sdk/db`: the merged schema, every kit table and every installed unit's, read off any context's `db`",
    ledger: ['kit-sdk/./db#allTables'],
    modules: ['@/plugins/api/peers'],
    from: "a copy with app-owned plugins: a plugin reading a peer unit's table through the app barrel",
  },
  {
    id: 'unit-extensions',
    names: ['extensions', 'extensionSources'],
    use: "`extensions(ctx, key)` / `extensionSources(ctx, key)` from `@rocketflare/kit-sdk/units`, over the context's `ctx.units`; in a test, the units of `makeJobCtx({ db, unit })` from `@rocketflare/kit-testkit/unit`",
    ledger: [
      'kit-sdk/./units#extensions',
      'kit-sdk/./units#extensionSources',
      'kit-testkit/./unit#makeJobCtx',
    ],
    modules: ['@/plugins/api/peers'],
    from: 'a copy with app-owned plugins: a plugin reading the extensions other units declare through the app barrel',
  },
  {
    id: 'record-activity',
    names: ['recordActivity'],
    use: "`recordActivityAs(db, input, actor)` from `@rocketflare/kit-sdk/events`: the activity row names who acted, so the caller needs an actor (a route's `requestCtx(c).actor`, a job's or a tool's `ctx.actor`; a context type the copy built for itself gains an `actor`)",
    ledger: ['kit-sdk/./events#recordActivityAs'],
    from: 'a replanted copy: plugin services and routes recording activity',
  },
  {
    id: 'dispatch-scheduled',
    names: ['dispatchScheduled'],
    use: '`runCron` from `@testkit/integration`: a test runs a cron expression’s tasks over the units as the scheduled handler does (1.x keeps `dispatchScheduled` kit-internal)',
    ledger: ['kit-testkit/./integration#runCron'],
    from: 'a replanted copy: plugin tests firing a cron by hand',
  },
  {
    id: 'queue-email',
    names: ['emailSendPayloadSchema', 'EmailSendPayload'],
    use: "`queueEmail(ctx, { to, subject, html, text? })` from `@rocketflare/kit-sdk/email`: 1.x's `email.send` job carries an outbox row id, so a hand-built `{ type: 'email.send', payload: { to, subject, html } }` is accepted by no consumer; a test reads the `email_outbox` rows",
    ledger: ['kit-sdk/./email#queueEmail'],
    from: "a replanted copy: a plugin enqueueing the kit's email.send job with a rendered payload",
  },
])

/** A ledger row (`kit-sdk/./db#allTables`) as an import candidate (`@rocketflare/kit-sdk/db#allTables`). */
export function formSpec(row) {
  const m = /^([^/]+)\/\.\/?(.*)#(.+)$/.exec(row)
  if (!m) return row
  return `@rocketflare/${m[1]}${m[2] ? `/${m[2]}` : ''}#${m[3]}`
}

/**
 * The public forms for the names an import item names: `[{ id, names, use, candidates }]`, empty
 * when none. `candidates` are the forms' ledger rows as import specifiers.
 */
export function publicFormsOf(names, table = PUBLIC_FORMS) {
  const wanted = new Set(names ?? [])
  return table
    .filter(e => e.names.some(n => wanted.has(n)))
    .map(e => ({
      id: e.id,
      names: e.names.filter(n => wanted.has(n)),
      use: e.use,
      candidates: e.ledger.map(formSpec),
    }))
}

/** `@/x`, `apps/web/src/x.ts` and `apps/web/src/x/index.ts` as one key: `@/x`. */
const moduleKey = spec =>
  String(spec ?? '')
    .replace(/^apps\/web\/src\//, '@/')
    .replace(/\.(?:[cm]?[jt]sx?)$/, '')
    .replace(/\/index$/, '')

/**
 * The public forms of every name a 0.x module gave (`modules`): what an import of that module,
 * left with no names to go by, is pointed at. `[{ id, names, use, candidates }]`.
 */
export function publicFormsOfModule(specifier, table = PUBLIC_FORMS) {
  const key = moduleKey(specifier)
  return table
    .filter(e => (e.modules ?? []).some(m => moduleKey(m) === key))
    .map(e => ({ id: e.id, names: [...e.names], use: e.use, candidates: e.ledger.map(formSpec) }))
}
