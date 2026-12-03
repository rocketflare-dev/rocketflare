/**
 * The exact folder layout of the nine packages that move into `packages/kit-*` first
 * (docs/plans/hybrid-kit-1-0-phase-b1.md §1.4, signed off 2026-12-03): where every file of
 * `kit-contracts`, `kit-core`, `kit-ai`, `kit-agents`, `kit-mcp`, `kit-platform-cloudflare`,
 * `kit-ui`, `kit-sdk` and `kit-cli` lands under `packages/<id>/src/`. Data and three pure
 * functions; the package map (`./kit-packages.mjs`) reads it through `movedPathOf`, its one seam,
 * so a file's subpath, the codemod's destination, the ledger's keys and the entry lists all come
 * from here. The reviewed tree and its measures are `../codemod/layout.mjs`'s reports.
 *
 * **The rules.** `LAYOUT[id].rules` is a list of `[from, to, reason?]`. `from` is a repo path: a
 * file (`apps/web/src/api/kit-unit.ts`) or a folder ending in `/`. `to` is a path under
 * `packages/<id>/src/`: a file for a file rule (which may rename it), a folder ending in `/` for a
 * folder rule (which keeps the path below `from`). A file is placed by exactly one rule: its own
 * file rule when there is one, else the longest folder rule that holds it. Which package a file
 * belongs to is not decided here: that is the package map's globs, read through the boundary
 * lint's classifier.
 *
 * **The tier decides `internal/`: everything kit-internal in an area sits under that area's own
 * `internal/`.** A rule names the area; a module the map lists as kit-internal
 * (`INTERNAL_ENTRIES`) then lands in an `internal/` folder directly below it (`org/groups.ts` →
 * `org/internal/groups.ts`, a root `database.ts` → `internal/database.ts`). An area's `tables/`
 * is part of the area, not one of its own: `org/tables/groups.ts` → `org/internal/tables/groups.ts`.
 * A sub-area a rule names (`http/middleware/`, `identity/sign-in/`) is an area, with its own
 * `internal/`. Public and private modules never do. So a path names its tier: `/internal/` is
 * kit-internal, anything else is public when `exports` lists it and private when it does not.
 *
 * Kit repository only (`kitOnly`): a copy is not restructured by it.
 */

import path from 'node:path'

const W = 'apps/web/src'
const A = `${W}/api`
const S = `${A}/services`
const SC = `${W}/db/schema`
const H = `${A}/queues/handlers`
const SH = 'packages/shared/src'
const UI = `${W}/ui`
const CLI = 'apps/cli/src'

/** The nine packages the layout places (the first to move), lowest first, as in `KIT_PACKAGES`. */
export const LAYOUT_PACKAGES = Object.freeze([
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
])

/**
 * The standard root files (§1.4): present when the package has that kind of thing, never named
 * otherwise at a package root. A kit-internal one sits in the root's `internal/`.
 */
export const STANDARD_ROOT_FILES = Object.freeze({
  'unit.ts': "the package's kind:'kit' unit: jobs, crons, grants, Home sections",
  'config.ts': 'its config slice',
  'schema.ts': 'its schema slice: every table it owns, re-exported',
  'database.ts': 'its database view (kit-internal: internal/database.ts)',
  'relations.ts': "the relation parts the shell's relations() spreads",
  'supplements.ts': 'SQL the table files cannot declare (kit-agents only)',
})

/**
 * A folder of more modules than this at one level needs a listed reason (`LAYOUT[id].large`);
 * a folder of one module needs one too (`LAYOUT[id].single`). Counted per folder: `internal/` and
 * `tables/` are folders of their own.
 */
export const FOLDER_LIMIT = 20

/**
 * Per package: its purpose (one line), the folder map (one line per folder: what belongs there),
 * the placement rules, and the listed reasons for folders outside the size limits.
 *
 * **Since the move the rules are history, kept true.** A rule maps a file's 0.x path to where it
 * sits NOW, so a stub at a 0.x path is checked against it and the reviewed tree shows each module's
 * 0.x name. Moving a module later edits its rule's `to` (or moves the rule to another package);
 * a module that never had a 0.x path is listed in `added` (`{ '<path under src/>': reason }`), and
 * one moved in from another package is listed in `crossed` (`{ '<path under src/>': '<package>' }`,
 * the package it was in before the layout), so its old public name is shown under that package.
 * The recipe is in docs/plans/hybrid-kit-1-0-phase-b1.md, "How to move a module after the move".
 */
