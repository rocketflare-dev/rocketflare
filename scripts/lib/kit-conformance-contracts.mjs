/**
 * The contracts each kit package offers or consumes across a seam, kit
 * repository only. Keyed by package and contract id, never by path: a module is named by its
 * future subpath in its package (`./db/client`), the form `scripts/lib/kit-packages.mjs` resolves
 * before and after the move to `packages/`.
 *
 * Each contract:
 *
 * - `id` — what a conformance suite names (`conformance('<id>', …)`, `@testkit/conformance`).
 * - `what` — the promise, in one line.
 * - `offers` — how its callers are found: `[{ module, names?, package? }]`. A caller is a file of a
 *   kit package that imports one of `names` (any name when absent) from `module` (of `package`,
 *   this block's package when absent), or the whole module.
 * - `routes` — for a route contract: the path prefixes a sealed client calls (`/api/agents`). A
 *   caller is a file of a sealed client package holding a path literal under one; the longest
 *   prefix owns a path, and a path no contract owns fails the rule.
 * - `implementedBy` — `[{ package, prefix? }]`: files that implement the contract rather than call
 *   it (a runtime, a fake), left out of the callers. A conformance suite is never a caller.
 * - `callers` — the packages its callers live in. Derived from the tree and compared, never
 *   trusted: emptied by hand, the rule names the packages the imports show.
 * - `status` — `covered` (a marked suite exists and is run) or `declared, suite missing` (it does
 *   not; the contract is a line of `scripts/kit-conformance-baseline.txt`, which only shrinks).
 *
 * `scripts/lib/kit-conformance.mjs` checks it; `pnpm kit:boundaries` runs the check.
 */

/** The sealed clients whose route literals are route-contract callers. */
export const ROUTE_CALLER_PACKAGES = Object.freeze(['kit-ui', 'kit-cli'])

/**
 * The sealed clients that call every route through its contract (`packages/shared/src/routes`):
 * a path literal in one fails the rule wherever it points. Both clients do: every CLI command and
 * every kit-ui hook builds its request from a contract, and no route contract keeps a prefix.
 */
export const CONTRACT_ONLY_CALLER_PACKAGES = Object.freeze(['kit-cli', 'kit-ui'])

const COVERED = 'covered'
const MISSING = 'declared, suite missing'

/** The Cloudflare runtime and kit-core's in-memory fakes implement the platform. */
const PLATFORM_IMPLEMENTATIONS = Object.freeze([
  { package: 'kit-platform-cloudflare' },
  { package: 'kit-core', prefix: './testing/' },
])

/** A platform capability: the interface names in kit-core's `./platform/types` its callers use. */
const platform = (id, what, names, callers, status = MISSING) => ({
  id,
  what,
  offers: [{ module: './platform/types', names }],
  implementedBy: PLATFORM_IMPLEMENTATIONS,
  callers,
  status,
})

/**
 * A route contract: the routes of one area that kit-ui's hooks and kit-cli's commands call. A
 * caller is a file importing one of the area's contract modules (`module`, one or a list: an
 * area may split its contracts so eager code imports none of a lazy one's schemas) or
 * holding a path literal under one of `prefixes` (the hooks not converted yet). It is covered
 * when a marked suite takes every route a caller imports and no caller is left on a literal
 * (`routeCoverage` in `kit-conformance.mjs`); until then it stays on the baseline.
 */
const routes = (id, what, prefixes, callers, { module, status = MISSING } = {}) => ({
  id,
  what,
  ...(module && { offers: [module].flat().map(m => ({ module: m })) }),
  ...(prefixes.length > 0 && { routes: prefixes }),
  callers,
  status,
})

