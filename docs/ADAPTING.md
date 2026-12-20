# ADAPTING: you just copied the kit

Do §0 and §1, then run `SETUP.md` Part 1. §2 removes the examples, and §3 says where your own features go.

<!-- rename:off -->
<!-- §0–§1 describe the copy and the rename in the kit's own names: the rename leaves them as they are. -->

## 0. Copy: your own history

In Claude Code, `/rf-start` does this, the first run, the design conversation (`/rf-design`) and the rename, in that
order. By hand:

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git myapp && cd myapp
bash packages/kit-tools/bin/detach.sh            # deletes the kit's git history and starts yours
git remote add origin git@github.com:<you>/myapp.git
bash packages/kit-tools/bin/bootstrap.sh         # the first run
```

Or in one line, after reading `scripts/install.sh`: `curl -fsSL https://rocketflare.dev/install.sh | bash -s -- myapp`.

**Keep `.rocketflare.json`.** It records the kit commit you started from, and `/rf-upgrade` needs it to bring later
releases in. An upgrade keeps your edits and never brings back what you deleted (`docs/CONCEPTS.md` §13.7).

What you now have:

- **Examples**: demo content to delete or replace (§2)
- **Scaffold**: the routes, pages and assembly files. Yours to edit
- **Kit packages** (`packages/kit-*`): the kit's code. Use them, and edit one only when nothing else carries the change (§3)

## 1. Rename

Choose a slug (`myapp`: lowercase letters, digits and hyphens, starting with a letter) and a display name.

**`/rf-adapt <slug> ["Name"] [--domain <apex>] [--colour <#hex|hue>]`** in Claude Code, or by hand:

```bash
node packages/kit-tools/bin/rename.mjs --dry-run <slug> ["Name"] [--domain <apex>] [--colour <#hex|hue>]
node packages/kit-tools/bin/rename.mjs           <slug> ["Name"] [--domain <apex>] [--colour <#hex|hue>]
pnpm gate
```

It needs a clean git tree, rewrites every tracked or new text file and the `DATABASE_URL` in `apps/web/.dev.vars`, then
installs and formats. `--domain` defaults to `<slug>.example.com`. It also restarts the root version at `0.1.0`, empties
`CHANGELOG.md` and deletes the kit's own files (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, the root `scripts/`).

It prints the rows that need a person, by letter. Walk them with `.claude/skills/rf-adapt/checklist.md`.

| Token | Where | Becomes | Letter |
|---|---|---|---|
| `@rocketflare/web`, `@rocketflare/cli` | the packages' names and every `--filter` | `@myapp/web`, `@myapp/cli` | |
| `rocketflare` | the root package, both tomls' Worker `name`, `cfld.name` | `myapp` | |
| `rocketflare` (the command), `~/.rocketflare`, `ROCKETFLARE_` | `NAMES` in `apps/cli/src/cli.ts`, and the `bin` of `apps/cli/package.json` | `myapp`, `~/.myapp`, `MYAPP_` | (a) |
| `rocketflare_` (API key prefix) | `slug` in `apps/web/src/brand.ts`, and the CLI's `apiKeyPrefix`, which must agree | `myapp_`. Existing keys keep working | (a) |
| `rocketflare_dev`, `rocketflare_test`, their owner and password | the compose files, `.dev.vars.example`, `.env.test`, both tomls, `ci.yml` | `myapp_dev`, `myapp_test`, `myapp`: new, empty databases | (c) |
| `rocketflare-dev-postgres`, `rocketflare-test-postgres` | the compose files | `myapp-…` | (c) |
| `rocketflare-jobs`, `rocketflare-agent-run`, `rocketflare-files` | both tomls, with `-staging` in the staging one | `myapp-jobs`, `myapp-agent-run`, `myapp-files` | (d) |
| `Rocketflare` | `APP_NAME` in both tomls, `apps/web/src/brand.ts`, `README.md` | the display name. Later, change `APP_NAME` | |
| `rocketflare.dev`, `rocketflare.local` | `EMAIL_FROM`, `APP_URL` and `routes` in both tomls; `devAccountDomain` in `apps/web/src/brand.ts` | your domain | |
| the colours | `apps/web/src/shared/theme-tokens.css` and `apps/web/src/ui/theme.css` | `--colour` turns their hue. An exact palette is `docs/design/brand.css`, then `pnpm design:docs --apply-brand` | (e) |
| the logo | `APP_LOGO_URL`, `APP_FAVICON_URL` in both tomls; the fallback is `apps/web/src/ui/brand/BrandMark.tsx` | not touched | (f) |
| the sign-in panel | `LOGIN_PANEL_ART`, `APP_TAGLINE` in both tomls; the drawing is `apps/web/src/ui/brand/LoginArt.tsx` | not touched, but for a tagline in `docs/design/design.json` | (f) |
| a name that looks like an outside system's | wherever it was rewritten | put back what was not yours | (l) |

