/**
 * The exact folder layout of the thirteen `packages/kit-*` packages:
 * where every file lands under `packages/<id>/src/`, and kit-tools' commands beside it in `bin/`. Data and three pure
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
const TL = 'scripts/lib'
const WS = 'apps/web/scripts'
const TK = 'apps/web/tests/kit'
const TH = 'apps/web/tests/helpers'

/**
 * kit-tools' rules for `scripts/lib/<name>.mjs` and its hand-written types (`<name>.d.mts`) into
 * `folder`, for each name of each list (the lists only group them for reading).
 */
function libRules(folder, ...lists) {
  return lists.flat().flatMap(n => [
    [`${TL}/${n}.mjs`, `${folder}${n}.mjs`],
    [`${TL}/${n}.d.mts`, `${folder}${n}.d.mts`],
  ])
}

/** `{ '<dir>/<file>': 'bin/<file>' }`: commands that keep their file name in `bin/`. */
const binsOf = (dir, names) => Object.fromEntries(names.map(n => [`${dir}/${n}`, `bin/${n}`]))

/** The packages the layout places, lowest first, as in `KIT_PACKAGES`. */
export const LAYOUT_PACKAGES = Object.freeze([
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-integrations',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
  'kit-tools',
  'kit-testkit',
  'kit-evals',
])

/**
 * Where a file placed BESIDE `src/` lands (`LAYOUT[id].beside`: a repo path → a path under
 * `packages/<id>/`), or null. Only kit-tools has such files, its commands in `bin/`: a command is
 * run by its path, never imported by name, so it has no subpath and no tier.
 */