export const LAYOUT = Object.freeze({
  'kit-contracts': {
    purpose:
      'The wire shapes: zod schemas and types for every kit route, record, event and job, and the builders that close them over an app’s units.',
    folders: {
      '': 'the envelope every response uses (errors, pagination, paths), and one file per smaller area: activity, admin, branding, budgets, files, home, notifications, uploads, mcp and its OAuth server (oauth)',
      registry:
        'the generic halves the app composes: the type registry, the builders of the closed job, agent, feature, realtime, role and subject sets',
      routes:
        'one route contract per app router, named like the router (`routes/members` ↔ `api/routes/members.ts`)',
      ai: "the records of kit-ai and kit-agents: chat, AG-UI, models, knowledge, agents' asks, artifacts, audit, governance, evals",
      org: "the organisation's records: tenants, membership and invitations, tenant settings, groups, domain grants",
      identity:
        'who a person is and how they sign in: the session bootstrap, profile and preferences, API keys, access requests, linked providers, IdP events',
      plugins: 'the plugin manifest types and the plugin API contracts',
    },
    rules: [
      [
        `${SH}/kit/`,
        'registry/',
        'agreed with the owner: `kit/` stuttered as `kit-contracts/kit/jobs`',
      ],
      [`${SH}/routes/`, 'routes/'],
      [`${SH}/ai/`, 'ai/'],
      [`${SH}/plugins/`, 'plugins/'],
      [`${SH}/`, ''],
      [`${SH}/tenants.ts`, 'org/tenants.ts'],
      [`${SH}/tenant-settings.ts`, 'org/tenant-settings.ts'],
      [
        `${SH}/user-settings.ts`,
        'identity/user-settings.ts',
        "the person's profile and preferences, as kit-core's identity/profile serves them",
      ],
      [`${SH}/groups.ts`, 'org/groups.ts'],
      [`${SH}/domain-grants.ts`, 'org/domain-grants.ts'],
      [`${SH}/auth.ts`, 'identity/auth.ts'],
      [`${SH}/api-keys.ts`, 'identity/api-keys.ts'],
      [
        `${SH}/access-requests.ts`,
        'identity/access-requests.ts',
        'the gated sign-up queue: kit-core admits it in identity/admission',
      ],
      [`${SH}/linked-providers.ts`, 'identity/linked-providers.ts'],
      [`${SH}/idp.ts`, 'identity/idp.ts'],
    ],
    large: {
      routes:
        'one contract per app router, named like the router: the folder mirrors `apps/web/src/api/routes/` one for one, which is how a reader finds a route’s contract',
    },
    single: {},
  },

  'kit-core': {
    purpose:
      'The multi-tenant server foundation every app runs: database, HTTP, identity, the organisation, permissions, jobs and cron, events, email, files, observability, the platform interface.',
    folders: {
      '': 'the standard files: unit, config, schema, relations',
      activity: "the organisation's activity log: the writer and its queued insert",
      admin: 'the global admin console, the one cross-tenant surface',
      config:
        'the config builder every package declares its slice with, the config type registry, the var readers',
      crypto: 'ids, random tokens, one-way hashes and the canonical JSON they hash',
      db: 'the database client, tenant scoping, row-level security, the column helpers every table uses',
      email: 'outbound transactional email, the inbound email dispatcher, recipient addresses',
      events: 'plugin events: the registry, emit, subscribers and delivery',
      features:
        'feature flags: the one check a gate makes, where a flag comes from, the stored half',
      files:
        'stored files and uploads: the files index, reading and deleting a file as a person, upload targets, the storage service',
      home: 'the signed-in Home: the summary that gathers each unit’s sections',
      http: 'the HTTP layer: router, route helpers, validation, pagination, typed errors, the Hono types',
      'http/middleware': 'every middleware, one file each, mounted in the order api/index.ts gives',
      identity: 'who a person is and how they prove it: admission, profile, users',
      'identity/sign-in':
        'the sign-in flows: magic link, OAuth/OIDC, dev and CLI login, SSO policy',
      'identity/sessions': 'cookie sessions and the session actions',
      'identity/api-keys': 'tenant API keys: verification and administration',
      'identity/providers': 'the OAuth/OIDC provider registry and linked provider identities',
      'identity/idp': 'IdP-managed tenancy and the identity events webhook',
      jobs: 'the queue and cron: producer, consumer, the cron dispatcher, per-tenant tasks, who a job acts for',
      notifications: 'in-app notifications',
      observability: 'tracing, OTLP export, the span store, the logger',
      org: "the organisation's structure: the tenant, members, invitations, groups, domain grants and settings",
      permissions: 'the role matrix and abilities, actors, and row visibility as SQL',
      platform: 'the Platform interface the runtime implements, and what the host provides',
      realtime: 'realtime nudges and the WebSocket router',
      testing: 'neutral platform fakes other packages’ tests build on',
      units: 'what kit-core reads from a unit, and the unit hooks',
    },
    rules: [
      [`${A}/kit-unit.ts`, 'unit.ts'],
      [`${W}/kit-config/core.ts`, 'config.ts'],
      [`${SC}/pkg/core.ts`, 'schema.ts'],
      [`${SC}/pkg/core-relations.ts`, 'relations.ts'],
      [
        `${W}/kit-config/`,
        'config/',
        'the machinery every slice is built with, beside the slice (config.ts)',
      ],
      // crypto
      [`${A}/utils/core/ids.ts`, 'crypto/ids.ts'],
      [`${A}/utils/core/hash.ts`, 'crypto/hash.ts'],
      [
        `${A}/utils/core/stable-stringify.ts`,
        'crypto/stable-stringify.ts',
        'every caller hashes its output (effect keys, audit digests)',
      ],
      // db
      [`${W}/db/`, 'db/'],
      [
        `${SC}/_helpers.ts`,
        'db/columns.ts',
        'renamed: "column helpers shared by every table"; `_helpers` says nothing',
      ],
      [`${SC}/rls.ts`, 'db/rls.ts'],
      [`${A}/utils/db/like.ts`, 'db/like.ts'],
      [
        `${A}/utils/core/text.ts`,
        'db/text.ts',
        'text about to be stored in Postgres (NUL and lone surrogates)',
      ],
      // http
      [`${A}/types.ts`, 'http/types.ts', 'the Hono env and auth context types'],
      [
        `${A}/utils/core/errors.ts`,
        'http/errors.ts',
        'the typed error tree every response envelope comes from',
      ],
      [`${A}/utils/routes/`, 'http/'],
      [`${A}/middleware/`, 'http/middleware/'],
      // identity
      [`${A}/auth/`, 'identity/sign-in/'],
      [`${A}/auth/providers/`, 'identity/providers/'],
      [`${A}/auth/oauth-providers.ts`, 'identity/providers/oauth-providers.ts'],
      [`${A}/auth/oauth-encryption.ts`, 'identity/providers/oauth-encryption.ts'],
      [`${A}/auth/cookies.ts`, 'identity/sessions/cookies.ts'],
      [`${A}/auth/sessions.ts`, 'identity/sessions/sessions.ts'],
      [`${A}/auth/session-actions.ts`, 'identity/sessions/session-actions.ts'],
      [`${A}/auth/api-keys.ts`, 'identity/api-keys/api-keys.ts'],
      [`${A}/auth/api-key-session.ts`, 'identity/api-keys/api-key-session.ts'],
      [
        `${S}/api-keys.ts`,
        'identity/api-keys/api-key-admin.ts',
        'renamed: "API keys as a person administers them", the `-admin` name its siblings use; `api-keys.ts` is the verifier beside it',
      ],
      [`${A}/auth/standard-webhooks.ts`, 'identity/idp/standard-webhooks.ts'],
      [`${S}/idp-tenancy.ts`, 'identity/idp/idp-tenancy.ts'],
      [
        `${A}/routes/identity-events.ts`,
        'identity/idp/identity-events-router.ts',
        'a router the app mounts: `-router`',
      ],
      [
        `${S}/auth.ts`,
        'identity/admission.ts',
        'renamed: `admitUser`, sign-up gating and access requests; `auth.ts` says nothing inside identity/',
      ],
      [
        `${S}/profile.ts`,
        'identity/profile.ts',
        "the person's own profile (`users`), not a member's",
      ],
      ...[
        'users',
        'user-sessions',
        'magic-link-tokens',
        'oauth-providers',
        'api-keys',
        'access-requests',
      ].map(t => [`${SC}/${t}.ts`, `identity/tables/${t}.ts`]),
      // org
      ...[
        'tenants',
        'tenant-admin',
        'members',
        'invitations',
        'invitation-admin',
        'groups',
        'group-admin',
        'domain-grants',
        'domain-grant-admin',
        'domain-settings',
        'domain-switch',
      ].map(f => [`${S}/${f}.ts`, `org/${f}.ts`]),
      [
        `${S}/public-site-switch.ts`,
        'org/public-site-switch.ts',
        "a domain's kill switch as the public-site cache reads it, beside domain-switch",
      ],
      [`${A}/utils/core/tenancy.ts`, 'org/tenancy.ts'],
      [
        `${A}/utils/db/tenant-helpers.ts`,
        'org/tenant-creation.ts',
        'renamed: "the single place an organisation comes into existence"; no `helpers`',
      ],
      [
        `${H}/tenant-purge.ts`,
        'org/tenant-purge.ts',
        'a job handler sits in its area, named after its job type',
      ],
      ...[
        'tenants',
        'tenant-settings',
        'tenant-user-settings',
        'tenant-creation-counters',
        'tenant-users',
        'team-invitations',
        'invitation-send-counters',
        'groups',
        'domain-grants',
        'domain-settings',
      ].map(t => [`${SC}/${t}.ts`, `org/tables/${t}.ts`]),
      // permissions
      [`${W}/permissions/`, 'permissions/'],
      [
        `${W}/permissions/features.ts`,
        'features/resolve.ts',
        'renamed: `resolveFeatures`, beside the stored half; two `features.ts` in one folder otherwise',
      ],
      [
        `${S}/access.ts`,
        'permissions/access.ts',
        'who may READ a row, as SQL: the visibility half of authorisation',
      ],
      [`${S}/access-sql.ts`, 'permissions/access-sql.ts'],
      [`${S}/rules-sql.ts`, 'permissions/rules-sql.ts'],
      [
        `${S}/member-ability.ts`,
        'permissions/member-ability.ts',
        'the ability a member holds now, with no auth context',
      ],
      [
        `${A}/utils/core/ability.ts`,
        'permissions/assert-can.ts',
        'renamed: `assertCan`/`assertCanOn`; `ability.ts` beside `abilities.ts` differed by one letter',
      ],
      // features
      [`${S}/features.ts`, 'features/features.ts'],
      [`${SC}/feature-flags.ts`, 'features/tables/feature-flags.ts'],
      // files
      [`${S}/uploads/service.ts`, 'files/uploads.ts', 'renamed: `service.ts` names a layer'],
      [`${S}/uploads/targets.ts`, 'files/upload-targets.ts'],
      [`${S}/ai/files.ts`, 'files/files.ts'],
      [`${S}/storage.ts`, 'files/storage.ts'],
      [`${SC}/files.ts`, 'files/tables/files.ts'],
      [`${SC}/pending-uploads.ts`, 'files/tables/pending-uploads.ts'],
      // jobs
      [
        `${A}/queues/jobs.ts`,
        'jobs/consumer.ts',
        'renamed: "the JOBS_QUEUE consumer"; two `jobs.ts` in one folder otherwise',
      ],
      [`${S}/jobs.ts`, 'jobs/producer.ts', 'renamed: "the jobs producer"'],
      [
        `${A}/scheduled.ts`,
        'jobs/scheduled.ts',
        "the cron dispatcher, named after the Worker's `scheduled` handler",
      ],
      [`${S}/job-actor.ts`, 'jobs/job-actor.ts'],
      [`${S}/tenant-tasks.ts`, 'jobs/tenant-tasks.ts', 'a cron task run once per organisation'],
      [
        `${W}/platform/validated-jobs.ts`,
        'jobs/validated-jobs.ts',
        'the jobs capability with the contracts: jobs, not the platform interface',
      ],
      // events
      [`${S}/events/`, 'events/'],
      [`${H}/event-deliver.ts`, 'events/event-deliver.ts'],
      [`${SC}/plugin-events.ts`, 'events/tables/plugin-events.ts'],
      // email
      [
        `${A}/email.ts`,
        'email/inbound.ts',
        'renamed: "the inbound email dispatcher"; `email/email.ts` beside outbound mail otherwise',
      ],
      [`${A}/email-address.ts`, 'email/email-address.ts'],
      [
        `${S}/email.ts`,
        'email/outbound.ts',
        'renamed: transactional email through the configured sender',
      ],
      [`${H}/email-send.ts`, 'email/email-send.ts'],
      [`${A}/utils/core/mailbox.ts`, 'email/mailbox.ts', 'the mailbox an address delivers to'],
      // realtime
      [`${S}/realtime.ts`, 'realtime/realtime.ts'],
      [`${A}/routes/ws.ts`, 'realtime/ws-router.ts', 'a router the app mounts: `-router`'],
      // observability
      [`${A}/observability/`, 'observability/'],
      [`${A}/utils/core/logger.ts`, 'observability/logger.ts'],
      [`${SC}/ai-spans.ts`, 'observability/tables/ai-spans.ts'],
      // activity, notifications, admin, home
      [`${S}/activity.ts`, 'activity/activity.ts'],
      [`${S}/activity-writer.ts`, 'activity/activity-writer.ts'],
      [`${H}/activity-record.ts`, 'activity/activity-record.ts'],
      [`${SC}/activity-events.ts`, 'activity/tables/activity-events.ts'],
      [`${S}/notifications.ts`, 'notifications/notifications.ts'],
      [`${SC}/notifications.ts`, 'notifications/tables/notifications.ts'],
      [`${S}/admin.ts`, 'admin/admin.ts'],
      [`${S}/admin-console.ts`, 'admin/admin-console.ts'],
      [`${S}/home.ts`, 'home/home.ts'],
      // units, platform, testing
      [`${A}/units.ts`, 'units/units.ts'],
      [`${S}/unit-hooks.ts`, 'units/unit-hooks.ts'],
      [
        `${A}/utils/core/live-record.ts`,
        'units/live-record.ts',
        'the read-on-access record a registry derived from the unit list is',
      ],
      [`${W}/platform/`, 'platform/'],
      ['apps/web/tests/mocks/', 'testing/'],
    ],
    large: {},
    single: {
      home: 'Home is a page every package adds a section to; this is the summary that gathers them, where a reader looks for "home"',
    },
    added: {
      'features/flags.ts':
        'the one definition of `hasFeature`, public: kit-sdk re-exports it, where it had its own copy',
    },
    crossed: {
      'files/files.ts': 'kit-ai',
    },
  },

  'kit-ai': {
    purpose:
      'Models and the tool loop, prompts and decisions, AI spend, the knowledge base (documents, retrieval, facts) and chat.',
    folders: {
      '': 'the standard files: unit, config, schema, relations, the database view',
      spend: 'the usage ledger, the budget engine, the token estimate (context: spend)',
      models:
        'which model a tenant gets: providers, resolution, the client adapters and what wraps a call; chat, embedding and rerank models (context: inference)',
      prompts: 'the prompt registry, its overrides and who may read a prompt (context: inference)',
      decisions:
        'the decision engines behind `ctx.decide`: TypeSafe’s Jev and the chat-model fallback (context: inference)',
      'tool-loop':
        'the loop that calls tools, and what it checks before each call: the tool context, egress, autonomy tiers and limits, surfaces (context: inference). The tools themselves live with what they serve (knowledge/tools/, a domain, a plugin)',
      knowledge:
        'the knowledge base: retrieval, the Home part, the context database view (context: knowledge)',
      'knowledge/documents':
        'documents: ingest, conversion, chunking, contextual prefixes, indexing jobs, reading, visibility, uploads',
      'knowledge/facts': 'knowledge facts: extraction, entities, state, review, reads',
      'knowledge/tools': 'the built-in agent tools: search, list and read documents, look up facts',
      chat: 'chat: the turn, history, compaction, stats, conversations, the AG-UI transport and endpoint (context: conversation)',
    },
    rules: [
      [`${S}/ai/kit-unit.ts`, 'unit.ts'],
      [`${S}/ai/config.ts`, 'config.ts'],
      [`${SC}/pkg/ai.ts`, 'schema.ts'],
      [`${SC}/pkg/ai-relations.ts`, 'relations.ts'],
      [`${SC}/pkg/ai-database.ts`, 'database.ts'],
      // spend
      [`${S}/ai/usage.ts`, 'spend/usage.ts'],
      [`${S}/ai/budgets.ts`, 'spend/budgets.ts'],
      [`${S}/ai/tokens.ts`, 'spend/tokens.ts'],
      [`${S}/ai/home-spend.ts`, 'spend/home-spend.ts'],
      [`${SC}/ai-usage.ts`, 'spend/tables/ai-usage.ts'],
      [`${SC}/pkg/ai-spend-database.ts`, 'spend/database.ts', "the spend context's database view"],
      // models
      ...[
        'client',
        'providers',
        'resolve',
        'errors',
        'types',
        'configs',
        'agent-models',
        'connection-test',
        'usage-tap',
        'tracing',
        'rerank',
        'deterministic-embedding',
      ].map(f => [`${S}/ai/${f}.ts`, `models/${f}.ts`]),
      [`${SC}/agent-models.ts`, 'models/tables/agent-models.ts'],
      [`${SC}/ai-configs.ts`, 'models/tables/ai-configs.ts'],
      [
        `${SC}/pkg/ai-inference-database.ts`,
        'models/database.ts',
        "the inference context's database view: models is that context's base folder",
      ],
      // prompts
      [
        `${S}/prompts.ts`,
        'prompts/registry.ts',
        'renamed: "prompt registry + overrides"; `prompts/prompts` otherwise',
      ],
      [`${S}/ai/prompt-admin.ts`, 'prompts/prompt-admin.ts'],
      [`${S}/prompt-visibility.ts`, 'prompts/prompt-visibility.ts'],
      [`${SC}/prompt-overrides.ts`, 'prompts/tables/prompt-overrides.ts'],
      // decisions
      [`${S}/ai/decisions/`, 'decisions/'],
      // tool-loop: the loop and what it checks
      [
        `${S}/ai/agent-loop.ts`,
        'tool-loop/agent-loop.ts',
        'the tool loop chat, agents and MCP share',
      ],
      [
        `${S}/ai/egress-guard.ts`,
        'tool-loop/egress-guard.ts',
        "a tool's source rule: judged with the egress check beside it",
      ],
      ...[
        'context',
        'egress',
        'egress-required',
        'governance',
        'requester-urls',
        'surface-limits',
        'surfaces',
      ].map(f => [`${S}/ai/tools/${f}.ts`, `tool-loop/${f}.ts`]),
      [
        `${SC}/autonomy-limits.ts`,
        'tool-loop/tables/autonomy-limits.ts',
        'read by the tool surfaces (surface-limits)',
      ],
      // knowledge
      [`${S}/ai/retrieval.ts`, 'knowledge/retrieval.ts'],
      [`${S}/ai/fusion.ts`, 'knowledge/fusion.ts'],
      [`${S}/ai/home-knowledge.ts`, 'knowledge/home-knowledge.ts'],
      [
        `${SC}/pkg/ai-knowledge-database.ts`,
        'knowledge/database.ts',
        "the knowledge context's database view",
      ],
      ...[
        'documents',
        'document-content',
        'document-visibility',
        'ingest',
        'convert',
        'chunking',
        'contextualize',
        'reindex',
        'upload-target',
        'platform-documents',
      ].map(f => [`${S}/ai/${f}.ts`, `knowledge/documents/${f}.ts`]),
      ...['document-contextualize', 'document-convert', 'document-index', 'document-reembed'].map(
        f => [`${H}/${f}.ts`, `knowledge/documents/${f}.ts`]
      ),
      [
        `${S}/knowledge/`,
        'knowledge/facts/',
        'today\'s services/knowledge is the facts subsystem; "knowledge" is the whole context here',
      ],
      [`${H}/knowledge-extract.ts`, 'knowledge/facts/knowledge-extract.ts'],
      [
        `${S}/ai/tools/`,
        'knowledge/tools/',
        'the built-in tools are the knowledge tools (the knowledge context already holds them)',
      ],
      ...[
        'chunks',
        'documents',
        'document-groups',
        'knowledge-entities',
        'knowledge-facts',
        'knowledge-value-judgements',
      ].map(t => [`${SC}/${t}.ts`, `knowledge/tables/${t}.ts`]),
      // chat
      ...['chat-turn', 'chat-history', 'chat-stats', 'conversations'].map(f => [
        `${S}/ai/${f}.ts`,
        `chat/${f}.ts`,
      ]),
      [
        `${S}/ai/home-sections.ts`,
        'chat/home-sections.ts',
        "kit-ai's Home sections read every context, so they sit in the top one",
      ],
      [`${H}/chat-compact.ts`, 'chat/chat-compact.ts'],
      [
        `${S}/ai/agui.ts`,
        'chat/agui.ts',
        'the AG-UI transport: only chat-turn imports it inside kit-ai (it moves from the inference context to conversation)',
      ],
      [`${A}/routes/agui.ts`, 'chat/agui-router.ts', 'a router the app mounts: `-router`'],
      [`${SC}/conversations.ts`, 'chat/tables/conversations.ts'],
      [`${SC}/messages.ts`, 'chat/tables/messages.ts'],
    ],
    large: {},
    single: {},
    added: {
      'chat/unit.ts':
        'chat and knowledge are units of their own, so an app can leave either out: the chat unit',
      'chat/schema.ts': "the chat unit's schema slice",
      'chat/relations.ts': "the chat unit's relation part",
      'knowledge/unit.ts':
        'chat and knowledge are units of their own, so an app can leave either out: the knowledge unit',
      'knowledge/schema.ts': "the knowledge unit's schema slice",
      'knowledge/relations.ts': "the knowledge unit's relation part",
      'models/schema.ts': "the AI base unit's schema slice, beside the inference context's tables",
      'models/relations.ts': "the AI base unit's relation part",
    },
  },

  'kit-agents': {
    purpose:
      'Durable agent runs: what an agent is, the runtime, runs as people read and act on them, asks, budgets above the engine, governance and the audit record, and the readers of AI traffic (traces, feedback, evals).',
    folders: {
      '': 'the standard files, and `definition` (what an agent is: the type every other module takes)',
      runtime:
        "executing a run: the Workflow step bodies and the primitives an agent's run() is handed (decide, spawn, fanout, journal, cancel, versions)",
      runs: 'runs as people read and act on them: start, read, stream, settle, visibility, triggers, the timeline, stats, Home',
      interrupts: 'asks: a run waiting for a person, who may answer, reminders and expiry',
      budgets: 'budgets above the run (agent, domain, tenant) and the run’s own meter',
      governance: 'the audit record, autonomy limits, the tool inventory, loop admission',
      evals: 'reading AI traffic to improve it: traces, thumbs feedback, promotion to eval cases',
    },
    rules: [
      [`${S}/agents/kit-unit.ts`, 'unit.ts'],
      [`${S}/agents/config.ts`, 'config.ts'],
      [`${SC}/pkg/agents.ts`, 'schema.ts'],
      [`${SC}/pkg/agents-relations.ts`, 'relations.ts'],
      [`${SC}/pkg/agents-database.ts`, 'database.ts'],
      [
        `${SC}/pkg/agents-supplements.ts`,
        'supplements.ts',
        'beside schema.ts: the constraint the table files cannot declare',
      ],
      [
        `${S}/agents/definition.ts`,
        'definition.ts',
        'what an agent is; every folder imports it, so it sits at the root',
      ],
      // runtime
      [`${S}/agents/`, 'runs/'],
      ...[
        'runtime',
        'decisions',
        'fanout',
        'children',
        'cancel',
        'keys',
        'recording',
        'turns',
        'versions',
      ].map(f => [`${S}/agents/${f}.ts`, `runtime/${f}.ts`]),
      [
        `${S}/agents/replay.ts`,
        'runtime/replay.ts',
        "today's runtime over a past run: it drives the runtime's primitives, and only reads the run",
      ],
      [
        `${A}/workflows/agent-run-body.ts`,
        'runtime/agent-run-body.ts',
        "the Workflow class's body, platform-neutral",
      ],
      ...['agent-run-turns', 'agent-run-effects', 'agent-run-decisions'].map(t => [
        `${SC}/${t}.ts`,
        `runtime/tables/${t}.ts`,
      ]),
      // runs (the folder rule above places the rest of services/agents here)
      ...['agent-runs', 'agent-run-events', 'agent-run-artifacts'].map(t => [
        `${SC}/${t}.ts`,
        `runs/tables/${t}.ts`,
      ]),
      // interrupts
      [`${S}/agents/asks.ts`, 'interrupts/asks.ts'],
      [`${S}/agents/interrupts.ts`, 'interrupts/interrupts.ts'],
      [`${S}/agents/hitl.ts`, 'interrupts/hitl.ts'],
      [`${SC}/agent-run-interrupts.ts`, 'interrupts/tables/agent-run-interrupts.ts'],
      // budgets
      [`${S}/budgets.ts`, 'budgets/budgets.ts'],
      [
        `${S}/agents/budget.ts`,
        'budgets/meter.ts',
        'renamed: `createRunMeter`, the run’s meter; `budget.ts` beside `budgets.ts` otherwise',
      ],
      [`${S}/agents/run-spend.ts`, 'budgets/run-spend.ts'],
      [`${SC}/budget-overrides.ts`, 'budgets/tables/budget-overrides.ts'],
      // governance
      ...['audit', 'autonomy-limits', 'inventory', 'loop-admission'].map(f => [
        `${S}/agents/${f}.ts`,
        `governance/${f}.ts`,
      ]),
      [`${SC}/audit-events.ts`, 'governance/tables/audit-events.ts'],
      // evals
      [
        `${S}/traces.ts`,
        'evals/traces.ts',
        'in kit-agents because it joins spans to runs; kit-core/observability writes them',
      ],
      [`${S}/feedback.ts`, 'evals/feedback.ts'],
      [`${S}/evals.ts`, 'evals/evals.ts'],
      [`${SC}/ai-feedback.ts`, 'evals/tables/ai-feedback.ts'],
    ],
    large: {},
    single: {},
    added: {
      'governance/audit-retention.ts':
        "split from runs/sweeps.ts: the audit record's retention is governance's, not the runs'",
    },
  },

  'kit-mcp': {
    purpose: 'The MCP server and the OAuth 2.1 authorisation server it needs.',
    folders: {
      '': 'flat: the standard files, the two routers, the server and its OAuth authorisation server (one capability, 15 modules)',
    },
    rules: [
      [`${S}/mcp/kit-unit.ts`, 'unit.ts'],
      [`${S}/mcp/config.ts`, 'config.ts'],
      [`${SC}/pkg/mcp.ts`, 'schema.ts'],
      [`${SC}/pkg/mcp-database.ts`, 'database.ts'],
      [`${S}/mcp/`, '', 'one capability: `services/mcp/` adds nothing inside kit-mcp'],
      [`${A}/routes/mcp.ts`, 'mcp-router.ts', 'a router the app mounts: `-router`'],
      [`${A}/routes/oauth.ts`, 'oauth-router.ts', 'a router the app mounts: `-router`'],
      [`${SC}/mcp.ts`, 'tables/mcp.ts'],
      [`${SC}/oauth.ts`, 'tables/oauth.ts'],
    ],
    large: {},
    single: {},
  },

  'kit-platform-cloudflare': {
    purpose:
      "Cloudflare's implementation of kit-core's Platform interface, and the classes Cloudflare constructs.",
    folders: {
      '': 'flat: one adapter per Platform capability, the Workflow and Durable Object classes',
      testing: 'the binding fakes the test kit builds on',
    },
    rules: [
      [`${W}/platform/cloudflare/`, ''],
      [
        `${A}/workflows/agent-run.ts`,
        'agent-run.ts',
        'the AgentRunWorkflow class, beside notifications-hub (the other class Cloudflare constructs)',
      ],
      ['apps/web/tests/mocks/', 'testing/'],
    ],
    large: {},
    single: {},
  },

  'kit-ui': {
    purpose:
      'React building blocks: shell parts, feature components, hooks, the API and stream clients, navigation, the kit stylesheet.',
    folders: {
      components: 'components by feature, each folder named for what it shows',
      'components/shell':
        'the app chrome: layout, side nav, user menu, org switcher, bell, banners, theme, the environment marker',
      'components/guards': 'route guards: signed in, admin, global admin, a feature guard',
      'components/plugins': "the slots a plugin's UI renders into, and the UI extension registries",
      'components/identity':
        'sign-in cards, provider icons, the dev accounts the sign-in page offers locally',
      'components/shared':
        'the building blocks pages share, behind one barrel (`components/shared`)',
      'components/agents':
        "agent runs: tables, badges, forms, asks, the run timeline, Home's agents figures",
      'components/agents/fields': 'one form field per JSON-schema type',
      'components/agents/forms': "an agent's input form: from its schema, or a registered one",
      'components/agents/interrupts':
        'answering an ask: the panel, its fields, the tool-call preview',
      'components/agents/timeline': "a run's timeline: groups, rows, tool calls, results",
      'components/chat': 'chat bubbles, markdown, chat stats, thumbs feedback',
      'components/documents':
        "document upload and ingest forms, search-hit highlighting, the search page's pure parts",
      'components/knowledge': 'knowledge facts and review items',
      'components/mcp': 'MCP connections',
      '': "the UI assembly, `createKitUi`: what the kit reads of the app (the UI counterpart of a server package's unit.ts)",
      'components/permissions':
        'the ability context, IfCan, the role badge, who may change which member',
      hooks: 'one hook per concept, `use<Concept>` (React Query over the kit routes, and UI state)',
      api: 'talking to the server: the fetch wrapper, the query client, query keys, route contracts, uploads',
      streams:
        'live data: AG-UI streams for chat and runs, SSE, the WebSocket client and its store',
      navigation:
        "the nav as data, the kit's nav items and guards, links out of notifications and settings",
      display:
        "pure functions that turn kit data into what a page shows, tested without a browser: dates and sizes, activity sentences, a delete's in-use counts, the domain-flow diagram. They serve pages the app owns, so no component folder of the kit is theirs to sit beside",
      styles:
        'the look: the kit stylesheet (exported as `./styles.css`), the theme tokens, the stacked-table classes',
    },
    rules: [
      [`${UI}/`, ''],
      ...[
        'Layout',
        'SideNav',
        'UserMenu',
        'OrgSwitcher',
        'NotificationsBell',
        'ThemeToggle',
        'EnvironmentBadge',
        'BrandFavicon',
        'ScrollToTop',
        'PendingInvitationsBanner',
        'ConnectionBanner',
        'WebSocketStatus',
        'WebSocketProvider',
        'ErrorBoundary',
        'LoadingIndicator',
      ].map(c => [`${UI}/components/${c}.tsx`, `components/shell/${c}.tsx`]),
      ...['AdminRoute', 'GlobalAdminRoute', 'ProtectedRoute', 'RequireGuard'].map(c => [
        `${UI}/components/${c}.tsx`,
        `components/guards/${c}.tsx`,
      ]),
      [`${UI}/components/plugin-slots.ts`, 'components/plugins/plugin-slots.ts'],
      [`${UI}/components/PluginHeaderSlot.tsx`, 'components/plugins/PluginHeaderSlot.tsx'],
      [`${UI}/components/PluginHomeCards.tsx`, 'components/plugins/PluginHomeCards.tsx'],
      [`${UI}/components/AuthCard.tsx`, 'components/identity/AuthCard.tsx'],
      [`${UI}/components/MagicLinkSentCard.tsx`, 'components/identity/MagicLinkSentCard.tsx'],
      [
        `${UI}/components/icons/`,
        'components/identity/',
        'its one file is the sign-in providers’ icons',
      ],
      [`${UI}/components/RoleBadge.tsx`, 'components/permissions/RoleBadge.tsx'],
      [
        `${UI}/components/ai/`,
        'components/chat/',
        'chat bubbles, markdown, chat stats and thumbs: the chat feature, as kit-ai/chat and useChat name it',
      ],
      ...[
        'api-client',
        'queryClient',
        'query-keys',
        'query-key-merge',
        'route-call',
        'upload-routes',
      ].map(f => [`${UI}/lib/${f}.ts`, `api/${f}.ts`]),
      ...['aguiStream', 'runAguiStream', 'sse', 'websocketClient'].map(f => [
        `${UI}/lib/${f}.ts`,
        `streams/${f}.ts`,
      ]),
      [`${UI}/stores/`, 'streams/', 'its one store is the WebSocket connection state'],
      ...[
        'kit-nav',
        'nav-config',
        'navigation',
        'settings-path',
        'notificationLink',
        'feature-guards',
      ].map(f => [`${UI}/lib/${f}.ts`, `navigation/${f}.ts`]),
      // lib/, emptied: each module beside what it serves, the rest in display/
      [
        `${UI}/lib/kit-ui.tsx`,
        'kit-ui.tsx',
        "the package's assembly (`createKitUi`): at the root, as unit.ts is in a server package",
      ],
      [
        `${UI}/lib/tokens.ts`,
        'styles/tokens.ts',
        'the theme tokens, beside the stylesheet that uses them',
      ],
      [
        `${UI}/lib/stacked-table.ts`,
        'styles/stacked-table.ts',
        'class names for a table that stacks on a phone: styling, not a component',
      ],
      ...['dev-accounts', 'dev-account-label'].map(f => [
        `${UI}/lib/${f}.ts`,
        `components/identity/${f}.ts`,
        'the dev accounts the sign-in page offers locally',
      ]),
      [
        `${UI}/lib/environment.ts`,
        'components/shell/environment.ts',
        'the environment marker, beside EnvironmentBadge',
      ],
      ...['highlight', 'knowledge-search'].map(f => [
        `${UI}/lib/${f}.ts`,
        `components/documents/${f}.ts`,
        'the documents search page’s pure parts',
      ]),
      [`${UI}/lib/home-runs.ts`, 'components/agents/home-runs.ts', "Home's agents figures"],
      [
        `${UI}/lib/plugin-extensions.ts`,
        'components/plugins/plugin-extensions.ts',
        'the UI extension registries, beside the plugin slots',
      ],
      [
        `${UI}/lib/member-access.ts`,
        'components/permissions/member-access.ts',
        'who may change which member: the rules useMemberAccess binds',
      ],
      ...['format', 'activity-words', 'group-in-use', 'domain-flows'].map(f => [
        `${UI}/lib/${f}.ts`,
        `display/${f}.ts`,
      ]),
    ],
    large: {
      hooks:
        'one hook per concept, named `use<Concept>`: the name carries the area (`useMembers`, `useLiveRun`), and a flat hooks/ is where a React developer and an agent look',
      'components/shared':
        'one public barrel (`components/shared`); every file behind it is private, so the folder is read through the barrel',
    },
    single: {
      'components/mcp': "the MCP feature's one component, named for kit-mcp",
    },
  },

  'kit-sdk': {
    purpose:
      'What a domain or a plugin is handed: the context family (`ctx.db`, jobs, events, AI, knowledge, runs…), the plugin slot types and the build-time table symbols.',
    folders: {
      '': 'flat: one module per member of the context family (`ctx.<name>` → `<name>`), the plugin slot types, the schema symbols',
    },
    rules: [
      [`${W}/plugins/api/`, ''],
      [
        `${W}/plugins/types.ts`,
        'plugin-types.ts',
        'renamed: the plugin slot types; `types.ts` is the context types beside it',
      ],
      [
        `${SC}/kit.ts`,
        'schema-symbols.ts',
        'renamed: the build-time symbols a plugin’s table file needs; `kit-sdk/db/schema/kit` said nothing',
      ],
    ],
    large: {
      '': 'one module per member of the context family, named as a plugin writes it (`ctx.knowledge` → `kit-sdk/knowledge`); a folder per group would hide the one-to-one map',
    },
    single: {},
  },

  'kit-cli': {
    purpose: 'The CLI framework and the generic commands, as factories the app’s cli.ts assembles.',
    folders: {
      '': 'the program’s parts: context, config file, API client, auth, routes, errors, output, names',
      commands: 'one file per command, named like the command',
      plugins: 'the API and types a plugin’s CLI commands are written against',
    },
    rules: [
      [`${CLI}/`, ''],
      [
        `${CLI}/utils/`,
        '',
        'no utils/ folder: logger and output join the program’s parts at the root (10 modules)',
      ],
    ],
    large: {},
    single: {},
  },
})