**The queue's name must start with `<slug>-jobs`**, with the slug of `apps/web/src/brand.ts`. Otherwise the Worker
discards every job as an unknown queue's.

These keep the kit's names in every app. Never rename them by hand:

- `@rocketflare/kit-*`, `@rocketflare/shared`, and everything under `packages/kit-*` and `packages/plugin-*`
- `rocketflare_app`, the row-level security role
- `rocketflare-light`, `rocketflare-dark`, the theme names (`apps/web/src/ui/themes.ts` is the list)
- the `rocketflare-dev` GitHub organisation, and `ROCKETFLARE_*` switches that only the tooling reads

Two things to settle now:

- **The embedding dimension** (b), if you will not use the default model: changing it after data exists is a migration
  and a full re-index (§3)
- **`apps/web/.provision.json`**, if this copy was already provisioned: delete it, because it holds the old names and ids

Keep `packages/shared` private.

<!-- rename:on -->

## 2. Delete the examples

```bash
pnpm examples                          # what is here, and what needs what
pnpm examples remove --all             # the plan: nothing is written
pnpm examples remove --all --apply     # needs a clean git tree
pnpm db:generate --name remove-examples   # DROP TABLE for the example tables: read the SQL
pnpm db:migrate && pnpm gate
```

Name ids instead of `--all` to keep some.

| Id | What it is |
|---|---|
| `example-agent-summarize-text` | an agent with one model call, which asks before it writes |
| `example-agent-research-topic` | an agent that searches the knowledge base in a loop |
| `example-agent-triage-research` | an agent that decides with `ctx.decide`; needs `research-topic` |
| `example-hr`, `example-sales` | two domains; `example-sales` needs `example-hr` |
| `example-feature` | the reference plugin |
| `example-cli-commands` | the `members`, `keys` and `activity` commands' lines in `apps/cli/src/cli.ts` |

- The command refuses to leave something that needs what you remove: name both in one call
- It prints the steps left for a person, and the `[vars]` nothing reads any more
- An upgrade never adds a removed example back
- Runs a removed agent left in the database are harmless
- Rewrite `docs/THREAT-MODEL.md` for your app: `/rf-security` reads it. Rewrite `README.md` too
- An installed plugin goes with `pnpm plugin remove <id> --apply` (`/rf-plugin`)

**Removing chat or the knowledge base.** They are features, so `--all` leaves them. Name them:

```bash
pnpm examples remove feature-chat --apply
pnpm examples remove feature-knowledge example-agent-summarize-text example-agent-research-topic \
  example-agent-triage-research example-hr example-sales --apply    # everything that searches or stores documents
pnpm db:generate --name remove-features    # read the DROP TABLEs: they delete conversations and documents
pnpm db:migrate && pnpm gate
```

Chat without the knowledge base still answers, without its knowledge tools. A plugin that stores documents will not install
without the knowledge base.

## 3. Where your features go

**A domain holds this app's own concepts and logic**: its orders, its leave requests. **A plugin is a reusable capability**
that works across domains and across apps: single sign-on, a CMS, a connector. Run `pnpm plugin list --available` before
building one. A second process is another domain, not a new copy. What each is, and how one reaches another:
`docs/CONCEPTS.md` §20 and §16. `/rf-how-do-i` plans a feature with you.

**Written as a domain**, a feature sits in:

| Part | Where |
|---|---|
| declaration | `apps/web/src/<id>/index.ts` (`defineDomain`), `apps/web/src/<id>/ui/index.ts` (`defineDomainUi`) |
| contract | `packages/shared/src/<id>/index.ts` |
| tables | `apps/web/src/<id>/db/schema.ts` |
| routes, jobs, agents, tools | `apps/web/src/<id>/server/` |
| pages and hooks | `apps/web/src/<id>/ui/` |
| commands | `apps/cli/src/<id>/` |
| tests | `apps/web/tests/<id>/{api,ui,config}/` |
| one line each in the app lists | `apps/web/src/app.ts`, `app-ui.ts`, `app-schema.ts`, `packages/shared/src/app.ts`, `apps/cli/src/app.ts` |