export function besideDestination(id, file, layout = LAYOUT) {
  return layout[id]?.beside?.[file] ?? null
}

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
    added: {
      'search.ts':
        'the search box on the wire, public: its route validates it and kit-ui parses it',
      'routes/search.ts': 'the search box’s route contract',
      'ai/knowledge-settings.ts':
        'the knowledge page of Settings on the wire: whether facts are on, who decides, what about and the cost, public: its route validates it and kit-ui parses it',
      'ai/internal/approval-card.ts':
        'the card a gated tool writes for the person, and its bounds, kit-internal: kit-ai makes it, kit-sdk/ai publishes its types',
      'app-build.ts':
        "the build a deployment runs on the wire (`X-App-Build`, the dev id), public: kit-core's header middleware and kit-ui's version check read it",
      'checks.ts':
        "the shape of the app's inputs to the kit checks (`apps/web/src/kit-checks.ts`) and its `defineKitChecks`, public: the app's own file imports it, and it imports nothing so Node can load that file",
      'integrations.ts':
        "kit:integrations' records on the wire: integrations, installations, connections, their states and policy, public: the integrations routes validate them and kit-ui and kit-cli parse them",
      'routes/integrations.ts':
        'the route contract of `/api/integrations`, which kit-ui and kit-cli call: a new router, so no 0.x path places it',
    },
  },

  'kit-core': {
    purpose:
      'The multi-tenant server foundation every app runs: database, HTTP, identity, the organisation, permissions, jobs and cron, events, email, files, observability, the platform interface.',
    folders: {
      '': 'the standard files: unit, config, schema, relations',
      activity: "the organisation's activity log: the writer",
      admin: 'the global admin console, the one cross-tenant surface',
      config:
        'the config builder every package declares its slice with, the config type registry, the var readers',
      crypto: 'ids, random tokens, one-way hashes and the canonical JSON they hash',
      db: 'the database client, tenant scoping, row-level security, the column helpers every table uses, the SQL supplements',
      email:
        'outbound transactional email and its outbox, the inbound email dispatcher, recipient addresses',
      events: 'plugin events: the registry, emit, subscribers and delivery',
      features:
        'feature flags: the one check a gate makes, where a flag comes from, the stored half',
      files:
        'stored files and uploads: the files index, reading and deleting a file as a person, upload targets, the storage service',
      home: 'the signed-in Home: the summary that gathers each unit’s sections',
      search: 'the search box: every unit’s `searchLists` asked at once, and matching a name',
      http: 'the HTTP layer: router, route helpers, validation, pagination, typed errors, the Hono types',
      'http/middleware': 'every middleware, one file each, mounted in the order api/index.ts gives',
      identity: 'who a person is and how they prove it: admission, profile, users',
      'identity/sign-in':
        "the sign-in flows: magic link, OAuth/OIDC, dev and CLI login, SSO policy, an external person's link to a public site",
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
    large: {
      'http/middleware':
        'one middleware per file, in the order api/index.ts mounts them (its README is that table): a reader looks for a middleware by its step, not by a sub-area',
    },
    single: {
      home: 'Home is a page every package adds a section to; this is the summary that gathers them, where a reader looks for "home"',
    },
    added: {
      'search/search.ts':
        'the search box: every unit’s lists asked at once, public: the `searchLists` slot’s types',
      'search/match.ts': 'matching a name and ranking the match, shared by the units’ lists',
      'search/people-search.ts': 'private: the organisation’s people, for the search box',
      'features/organisation-choices.ts':
        'private: the one flag write that names no organisation, on its own so the cross-tenant exception covers nothing else',
      'units/kit-hourly-cron.ts':
        "the kit's hourly cron expression alone, private to kit-core: the unit list moves kit units' hourly tasks with it and the dispatcher keys them by it, neither importing the other",
      'units/internal/kit-unit-ids.ts':
        "the kit units' ids alone, kit-internal: kit-agents' schema supplements are keyed by them, and a schema reaches only leaves (`units/units.ts` re-exports them)",
      'identity/providers/internal/signed-state.ts':
        'new in 1.x: signed, short-lived state for flows that leave and return (kit-sdk re-exports it for plugins; kit-integrations signs its connect flows with it)',
      'identity/providers/internal/keyring.ts':
        'new in 1.x: sealed values that name their key and bind to their row, kit-internal: kit-sdk re-exports it for plugins and kit-integrations seals its credentials through it',
      'http/middleware/app-build.ts':
        'the build the Worker runs on every API answer (`X-App-Build`) and its reader, public: the app mounts it on `/api/*` and its health route answers the build',
      'http/validation-message.ts':
        "the words of a 400 validation_failed message in the app's chosen wording (`VALIDATION_MESSAGES`), private beside `validate`, which is its only caller",
      'http/internal/public-site-hosts.ts':
        "the one parser of a public site's hosts var, kit-internal: the public-sites middleware, provisioning and kit-sdk (for plugins) read it",
      'http/middleware/request-log.ts':
        'what a request’s log line says of it: the host and the redacted path; private: the request logger writes it',
      'http/middleware/internal/public-site-binding.ts':
        "the binding of the public host a request arrived on, kit-internal: the public-sites middleware records it, kit-sdk's `publicCtx` reads it",
      'http/middleware/internal/public-site-visitor.ts':
        "the signed-in visitor one nested dispatch answers, kit-internal: the public-sites middleware records them, kit-sdk's `publicCtx` and `identityFor` read them",
      'http/middleware/public-site-visits.ts':
        "who a visitor's cookie names, asked again on every request that depends on it, private: loaded by the public-sites middleware on first use",
      'http/middleware/public-site-auth.ts':
        'the `/__auth/*` routes of a public site host, private: loaded by the public-sites middleware on first use',
      'http/middleware/public-site-page.ts':
        'the document of a page under `/__auth/` and the check of the look a site gives it, private: `public-site-auth.ts` writes every page with it',
      'http/middleware/internal/public-site-paths.ts':
        'the paths the kit keeps for itself on a public site host, kit-internal: the middleware and the plugin check read them without loading the routes',
      'identity/sessions/internal/site-sessions.ts':
        "an external person's session on one public site host, kit-internal: the sign-in there mints it and kit-testkit's `visitorAs` does",
      'org/internal/public-site-tenant.ts':
        'the organisation a public host is bound to, kit-internal: kit-sdk re-exports it for plugins',
      'http/middleware/public-site-look.ts':
        'what a site says of itself, asked by its sign-in pages and by the mail that leads to them',
      'http/middleware/public-site-claims.ts':
        'which unit serves which public host, private: the public-sites middleware and an invitation read the same answer',
      'identity/sign-in/native-apps.ts':
        'which native apps the units let sign in through the browser, public: the app checks the declarations when it is built',
      'identity/sign-in/native-sign-in.ts':
        "a native app's sign-in through the system browser, public: the app's `/auth/native` routes call it",
      'identity/tables/native-sign-in-codes.ts':
        "a native app's one-time sign-in codes, public through the schema slice",
      'identity/sign-in/site-links.ts':
        "an external person's emailed link, private: the token engine under site-access and site-redemption",
      'identity/sign-in/site-mail.ts':
        "the mail that carries an external person's link, private beside its one sender",
      'identity/sign-in/invitation-description.ts':
        "what an external person's invitation says it is for, private: cleaned once, printed by the mail and the link's page",
      'identity/sign-in/internal/site-access.ts':
        'who gets an external link and by which door, kit-internal: kit-sdk hands it to plugins as `identityFor`',
      'identity/sign-in/site-redemption.ts':
        "using an external person's link, private: the sign-in on a public site host calls it",
      'identity/internal/former-external.ts':
        'deleting the account of an external person who has left, kit-internal: kit-sdk hands it to plugins as `deleteFormerExternal`',
      'org/tables/erased-departures.ts':
        "the departures of deleted accounts, by a keyed hash of the address, and each organisation's sealed key, public through the schema slice",
      'identity/erased-departures.ts':
        'writing and reading those departures and re-sealing the keys, private: `org/departures.ts` asks them beside its own',
      'org/end-membership.ts':
        "the one step that ends a membership, private: under `removeMember` and a plugin's `endMembership`",
      'email/invitation-limits.ts':
        "an invitation's lifetime, cooldown and daily counters, private: the organisation's invitations and an external person's share them",
      'events/member-events.ts':
        '`kit.member.joined` and `kit.member.left`, private: emitted after the commit that joined or ended',
      'events/internal/notification-events.ts':
        '`kit.notification.created`, kit-internal: what a `Realtime` announces a committed notification through, given by every package that builds one',
      'http/lazy-router.ts':
        'a mount whose router is a loader, loaded on its first request and dispatched in the same context, public: the app mounts with it (worker-startup plan §2.4)',
      'http/outside-mounts.ts':
        "a unit's outside mounts (an exact path below /api outside its own prefix, with a reason), public: the app's `api/index.ts` checks them and splits them into its public and authed mount tables",
      'http/load-once.ts':
        'one load per isolate for a slot given as a loader, retried after a failure, private: the lazy router, public sites and lazy handlers share it',
      'units/lazy-handler.ts':
        "a unit's handler whose module loads on its first call, public: a plugin's or domain's behaviour slots take it (worker-startup plan §2.4)",
      'features/internal/flags.ts':
        'the one definition of `hasFeature`, kit-internal: kit-sdk re-exports it, where it had its own copy',
      'db/supplements.ts':
        'the SQL supplement declaration, public: every unit declares its own with it and the migrator reads them from the composed schema',
      'db/internal/request-memo.ts':
        "facts remembered for one request on its own database client (#462), kit-internal: the database middleware begins it, the kill switch reads through it, and kit-sdk's `db` publishes remember and forget",
      'db/internal/order.ts':
        "the order the kit's descending indexes are in, kit-internal: its newest-first lists sort by it, and kit-sdk's `db` publishes it",
      'db/internal/ended-transactions.ts':
        'a transaction refuses once its callback has settled, kit-internal: every opener of the database client fences its handles with it',
      'db/internal/read-only.ts':
        'a handle Postgres holds read only, kit-internal: what a tool does for a person over an AI client that may only read (`ctx.asPerson()` in kit-sdk)',
      'db/internal/lent-clients.ts':
        'one Postgres client lent to every request of a test file; off outside a test run',
      'db/internal/in-order.ts':
        "reads started together and judged in their gates' order, kit-internal: the chat turn, the agent step, MCP and `ctx.ai.structured` start their independent reads with it",
      'org/external-members.ts':
        "the organisation's external users as a predicate over `tenant_users`, private: the roster and the groups leave them out with it",
      'org/internal/tenant-status.ts':
        "an organisation's status and name read once per invocation through the invocation memo, kit-internal: the job consumer, the agent runs and the member grant read it",
      'http/middleware/response-headers.ts':
        "the app's and the units' own response headers, public: the app's `api/index.ts` mounts it, refusing a name the kit owns",
      'observability/telemetry.ts':
        "the app's own telemetry beside the kit's, public: `kit.platform` adds a span sink and a log transmit as `platform.telemetry`",
      'observability/log-error.ts':
        "the logger's error serializer, private: `observability/logger.ts` serialises `err` and `error` with it, named fields only and a failed query's values scrubbed",
      'identity/external-only.ts':
        'whether an account came from a public site and was never staff, private: admission reads it, and every write of a staff membership clears it',
      'identity/email-domains.ts':
        'the `ALLOWED_EMAIL_DOMAINS` fence, a leaf so invitations and admission both import it without a cycle; published through `identity/admission`',
      'email/internal/layout.ts':
        "the kit's email shell and button, out of `email/outbound.ts`, kit-internal: kit-sdk's `email` publishes them so a unit's own emails match the kit's",
      'email/internal/outbox.ts':
        "the email outbox (#389): an email is a row and `email.send` carries its id, kit-internal: kit-sdk's `email` publishes `queueEmail` over it",
      'email/tables/email-outbox.ts':
        'the `email_outbox` table (#389), kit-internal: the queued email whose content is cleared once it is sent',
      'org/tables/tenant-departures.ts':
        "the `tenant_departures` table, public through the schema slice: a person's membership of an organisation ended (removed, left, the IdP took it), read by sign-in",
      'org/departures.ts':
        'writing and reading `tenant_departures`, private: every path that ends a membership writes it, and admission reads it',
      'email/outgoing.ts':
        "the check every `Mailer` runs before it sends (`checkOutgoingEmail`), public: a runtime's mailer, an app's own platform's included, and the test kit's recording mailer call it",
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
        'the decision engines behind `ctx.decide`: TypeSafe’s Jev, Cloudflare’s Clef and the chat-model fallback (context: inference)',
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
    large: {
      'knowledge/facts':
        'one subsystem, a module per step from a document to a fact (read, judge, resolve, store, review): its README is the map',
    },
    single: {},
    added: {
      'chat/chat-search.ts': 'private: a person’s own chats, for the search box',
      'knowledge/knowledge-search.ts':
        'private: what facts are about, the facts and the documents, for the search box',
      'knowledge/facts/facts-map.ts':
        'private: the kinds of thing known and what links them, and what one entity is joined to',
      'knowledge/facts/fields.ts':
        'private: how a person types each fact key, read from its schema',
      'knowledge/facts/fact-change.ts': 'private: changing a fact by hand, and undoing a decision',
      'knowledge/facts/unread.ts':
        'private: which stored documents facts were not read from, and the claim a request to read them takes',
      'knowledge/facts/reader.ts':
        'private: the model and fact types that would read a document now, asked by the settings, the request and the job',
      'knowledge/facts/knowledge-backfill.ts':
        'the knowledge.backfill job: queues the reading of the stored documents an admin asked for',
      'decisions/clef.ts': "private: Cloudflare's Clef behind the decision seam",
      'decisions/system-one.ts': 'private: the answer format Jev and Clef share',
      'decisions/internal/ask-each.ts':
        'one decision asked as several requests: the agent runtime splits a sift with it',
      'models/map-limited.ts': 'private: a bounded parallel map',
      'knowledge/settings.ts':
        'new in 1.x: Settings → Knowledge, the organisation’s own switch for facts and what they cost',
      'chat/unit.ts':
        'chat and knowledge are units of their own, so an app can leave either out: the chat unit',
      'chat/schema.ts': "the chat unit's schema slice",
      'chat/relations.ts': "the chat unit's relation part",
      'chat/tables/tool-approvals.ts':
        'new in 1.x: a tool call chat asked a person to approve, until they answer',
      'chat/tables/runs.ts':
        'new in 1.x: a chat reply being written, so a Stop reaches the Worker that writes it',
      'chat/chat-runs.ts': 'new in 1.x: a chat reply being written: started, asked to stop, ended',
      'chat/internal/contexts.ts':
        "new in 1.x: what a chat on a page is about, opened for the person, and the tools it narrows to, kit-internal: the turn and kit-agents' answer",
      'chat/chat-today.ts': 'what day it is for the person, told to the model on every chat turn',
      'chat/internal/approvals.ts':
        "new in 1.x: chat's half of asking a person about a tool call: the ask, its card and what the person is shown",
      'knowledge/unit.ts':
        'chat and knowledge are units of their own, so an app can leave either out: the knowledge unit',
      'knowledge/schema.ts': "the knowledge unit's schema slice",
      'knowledge/relations.ts': "the knowledge unit's relation part",
      'models/schema.ts': "the AI base unit's schema slice, beside the inference context's tables",
      'models/relations.ts': "the AI base unit's relation part",
      'models/internal/images.ts':
        'image content blocks: the checks every chat client makes before a call that carries one, and what a trace keeps of one',
      'chat/internal/approval-card.ts':
        "the card a gated tool writes, made, bounded and compared, kit-internal: the chat turn and kit-agents' answer",
      'tool-loop/internal/read-only-platform.ts':
        "a platform that only reads, kit-internal: kit-sdk's read-only person and an approval card",
      'tool-loop/internal/chat-person.ts':
        "a chat turn's person, resolved again before a call that acts, and its deferred work, kit-internal: the kit's chat and kit-sdk's `streamChat`",
      'tool-loop/plain-text.ts':
        "a tool's words made safe to draw, private: an approval card and a call's label",
      'tool-loop/tool-label.ts':
        'the words a person is shown for one call, made from its input, private',
      'tool-loop/internal/tool-person.ts':
        "the person a tool may call a unit's services as, kit-internal: chat and the MCP server attach them, kit-sdk's `ctx.asPerson()` reads them",
      'tool-loop/tool-cards.ts':
        'Tool cards and load_tools: what of many connected tools a turn is sent',
      'tool-loop/internal/question.ts':
        'a question the service behind a tool puts to the person before it acts, kit-internal: chat asks it, kit-integrations raises it',
      'tool-loop/internal/untrusted.ts':
        'the untrusted-data notice and size cap, shared by the MCP server and the remote MCP tools',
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
      'runs/agent-search.ts': 'private: the agents a person may start, for the search box',
      'governance/internal/tool-notes.ts':
        "new in 1.x: what a tool says about the call it runs (an integration call: connection and whom it acted as), joined to the run's audit row and tool.end event",
      'governance/audit-retention.ts':
        "split from runs/sweeps.ts: the audit record's retention is governance's, not the runs'",
      'runs/internal/feature-gate.ts':
        "new in 1.x: an agent's flag (`meta.feature`) on the starts with no person in hand, read from the organisation's features",
      'interrupts/chat-approvals.ts':
        "new in 1.x: a person's answer to a tool call chat asked them about, which runs it under the audit record",
      'runs/internal/unit-door.ts':
        "new in 1.x: a unit's door to its own agents' runs (`RequestCtx.answerAgentRun` / `cancelAgentRun`) and the answer and cancel tails the kit routes share with it",
    },
  },

  'kit-integrations': {
    purpose:
      'The integrations foundation: what a provider declares, an organisation’s installation of it, the connections under it and their sealed credentials.',
    folders: {
      '': 'flat: the standard files, the declaration and its registry, the services, the vault and its rotation (one capability)',
      client:
        "what runs a call: the host-pinned client, its token refresh and OAuth mechanics, whose credential acts, the tools that carry it, the URL guard and errors they share, and a remote MCP server's transport and sign-in discovery",
    },
    rules: [],
    large: {
      '': 'one capability, flat: each module is one step of it (declare, install, connect, call, probe, notify), and a folder per step would hide that they share one table set',
      client:
        'what one call needs, end to end: the client, its tokens and the `mcp-*` steps of a remote server; the MCP modules have public paths, and a folder for them would break every import',
    },
    single: {},
    added: {
      'unit.ts': 'new in 1.x: the package’s unit: the rotation job and the membership rule',
      'config.ts': 'new in 1.x: the package’s config slice',
      'tenants-with-work.ts':
        'new in 1.x: the organisations each of the unit’s scheduled tasks has anything to do for',
      'schema.ts': 'new in 1.x: the package’s schema slice',
      'table-types.ts':
        'the shapes the tables keep in `jsonb` columns, types only, so a table imports no runtime module',
      'tables/mcp.ts':
        'new in 1.x: the organisation’s integration settings and the remote MCP servers’ tables',
      'tables/outbound.ts': 'new in 1.x: the outbound webhooks’ switches and delivery log',
      'tables/webhooks.ts': 'new in 1.x: the inbound webhooks’ endpoints and inbox',
      'webhooks-receive.ts':
        'new in 1.x: receiving a vendor’s webhook delivery, every check in its order',
      'webhooks-router.ts':
        'new in 1.x: the receiving handler over a request, and a router for a vendor-fixed path',
      'webhook-routing.ts':
        'new in 1.x: the two cross-tenant reads that find a delivery’s organisation',
      'standard-webhooks.ts': 'new in 1.x: Standard Webhooks for integrations, kit-core’s code',
      'inbox-job.ts': 'new in 1.x: the `integrations.inbox` job',
      'outbound.ts':
        'new in 1.x: the admin’s outbound webhooks: the switches, the delivery log and Replay',
      'outbound-job.ts': 'new in 1.x: the outbound subscribers and the `integrations.outbound` job',
      'webhook-deliveries.ts': 'new in 1.x: the admin’s deliveries, a delivery’s thread and Replay',
      'webhook-endpoints.ts': 'new in 1.x: the admin’s endpoints and rotating an endpoint’s secret',
      'webhook-subscriptions.ts':
        'new in 1.x: an endpoint’s life with the vendor: made on connect, subscribed, renewed, ended',
      'connection-view.ts': 'new in 1.x: a connection row as it goes on the wire',
      'define.ts': 'new in 1.x: `defineIntegration`, what a provider declares',
      'registry.ts': 'new in 1.x: the units’ integrations, composed and validated',
      'installations.ts': 'new in 1.x: an organisation’s installations and the overview',
      'connections.ts': 'new in 1.x: connections, with their ability checks',
      'access.ts':
        'who may use an integration’s tools and give a connection a new credential, private: the tools and the reconnects ask it',
      'management.ts':
        'new in 1.x: starting an API-key connection and testing one, for the management routes',
      'callback.ts':
        'new in 1.x: the OAuth callback as a service, every outcome a redirect to Settings with a stable code',
      'probe.ts': 'new in 1.x: an integration’s declared health check, run through the client',
      'client/context.ts':
        'new in 1.x: `ctx.integrations`, the client a context hands a tool, job, event or run, as its own actor',
      'internal/credentials.ts':
        'new in 1.x: the vault over the keyring, bound to the row, with no actor, so kit-internal',
      'counters.ts':
        'new in 1.x: the per-day call counters the client adds to and the health state reads',
      'claims.ts': 'new in 1.x: single-flight refresh claims',
      'rotation.ts': 'new in 1.x: re-sealing under the current key',
      'revoke.ts':
        'new in 1.x: revoking a credential at the vendor on disconnect and remove, best effort',
      'lifecycle.ts': 'new in 1.x: what a membership ending does to connections',
      'base-url.ts':
        'new in 1.x: an installation’s address, read for the clients built from a connection row',
      'placement.ts':
        'where a connection’s credential may go: a vendor’s environments, and a key that follows a setting',
      'hold.ts':
        'holding connections whose credential was given for another address or setting, private',
      'client/still-placed.ts':
        'the check, once a credential is read, that it is for the place the client calls, private',
      'client/tool-lists.ts':
        'how old a kept list of tools may be, and queueing one fetch of an old one, private',
      'list-tools-job.ts': 'the `integrations.list-tools` job handler, private',
      'client/flag.ts': 'moving a connection to a worse state from inside a call, private',
      'internal/database.ts': 'new in 1.x: the package’s view of the database',
      'tables/integrations.ts': 'new in 1.x: the five tenant tables',
      'client/url-guard.ts':
        'new in 1.x: which hosts a server-side request may reach, shared with the MCP server’s client-metadata fetch',
      'client/errors.ts': 'new in 1.x: what the client throws, with no secret in any message',
      'client/oauth.ts': 'new in 1.x: PKCE, the authorize URL and the token endpoint',
      'client/app.ts':
        'new in 1.x: whose OAuth app an installation uses, resolved at the last moment',
      'client/tokens.ts':
        'new in 1.x: a connection’s access token, refreshed single-flight under a claim row',
      'client/client.ts': 'new in 1.x: the host-pinned client every integration call goes through',
      'client/acting.ts': 'new in 1.x: whose credential acts, and the person’s act-as consent',
      'connect.ts':
        'new in 1.x: the connect flows (API key, authorization code with PKCE, admin consent, client credentials)',
      'client/tools.ts':
        'new in 1.x: an integration’s tools for chat, runs and MCP, one audit thread',
      'client/mcp-tools.ts':
        'new in 1.x: a remote MCP server’s exposed tools for chat and runs, under the organisation’s trust and policy',
      'client/mcp-tool-shape.ts':
        'new in 1.x: a remote MCP tool’s name and input schema made fit for the tool loop, or why not',
      'client/env.ts': 'new in 1.x: what the client and token machinery are handed',
      'client/mcp-logo.ts':
        'new in 1.x: a remote MCP server’s logo, fetched by the server through the URL guard and kept as a data URL',
      'client/running.ts':
        'the client a tool builder is handed, which works only while a tool runs',
      'client/connect-first.ts':
        'new in 1.x: what a person with no account is offered in place of an integration’s tool: Connect',
      'client/mcp-declared.ts':
        'new in 1.x: a vendor’s MCP server declared in code: its address, tool list cache, health and model tools',
      'client/mcp-direct.ts':
        'new in 1.x: ctx.integrations.mcp, code calling an MCP tool itself under the policy, the switch and the record',
      'client/mcp-transport.ts':
        'new in 1.x: a remote MCP server spoken to over Streamable HTTP, MCP 2026-07-28 first and the 2025 era by fallback, through the pinned client',
      'client/mcp-instructions.ts':
        "a remote server's long tool instructions, kept whole, and the tool that reads them",
      'client/mcp-elicitation.ts':
        "a remote MCP server's question to the person before it acts, read from the protocol and answered in it",
      'client/mcp-headers.ts':
        'new in 1.x: the request headers MCP 2026-07-28 mirrors from the body: the value encoding and a tool’s x-mcp-header parameters',
      'client/mcp-oauth.ts':
        'new in 1.x: a remote MCP server’s sign-in discovery (RFC 9728, RFC 8414) and registration (RFC 7591), every URL guarded',
      'mcp.ts':
        'new in 1.x: remote MCP servers as an organisation manages them: policy, servers, tools, trust, health',
      'mcp-connect.ts':
        'new in 1.x: connecting to a remote MCP server: none, an API key, or OAuth with the app’s client metadata document',
      'native-tools.ts':
        "how an integration's ordinary tools may be used: the choices over what their code says",
      'tool-rules.ts': 'the admin’s and the person’s choices for a tool as they are now, one read',
      'mcp-servers.ts':
        'the servers behind one declared MCP integration: which are on, what an account permits, which accounts are allowed',
      'declared-tools.ts':
        "the admin's choice for each tool of a declared MCP integration, over the one its code starts it with",
      'mcp-personal.ts':
        'new in 1.x: a person’s own, stricter choice for a tool of their own AI tool connection, under the admin’s choice',
      'health.ts':
        'new in 1.x: a connection’s state from its daily call counters and the hourly probe',
      'notices.ts':
        'new in 1.x: the plain-words notifications and emails for a connection that stopped working or a secret about to expire',
      'home.ts': 'new in 1.x: Home’s “Integrations need attention”, only when something is wrong',
      'home-connections.ts':
        'new in 1.x: Home’s “Connect your accounts”: the reader’s own accounts that agents use for them and they have not connected',
      'client/mcp-declared-oauth.ts':
        'new in 1.x: a declared MCP integration’s sign-in, found from its server as an added one’s is',
      'admin.ts':
        'new in 1.x: the platform admin’s counts of connections by state, counts and ids only',
      'retention.ts': 'new in 1.x: deleting the operational tables’ rows past their retention',
    },
  },

  'kit-mcp': {
    purpose: 'The MCP server and the OAuth 2.1 authorisation server it needs.',
    folders: {
      '': 'flat: the standard files, the two routers, the server and its OAuth authorisation server (one capability, 16 modules)',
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
    added: {
      'limits.ts':
        "new in 1.x: the server's limits, apart from `server.ts` so a module reached at Worker startup reads them without the MCP SDK",
    },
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
    added: {
      'dispatch.ts':
        "new in 1.x (#389): the relay, the platform's `dispatch` over the SELF binding and the route in front of `fetch`",
    },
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
      'components/integrations':
        'integrations: the cards, the API-key form and the own-app section of Settings → Integrations',
      'components/agents/fields': 'one form field per JSON-schema type',
      'components/agents/forms': "an agent's input form: from its schema, or a registered one",
      'components/agents/outputs': "an agent's typed output view, as a unit registers one",
      'components/agents/interrupts':
        'answering an ask: the panel, its fields, the tool-call preview',
      'components/agents/timeline': "a run's timeline: groups, rows, tool calls, results",
      'components/chat': 'chat bubbles, markdown, chat stats, thumbs feedback',
      'components/documents':
        "document upload and ingest forms, search-hit highlighting, the search page's pure parts",
      'components/knowledge': 'knowledge facts and review items',
      'components/search': 'the search box in the top bar, its palette, and the search page',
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
      'components/agents/outputs':
        'the output view a unit registers for its agent (`agentOutputs`): the twin of `forms/`, named as it is',
    },
    added: {
      'components/knowledge/EntityConnections.tsx':
        'one entity with what it names and what names it, on its page',
      'components/knowledge/KindsMap.tsx':
        'the kinds of thing known and what links them, over the Facts view’s table',
      'components/knowledge/kinds-layout.ts': 'pure: the layout of that picture',
      'components/documents/DocumentsList.tsx':
        'the documents list: its filters, the work under way, and what can be done to a document',
      'components/search/SearchTrigger.tsx': 'the box in the top bar, and its shortcut',
      'components/search/shortcut.ts': 'the shortcut and the page’s path, private',
      'components/search/SearchPalette.tsx': 'what that box opens, its own chunk, private',
      'components/search/SearchView.tsx': 'the search page: the box, the tabs and what was found',
      'components/search/DocumentMatches.tsx': 'the page’s documents, private',
      'components/search/RecordFacts.tsx': 'a record and what its documents say, private',
      'components/search/SearchFilters.tsx': 'what narrows the page’s documents, private',
      'components/search/search-parts.tsx':
        'what the palette and the page draw the same way, private',
      'components/search/search-view.ts': 'pure: the page’s tabs and passages, private',
      'components/search/destinations.ts':
        'pure: the pages and commands the box finds without a request, and a unit’s commands',
      'components/search/useDestinations.ts': 'those of the mounted app, private',
      'components/search/recent-searches.ts': 'a person’s last searches here, private',
      'hooks/useSearchEverything.ts': 'names and documents, for the box and the page',
      'components/chat/NewChat.tsx': 'the message box before there is a conversation',
      'components/documents/DocumentsMaintenance.tsx':
        'the re-index and the context the documents still owe, over their list',
      'components/documents/DocumentsTable.tsx': 'the rows of `DocumentsList`, private',
      'components/documents/DocumentProgress.tsx':
        'indexing and reading facts, said the same in the list and on the document page',
      'components/documents/DocumentWritten.tsx': 'the day a document was written, on its page',
      'components/documents/documents-view.ts':
        'pure: the list’s state in the URL, and the request it asks for',
      'components/knowledge/EntityCombobox.tsx':
        'private: find something we keep facts about by name, or add it',
      'components/knowledge/FactChange.tsx':
        'changing a fact by hand: the button, the form, who set it',
      'components/knowledge/FactOverview.tsx':
        'the entity page’s facts: one row per fact, the evidence in a pane',
      'components/knowledge/fact-rows.ts': 'pure: facts folded into those rows',
      'streams/refresher.ts':
        'invalidates for a burst of realtime events without cancelling the refetch under way; private: the socket’s provider calls it',
      'hooks/useKnowledgeSettings.ts':
        'Settings → Knowledge: whether facts are on, the switch, and the cost, public: the app’s page reads it',
      'hooks/useChatPanel.ts':
        'which chat panel is open, and what a page’s own button asks of it: light, so a page imports it without the chat',
      'components/chat/ChatThread.tsx':
        'one conversation, live: what the app’s chat page held, shared with every chat on a page',
      'components/chat/ChatComposer.tsx': 'the message box of `ChatThread`, private',
      'components/chat/ChatNotConfigured.tsx':
        'what a chat says with no provider: the chat page’s and the panel’s alike',
      'components/chat/ChatPanel.tsx':
        'a chat about what a page shows, inline or at the side: the light half, which loads the rest',
      'components/chat/ChatPanelBody.tsx':
        'what `ChatPanel` loads when it is first shown, private: it carries the markdown renderer',
      'hooks/useChatApproval.ts':
        'a chat approval card’s read and answer: a new route, so no 0.x path places it',
      'components/chat/ToolApprovalCard.tsx':
        'the card a gated tool writes for its own approval, private: drawn by the approval card',
      'components/chat/ApproveToolCallCard.tsx':
        'the card a gated tool call shows in chat: what it will send, Approve and Cancel, then the outcome',
      'hooks/useIntegrations.ts':
        "kit:integrations' overview, connect, test, turn-off and installation calls, and the platform admin's counts: a new router, so no 0.x path places it",
      'hooks/useManageableIntegrations.ts':
        "the integrations the reader may manage, one settings sidebar item each: over the overview and the role matrix, so a page only lays them out; a new feature's hook, so no 0.x path places it",
      'display/integrations.ts':
        'the words of an integration card, pure: the one status, the button that fixes it and a sentence for each sign-in error, beside the other display wording',
      'components/integrations/AllowedDomainsField.tsx':
        'which accounts people may connect to an integration, by domain',
      'components/integrations/ShareOrganisationAccount.tsx':
        'the switch that lends the organisation’s account to people with none of their own',
      'components/integrations/IntegrationProducts.tsx':
        'the products of an integration that has several: a switch and the tools of each',
      'components/integrations/IntegrationCards.tsx':
        'the integration cards, shared by Settings → Integrations and My connections: a new feature folder, named for what it shows',
      'components/integrations/ApiKeyForm.tsx':
        'the write-only API-key form of a card, beside the cards that open it',
      'components/integrations/ConnectIntegrationCard.tsx':
        'the chat card an integration tool answers when the person has not connected it: the mark, one sentence and Connect, beside the cards it starts a connection for',
      'hooks/useHomeConnections.ts':
        'new in 1.x: Home’s outstanding accounts and the button that starts one',
      'components/integrations/OutstandingConnectionsBadge.tsx':
        'new in 1.x: the count beside My connections in the account menu',
      'hooks/useNativeSignIn.ts':
        'signing in to a native app from the browser: who, to what, the yes and the change of account, beside `useCliSignIn`',
      'hooks/useFollowLog.ts':
        'new in 1.x: keep a chat log at its end while it grows, a late card included',
      'hooks/useMcpServers.ts':
        "the AI tool connections' (remote MCP servers) policy, servers, tools and connections: one hook file per resource, a new feature's, so no 0.x path places it",
      'hooks/useManageableMcpServers.ts':
        'the AI tool connections the reader may manage, one settings sidebar item each, and the ones a person may link their own account to: over the servers and the role matrix, beside `useManageableIntegrations`',
      'display/mcp.ts':
        'the words of an AI tool connection, pure: the address and name checks, the two plain trusts, the three policy choices and a sentence for each tool problem, beside the integration words',
      'components/integrations/McpServerCard.tsx':
        'one AI tool connection as the integration card is: status, Test connection, Connect, Turn off, trust and Remove, beside the cards it matches',
      'components/integrations/McpToolPicker.tsx':
        "the tools of one AI tool connection with the admin's switch and override, beside the card that holds it",
      'components/integrations/IntegrationUpdates.tsx':
        'the card\'s "Updates from <Vendor>": what the vendor sent, Replay, the address with Copy and Rotate secret, a visible section of the card, beside the card that holds it',
      'components/integrations/IntegrationOutbound.tsx':
        'the card\'s "Sends to <Vendor>": the declared sends with their switch, Turn on again and Recent sends with Replay, a visible section of the card, beside the card that holds it',
      'components/integrations/CardSection.tsx':
        'the always-visible section of an integration or AI tool connection card, its heading and the quiet "Technical details" last, beside the cards that hold it',
      'components/integrations/McpOverview.tsx':
        "Settings → AI tool connections: the organisation's setting, the list and Add, beside the cards",
      'components/integrations/MyConnectionsView.tsx':
        'My connections: the left nav of the services and AI tool connections a person may link their own account to, and the one card opened, beside the cards',
      'hooks/useMyConnections.ts':
        "the services and AI tool connections a person may link their own account to, one My connections nav item each, with a dot when one needs connecting: over the overview, the servers and the person's own connections, beside `useManageableIntegrations`",
      'components/integrations/AddMcpServerForm.tsx':
        '"Add an AI tool connection": the address, a short name and how it signs in, beside the cards',
      'components/integrations/EditMcpServerForm.tsx':
        '"Edit" on an AI tool connection: its name, address and sign-in, and the warning before a new address signs everyone out, beside the add form',
      'components/integrations/ConnectMethodChoice.tsx':
        'choosing between a sign-in and a key where an integration takes both',
      'components/integrations/IntegrationSettingsForm.tsx':
        'an integration’s own settings on its admin card, drawn from the fields it declares',
      'components/integrations/BaseUrlField.tsx':
        'the address an admin enters for an integration that asks for one, on its card, beside the cards that hold it',
      'components/integrations/OwnAppSection.tsx':
        'the bring-your-own-app section of a card, visible under its heading: App ID, write-only App secret and the way back, beside the cards that hold it',
      'api/app-version.ts':
        'deploy skew: the build the tab loaded against the one the server runs, the stale mark, the chunk-failure reload and its loop guard, beside the fetch wrapper that reads the header',
      'display/words.ts':
        'the app’s word for an organisation and every form a screen writes, pure so module data and the activity sentences take it: beside the other display wording',
      'components/shared/ShowMore.tsx':
        'a long list in place: its first few items, Show more and Show less, behind the shared barrel beside the other blocks',
      'components/shared/URLSectionNav.tsx':
        'sections grouped under headings in a left column, `?tab=` like URLTabs (the settings nav): beside the tab row it grows out of',
      'components/shell/UpdateBanner.tsx':
        'the new-version banner `Layout` shows once a newer build is serving, beside ConnectionBanner',
      'components/plugins/UnitSections.tsx':
        'the named slot on a unit’s page that other units fill with lazy sections, beside the other plugin slots',
      'components/plugins/slot-code.tsx':
        'how the Home cards and header items render a slot’s code (a loader without suspending, or a lazy in its Suspense): private, beside the two slots that use it',
      'components/chat/UnitChatCards.tsx':
        'the cards units’ tools put in a chat turn, each rendered by its own unit’s registered component, beside the chat bubble',
      'navigation/route-preload.tsx':
        'a lazy page that keeps its loader, and the table that starts the address’s page with the session and a nav link’s on hover: beside the navigation the route table uses',
      'navigation/nav-tree.ts':
        'the side nav’s tree walks and drill levels, which only kit-ui calls: private beside the public nav model',
      'components/shell/useNavDrill.ts':
        'the side nav’s drilled level, its peek and its focus: SideNav’s own state, beside it',
      'components/shell/useDrawer.ts':
        'the mobile drawer’s open state, read from and written to its checkbox: Layout’s, SideNav’s and useNavDrill’s, beside them',
      'components/agents/RunCommitted.tsx':
        'what a failed or cancelled run had already saved (`run.committed`), as short lines: beside the run’s status badge and input summary',
      'components/agents/outputs/types.ts':
        'the typed output view a unit supplies for its agent (`agentOutputs`), moved from the app’s `pages/agents/outputs`: beside the form contract it mirrors',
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
    added: {
      'assembly.ts':
        "putting a plugin together, public: `withRoutes` and `withPages`, which a plugin's scaffold calls to attach its routes and pages to its engine, so the engine never imports them",
      'units.ts':
        '`ctx.units` as a unit reads it, public: `extensions(ctx, key)` and `extensionSources(ctx, key)`, the forms of the app-written `@/plugins/api/peers` members a sealed plugin cannot import',
      'ui-chat.ts':
        'a chat about what a page shows, public: `ChatPanel` and `useChatPanel`, light, so any page may import it',
      'ui-runs.ts':
        "one agent run shown live on a unit's page, public: `useAgentRun`, `useLiveRun`, `RunTimeline` and `RunStatusBadge`, apart from `ui-kit` because the timeline carries the markdown renderer",
      'person.ts':
        'the context of a signed-in person, private: `RequestCtx` in `http` and `ctx.asPerson()` in `ai` are built by its one function',
      'context-integrations.ts':
        'how the contexts get `ctx.integrations`: the kit’s client code loads on first use, as the context’s own actor',
      'integrations.ts':
        "what a unit declares to connect the app to an outside service, public: `defineIntegration` and the auth declarations a plugin's or domain's `integrations` slot takes",
    },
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
    added: {
      'commands/integration-choices.ts':
        '`integrations tools|products|share`: the choices of an integration’s page in Settings, and a person’s own',
      'commands/integrations.ts':
        'new in 1.x: `integrations list|status|test` over the integrations routes, with the screens’ plain status words',
      'report.ts':
        "the CLI's one error report, public: `reportError`, which the app's cli.ts calls for anything a command throws (the human line on stderr, the envelope on stdout under --json)",
    },
  },

  'kit-tools': {
    purpose:
      'The tooling a copy keeps: one command per pnpm script (`bin/`, beside `src/`) and the libraries they share: the gate and the test run, the bootstrap and the rename, the edit guard, plugins, the database, provisioning, the design tools.',
    folders: {
      repository:
        'reading and writing the checkout: the manifest, where kit files and sources are, what a module exports, the module specifiers in a source and their rewriting, git, a path that came from elsewhere, the small JSON, TOML and YAML readers',
      plugins:
        'installing, checking, converting and removing units: the plugin library and its checks (shape, order, surface, dev wiring), turning a tree plugin into a package, the rules a unit’s source keeps (boundaries, binding reads, thin routes and pages), and the examples',
      'plugins/convert':
        '`pnpm plugin convert`: where each file of a tree plugin goes in its package, what each import becomes, and the plan written before anything is',
      'plugins/reference':
        'the reference pages `plugin-api-doc` writes from the published entries: the kit SDK’s, each export’s signature, docblock and members',
      'plugins/package':
        'a plugin that is a package (a `plugin-<id>` folder under packages/): its release fetched and checked, the plans for add, upgrade and remove, and its export and check',
      integrations:
        '`pnpm integration new`: the plan for a new integration (its declaration, its test, the operator’s secret names) and the write that never overwrites',
      gate: 'the gate and the test run: its steps, what a change reaches, Biome, the test database per checkout',
      guard:
        'the edit guard the agent hooks run: its tiers (generated, package, open, steer), rules and the seam advice the package note gives',
      map: 'the build map `pnpm map` keeps: its state folder, the verbs and phase checks, the brief per ticket kind',
      upgrade:
        'the update check, the release manifest and `kit:verify`, the retired lock read once, the unified diffs the reports write, `kit:upgrade` (a release fetched and checked, the plan, the run, the report and the rules for the files that run code), the upgrade library the other commands share (release notes, globs, the rename’s kit-only stripping) and the guidance split',
      setup:
        'a new checkout: the bootstrap’s steps, its prerequisites, the rename, the local dev port, the Workers AI switch and the Vite plugin options the Worker runs under',
      design:
        'the UI and brand tools: the design lint, contrast, the design documents and their renderer, a brand being tried, the page identity, the UI build report',
      deploy:
        'the deploy bundle the deploy workflow packs, attaches and fetches, and the Worker startup budget: the build report, the check, `pnpm startup` and the deploy’s reading of the startup figure',
      database:
        'migrations, the database roles, SQL helpers, the migration check, and the `with:` rule a package’s queries keep',
      provision:
        'creating what a deployment needs: Cloudflare resources and DNS, Neon, Resend, R2 uploads, tokens and secrets, the toml patches',
      seed: 'the seed library the app’s `apps/web/scripts/seed.ts` hands its database and units to: demo data, features, run events',
      dev: 'local development: the tunnel and cloudflared, the agent replay and the tool egress report the app’s entries call, the ids-only check over job payloads',
      checks:
        'the source scanners the kit checks run over a checkout (`packages/kit-testkit/checks/config/`): each returns findings, and its rules are tested here over fixtures',
    },
    rules: [
      ...libRules(
        'repository/',
        ['manifest', 'kit-files', 'source-roots', 'repo-paths', 'module-exports', 'git-lib'],
        ['json-format', 'toml-lite', 'yaml-lite']
      ),
      ...libRules(
        'plugins/',
        ['plugin-lib', 'plugin-shape', 'plugin-sort', 'plugin-surface', 'plugin-dev', 'units'],
        ['examples-lib']
      ),
      [
        `${TL}/surface.mjs`,
        'plugins/surface.mjs',
        'the plugin compatibility check (what the kit provides, what a plugin uses), not the manifest',
      ],
      [`${TL}/surface.d.mts`, 'plugins/surface.d.mts', 'with its module'],
      [
        `${TL}/binding-reads.mjs`,
        'plugins/binding-reads.mjs',
        'a rule a unit’s source keeps, shared with `plugin check`; not a design tool',
      ],
      [
        `${TL}/thin-rules.mjs`,
        'plugins/thin-rules.mjs',
        'a rule a unit’s source keeps, shared with `plugin check`; not the edit guard',
      ],
      ...libRules('gate/', [
        'gate-lib',
        'gate-changed',
        'gate-changed-git',
        'test-plan',
        'biome-run',
        'test-db',
      ]),
      ...libRules('guard/', ['kit-guard-lib', 'kit-guard-rules']),
      ...libRules('upgrade/', ['upgrade-lib', 'update-check-lib']),
      [
        `${TL}/guidance-split.mjs`,
        'upgrade/guidance-split.mjs',
        'splits guidance into its kit and app halves for the upgrader; the guard does not use it',
      ],
      [`${TL}/guidance-split.d.mts`, 'upgrade/guidance-split.d.mts', 'with its module'],
      ...libRules('setup/', ['bootstrap-lib', 'rename-lib', 'dev-ports', 'dev-ai']),
      [`${TL}/prereqs.sh`, 'setup/prereqs.sh'],
      ...libRules('design/', [
        'ui-lint',
        'contrast',
        'design-docs-lib',
        'page-identity',
        'svg-sanitize',
        'ui-build-report',
      ]),
      [
        `${TL}/markdown-lite.mjs`,
        'design/markdown-lite.mjs',
        'renders the design documents `/rf-design` writes; not a manifest reader',
      ],
      [`${TL}/markdown-lite.d.mts`, 'design/markdown-lite.d.mts', 'with its module'],
      [
        `${TL}/brand.mjs`,
        'design/brand.mjs',
        'a brand being tried (`docs/design/brand.css`); the design tools are its only callers',
      ],
      [`${TL}/brand.d.mts`, 'design/brand.d.mts', 'with its module'],
      ...libRules('deploy/', ['bundle-lib']),
      [
        `${TL}/kit-with.mjs`,
        'database/kit-with.mjs',
        'the `with:` rule over a package’s `db.query` relations; not deploy',
      ],
      [`${TL}/kit-with.d.mts`, 'database/kit-with.d.mts', 'with its module'],
      [`${WS}/lib/sql.ts`, 'database/sql.ts'],
      [`${WS}/lib/migration-check.ts`, 'database/migration-check.ts'],
      [
        `${WS}/migrate.ts`,
        'database/migrate.ts',
        'a module the test and eval kits import; `bin/migrate.ts` runs it',
      ],
      [
        `${WS}/db-roles.ts`,
        'database/db-roles.ts',
        'a module the test and eval kits import; `bin/db-roles.ts` runs it',
      ],
      [`${WS}/provision/`, 'provision/'],
      [`${WS}/lib/seed.ts`, 'seed/seed.ts'],
      [`${WS}/lib/seed-features.ts`, 'seed/seed-features.ts'],
      [`${WS}/lib/seed-run-events.ts`, 'seed/seed-run-events.ts'],
      [`${WS}/lib/agent-replay.ts`, 'dev/agent-replay.ts'],
      [`${WS}/lib/tool-egress.ts`, 'dev/tool-egress.ts'],
      [`${WS}/lib/cloudflared.mjs`, 'dev/cloudflared.mjs'],
      [`${WS}/lib/cloudflared.d.mts`, 'dev/cloudflared.d.mts'],
      [`${WS}/lib/tunnel-dev.mjs`, 'dev/tunnel-dev.mjs'],
      [`${WS}/lib/tunnel-dev.d.mts`, 'dev/tunnel-dev.d.mts'],
    ],
    /**
     * Files beside `src/`: each command at its fixed path, `bin/<name>`, named for what a person
     * types (`kit-guard.mjs` → `bin/guard.mjs`). A command keeps its language: a `.ts` one runs
     * under `tsx`, a `.sh` one under `bash`. Never imported by name: no `exports` key.
     */
    beside: {
      ...binsOf('scripts', [
        'bootstrap.mjs',
        'bootstrap.sh',
        'bundle.mjs',
        'deployer.mjs',
        'design-docs.mjs',
        'design-lint.mjs',
        'design-lint.d.mts',
        'detach.sh',
        'examples.mjs',
        'gate.mjs',
        'plugin-api-doc.mjs',
        'plugin.mjs',
        'release-check.mjs',
        'release-check.d.mts',
        'rename.mjs',
        'security-sandbox.mjs',
        'test.mjs',
        'unit-doors.mjs',
      ]),
      'scripts/kit-guard.mjs': 'bin/guard.mjs',
      'scripts/kit-update-check.mjs': 'bin/update-check.mjs',
      ...binsOf(WS, [
        'cf-provision.sh',
        'cfld.mjs',
        'check-ui-bundle.mjs',
        'check-ui-bundle.d.mts',
        'db-generate.ts',
        'dev-db.mjs',
        'dev-server.mjs',
        'plugin-builds.mjs',
        'provision.ts',
        'test-db-connection.ts',
        'test-db-prune.ts',
        'tunnel-dev.mjs',
      ]),
    },
    large: {
      upgrade:
        'one family over one record: verify and upgrade both read the release manifest, and the upgrader runs from a fetched release by relative imports alone, so a split would make every module import across it',
      repository:
        'one module per question about the checkout (git, paths, JSON and YAML as the kit writes them, the kit files, the source roots, the module exports, the kit/app switch), each beside its hand-written types',
      plugins:
        'one module per rule a unit’s source keeps and per command family over units (plugins, the units check, the examples and where their copies land), each beside its hand-written types: the folder’s subfolders already hold the convert, package and reference families',
      gate: 'one module per step of `pnpm gate` and `pnpm test` (the changed files, the tiers, the plan, the locks, the records, the per-checkout test database and its history): a reader finds a step by its name, and the internal ones are kit-internal so the test kit may import them',
    },
    single: {},
    added: {
      'integrations/new-integration.mjs':
        'new in 1.x: the plan and the write of `pnpm integration new`, the scaffold for an integration',
      'integrations/new-integration.d.mts':
        'new in 1.x: hand-written types for `integrations/new-integration.mjs`',
      'map/map-state.mjs':
        'the build map’s folder (`.rocketflare/build/`): the state read and written whole under its lock, the request, the reports, the archive',
      'map/map-state.d.mts': 'with its module',
      'map/map-lib.mjs':
        '`pnpm map`: the verbs, a feature’s tickets, the phases and their checks, `done`’s report check, the sentence walk',
      'map/map-lib.d.mts': 'with its module',
      'map/map-briefs.mjs':
        'the brief `pnpm map next` prints for each ticket kind, and the model that runs it',
      'map/map-briefs.d.mts': 'with its module',
      'map/map-hooks.mjs':
        'what the build map’s Claude Code hooks decide: the owner, the status at Stop, the block for an unattended build',
      'map/map-hooks.d.mts': 'with its module',
      'plugins/reference/sdk-reference.mjs':
        'the kit SDK reference `plugin-api-doc` writes beside the plugin API page: each public export’s signature, docblock and members, one page per subpath',
      'plugins/reference/sdk-reference.d.mts': 'with its module',
      'checks/node-apis.ts':
        'the Node API scanner: no `process.env` or Node-only module in code the Worker or the browser runs; the `node-apis` kit check reads it',
      'checks/driver-results.ts':
        'the driver seam scanner: raw results, error codes and session state read only in driver-agnostic ways; the `driver-results` kit check reads it',
      'checks/unscoped.ts':
        'the unscoped-query scanner and the kit’s allow-list: no tenant-table query in a function that never names a tenant; the `unscoped-allowlist` kit check reads it',
      'checks/staff-queries.ts':
        'the member-query scanner: the app’s functions that read `tenant_users` and never say whether outside people count; the `staff-queries` kit check reads it',
      'checks/shared-imports.ts':
        'the contracts-imports scanner: what `packages/shared` and the kit’s contracts package import and reach, one factory over a checkout; the `shared-imports` kit check and the kit-only rules test read it',
      'checks/instance-checks.ts':
        'the instance-check scanner and the kit’s gates: a name-only CASL check on a conditional pair is a listed gate; the `instance-checks` kit check reads it',
      'dev/job-payloads.ts':
        'the ids-only rule over every job payload schema (#389): the app gate test and `plugin check` read it',
      'dev/integration-facts.ts':
        'what each declared integration says of itself (logo, sentences, tools that start with nobody asked), as values: the value report carries it to `plugin check`',
      'plugins/integration-rules.mjs':
        'what `plugin check` holds a plugin that connects a service to',
      'plugins/integration-rules.d.mts': 'with its module',
      'plugins/internal/installed-rules.mjs':
        'what an app can break about its installed plugins (the `plugins` kit check and `plugin check` read it), and what `plugin add|upgrade` refuse before writing',
      'plugins/internal/installed-rules.d.mts': 'with its module',
      'plugins/internal/kit-names.mjs':
        'what a plugin may import from the kit, by name: the public rows of the kit’s ledger, which `plugin check|add|upgrade` and `kit:upgrade` compare a plugin’s `uses` with',
      'plugins/internal/kit-names.d.mts': 'with its module',
      'plugins/examples-copy.mjs':
        'where each part of an example in kit-examples lands in an app, and the import specifiers the copy rewrites (#482): `pnpm examples add` and the kit-only import test read it',
      'plugins/examples-copy.d.mts': 'with its module',
      'database/internal/statement-order.mjs':
        'a foreign key drizzle-kit wrote before the unique index it references, found and moved below it: `db:generate`, `kit:upgrade` and the `migration-order` kit check read it',
      'database/internal/statement-order.d.mts': 'with its module',
      'database/rolling-snapshot.mjs':
        'only the newest drizzle snapshot kept beside the migrations: `db:generate` and `examples remove` run it',
      'database/rolling-snapshot.d.mts': 'with its module',
      'database/data-steps.mjs':
        'the rows a release fills once its migration has run, appended to the migration an app generates: `db:generate` and `kit:upgrade` read it',
      'database/data-steps.d.mts': 'with its module',
      'plugins/examples-add.mjs':
        '`pnpm examples add`: the plan that copies an example from kit-examples into the app and inserts its wiring, refused whole (#482)',
      'plugins/examples-add.d.mts': 'with its module',
      'plugins/example-copies.mjs':
        'the files `pnpm examples add` writes for one example, rewritten to the app’s specifiers, which `remove` reads to name the ones the app edited since',
      'plugins/example-copies.d.mts': 'with its module',
      'repository/internal/kit-lists.mjs':
        'the kit’s lists (`packages/kit-tools/kit.json`: its surfaces, kit-only and core globs, guidance owners), read with an older tree’s `.rocketflare.json` as the fallback and folded into the manifest',
      'repository/internal/kit-lists.d.mts': 'with its module',
      'plugins/package/plugin-package.mjs':
        '`plugin add|upgrade|remove|export|check` for a plugin that is a package: the release fetched and checked against its own release.json, every write planned before the first, the scaffold by the kit’s rule',
      'plugins/package/plugin-package.d.mts': 'with its module',
      'setup/outside-email.mjs':
        'what preflight says when `ALLOWED_EMAIL_DOMAINS` keeps outside people off a public site’s host',
      'setup/outside-email.d.mts': 'with its module',
      'setup/dev-worker.mjs':
        'the `@cloudflare/vite-plugin` options `apps/web/vite.config.ts` runs the Worker in, in dev and in the build, and the dev middleware serving a plugin’s own build; public: the app’s vite config imports it',
      'setup/dev-worker.d.mts': 'with its module',
      'design/theme-list.mjs':
        'writes the app’s theme list onto `index.html`’s `<html>` at build, where the no-flash script reads it (the `createKitUi({ themes })` seam); public: the app’s vite config imports it',
      'design/theme-list.d.mts': 'with its module',
      'design/driver-dedupe.mjs':
        'the database drivers in the Worker’s bundle: `uiBuildReport` dedupes them beside the app’s list and fails a build bundling another copy than the app resolves',
      'design/driver-dedupe.d.mts': 'with its module',
      'gate/test-tiers.mjs':
        'which kit packages’ tests a checkout collects (every one in the kit, the ones asked for in an app), public: the app’s vitest configs ask it',
      'gate/test-tiers.d.mts': 'with its module',
      'repository/kit-repository.mjs':
        'the one kit/app switch (`isKitRepository`) and the severity a check takes on each side of it (`checkSeverity`); public: the test kit’s checks ask it, as kit-tools’ commands and the kit’s scripts do',
      'repository/kit-repository.d.mts': 'with its module',
      'gate/test-lock.mjs':
        'the machine-wide test-server lock `pnpm test` and `ci:local` take, so one heavy run uses the shared test servers at a time; private: kit-tools’ commands and the kit’s scripts take it',
      'gate/test-lock.d.mts': 'with its module',
      'gate/test-record.mjs':
        'the record of the failed test files `pnpm test` leaves, which `pnpm test --failed` and `pnpm gate --failed` re-run',
      'gate/test-record.d.mts': 'with its module',
      'gate/gate-record.mjs':
        'the record of the last full `pnpm gate` that passed, keyed to the working tree it ran on, so a runner about to gate the same tree can skip it',
      'gate/gate-record.d.mts': 'with its module',
      'checks/escapes.ts':
        'new in 1.x: which sources the scanners must parse whatever their text search says',
      'gate/typecheck-scope.mjs':
        "which unchanged kit packages an app's gate leaves out of its typecheck step",
      'gate/typecheck-scope.d.mts': 'with its module',
      'gate/host-git.mjs':
        'where the real git is behind the macOS launcher, for the PATH of a test run',
      'gate/host-git.d.mts': 'with its module',
      'gate/import-graph.mjs':
        'the tests a change reaches, read from the import lines, or why vitest must be asked',
      'gate/import-graph.d.mts': 'with its module',
      'gate/internal/test-db-history.mjs':
        'whether a per-checkout test database’s applied migrations are a prefix of the checkout’s journal; kit-internal: the test kit’s setup reads it',
      'gate/internal/test-db-history.d.mts': 'with its module',
      'gate/run-report.mjs':
        'the Vitest plugin that hands each test’s outcome to the `pnpm test` that started the run',
      'gate/run-report.d.mts': 'with its module',
      'gate/running-postgres.mjs': 'the test Postgres `pnpm test` finds already running',
      'gate/running-postgres.d.mts': 'with its module',
      'gate/test-server.mjs': 'the test Postgres a run finds, or starts with Docker',
      'gate/test-server.d.mts': 'with its module',
      'gate/timings.mjs':
        'where a gate or a test run spent its time, written for any CI to collect',
      'gate/timings.d.mts': 'with its module',
      'gate/untested-change.mjs': 'the pull requests CI gates without the whole test suite',
      'gate/untested-change.d.mts': 'with its module',
      'upgrade/release-manifest.mjs':
        'the release manifest: the hash rule, which files count, its format, read and written',
      'upgrade/release-manifest.d.mts': 'with its module',
      'upgrade/moved-tests.mjs':
        'the tests kit 1.6 took out of an app’s scaffold, each with where it went: the upgrade’s why for a deleted or kept copy, and a kept copy’s own exemptions carried into `kit-checks.ts`',
      'upgrade/moved-tests.d.mts': 'with its module',
      'upgrade/unified-diff.mjs':
        'writes a unified diff of one file and a patch of several, as git does, for the upgrade’s and the plugin tooling’s reports',
      'upgrade/unified-diff.d.mts': 'with its module',
      'upgrade/verify-lib.mjs':
        "`kit:verify`'s checks (the package files against the release, dependency drift, the conflict markers an upgrade left) and its report",
      'upgrade/verify-lib.d.mts': 'with its module',
      'upgrade/release-tree.mjs':
        'a release as `kit:upgrade` reads it: the mirror, its tags, the tree written out with every path checked, and checked against its own release manifest',
      'upgrade/release-tree.d.mts': 'with its module',
      'upgrade/upgrade-plan.mjs':
        '`kit:upgrade`’s decisions, all made before a write: the package files merged, the scaffold files against the base release, `.rocketflare.json`, the retired lock and the report’s sections',
      'upgrade/upgrade-plan.d.mts': 'with its module',
      'upgrade/upgrade-run.mjs':
        '`kit:upgrade` end to end: the preconditions, the fetch, the hand-over to the target release’s upgrader, the writes and the commands after them',
      'upgrade/upgrade-run.d.mts': 'with its module',
      'upgrade/upgrade-report.mjs': '`kit:upgrade`’s report, `report.md` and its JSON twin',
      'upgrade/upgrade-report.d.mts': 'with its module',
      'upgrade/package-merge.mjs':
        'the one rule for a release’s package files in an app that edited them, `kit:upgrade`’s and `plugin upgrade`’s: untouched replaced, edited merged three ways, a conflict written with its markers or kept with the kit’s side beside the report',
      'upgrade/package-merge.d.mts': 'with its module',
      'upgrade/json-merge.mjs':
        'the scaffold merge of a `package.json` by key, for when its lines do not merge (scripts an app keeps sorted): the kit’s changed keys taken, the app’s kept, in the app’s order and layout',
      'upgrade/json-merge.d.mts': 'with its module',
      'upgrade/anchored-edits.mjs':
        'the porting-note steps `kit:upgrade` makes itself in a file it leaves to the app (a toml, `src/kit.ts`), each where its anchor lines are still the kit’s',
      'upgrade/anchored-edits.d.mts': 'with its module',
      'upgrade/destructive-sql.mjs':
        'the allow-list check of a generated migration: every statement that is not plainly additive, named; `kit:upgrade` runs it over what `drizzle-kit generate` wrote',
      'upgrade/destructive-sql.d.mts': 'with its module',
      'upgrade/sql-lexer.mjs':
        'a Postgres lexer, enough to split a migration into statements and tell a keyword from a string or a body, for the destructive-SQL check',
      'upgrade/sql-lexer.d.mts': 'with its module',
      'provision/database-host.ts':
        'where the deployed databases are (`pnpm provision --database`), and what a Postgres that is not Neon must offer',
      'provision/app-secrets.mjs':
        'the Worker secrets the app and its domains declare in `.rocketflare.json` `secrets`: read, validated and checked by `provision secrets`, preflight, the bootstrap and `plugin add`; private to kit-tools',
      'provision/app-secrets.d.mts': 'with its module',
      'upgrade/runs-code.mjs':
        'the scaffold files that run code without the app importing them (hooks, workflows, scripts, containers), by rule, for `kit:upgrade`’s report',
      'upgrade/runs-code.d.mts': 'with its module',
      'upgrade/plugin-compat.mjs':
        '`kit:upgrade`’s question to each installed plugin package: does it fit the target release (its kit range, and the kit names it uses)',
      'upgrade/plugin-compat.d.mts': 'with its module',
      'repository/specifiers.mjs':
        'module specifiers in source text, found with the parser and rewritten in place: one rewriter for every move of code between places (`pnpm plugin convert`, the maintainer codemods)',
      'repository/specifiers.d.mts': 'with its module',
      'upgrade/tree-lock.mjs':
        'the one lock every command that writes the tree takes (`plugin add|upgrade|remove|convert`, `kit:upgrade` with `--apply`, the rename): a second refuses naming the first, a stale one is taken over',
      'upgrade/tree-lock.d.mts': 'with its module',
      'upgrade/base-check.mjs':
        'whether the commit `kit:upgrade --base` names is the kit the app holds: the app’s package files that are neither its nor the release’s, and those that are another kit commit’s',
      'upgrade/base-check.d.mts': 'with its module',
      'upgrade/legacy-lock.mjs':
        'the retired `.rocketflare.lock.json` of a 1.0–1.5 app, read once by the upgrade that deletes it: its held files (merged from their recorded release) and its plugin rows',
      'upgrade/legacy-lock.d.mts': 'with its module',
      'upgrade/step-conditions.mjs':
        'a porting-note step’s `<!-- applies: … -->` condition: the grammar the release check, the fold and `kit:upgrade` read',
      'upgrade/step-conditions.d.mts': 'with its module',
      'upgrade/review-size.mjs':
        "what the upgrade's diff is made of, for the report: snapshots, the kit's files and the part to review",
      'upgrade/review-size.d.mts': 'with its module',
      'upgrade/schema-reach.mjs':
        'the files the schema barrel imports, followed with no parser: `kit:upgrade --apply` defers drizzle-kit only for a conflict marker in one',
      'upgrade/schema-reach.d.mts': 'with its module',
      'plugins/convert/places.mjs':
        'where a plugin’s files are as a tree and as a package, with no parser, so `bin/plugin.mjs` reads it wherever it runs',
      'plugins/convert/places.d.mts': 'with its module',
      'plugins/convert/rules.mjs':
        '`pnpm plugin convert`’s rules: where each file of a tree plugin goes in its package, the package’s own files (`package.json`, `tsconfig.json`, README, the registry it typechecks against), its manifest, dependencies, barrel lines and surface record',
      'plugins/convert/rules.d.mts': 'with its module',
      'plugins/convert/plan.mjs':
        '`pnpm plugin convert`’s plan and its writes: every import resolved and rewritten or left for the author by kind, all checked before the first write',
      'plugins/convert/plan.d.mts': 'with its module',
      'plugins/convert/assembly.mjs':
        '`plugin convert` writes the assembly files (`server.ts` with `withRoutes`, `ui.ts` with `withPages`) from the tree plugin’s mounts',
      'plugins/convert/assembly.d.mts': 'with its module',
      'deploy/worker-build-report.mjs':
        'the Worker build’s report, a Vite plugin the app’s `vite.config.ts` runs with its startup budget; public: the app’s vite config imports it',
      'deploy/worker-build-report.d.mts': 'with its module',
      'deploy/code-bytes.mjs':
        'what the Worker startup budget counts: a module’s bytes that are string and template literals, found with oxc',
      'deploy/code-bytes.d.mts': 'with its module',
      'deploy/worker-bundle.mjs':
        'the Worker startup budget’s rules over `dist/api` and its report: the startup graph, code bytes by unit, the never-at-startup list',
      'deploy/worker-bundle.d.mts': 'with its module',
      'deploy/startup-probe.mjs':
        '`pnpm startup`: the local profiles of the deployed artefact and the uploads to a throwaway Worker',
      'deploy/startup-probe.d.mts': 'with its module',
      'deploy/deploy-startup.mjs':
        'the deploy reads the startup figure: `wrangler-deploy.mjs` hands it wrangler’s output; the history per Worker, the warning on the maximum of recent uploads, the 10021 note',
      'deploy/deploy-startup.d.mts': 'with its module',
    },
  },

  'kit-testkit': {
    purpose:
      'What tests are written against: the two front doors (`@testkit/integration`, `@testkit/unit`), the conformance suites an app runs over itself, the fixtures its tests build on, and the vitest setup files.',
    folders: {
      '': 'the two front doors a test imports (`integration`, `unit`), the register of real database handles they hand out, and the UI assembly with no app that `integration` offers',
      conformance:
        'the suites an app runs over its own composition: the database driver, the role matrix, the units’ hooks',
      'conformance/platform': 'one suite per platform capability, run over the app’s platform',
      'conformance/routes':
        'one suite per route contract, run over the app’s routes, and their host',
      fixtures:
        'what the app’s own tests build on: the app under test and the units it composes, the database, the Worker bindings’ fakes, sign-in, roles, the platform, requests, AI doubles, plugins, MCP, knowledge facts, the fixture agents and events, the UI fixtures',
      setup:
        'what vitest runs around the tests: the global and per-file setup, which files share a registry, the latency factor, the network guard',
    },
    rules: [
      // The declared entries’ folder (`@testkit/*`): its files keep their names at the root.
      [`${TK}/`, ''],
      [`${TK}/conformance/`, 'conformance/'],
      ...[
        'test-app',
        'entry-points',
        'db',
        'auth',
        'roles',
        'platform',
        'request',
        'source-files',
        'ai',
        'plugins',
        'server-plugins',
        'mcp',
        'knowledge-facts',
        'kit-name',
        'fixture-agents',
        'ui',
      ].map(f => [`${TH}/${f}.ts`, `fixtures/${f}.ts`]),
      [
        `${TH}/isolation.ts`,
        'setup/isolation.ts',
        'which test files share a module registry, read by the app’s vitest config: setup, not a fixture',
      ],
      [`${TH}/latency.ts`, 'setup/latency.ts'],
      [`${TH}/network-guard.ts`, 'setup/network-guard.ts'],
      ['apps/web/tests/setup.ts', 'setup/setup.ts'],
      ['apps/web/tests/api-setup.ts', 'setup/api-setup.ts'],
      [
        `${TH}/`,
        '',
        'the helpers the kit’s own tests use and an app’s do not: kit-internal, so each lands in `internal/`',
      ],
    ],
    large: {
      'conformance/routes':
        'one suite per route contract plus their host, each run by the app’s route conformance test; split, they would be grouped by nothing but count',
      fixtures:
        'every public fixture an app test imports, one module per concern, each its own `fixtures/<name>` entry: a subfolder would rename public entries an app already imports',
    },
    single: {},
    added: {
      'conformance/routes/search.ts': 'the search route’s suite',
      'integrations.ts':
        'new in 1.x: `@testkit/integrations`: a fake vendor that asserts host pinning and records who each call ran as, `connectAs`, and the copyable tenant-isolation and over-MCP cases',
      'fixtures/chat-tool.ts':
        'new in 1.x: `callToolInChat`: one tool asked for in chat through the whole app, and its approval answered with the digest of the card that was shown',
      'internal/notification-listener.ts':
        "a unit that subscribes to `kit.notification.created`, and the events recorded for one organisation, kit-internal: every producer's test reads it",
      'fixtures/outbound-vendor.ts':
        'a fixture integration with one outbound webhook to the admin-entered address, signed with Standard Webhooks, on the kit’s own run-settled event: what a test of outbound webhooks installs',
      'fixtures/per-app-vendor.ts':
        'a generic per-app webhook vendor (one URL for the integration, an operator secret, a URL-validation handshake, a signed timestamp, an account id in the payload) with the agent its event starts: what a test of `app`-mode inbound webhooks installs',
      'fixtures/cli.ts':
        "a CLI command's in-process test context, public: a domain's or a plugin's CLI test uses it instead of copying kit-cli's own helpers",
      'fixtures/agent-runs.ts':
        'a run of a real agent step by step (start, continue, answer, read back): the public door an app’s agent tests use, where they reached the run engine’s internals',
      'fixtures/bindings.ts':
        'the Worker bindings’ in-memory fakes an app test builds its env from, re-exported from the Cloudflare package’s kit-internal module: the public door an app’s tests use',
      'fixtures/composition.ts':
        'the units the app under test composes, read from the list it hands the test kit: what an app test and a conformance suite ask before asserting over a unit',
      'fixtures/sse.ts':
        'the fake event-stream answers the chat tests read, the app’s and kit-ui’s alike: a fixture, where it was an app test helper',
      'fixtures/visitors.ts':
        'a signed-in visitor of a public site and the requests their browser sends, public beside the other sign-in fixtures: `integration` offers it',
      'fixtures/statements.ts':
        'every statement a database handle sends, as text: how a test counts what one invocation reads, out of the database conformance suite',
      'fixtures/upload-routes.ts':
        'the direct-upload route table the upload screens’ tests stub, the app’s and kit-ui’s alike: a fixture, where it was an app test helper',
      'fixtures/theme.ts':
        'the kit’s contrast rules and token fallbacks, re-exported from their kit-internal modules: the public door an app’s theme tests use',
      'fixtures/units.ts':
        'the unit checks (boundaries, public functions, cron and door rules), re-exported from their kit-internal modules: the public door the app’s units test uses',
      'internal/agent-keys.ts':
        'the closed agent-key type the kit’s own type tests assert against, in three packages: kit-internal, where it was an app test helper',
      'file-roles.ts':
        'the one role-matrix swap a test file runs under (the package default and the per-file forms) and the kit’s default matrix, read from kit-core: private, reached through `fixtures/roles` and its setup file',
      'setup/slowest-first.ts':
        'the order of the test files: one marked `// @vitest-first` starts before the others; both vitest configs beside it use it',
      'setup/app-vitest.config.ts':
        'the vitest config `pnpm test` runs: the app’s own, with every kit check its projects leave out added to the project of its kind, so the always tier never rests on a line of the app’s config; private, named by path from kit-tools’ test plan',
      'setup/pkg-vitest.config.ts':
        "the vitest config of the package projects: every kit package's tests over the test kit's fixture app (`kit-app/`), never the checkout's app; private, named by path from kit-tools' test plan",
      'setup/kit-roles.ts':
        'the per-file setup that runs every kit package test under the kit’s default role matrix by rule, named last in each web project’s setup files',
      'fixtures/kit-checks.ts':
        "the app's inputs to the kit checks as a check reads them (`kitChecks()`, an input's entries, the ones that excused nothing), public beside the other fixtures",
      'fixtures/tool-app.ts':
        'the app as the tool reports read it (units, contracts, config, the agents its agents unit carries), for the tool checks (`checks/config/`): private, beside the fixtures',
      'conformance/database-host.ts':
        'the database the driver checks (`checks/driver/`) hand the driver suites, read from the app through the test kit: private, beside the suites',
      'conformance/platform-app.ts':
        "the platform suites over an app's own platform (`checks/platform/`), from the implementations its test-app hands in: private, beside the suites",
      // The api checks (`checks/api/`): their suites and hosts, read from the app through the test kit.
      'conformance/rls-coverage.ts':
        "row-level security coverage over the app's database, the rls-coverage check's body: private, beside the suites",
      'conformance/schema-invariants.ts':
        "the schema invariants over the app's database (sign-in uniques and tenant cascade fail; timestamptz and uuid fail on kit tables, warn on the app's), the schema-invariants check's body: private",
      'conformance/agent-recordings.ts':
        "the agents' version check over the app's recorded runs, the agent-recordings check's body: private",
      'conformance/roles-host.ts':
        'the roles suite’s implementation over the app as composed, which the roles check hands it: private, where it was an app test helper',
      'conformance/routes/app-host.ts':
        'the route host the route conformance check hands every route suite (the app’s routes, seeds and fixtures): private, where it was the app’s test file',
      'conformance/routes/integrations.ts':
        'the integrations routes’ suite (`route:integrations`) and the one integration of its own the route host composes, public: an app runs it over its routes; new in 1.x, so no 0.x path places it',
      'conformance/routes/route-features.ts':
        'the flags the route suites ship (`mcp` and the app’s own `routeFeatures`) and the refusal of an entry that excuses nothing: private, read by the route host and the route check',
      'conformance/waivers.ts':
        'waiving one conformance case an app changed on purpose: the waiver’s shape, its checks (a real reason, never a security case) and the stale-waiver failure',
      'conformance/routes/cases.ts':
        'every route conformance case by contract and id, with what it guards: the public case names an app waives by, and their aliases after a rename',
    },
  },

  'kit-evals': {
    purpose:
      'The eval kit the app’s suites (`apps/evals/suites`) run on: targets over the app in-process, judges and scoring, datasets and corpora, spend and transcripts.',
    folders: {
      '': 'flat: the front door (`index`), the three targets (agents, chat, skills), the judges and their harness, scoring, datasets, corpora, retrieval, facts, providers, spend, transcripts, fixtures',
    },
    rules: [['apps/evals/kit/', '']],
    large: {},
    single: {},
    added: {
      'decisions.ts': 'the facts judge on labelled pairs, public: a suite runs it',
    },
  },
})

// ---------------------------------------------------------------- placing a file

const MODULE_EXT = /\.(?:d\.[cm]?ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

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