// ---------------------------------------------------------------- placing a file

const MODULE_EXT = /\.(?:d\.ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

/**
 * The rule that places `file` in package `id`: its file rule, else the longest folder rule that
 * holds it. `{ index, from, to, reason }`, or null when no rule does.
 */
export function layoutRule(id, file, layout = LAYOUT) {
  const rules = (layout[id]?.rules ?? []).map(([from, to, reason], index) => ({
    index,
    from,
    to,
    reason,
  }))
  const exact = rules.filter(r => r.from === file)
  if (exact.length > 1) throw new Error(`layout: ${id} has ${exact.length} rules for ${file}`)
  if (exact.length === 1) return exact[0]
  const folders = rules
    .filter(r => r.from.endsWith('/') && file.startsWith(r.from))
    .sort((a, b) => b.from.length - a.from.length)
  if (folders.length > 1 && folders[0].from.length === folders[1].from.length) {
    throw new Error(`layout: ${id} has two rules for the folder ${folders[0].from}`)
  }
  return folders[0] ?? null
}

/**
 * Where `file` (repo-relative, a file of package `id` whose tier is `tier`: `public`,
 * `kit-internal` or null for private) lands, as a path under `packages/<id>/src/`, or null when no
 * rule places it. A kit-internal module gets an `internal/` folder directly below the one its rule
 * names.
 */
export function layoutDestination(id, file, tier, layout = LAYOUT) {
  const rule = layoutRule(id, file, layout)
  if (!rule) return null
  const placed =
    rule.to.endsWith('/') || rule.to === '' ? `${rule.to}${file.slice(rule.from.length)}` : rule.to
  if (tier !== 'kit-internal') return placed
  // One internal/ per area: an area's tables/ is part of the area, so its kit-internal tables go
  // under the area's internal/ (`org/internal/tables/groups.ts`), never `tables/internal/`.
  const segments = path.posix
    .dirname(placed)
    .split('/')
    .filter(d => d !== '.')
  const at = segments.at(-1) === 'tables' ? segments.length - 1 : segments.length
  segments.splice(at, 0, 'internal')
  return [...segments, path.posix.basename(placed)].join('/')
}

/** A destination's subpath: `org/members.ts` → `./org/members`; `x/index.ts` → `./x`. */
export function layoutSubpath(dest) {
  const rel = dest.replace(MODULE_EXT, '')
  const module = rel === 'index' ? '' : rel.replace(/\/index$/, '')
  return module === '' ? '.' : `./${module}`
}

/**
 * The inverse of the rules, for a file already moved: the 0.x path whose placement is `dest` (a
 * path under `packages/<id>/src/`), its tier read from the path, or null for a module made after
 * the move (`LAYOUT[id].added`). The rules alone cannot answer it: a catch-all or flattening folder
 * rule places paths that never existed (`apps/cli/src/utils/` and `apps/cli/src/` both flatten
 * into the root). So the answer is taken among `known`, the 0.x paths that existed (the reviewed
 * tree's old column: history, which a later move never changes). Two known answers throw. A folder
 * rule is inverted only where it is the rule that places the path, so the answer agrees with
 * `layoutDestination` both ways.
 */
export function layoutOrigin(id, dest, known, layout = LAYOUT) {
  const found = new Set()
  // The path names the tier (rule 3): `internal/` in it is kit-internal, and the tier put it there.
  const segments = dest.split('/')
  const tier = segments.includes('internal') ? 'kit-internal' : null
  const placesAt = from => layoutDestination(id, from, tier, layout) === dest
  const bare = tier
    ? segments.flatMap((s, i) =>
        s === 'internal' ? [[...segments.slice(0, i), ...segments.slice(i + 1)].join('/')] : []
      )
    : [dest]
  for (const [index, [from, to]] of (layout[id]?.rules ?? []).entries()) {
    const candidates = from.endsWith('/')
      ? bare.filter(b => to === '' || b.startsWith(to)).map(b => `${from}${b.slice(to.length)}`)
      : [from]
    for (const old of candidates) {
      if (known.has(old) && layoutRule(id, old, layout)?.index === index && placesAt(old)) {
        found.add(old)
      }
    }
  }
  if (found.size > 1) throw new Error(`layout: ${id} ${dest} traces to ${[...found].join(' and ')}`)
  return [...found][0] ?? null
}