Copy `apps/web/src/example-sales/`, the fuller example. **Written as a plugin**, the same parts are a package of its own:
`apps/web/src/plugins/KIT.md` and `packages/plugin-example-feature/README.md`.

### The order to build in

Each layer is green before the next.

1. **Contract**: zod schemas for the record, its create and update bodies, and the list query
2. **Schema**: the table, with `tenantId: tenantRef(tenants)` and `tenantIsolation('<table>')`. Then `pnpm db:generate`, read the SQL,
   `pnpm db:migrate` (`.claude/rules/kit/database.md`)
3. **Route**: validated with the contract, guarded by the domain's own subject, filtered by tenant. Test that another
   organisation cannot read, list or delete the row (`.claude/rules/kit/api.md`)
4. **Hook**: queries keyed from the domain's `queryKeys`. A service that changes a record nudges that same key, and the page
   refreshes
5. **Page**: from `@rocketflare/kit-ui/components/shared`, lazy-loaded, behind the same guard as its nav item
   (`.claude/rules/kit/ui.md`)
6. **Command**, if it needs one (`apps/cli/README.md`)

Work over 30 seconds never runs in a route: use a job, or an agent run.

### One row per layer

A domain and a plugin fill the same slots. The last column is for something that belongs to no unit.

| Layer | Slot | In the app's scaffold |
|---|---|---|
| job type and handler | `jobs`, `jobHandlers` | a domain's |
| subject, and who may do what | `subjects`, `grants` | the kit's subjects and your own roles: `docs/ROLES.md` |
| feature flag | `features` | a domain's |
| `[vars]` | `config` | `appConfig` in `apps/web/src/config.ts`; and both tomls |
| route | `mounts`; `publicMounts` and `outsideMounts` without a session | `apps/web/src/api/routes/`, mounted in `apps/web/src/api/index.ts` |
| agent | `agentKeys`, `agents`, `prompts` | `apps/web/src/api/services/agents/registry.ts` |
| tool for chat, agents and MCP | `tools` (`.claude/rules/kit/tools.md`) | a domain's |
| starting work when something happens | `events`, `eventHandlers` | a domain's |
| cron | `scheduledTasks`, under an expression both tomls hold | a domain's |
| upload | `uploadTargets` | a domain's |
| facts read from documents | `knowledgeEntityTypes` | a domain's |
| rows hidden from some members | `visibilityResources` | a domain's |
| new organisation, demo data | `hooks.onTenantCreated`, `hooks.seed`, `hooks.seedDemo` | `apps/web/scripts/seed.ts` |
| page | `routes` (lazy) | `apps/web/src/ui/App.tsx` |
| nav item, count on it | `nav`, `navBadges` | `apps/web/src/ui/nav.ts` |
| account menu link, query keys | `userMenu`, `queryKeys` | `createKitUi` in `apps/web/src/ui/kit.ts` |
| settings tab | `settingsTabs` | `apps/web/src/ui/pages/settings/tabs.ts`, and its component in `SettingsLayout.tsx` beside it |
| agent's form | `agentForms` | `apps/web/src/ui/pages/agents/forms/index.ts`; its output, `outputs/index.ts` beside it |
| response header | `responseHeaders` | `apps/web/src/api/response-headers.ts` |
| another site's script, frame or connection | `cspSources` | `apps/web/src/api/csp-sources.ts` |
| command | `CliPlugin.register` | `apps/cli/src/app.ts` |
| cross-tenant query | `unscopedAllowlist` | `apps/web/src/kit-checks.ts` |
| table with no tenant | `rlsExcludedTables` | a domain's |

### Changing the kit's behaviour

Try a slot, a config var or a public subpath first, then the scaffold that calls it. When neither carries the change, edit the
package file: every upgrade merges the kit's later changes into it. Run `pnpm test --kit <folder>` and pin the edit in your own
tests (`docs/CONCEPTS.md` §13.3 and §13.4).

### Adding an agent

`apps/web/src/api/services/agents/KIT.md` has the steps for the app's own list; a domain declares `agentKeys`, `agents` and
`prompts`. What a `run()` may do: `packages/kit-agents/src/runtime/README.md`.

