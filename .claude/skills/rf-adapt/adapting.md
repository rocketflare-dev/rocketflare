# ADAPTING: you just copied the kit

Do §0 and §1, then run `SETUP.md` Part 1. §2 removes the examples. The rest is for when you need it: where your own
features go (§3), the embedding dimension (§4), one organisation only (§5), optional settings (§6).

<!-- rename:off -->
<!-- §0–§1 describe the copy and the rename in the kit's own names: the rename leaves them as they are. -->

## 0. Copy: your own history

In Claude Code, `/rf-start` does this, the first run, the design conversation (`/rf-design`) and the rename, in that
order. By hand: `README.md`, "Getting started".

**Keep `.rocketflare.json`.** It records the kit commit you started from, and `/rf-upgrade` needs it to bring later
releases in. An upgrade keeps your edits and never brings back what you deleted.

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

These keep the kit's names in every app. Never rename them by hand:

- `@rocketflare/kit-*`, `@rocketflare/shared`, and everything under `packages/kit-*` and `packages/plugin-*`
- `rocketflare_app`, the row-level security role
- the `rocketflare-dev` GitHub organisation, and `ROCKETFLARE_*` switches that only the tooling reads

The rename also leaves the theme names, `rocketflare-light` and `rocketflare-dark`. Rename those if you like, in
`apps/web/src/ui/themes.ts`, `theme-tokens.css` and `theme.css` together.

If this copy was already provisioned, delete `apps/web/.provision.json`: it holds the old names and ids.

Keep `packages/shared` private.

<!-- rename:on -->

## 2. The examples

The example domains are not in the app: they live in `packages/kit-examples` to read, and
`pnpm examples add <id>` copies one in as the app's own domain (`--apply` writes it). What is still
present can go:

```bash
pnpm examples                          # what is here, what can be added, and what needs what
pnpm examples remove --all             # the plan: nothing is written
pnpm examples remove --all --apply     # needs a clean git tree; also writes a migration deleting the examples' flags
pnpm db:generate --name remove-examples   # DROP TABLE for the example tables: read the SQL
pnpm db:migrate && pnpm gate
```

Name ids instead of `--all` to keep some.

| Id | What it is |
|---|---|
| `example-agent-summarize-text` | an agent with one model call, which asks before it writes |
| `example-agent-research-topic` | an agent that searches the knowledge base in a loop |
| `example-agent-triage-research` | an agent that decides with `ctx.decide`; needs `research-topic` |
| `example-hr`, `example-sales` | two domains, not added until you add them; `example-sales` needs `example-hr` |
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
  example-agent-triage-research --apply    # everything that searches or stores documents; name an example domain you added too
pnpm db:generate --name remove-features    # read the DROP TABLEs: they delete conversations and documents
pnpm db:migrate && pnpm gate
```

Chat without the knowledge base still answers, without its knowledge tools. A plugin that stores documents will not install
without the knowledge base.

## 3. Where your features go

`/rf-how-do-i` plans a feature with you, and says whether it is a domain or a plugin. Each layer's place, the order to
build in and every slot: `.claude/skills/rf-how-do-i/slice.md`. Changing what the kit does: root `KIT.md`, "Changing
the kit's code".

Write the app's own facts in its own files (root `KIT.md`, "Guidance"): a subsystem and its known gaps in
`docs/app/CONCEPTS.md`, a setup step in `docs/app/SETUP.md`.

## 4. Changing the embedding model or dimension

**The same dimension (1024), another model**: choose it in Settings → AI, and a job embeds that organisation's
documents again. `EMBEDDINGS_API_KEY` is used only with no `[ai]` binding. After changing the platform's embedder,
press **Re-index now** on Search: until then older documents are found by keyword only. No migration.

**Another dimension** is a migration and a full re-index. Do it before the first production data if you can.

1. Change `EMBEDDING_DIM` and the default embeddings model in `packages/kit-contracts/src/ai/config.ts`
2. `pnpm db:generate`, and read the SQL. Postgres cannot convert vectors already stored, so on a database that holds documents
   write that migration by hand as a new `chunks` table with its HNSW index, never an `ALTER`. **Never `TRUNCATE chunks CASCADE`: it empties `knowledge_facts` too.** `knowledge_entities` has an embedding as well
3. `pnpm db:migrate`, then index every document again with a `document.index` job each. The text is kept in `documents`

## 5. One organisation only (`TENANCY_MODE=single`)

For an internal tool. Set `TENANCY_MODE = "single"` in both tomls. The schema is the same, so moving to `multi` later needs no
migration.

- `pnpm seed` creates the organisation. Deployed, the first verified sign-in of an address in `BOOTSTRAP_ADMIN_EMAILS` does, and
  becomes its `owner`
- Everyone `SIGNUP_MODE` admits joins it as `member`, or as `admin` when listed in `TENANT_ADMIN_EMAILS`
- Creating, deleting and switching organisations is gone (404)

Set who gets in with it: `SIGNUP_MODE = "approval"` and `ALLOWED_EMAIL_DOMAINS` for "anyone at the company may ask", or
`invite_only` for a closed team.

## 6. Optional settings

- **Chat without tools**: `CHAT_KNOWLEDGE_TOOLS = "false"` in both tomls. It turns off every chat tool, your own included. Agents
  and MCP keep theirs
- **Dev accounts**: `devAccountDomain` and `devAccountsExtra` in `apps/web/src/brand.ts`, then `pnpm seed`. The seed and the sign-in
  buttons read the same list
- **A flag on for a seeded organisation**: `pnpm seed --feature <key>[=on|off][@<slug>]`
- **Your own streamed chat events**: a unit tool's `cards`, drawn by the unit's `chatCards`. Their names start with the unit's id,
  never `kit.`
- **Dashboards and analytics**: the `analytics` plugin, whose own guide holds its recipes (`pnpm plugin list --available`)
