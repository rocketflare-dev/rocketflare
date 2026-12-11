/**
 * `example-feature` — the reference plugin's ENGINE, server half (`./server`).
 *
 * The engine is the part every app shares: this package, sealed in an app. It declares what the
 * plugin IS on the server: which job types it handles, which tools it gives every agent run, which
 * events it answers, what a new organisation and the demo seed get, which CASL rules it adds. It
 * names none of its routes: those are scaffold, the app's to edit, and the scaffold's server
 * assembly (`apps/web/src/plugins/example-feature/server.ts`) attaches them here with `withRoutes`.
 * That file, not this one, is what the server barrel imports, and nothing in the engine imports it
 * back: the engine imports no scaffold file.
 *
 * **It is also the boundary.** The registration slots below are the core shapes, and the plugin's
 * own code is written against the plugin surface — so the adapters (`toolCtx`, and the two hook
 * spreads) are called here, once each, and nowhere else. That is the sentence the whole contract
 * makes true: *a plugin imports only from declared entries, and receives everything else as
 * injected context.*
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { lazyHandler } from '@rocketflare/kit-sdk/units'
import { exampleNoteStatsAgent, exampleNoteStatsPrompt } from './agents/note-stats'
import {
  EXAMPLE_NOTE_STATS_AGENT,
  EXAMPLE_NOTE_STATS_PROMPT,
  EXAMPLE_NOTE_SUBJECT,
  EXAMPLE_PING_JOB,
  exampleFeatureShared,
} from './contracts/index'
import { exampleNoteCreatedHandler } from './events/note-created'
import { exampleNoteEntityType } from './knowledge/entity-types'
import { onTenantCreated, seedDemo } from './services/hooks'
import { EXAMPLE_SSO_METHOD_ID, exampleSsoPolicy } from './services/sso-policy'
import { EXAMPLE_SSO_START_PATH } from './shared'
import { exampleAgentTools } from './tools/list-example-notes'

export const exampleFeatureEngine = {
  shared: exampleFeatureShared,
  /**
   * **A sign-in method on the kit's login page**, read per request so `cfg` decides — here,
   * development only, because the example SSO behind it vouches for any email (the scaffold's
   * `api/sso.ts`). The button navigates to `startPath`, which must be under this plugin's
   * `/api/hooks/<id>/`: a scaffold route, so the engine names its path (`./shared.ts`), never its file;
   * `askEmail` puts an email field in front of it (home-realm discovery, for a real plugin).
   */
  loginMethods: cfg =>
    cfg.APP_ENV === 'development'
      ? [
          {
            id: EXAMPLE_SSO_METHOD_ID,
            label: 'Example SSO (development only)',
            startPath: EXAMPLE_SSO_START_PATH,
            askEmail: true,
          },
        ]
      : [],
  /**
   * **"SSO required" for the domains a connection owns.** Asked once per sign-in attempt; the kit
   * then refuses every other method for that address and routes the person to `methodId` — one of
   * this plugin's own `loginMethods` ids. Here: `@sso-required.example.test`, development only.
   */
  ssoPolicy: (_db, email, { config }) => exampleSsoPolicy(email, config),
  /**
   * **A handler loaded on its first job**: `lazyHandler` keeps the job type here, where the kit
   * reads it, and loads `./jobs/ping` (and what only it imports) on the first ping, so the
   * handler's code is not in the Worker's startup graph. It keeps the export's name and type.
   */
  jobHandlers: {
    [EXAMPLE_PING_JOB]: lazyHandler(() => import('./jobs/ping'), 'handleExamplePing'),
  },
  /**
   * **A subscriber to a declared event** — here the plugin's own `example-feature.note.created`,
   * which `POST /notes` emits. Each handler gets its own queued delivery per event, so one that
   * fails retries alone; `eventCtx` (inside the handler file) binds it to the event's tenant.
   */
  eventHandlers: [exampleNoteCreatedHandler],
  /**
   * **An agent the same event starts** — `triggers` on the definition, no handler needed — and
   * that an editor could bind instead (`bindable`). Checked against `shared.agentKeys`.
   */
  agents: { [EXAMPLE_NOTE_STATS_AGENT]: exampleNoteStatsAgent },
  prompts: { [EXAMPLE_NOTE_STATS_PROMPT]: exampleNoteStatsPrompt },
  /**
   * The tool is written against `ToolCtx`; `toolCtx` adapts the runtime's context at this one
   * boundary. The scope inside it carries the tenant AND what the run's REQUESTER may read, which
   * is why a tool never takes a tenant id of its own. Only while the organisation has the flag.
   */
  tools: ctx => exampleAgentTools(toolCtx(ctx)),
  /**
   * **A knowledge entity type**: facts extraction reads from documents may attach to a note,
   * matched by title within the reader's tenant. Namespaced `<id>.` like everything else here.
   */
  knowledgeEntityTypes: [exampleNoteEntityType],
  /**
   * Additive only, and over this plugin's OWN subject. CASL can take a rule back only with
   * `cannot`, so a plugin that revoked a core grant would change what every role may do merely by
   * being installed. The shape follows the core matrix: admin-level roles `manage`, a member may
   * read and create, and "is this row yours" stays the route's own `ownerUserId` check.
   */
  grants: {
    owner: can => can('manage', EXAMPLE_NOTE_SUBJECT),
    admin: can => can('manage', EXAMPLE_NOTE_SUBJECT),
    support: can => can('manage', EXAMPLE_NOTE_SUBJECT),
    member: can => {
      can('read', EXAMPLE_NOTE_SUBJECT)
      can('create', EXAMPLE_NOTE_SUBJECT)
    },
  },
  hooks: {
    onTenantCreated: (db, tenant, userId, features, { units }) =>
      onTenantCreated({ db, tenant, tenantId: tenant.id, userId, features, units }),
    seedDemo: (db, ctx) =>
      seedDemo({
        db,
        tenantId: ctx.tenantId,
        ownerId: ctx.ownerId,
        demoId: ctx.demoId,
        log: ctx.log,
        units: ctx.units,
      }),
  },
} satisfies ServerPlugin<typeof exampleFeatureShared>