- **If it does anything consequential, ask a person first**: `ctx.interrupt({ key, spec })` for a step the code takes
  (`summarize-text`), `Tool.requiresApproval` for a tool the model calls (`research-topic`)
- A run page, timeline and approval panel are there already. Without a form of its own the page builds one from the input schema
- Test it with a scripted model (`.claude/rules/kit/testing-api.md`). If it asks, also test that answering it leaves one question
  and one copy of what it wrote: `apps/web/tests/api/agent-research.test.ts` is the model

### Kit files an app may need to edit

| To | Edit |
|---|---|
| correct a model's price | `MODEL_PRICES` in `packages/kit-contracts/src/ai/pricing.ts` (USD per million tokens, by model-id prefix), and `PRICES_UPDATED`. A model left out shows "—" |
| add a chat or embeddings provider | `packages/kit-ai/src/models/README.md`, "Adding a provider or a model". A vendor that speaks an existing format needs only a `PROVIDER_PRESETS` entry in `packages/kit-contracts/src/ai/config.ts` |

### Changing the embedding model or dimension

**The same dimension (1024), another model**: choose it in Settings → AI, or set `EMBEDDINGS_API_KEY`. No migration.

**Another dimension** is a migration and a full re-index. Do it before the first production data if you can.

1. Change `EMBEDDING_DIM` and the default embeddings model in `packages/kit-contracts/src/ai/config.ts`
2. `pnpm db:generate`, and read the SQL. Postgres cannot convert vectors already stored, so on a database that holds documents
   write that migration by hand as a new `chunks` table with its HNSW index, never an `ALTER`. **Never `TRUNCATE chunks CASCADE`: it empties `knowledge_facts` too.** `knowledge_entities` has an embedding as well
3. `pnpm db:migrate`, then index every document again with a `document.index` job each. The text is kept in `documents`

## 3b. Optional knobs

- **Chat without tools**: `CHAT_KNOWLEDGE_TOOLS = "false"` in both tomls. It turns off every chat tool, your own included. Agents
  and MCP keep theirs
- **Dev accounts**: `devAccountDomain` and `devAccountsExtra` in `apps/web/src/brand.ts`, then `pnpm seed`. The seed and the sign-in
  buttons read the same list
- **A flag on for a seeded organisation**: `pnpm seed --feature <key>[=on|off][@<slug>]`
- **Your own streamed chat events**: a unit tool's `cards`, drawn by the unit's `chatCards`. Their names start with the unit's id,
  never `kit.`
- **Dashboards and analytics**: the `analytics` plugin, whose own guide holds its recipes (`pnpm plugin list --available`)

## 3c. Adopting an app-owned plugin as a domain

`docs/CONCEPTS.md` §20, "Adopting an app-owned plugin as a domain".

## 4. Keep your documents true

Write your app's facts in your own files. An upgrade never touches them:

| What | Where |
|---|---|
| what the app is; parts of the kit you removed ("this app has no knowledge base") | the root `CLAUDE.md`, below its `@KIT.md` line |
| a convention | the folder's `CLAUDE.md`, or a rule in `.claude/rules/app/` |
| a subsystem or domain, with its known gaps | `docs/app/CONCEPTS.md` |
| a setup step or variable | `docs/app/SETUP.md`, and `apps/web/.dev.vars.example` |

The kit's own (`KIT.md` files, `.claude/rules/kit/`, the other documents) are replaced or merged by each upgrade.

## 5. One organisation only (`TENANCY_MODE=single`)

For an internal tool. Set `TENANCY_MODE = "single"` in both tomls. The schema is the same, so moving to `multi` later needs no
migration.

- `pnpm seed` creates the organisation. Deployed, the first verified sign-in of an address in `BOOTSTRAP_ADMIN_EMAILS` does, and
  becomes its `owner`
- Everyone `SIGNUP_MODE` admits joins it as `member`, or as `admin` when listed in `TENANT_ADMIN_EMAILS`
- Creating, deleting and switching organisations is gone (404)

Set who gets in with it: `SIGNUP_MODE = "approval"` and `ALLOWED_EMAIL_DOMAINS` for "anyone at the company may ask", or
`invite_only` for a closed team.

## 6. Running somewhere other than Cloudflare

Use Rocketpod: `docs/DEPLOY.md`, "Running somewhere other than Cloudflare".