export const CONFORMANCE_CONTRACTS = Object.freeze({
  'kit-core': Object.freeze([
    {
      id: 'database:driver',
      what: 'raw results, driver errors and transactions read the same under every database driver',
      offers: [
        {
          module: './db/client',
          names: [
            'rows',
            'affected',
            'pgErrorCode',
            'isUniqueViolation',
            'openDatabase',
            'createDatabase',
            'createNeonDatabase',
            'createNeonPool',
            'getScriptDatabase',
            'closeAllDatabases',
            // The handle itself: code querying through it depends on the seam holding.
            'Database',
            'KitDatabase',
            'SchemaDatabase',
            'DatabaseHandle',
          ],
        },
      ],
      callers: [
        'kit-agents',
        'kit-ai',
        'kit-core',
        'kit-evals',
        // Its own typecheck registers its tables on the handle (`src/registry.test-d.ts`).
        'kit-examples',
        'kit-integrations',
        'kit-mcp',
        'kit-platform-cloudflare',
        'kit-sdk',
        'kit-testkit',
        'kit-tools',
      ],
      status: COVERED,
    },
    platform(
      'platform:jobs',
      'a send is validated against its contracts, a batch whole, each with its delay and its actor stamp; a consumer gets each envelope, stamp included, attempts 1, and settles it by ack or retry',
      ['JobsQueue', 'ValidatedJobs', 'JobSendOptions', 'JobSendRequest', 'JobMessage', 'JobBatch'],
      ['kit-core', 'kit-integrations'],
      COVERED
    ),
    platform(
      'platform:storage',
      'put, get, list, delete and presign an object, a copy of its bytes and metadata; `ifAbsent` refuses an existing key; `bucket()` names a store',
      [
        'StorageService',
        'StorageBody',
        'PutOptions',
        'StorageObjectExistsError',
        'StoredObjectMeta',
        'StoredObject',
        'StorageListPage',
        'PresignPutOptions',
        'PresignedPut',
      ],
      ['kit-core', 'kit-testkit'],
      COVERED
    ),
    platform(
      'platform:runs',
      'an instance starts once per id with its params; a completed step is replayed, never rerun; a wait answers its event or times out; status, wake and terminate reach that instance',
      ['RunEngine', 'RunInstance', 'RunStatus', 'Step', 'StepOptions', 'WaitForEventOptions'],
      ['kit-agents', 'kit-sdk', 'kit-testkit'],
      COVERED
    ),
    platform(
      'platform:realtime',
      'a publish reaches the open connections of the tenant, person or people it names, once, as the event’s JSON, and counts them; a close ends the ones it names with 4001',
      ['RealtimeHub', 'Broadcaster', 'BroadcastResult', 'SocketCloseTarget', 'RealtimeMember'],
      ['kit-agents', 'kit-core', 'kit-sdk'],
      COVERED
    ),
    platform(
      'platform:limits',
      'a key is allowed up to its limit in a sliding window and admits again as the window passes; a lock admits one holder until released or its TTL passes; neither is atomic',
      ['RateLimiter', 'RateLimitDecision', 'Locks'],
      ['kit-ai', 'kit-core', 'kit-integrations', 'kit-mcp'],
      COVERED
    ),
    platform(
      'platform:switches',
      'a unit’s switch reads back the last value written, null before any, and never expires',
      ['PublicSiteSwitches'],
      ['kit-core'],
      COVERED
    ),
    platform(
      'platform:ai',
      'the hosted models answer a chat (whole, or streamed as SSE), an embedding and a rerank in the shapes the kit’s adapters read, and a failure as raised',
      ['ModelRuntime'],
      ['kit-ai', 'kit-evals'],
      COVERED
    ),
    platform(
      'platform:converter',
      'every convert-kind upload type converts to markdown; a document it cannot read answers an error, an outage rejects',
      ['DocumentConverter', 'MarkdownDocumentInput', 'MarkdownConversion'],
      ['kit-ai'],
      COVERED
    ),
    platform(
      'platform:email',
      'an inbound message carries its envelope, headers and raw bytes, and may be rejected or forwarded',
      ['InboundEmail'],
      ['kit-core', 'kit-sdk', 'kit-testkit'],
      COVERED
    ),
    platform(
      'platform:mailer',
      'the runtime’s own sender accepts one message, its sender, recipient, subject and bodies as given, answers its id, and rejects a refusal with nothing sent',
      ['Mailer', 'OutgoingEmail'],
      ['kit-core'],
      COVERED
    ),
    {
      id: 'roles',
      what: 'whatever cells an app composes, owner governs, no tenant role reaches the platform, a condition never widens its cell, nothing matches without a person to name, and SQL, instance and session agree',
      offers: [
        {
          module: './permissions/roles',
          names: ['RoleMatrix', 'checkMatrix', 'withCells', 'withProperties', 'withAppRoles'],
        },
      ],
      callers: ['kit-agents', 'kit-core', 'kit-mcp'],
      status: COVERED,
    },
    {
      id: 'units:hooks',
      what: 'a unit’s hooks, job handlers, cron tasks, event subscribers and tools run when the kit dispatches them',
      offers: [{ module: './units/units', names: ['CoreUnit', 'UnitHooks', 'UnitJobHandler'] }],
      callers: [
        'kit-agents',
        'kit-ai',
        'kit-core',
        'kit-integrations',
        'kit-mcp',
        'kit-sdk',
        'kit-testkit',
        'kit-tools',
      ],
      status: COVERED,
    },
  ]),
  'kit-contracts': Object.freeze([
    routes('route:access', 'a person’s access request', [], ['kit-ui'], {
      module: './routes/access',
      status: COVERED,
    }),
    routes('route:activity', 'the activity feed', [], ['kit-cli', 'kit-ui'], {
      module: './routes/activity',
      status: COVERED,
    }),
    routes(
      'route:admin',
      'the global admin console: access requests, organisations, people, feature flags',
      [],
      ['kit-ui'],
      { module: './routes/admin', status: COVERED }
    ),
    routes(
      'route:agents',
      'agents, their runs, interrupts, steering, inventory and the audit record',
      [],
      ['kit-cli', 'kit-ui'],
      { module: ['./routes/agents', './routes/agents-stream'], status: COVERED }
    ),
    routes('route:ai', 'AI configuration, agent models, prompts and usage', [], ['kit-ui'], {
      module: './routes/ai',
      status: COVERED,
    }),
    routes(
      'route:auth',
      'sessions, sign-in methods, providers and the CLI sign-in',
      [],
      ['kit-cli', 'kit-ui'],
      { module: ['./routes/auth', './routes/session'], status: COVERED }
    ),
    routes('route:budgets', 'budget overrides', [], ['kit-ui'], {
      module: './routes/budgets',
      status: COVERED,
    }),
    routes('route:chat', 'chat conversations and their messages', [], ['kit-ui'], {
      module: './routes/chat',
      status: COVERED,
    }),
    routes(
      'route:documents',
      'documents: list, read, ingest, search, retry, delete, visibility and the re-index',
      [],
      ['kit-cli', 'kit-ui'],
      { module: './routes/documents', status: COVERED }
    ),
    routes('route:domain-grants', 'domain grants', [], ['kit-cli', 'kit-ui'], {
      module: './routes/domain-grants',
      status: COVERED,
    }),
    routes('route:evals', 'the eval export', [], ['kit-cli'], {
      module: './routes/evals',
      status: COVERED,
    }),
    routes('route:features', 'a tenant’s features', [], ['kit-cli'], {
      module: './routes/features',
      status: COVERED,
    }),
    routes('route:feedback', 'thumbs feedback', [], ['kit-cli', 'kit-ui'], {
      module: './routes/feedback',
      status: COVERED,
    }),
    routes('route:groups', 'groups, group types and members', [], ['kit-cli', 'kit-ui'], {
      module: './routes/groups',
      status: COVERED,
    }),
    routes('route:health', 'health and branding', [], ['kit-cli', 'kit-ui'], {
      module: './routes/health',
      status: COVERED,
    }),
    routes('route:home', 'the signed-in Home', [], ['kit-ui'], {
      module: './routes/home',
      status: COVERED,
    }),
    routes('route:search', 'the search box', [], ['kit-ui'], {
      module: './routes/search',
      status: COVERED,
    }),
    routes(
      'route:integrations',
      'integrations: the overview, installations and connections',
      [],
      ['kit-cli', 'kit-ui'],
      {
        module: './routes/integrations',
        status: COVERED,
      }
    ),
    routes('route:invitations', 'invitations, sent and accepted', [], ['kit-ui'], {
      module: ['./routes/invitations', './routes/pending-invitations'],
      status: COVERED,
    }),
    routes('route:keys', 'API keys', [], ['kit-cli', 'kit-ui'], {
      module: './routes/keys',
      status: COVERED,
    }),
    routes('route:knowledge', 'knowledge facts, entities and review', [], ['kit-cli', 'kit-ui'], {
      module: './routes/knowledge',
      status: COVERED,
    }),
    routes('route:mcp', 'MCP settings, tools and connections', [], ['kit-ui'], {
      module: './routes/mcp',
      status: COVERED,
    }),
    routes('route:me', 'the signed-in person and their preferences', [], ['kit-cli', 'kit-ui'], {
      module: './routes/me',
      status: COVERED,
    }),
    routes('route:members', 'members and their groups', [], ['kit-cli', 'kit-examples', 'kit-ui'], {
      module: './routes/members',
      status: COVERED,
    }),
    routes('route:notifications', 'notifications', [], ['kit-ui'], {
      module: './routes/notifications',
      status: COVERED,
    }),
    routes(
      'route:tenant',
      'the tenant, its settings, and the tenants a person holds',
      [],
      ['kit-cli', 'kit-ui'],
      { module: './routes/tenant', status: COVERED }
    ),
    routes('route:traces', 'traces', [], ['kit-cli'], {
      module: './routes/traces',
      status: COVERED,
    }),
    routes(
      'route:uploads',
      'direct uploads: presign, the Worker’s own upload URL, and confirm',
      [],
      ['kit-cli', 'kit-ui'],
      { module: './routes/uploads', status: COVERED }
    ),
  ]),
})
