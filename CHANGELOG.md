# Changelog

Releases of the kit. Each one links to its porting note in [`docs/upgrades/`](docs/upgrades/) —
the note is the instruction set `pnpm kit:upgrade` and the `/rf-upgrade` skill follow to bring a
copy of the kit forward without recreating anything its owner deleted.

If you are running a copy: `pnpm kit:upgrade` tells you which of these you are missing. The 0.x
notes are on the [`0.52` branch](https://github.com/rocketflare-dev/rocketflare/tree/0.52/docs/upgrades).

## 1.32.0 — 2027-01-02

An app's README and context files are its own, several plugins are added in one go with `--no-checks`, and a change to documents alone no longer needs the full gate before a push.
[Porting note](docs/upgrades/1.32.0.md).

## 1.31.0 — 2027-01-01

`pnpm gate` and `pnpm test` write where their time went and which test failed, as JSON lines any CI can collect, and the evals use a Postgres that is already running before they start Docker.
[Porting note](docs/upgrades/1.31.0.md).

## 1.30.0 — 2027-01-01

A plugin can declare which of its files are content, such as a user guide, and CI then treats a pull request of only those as it treats documents.
[Porting note](docs/upgrades/1.30.0.md).

## 1.29.0 — 2027-01-01

CI runs few tests for a pull request of only documents or a release's version, and `pnpm test` needs one Postgres: an already running one will do, and the local Neon proxy is gone.
[Porting note](docs/upgrades/1.29.0.md).

## 1.28.1 — 2027-01-01

The app's email can name a reply address with `EMAIL_REPLY_TO`, and the kit's code checks take less of an app's CI time.
[Porting note](docs/upgrades/1.28.1.md).

## 1.28.0 — 2026-12-31

An app's typecheck is much faster on a small CI runner and needs less memory, and `pnpm provision --database url` deploys an app on any Postgres 17 that Hyperdrive reaches, not only Neon.
[Porting note](docs/upgrades/1.28.0.md).

## 1.27.2 — 2026-12-29

An upgrade's report says how large its diff is and how much of it needs review, and gives the command that commits an app's older Drizzle snapshots by themselves.
[Porting note](docs/upgrades/1.27.2.md).

## 1.27.1 — 2026-12-29

`apps/web/migrations/meta/` now keeps only the newest drizzle snapshot, so a migration shows in a pull request as the lines its schema change made, not a copy of the whole schema.
[Porting note](docs/upgrades/1.27.1.md).

## 1.27.0 — 2026-12-29

Agents and chat with many connected services load the tools they need instead of being sent them all, their lists of tools no longer make an answer wait, and rate limits no longer slow down sign-in and public routes.
[Porting note](docs/upgrades/1.27.0.md).

## 1.26.0 — 2026-12-28

A person whose role is confined to part of an app can finish an upload there again, an upgrade no longer brings 458,000 lines of test fixtures, and its report asks about several things earlier notes missed.
[Porting note](docs/upgrades/1.26.0.md).

## 1.25.0 — 2026-12-28

Search is part of the kit, one ⌘K box and one results page over everything a person may see, and a person can now change a fact the knowledge base got wrong, with undo, while an organisation's admin decides whether facts are collected at all.
[Porting note](docs/upgrades/1.25.0.md).

## 1.24.0 — 2026-12-27

Every integration is now set up and controlled in one way: an admin turns it on, chooses its options and sets each of its tools to Always allow, Needs approval or Off, and the organisation's account is no longer used for people without their own unless an admin allows it.
[Porting note](docs/upgrades/1.24.0.md).

## 1.23.0 — 2026-12-27

A person chooses for themselves how agents use the tools of an account they connected, short of what an admin turned off, and Settings says plainly whether an integration is on and what it still needs.
[Porting note](docs/upgrades/1.23.0.md).

## 1.22.0 — 2026-12-26

An agent run can now put a remote server's own question to a person, as chat does: the run waits, and the same call goes out again with the answer.
[Porting note](docs/upgrades/1.22.0.md).

## 1.21.0 — 2026-12-26

One integration can hold several of a vendor's MCP servers behind one sign-in, chat puts a remote server's own question to the person and knows today's date, and an approved call that failed is shown as failed.
[Porting note](docs/upgrades/1.21.0.md).

## 1.20.0 — 2026-12-26

Tests and CI finish sooner: `pnpm test` runs its steps side by side and shares its database connections, `pnpm gate --changed` runs fewer tests, and merging a pull request no longer repeats the gate on `main`.
[Porting note](docs/upgrades/1.20.0.md).

## 1.19.0 — 2026-12-26

Lists, people look-ups, invitations and deleting an organisation stay fast as organisations grow, a knowledge search by an owner or an admin finds the best passages in a large one, and a statement inside a transaction takes one round trip under the `postgres` driver.
[Porting note](docs/upgrades/1.19.0.md).

## 1.18.1 — 2026-12-26

Live pages catch up after a lost connection, a file somebody lost access to no longer opens from their browser, a log service receives the Worker's lines, and parallel MCP calls no longer fail at the call limit.
[Porting note](docs/upgrades/1.18.1.md).

## 1.18.0 — 2026-12-25

A plugin may bring a phone or desktop app of its own, with sign-in through the system browser, and a person can sign out of every session they have.
[Porting note](docs/upgrades/1.18.0.md).

## 1.17.1 — 2026-12-25

`staffOnly(contracts)` and `isExternalRole(contracts, role)` tell staff from outside people, as they already did with a context.
[Porting note](docs/upgrades/1.17.1.md).

## 1.17.0 — 2026-12-25

People from outside the organisation, such as partners and customers, can sign in on an app's public site, and a page can carry a chat about what it shows.
[Porting note](docs/upgrades/1.17.0.md).

## 1.16.1 — 2026-12-24

An upgrade across 1.16.0 keeps an app's own `TENANT_SCOPE_MODE` line, so row-level security turns on only when the app turns it on.
[Porting note](docs/upgrades/1.16.1.md).

## 1.16.0 — 2026-12-24

Postgres row-level security now protects organisations from each other by default in a multi-tenant app. An app that already sets `TENANT_SCOPE_MODE = "off"` keeps it off until it changes the line.
[Porting note](docs/upgrades/1.16.0.md).

## 1.15.2 — 2026-12-24

The installed-plugins kit check counts the events an integration declares.
[Porting note](docs/upgrades/1.15.2.md).

## 1.15.1 — 2026-12-24

Agent runs, chat approvals, integration connections, unit files and cron act only for whom they may, and the SPA shell carries the kit's security headers.
[Porting note](docs/upgrades/1.15.1.md).

## 1.15.0 — 2026-12-23

Chat asks a person before a tool that needs approval runs: a card shows what it will send with Approve and Cancel, and Approve re-checks the tool, then runs it once as them. The kit gains `kit:integrations`: organisations and people connect outside services and remote MCP servers, with sealed credentials, per-tool approval, inbound and outbound webhooks, and health notices. The `mcp` flag ships on with no `FEATURES_ENABLED` entry, a new `FEATURES_DISABLED` var turns any flag off for the whole deployment, and the app can choose in code whether new organisations start with the MCP server on.
[Porting note](docs/upgrades/1.15.0.md).

## 1.14.0 — 2026-12-22

The kit's examples move into their own package, added back with `pnpm examples add`; units gain MCP slash commands and instructions and an `openChat` door for their own model loops; mail carries `bcc`, `replyTo` and checked headers; `*.localhost` hosts work in development; and under single tenancy with open sign-up a returning account with no membership joins unless it left or was removed.
[Porting note](docs/upgrades/1.14.0.md).

## 1.13.0 — 2026-12-21

Building runs on `pnpm map` and `/rf-build`, which keep a build's rules, phases and subagent briefs on disk until every rule has a test and the full gate passes; alongside it, agent runs record what they saved, the kit says the app's word for an organisation everywhere, and structured model calls survive answers they used to drop.
[Porting note](docs/upgrades/1.13.0.md).

## 1.12.0 — 2026-12-19

Reasoning is one setting for every model, Off · Light · Standard · Deep · Maximum, mapped to each model's own control and settable in Settings → AI, per agent or per call with `reasoning`; Settings becomes a grouped left nav, and a config with thinking on for a model that takes no budget saves again.
[Porting note](docs/upgrades/1.12.0.md).

## 1.11.0 — 2026-12-19

The model catalogue is current to 2026-12-19: new OpenAI, Claude and Fireworks models offered and priced, frontier-class pickers, Gemini tool calls that keep their thought signature, and Settings → AI marking a model that is no longer offered or that its vendor is retiring.
[Porting note](docs/upgrades/1.11.0.md).

## 1.10.0 — 2026-12-19

Fewer database round trips and faster pages: the facts every invocation reads about its organisation (status, unit settings, feature flags, the AI resolution) are read once per invocation, and the hot paths (a chat turn, an agent step, an `/mcp` message, `ctx.ai.structured`, knowledge search and facts, a run's start) start their independent reads together and judge them in the old order (#462). A deep link loads its page's code alongside the session, a nav link on hover, and a Home card, header item or unit route may give its code as `load: () => import(...)` so it never waits behind another chunk (#461). `example-sales` became a complete pipeline (a board, a funnel, a lead page with edit, delete and a live qualify run, through the new `@rocketflare/kit-sdk/ui-runs`), a nav group's `action` is drawn as a quiet row, and the start-up bundle ceilings become a generous tripwire. Fixes from upgrading apps to 1.9.0 ride along.
[Porting note](docs/upgrades/1.10.0.md).

## 1.9.0 — 2026-12-17

Upgrades get quieter: a step a clean merge already made no longer shows as to do, and an app with its own shell can import the update bar from kit-sdk. A batch of small fixes from the issue review: `pnpm cli` keeps the CLI's exit code, the Query devtools are opt-in, a managed membership no longer names an identity provider, an app's own gated routes pass the route kit check (`routeFeatures`), and the rename leaves `docs/design/` and ADAPTING.md's own instructions alone.
[Porting note](docs/upgrades/1.9.0.md).

## 1.8.0 — 2026-12-16

A tab open across a deploy reloads into the new build instead of breaking, a plugin or domain can refuse or prepare for an organisation's deletion (`onTenantDeleting`), `TENANT_CREATION=admin_only` keeps organisation creation to global admins, and tests hold up on a busy machine.
[Porting note](docs/upgrades/1.8.0.md).

## 1.7.0 — 2026-12-15

The kit's documents now describe the upgrade as it works since 1.6 and invite an app to send a kit bug or a missing seam back to the kit as an issue or a pull request. An app that never provisions an environment names it in `kit-checks.ts`, `cloudflareDatabase` passes a tracing vendor's `instrument` through, and four tools a replanted copy met read what a copy holds rather than what the kit assumed. The UI bundle ceilings (start-up and view sizes) only ever warn now, in the kit repository as in an app, and the warning names the measure, the ceiling and each file that loads.
[Porting note](docs/upgrades/1.7.0.md).

## 1.6.1 — 2026-12-14

The login page no longer says "We sent a sign-in link" to an address outside `ALLOWED_EMAIL_DOMAINS`, and `CHAT_KNOWLEDGE_TOOLS` is documented as what it does: `false` turns off every chat tool. `pnpm test` in an app no longer hashes every kit package file each time vitest evaluates its config, cutting about 17 s from each web step's startup; the run ends with each step's startup, setup and test time.
[Porting note](docs/upgrades/1.6.1.md).

## 1.6.0 — 2026-12-14

`kit:upgrade` now merges like git: no lock or held files, a conflicting package file is written with markers, a changed scaffold file is merged or suggested, and the report lists only the porting steps that apply. A CLI command that fails under `--json` now writes the error envelope to stdout, so `<bin> --json … | jq .code` reads why it failed; stderr keeps one `error: <message> (<code>)` line and the hint. A global admin's `support` row ending now runs every unit's `onMembershipEnded`, inside the transaction that deletes it, with `reason: 'member_removed'`. The kit now tests the kit: harm checks run in every app from the test kit, with exemptions in `apps/web/src/kit-checks.ts`; a check of the kit's choices only warns; kit scaffold and package tests leave the app's gate. New UI seams replace edits to kit-ui: the app's own theme list, its brand on the sign-in pages, extra development accounts, a shell without the side nav, worded nav counts, chat cards that know their place, and typed agent forms. New server seams replace edits to kit-core: extra content security policy origins, first admins by email, the allowed email domains on the login page, two more unit hooks, and database driver pins by pnpm override. Smaller changes: a confined role may name `/api/notifications` and `/api/me` again, chat links to the app's own pages open in place, tool calls show readable labels, and `pnpm db:generate` without a terminal fails when it wrote nothing.
[Porting note](docs/upgrades/1.6.0.md).

## 1.5.0 — 2026-12-13

**Privacy fix for every 1.x app:** a logged error, including the per-request log line, no longer carries a failed query's values (names, emails, phone numbers). Check your logs and purge any that hold them; the porting note says how.

**A role can be confined to a few paths** (`AddedRole.confinedTo`) for an outside party. It is refused at every other door: cookie, API key, MCP, `/ws`, and background runs on its behalf. Routes added later are shut to it by default.

**Units and apps gain:**
- **Signed URLs:** a public route inside a unit's own prefix, for an issued signed URL.
- **Models:** a per-prompt `platformModel` on the platform key, and a `CHAT_MAX_OUTPUT_TOKENS` cap.
- **Opt-ins:** validation messages that name the failing fields (`VALIDATION_MESSAGES: 'fields'`), and `setDateWording` for the app's own date wording.
- **kit-ui:** four shell exports and `PageHeader` class hooks.
- **Close requests:** a Modal close request.
- **Providers:** an OpenRouter preset, and a retry without `temperature` for chat-completions providers.
- **Evals:** an eval front door for an app's own targets (`EVAL_TENANT`).
- **Test database guard:** a local test database must be named `*_test`.
[Porting note](docs/upgrades/1.5.0.md).

## 1.4.0 — 2026-12-12

In an app, the kit's limits warn and its defaults are the app's to change: a design-lint ban, the kit's "flag off" tests and the tests that pinned kit defaults no longer fail an app that adjusts them, and the kit pins its own defaults in kit-only tests. Domains and plugins reach more of the kit through public entries:
- **Routes:** exact routes outside a unit's prefix (outside mounts, with a reason).
- **Agents:** unit-only agents (`startedBy: 'unit'`); settling a stale run; the agent sweep's schedule.
- **Knowledge:** document listing and reading.
- **Files:** upload targets that own their files.
- **SQL:** `definePublicSql`.
- **Other entries:** `documents` in the schema symbols, notification settling, and the flow cookie.

Apps gain:
- **App-owned files:** `src/app-prompts.ts` for prompt text and `api/response-headers.ts` for response headers.
- **Early access:** roles that see feature flags ahead of rollout (`aheadOfRollout`).
- **Chat model:** an optional `AI_PLATFORM_CHAT_MODEL`.
- **kit-ui additions:** `brand.NavBrand`, a toast action, value labels on run inputs, and **a `PageHeader` that wraps instead of truncating**.

**Four low-severity security fixes:**
- a unit-only agent is never bindable;
- a core route starts and settles no run;
- a unit's cookies are its own, so **a plugin's flow cookie must be named `__Host-<unitId>_…`**;
- a toast links only in-app.

Tooling: a replant makes far fewer commits and guards its test port, `pnpm plugin add` re-wires an installed app-owned package, and `provision` survives a `]` in a toml comment.
[Porting note](docs/upgrades/1.4.0.md).

## 1.3.0 — 2026-12-12

The relay works on Cloudflare: its POST reaches the Worker through `run_worker_first`, and the gate admits a queue consumer's self-call by its host (#418), so an app adds two patterns to both tomls. Domains reach more of the kit through public entries: foreign keys to `files` and `agent_runs`, stored documents, UI lent along a `dependsOn` edge, `ctx.answerAgentRun` and `ctx.cancelAgentRun`, agents behind a feature flag, `AiError` from `@rocketflare/kit-sdk/ai`, and test kit entries for uploads, agent tools and the agent Workflow. Also: route conformance follows the tenancy mode, a sub-hourly domain cron and a UI bundle over its ceiling warn in an app instead of failing, and the replant carries brand, theme, plugins and tests more faithfully.
[Porting note](docs/upgrades/1.3.0.md).

## 1.2.1 — 2026-12-11

Fixes from the first replants and upgrades of real apps: `pnpm kit:upgrade --held <path> --reason "…" [--resolved]` records a held file resolved by hand, so its next merge starts from the right release, and a merge that would declare a name twice is held instead of written. The replant refuses a stale `main`, keeps an app's own `LICENSE` (the kit's MIT notice beside it), passes parity on a release that adds tables, rebases moved guidance links and names the release it plants.
[Porting note](docs/upgrades/1.2.1.md).

## 1.2.0 — 2026-12-11

Two comments that still said the admin console's organisation list answers 404 `tenancy_mode_single` in single mode now say it lists the one organisation, as it has since 1.1.0. The queue consumer and the cron entry now relay each message and each tick to the Worker's own `fetch` over a `SELF` service binding, so background work runs where requests are placed, near the database (#389). The Cloudflare API token scopes no longer name Workflows or Durable Objects, which are not permissions, and say an account-owned token works and suits the GitHub environment secrets. A new `[vars]` entry, `DATA_JURISDICTION` (`eu`, `us`, `fedramp` or blank), keeps the app's R2 buckets, KV namespaces and notifications hub in one Cloudflare jurisdiction; provisioning sets it from the database's region (#393). A deploy now reads Cloudflare's "Worker Startup Time": it keeps a local history per Worker, warns when recent uploads come near the 1 s limit, and explains a 10021 refusal, without changing the deploy's exit code. An app's gate runs the tests of every kit package it edits, so its own cases for an edit to kit code run in CI instead of only when somebody sets `TEST_KIT_PACKAGES`. `apps/web/public/`, the plugin API's home for a plugin's browser-fetched host files, is now served in dev and copied into `dist/ui` by the build, so `/<id>/…` answers the file instead of the SPA shell (#401). Job payloads and agent-run step results now carry ids and statuses only, never content, because Cloudflare stores both outside the database's region (#389); the gate and `pnpm plugin check` enforce it for every unit's jobs. The kit loads its heavy request-specific code on first use, so the bare kit's Worker startup graph falls from 4.70 MB to 3.08 MB of code, with no change in behaviour. A unit's handler can now load its module on its first call, so a plugin's or a domain's job, agent, event, email, task and hook code leaves the Worker's startup graph. No slot type changed. A mount's router may now be a loader, `() => import('./api/routes').then(m => m.router)`, loaded on its first request, so routes and what they import cost nothing at Worker startup; `mounts`, `publicMounts` and `publicSites.router` all take one. The MCP visibility test no longer fails at random: its fact marker is a word no id, score or offset can contain, where `4242` matched a random UUID about once in a few thousand. The side nav footer shows the build a deploy dispatched from a branch is running, `<branch>-<sha7>` as `deploy.yml` names it, where it used to show nothing. `pnpm provision neon` now waits and retries a Neon write refused with 423 "running conflicting operations", seen on a password reset just after the staging branch was created, instead of failing the phase. When Neon does not store passwords (412), the password `pnpm provision` resets now reaches the deployed Worker or Hyperdrive, as a `--rotate` does, where before the deployed app kept the dead one. On a phone the drawer shows the brand wherever the top bar's brand gives way to `headerStart`, the top bar's brand link keeps a 44 px touch width, and a user's avatar falls back to initials and sends no referrer. On a phone the shell's drawer opens under the top bar, the menu button toggles it and a change of route closes it, the top bar shows the brand, and the header's controls take a 44 px touch target within a 360 px row. The documents now say that Smart Placement places the `fetch` handler only, so a queue job, a cron task and an inbound email run far from the database and pay that distance on every statement. `pnpm provision neon` now writes `[placement] region = "aws:<region>"`, the Neon project's region, into both tomls in place of `mode = "smart"`, so requests are placed from the first one. `pnpm plugin add <local path>@<ref>` now records the checkout's `origin` URL (its absolute path when it has none) as the plugin's repository, where it recorded the path as typed, which stopped the next `plugin upgrade` at the mirror check. A plugin package may export a subpath of its own, such as `./engine`, that its own files import: `plugin check` no longer warns about it while the plugin's package or scaffold imports it. A replant keeps the app's root `package.json` version and its `CHANGELOG.md`, which the 1.0 tree's rename had restarted at `0.1.0` and empty, and its report says so. `replant rewrite` keeps its report beside the replant's state, `.upgrade/replant-<version>/`, on any release, so `next` takes in its writes as the item `phase:rewrite`. kit-ui's side nav markup test renders a fixture brand of its own, so it passes in an app whose brand is not Rocketflare. Accepting an invitation into a suspended organisation is refused with 403 `tenant_suspended` before anything is written, instead of writing the membership and then refusing. `pnpm build` now checks the Worker's startup: it names any never-at-startup library in the code every isolate loads, with the chain of imports, and prints each unit's code bytes as information. The ban only reports this release (`banMode: 'report'` by default); `'fail'` makes it fail the build. No byte figure is a limit: what Cloudflare limits is the whole Worker's startup, whoever owns the code, and that is watched at deploy (the warning on "Worker Startup Time") and by `pnpm startup --cloud`. `pnpm startup [--cloud]` measures the time. The documents now say that a deployed Worker fetching another Worker in the same account gets a bare 404 (Cloudflare's error 1042), and that a service binding in both tomls is the fix.
[Porting note](docs/upgrades/1.2.0.md).

## 1.1.0 — 2026-12-08

A side-nav item may now carry children: nested ones open in place under it, drill ones swap the whole panel for a level of their own, and a data `rows` source may drill into a panel per record. The kit's guidance names the root deploy scripts as `pnpm run deploy[:staging]`, never a bare `pnpm deploy`, which runs pnpm's own command and deploys nothing. The replant tooling closes the gaps a real 0.51.4 replant reported, and `plugin check` stops warning on an app-owned plugin package's `@rocketflare/shared` imports. `GET /api/admin/tenants` answers in single-tenant mode with the one organisation, so the admin console's Organisation page opens it instead of showing "No organisations match".
[Porting note](docs/upgrades/1.1.0.md).

## 1.0.1 — 2026-12-07

The kit's `.gitignore` re-includes `.claude/`, and five git-fixture test files no longer read the developer's global git config, so a global gitignore that excludes `.claude` neither hides new files there nor fails those tests.
[Porting note](docs/upgrades/1.0.1.md).

## 1.0.0 — 2026-12-07

**An app on kit 0.x does not port 1.0.0: it replants.** `pnpm kit:upgrade` refuses to cross to 1.0.0, and these notes are not steps for it: the app moves onto a fresh 1.0.0 tree in its own repository, carrying its own code, migrations and settings over, with `/rf-replant`, run from a checkout of the kit's repository at 1.0.0; the guide is docs/REPLANT.md there. Until it replants it stays on the 0.x line and takes its fixes as before (`pnpm kit:upgrade --to <the newest 0.x release>`).
[Porting note](docs/upgrades/1.0.0.md).

## 0.52.4 — 2026-12-05

A request to a mount's own path, such as `GET /api/members`, now runs auth, the unit door, the feature gate and a public mount's rate limit once instead of twice.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.52.4.md).

## 0.52.3 — 2026-12-03

`pnpm kit:upgrade` now refuses to carry an app on kit 0.x to 1.0.0 or later, and the session update notice offers such an app only the newest 0.x release.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.52.3.md).

## 0.52.2 — 2026-12-03

`pnpm plugin add`, `pnpm plugin upgrade` and `pnpm provision` now write a plugin's cron even when the toml already quotes that expression in a comment, so the analytics plugin's `"15 * * * *"` reaches `[triggers]` again. `pnpm plugin add <local path>@<ref>` now installs the plugin as it is at that ref; it used to read the checkout's working tree, ignore the ref, and still name it in the plan. `pnpm plugin export <id> <dir>` now writes `rocketflare-plugin.json` and the anchor copy in the exported tree as the same manifest and the same bytes, Biome-formatted as `plugin add` leaves the anchor. `pnpm plugin upgrade --to <branch>` now reads the branch where it is now, and refuses a name that is both a tag and a branch at different commits. `pnpm plugin upgrade --apply` now removes the files a plugin's new release no longer ships when they are unchanged since install, and lists the ones the app changed instead of deleting them. `pnpm plugin upgrade` now replaces a file the app has not changed since install and writes the anchor from the target's manifest, so an unedited install upgrades with no reject.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.52.2.md).

## 0.52.1 — 2026-12-02

Google sign-in sends the client id and secret in the body of the code exchange, because Google's token endpoint answers `invalid_client` to the form-encoded HTTP Basic credentials sent before.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.52.1.md).

## 0.52.0 — 2026-12-01

`EMAIL_SENDER` names a deployment's email sender, `resend` (the default) or `cloudflare` through an `EMAIL` `send_email` binding with no key and no fallback, and mail subjects are sent on one line, with organisation names refusing control characters.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.52.0.md).

## 0.51.4 — 2026-12-01

`kit:upgrade` no longer restores example entries a copy removed, `--apply` never records the new version so `--continue` is always the last step, and kit-only text about `pnpm kit:boundaries` no longer reaches copies.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.51.4.md).

## 0.51.3 — 2026-12-01

A first deploy no longer fails on the `NotificationsHub` migration or on a Neon organisation API key, and Tailwind and hot reload now cover every app domain's `ui/` folder.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.51.3.md).

## 0.51.2 — 2026-11-30

`pnpm db:generate` now catches an index a DROP COLUMN silently loses, and `kit:upgrade` no longer turns a generated file or a skipped example-plugin file into a reject.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.51.2.md).

## 0.51.1 — 2026-11-30

`kit:upgrade` merges kit files as the copy's Biome formats them, keeps an app's own look whole, plans far faster and fixes the other bugs from a 0.36.1 → 0.51.0 field report; `LOGIN_PANEL_ART = "none"` drops the sign-in side panel.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.51.1.md).

## 0.51.0 — 2026-11-30

Breaking: the trifecta is refused, `Tool.egress` is required in the `Tool` type, and the kill switch refuses unwrapped published functions; autonomy limits also reach chat and MCP, prompts and unit knowledge follow grants, and success toasts are gone.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.51.0.md).

## 0.50.0 — 2026-11-29

Plugins no longer edit kit files: a plugin declares its dev wiring in a `dev` block in `plugin.json`, and a manifest with `coreEdits` is refused (breaking for plugin authors; an app's step is `pnpm plugin upgrade`).
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.50.0.md).

## 0.49.0 — 2026-11-28

Breaking: every tool must now answer `egress`, and `pnpm kit:upgrade --decide tool-egress` walks a copy through its own; agents also gain an audit record, autonomy tiers and limits, a unit inventory, and a kill switch that reaches sign-in.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.49.0.md).

## 0.48.0 — 2026-11-28

Domains and plugins gain per-unit roles, access modes, a kill switch and budgets, set in a new Settings → Domains screen; with no grants, settings or overrides an app behaves exactly as it did on 0.47.0.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.48.0.md).

## 0.47.0 — 2026-11-28

App domains let an app hold its own processes beside its plugins under one boundary check; tools gain an egress answer, plugins resolve per-plugin tags, each checkout tests on its own database, and the agent-run sweep runs hourly.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.47.0.md).

## 0.46.1 — 2026-11-28

Branding becomes configuration (tagline, sign-in art, logo and favicon as `[vars]`, the page title and description written from `APP_NAME` and `APP_TAGLINE`), and a round of upgrade fixes from a real copy's field report: `kit:upgrade` hands copies older than 0.44 a stop step, catches up the vendored example plugin, keeps the kit's links and a customised look, and formats what it writes; `--adopt-default-look` keeps an app's own CSS rules; plugin UIs that post `FormData` work again; and `plugin upgrade`, `dev:db:up` and the agent-docs check stop removing kit lines, moving chosen ports and flagging placeholder links.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.46.1.md).

## 0.46.0 — 2026-11-27

Uploads move to `/api/uploads` (presign, PUT, confirm): straight to R2 once an R2 API token is set, through the Worker otherwise; plugins gain `uploadTargets`, and `uploadPaths` / `uploadLimits` keep working, deprecated.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.46.0.md).

## 0.45.0 — 2026-11-26

Run timelines show model calls; knowledge gains a Promote picker, contextual prefixes and CLI `docs`/`facts`; `plugin check` parses source; a guard and a UI lint steer agents; Home, sign-in and provenance are redesigned, with a new look offered, never applied.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.45.0.md).

## 0.44.1 — 2026-11-22

`tests/config/kit-manifest.test.ts` passes in a kit checkout without `apps/web/tests/kit-only/`, which is how plugin CI gates a plugin, so plugin repositories pass against the newest kit again.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.44.1.md).

## 0.44.0 — 2026-11-22

`kit:upgrade` runs the target release's upgrader and 3-way merges stale patches, `pnpm test` reads its ports from the compose file, plugin upgrades stop duplicating core edits, and plugins gain Home cards, framing and larger upload caps.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.44.0.md).

## 0.43.0 — 2026-11-22

`pnpm gate --changed` gates only what a branch changed, the full gate is faster (TypeScript 7, shared test registries), and a copy no longer runs the kit's tooling tests.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.43.0.md).

## 0.42.0 — 2026-11-21

Field-report fixes: new apps start with `/rf-start` and a design conversation (`/rf-design`, rendered by `pnpm design:docs`), `pnpm plugin list --available` shows what already exists, setup handles WSL, and plugins gain four missing seams.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.42.0.md).

## 0.41.1 — 2026-11-21

Fixes from a field report on a copy built on 0.40.0: the offline switch leaves tracked files alone, `kit:upgrade` honours `--apply-deletes`, ports the vendored plugin and stages its work, and test, docs and migration failures explain themselves.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.41.1.md).

## 0.41.0 — 2026-11-20

The MCP server's tool seam: one tool list for chat, agent runs and MCP, filtered by `toolsFor(surface, ctx)`, with `Tool.surfaces`, a `Tool.mcp` block, and `ServerPlugin.tools` replacing `agentTools` (still read, with a warning).
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.41.0.md).

## 0.40.0 — 2026-11-19

Knowledge facts are built only from documents a reader may see and settled only by those allowed, invitations follow their issuer, suspended organisations run no queued jobs, the chunker runs in linear bounded work, and security reports publish counts only.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.40.0.md).

## 0.39.0 — 2026-11-19

Agent runs survive crashes and cancels: the tool loop records each model turn and tool result, so a retry neither re-bills a turn nor re-runs a finished tool; a cancel reaches the call in flight; a cron settles lost runs.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.39.0.md).

## 0.38.0 — 2026-11-18

Knowledge is easier to explore and its facts more trustworthy: a filtered full-width Search page, facts on each document and in a Facts view, and a decision model judging whether two readings name one entity or value.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.38.0.md).

## 0.37.0 — 2026-11-18

The knowledge base becomes measurable and structure-aware: eval corpora, structured chunks, model-consistent search with re-embedding, dedupe, retry, reranking, metered spend, and typed knowledge facts extracted from documents behind a `knowledge-facts` flag.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.37.0.md).

## 0.36.1 — 2026-11-13

0.36.0 copies could not deploy: the public-sites cache made a random id at module load, which Cloudflare refuses; it is now made on first use, a test loads the Worker to catch it, and upgrades finish cleanly after rejects.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.36.1.md).

## 0.36.0 — 2026-11-13

Provisioning a copy with a public-site plugin now reaches a working production site unaided: zone routes instead of 403-prone custom domains, production-only runs, real deploys, and a public-site cache keyed on the deployment.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.36.0.md).

## 0.35.0 — 2026-11-11

A new `/rf-security` skill runs a multi-agent security audit of a copy against its own `docs/THREAT-MODEL.md`, with proofs in a Docker sandbox and findings kept outside the repository.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.35.0.md).

## 0.34.0 — 2026-11-11

Suspended organisations run no agents, invitation and ownership rules hold on every path, API keys stay in their organisation, AI config saves lock their row, decide is metered, sign-in mail counts per mailbox, uploads stay capped, and Microsoft proves addresses.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.34.0.md).

## 0.33.0 — 2026-11-10

Plugin tools get `ToolCtx.requesterUrls`, the URLs a person typed themselves, and the UI offers "Create organisation" only when the server would allow it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.33.0.md).

## 0.32.2 — 2026-11-10

A kit UI test that failed on slow CI runners now waits for the page it navigates to, not for text the page it leaves also contains.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.32.2.md).

## 0.32.1 — 2026-11-10

Two plugin fixes: `EventPayloadOf` distributes over a union of event names, and a platform document, such as a guide page, no longer shows as a document card that linked to a page that could not open it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.32.1.md).

## 0.32.0 — 2026-11-10

Plugins can declare and emit tenant-scoped events that queue one delivery per subscriber, and agents can be triggered by an event or offered as bindable to it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.32.0.md).

## 0.31.0 — 2026-11-10

Plugins can ship tenant-less platform knowledge that is always embedded, stream a scoped chat, add header items and palette registries, install Claude Code hooks and seed developer-owned host files.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.31.0.md).

## 0.30.0 — 2026-11-10

Plugins can serve whole public hosts through a new `publicSites` seam, with a strict per-site CSP, multi-host provisioning, a `workspace` UI route tier and a tenant resolver; an app with no such plugin sees no routing change.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.30.0.md).

## 0.29.0 — 2026-11-09

Sign-in moves to `openid-client`, three dependency advisories close, and a hardening round tightens roles, sign-in, API key scopes, AI tools and budgets, the plugin identity seam, CLI output and tooling; trace content capture defaults off.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.29.0.md).

## 0.28.0 — 2026-11-08

The analytics plugin is opt-in: a fresh clone of the kit installs no plugin, and `/rf-plugin add analytics` adds dashboards, cubes and fact tables when an app wants them.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.28.0.md).

## 0.27.0 — 2026-11-08

A new `/rf-agent-docs` skill audits and fixes the docs an agent loads, and the WCAG contrast gate those docs always promised now exists — two theme tokens that failed it were adjusted.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.27.0.md).

## 0.26.0 — 2026-11-07

IdP-managed tenancy (`OIDC_MANAGED_TENANCY`) with Cognito fixes, and an identity seam for plugins — sign-in, provisioning, login methods, SSO required per domain and limited public mounts — that works in both tenancy modes.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.26.0.md).

## 0.25.0 — 2026-11-03

The kit runs on Node 26, React 19, React Router 7, vitest 5, zod 4, AG-UI 1.0, postgres.js 4, CASL 7 and Anthropic API 2026-10-21; every dependency is current; workflows pin Actions by SHA, with timeouts and least-privilege permissions.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.25.0.md).

## 0.24.0 — 2026-10-30

A renamed copy now carries none of the kit's own machinery: its maintainer scripts, hooks, project files and kit-only tests are removed at the rename, and the example plugin's agent tool and welcome note follow its flag.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.24.0.md).

## 0.23.0 — 2026-10-24

Plugins can start agent runs from jobs, crons and inbound email with an idempotency key, agents and tools get `storage()`, converted text with NUL bytes now indexes, and unlabelled plugin nav groups share one block.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.23.0.md).

## 0.22.0 — 2026-10-24

Agent tool calls now run concurrently under a configurable cap, and plugins can receive inbound email through a new `emailHandlers` slot and the Worker's `email` export.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.22.0.md).

## 0.21.0 — 2026-10-16

Agents can run many at once, in batches and fan-outs, with a usage row per call, budgets and tool-loop policies; plugin agents can ask questions; and `pnpm web agent:replay` re-runs past runs with today's code.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.21.0.md).

## 0.20.0 — 2026-10-13

The AI adapters now follow each model's own rules, so Claude 5.x and GPT-6 models work. The `openai` provider moves to the Responses API, the defaults become `claude-haiku-5-5` and `gpt-6-luna`, and stale prices are corrected.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.20.0.md).

## 0.19.0 — 2026-10-12

Agents can ask typed questions through `ctx.decide` (D37) — answered with probabilities by TypeSafe's Jev, a new `decisions` AI provider scope, or by the chat model — recorded per run, scored by evals and shown on the run page.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.19.0.md).

## 0.18.1 — 2026-10-11

`scripts/kit-check.mjs` accepts a copy Launch has provisioned, and no config test judges the checkout it runs in, so a copy whose tomls carry Launch's real KV ids passes its own Gate.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.18.1.md).

## 0.18.0 — 2026-10-11

The kit declares the Launch kit contract in a root `launch.kit.json` (D36), checked by `scripts/kit-check.mjs` in the kit and in every renamed copy, so Launch drives a copy from the copy's own manifest.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.18.0.md).

## 0.17.8 — 2026-10-06

Wrangler moves from 4.127 to 4.147: its CLI bundle is about 30% smaller, so `wrangler dev` answers its first request sooner, and it no longer queries GitHub when telemetry is turned off.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.8.md).

## 0.17.7 — 2026-10-06

`pnpm plugin` checks a plugin's `minKit` against `.rocketflare.json` `kit.version` in a copy, not the root `package.json` version the rename restarts at `0.1.0`, so `pnpm plugin add` in a freshly renamed copy no longer refuses every plugin with exit 6.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.7.md).

## 0.17.6 — 2026-10-06

Two 0.17.4/0.17.5 tests now pass inside a coding sandbox's ship gate: the bootstrap test runs as root, and the Neon relay test helper negotiates TLS, so it reaches a remote Neon gate branch as well as the local Postgres.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.6.md).

## 0.17.5 — 2026-10-06

A dropped Neon WebSocket connection now rejects its query instead of crashing the process, and `db-roles` waits for the database before its first statement, so a gate branch's first connection is retried like the migrator's.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.5.md).

## 0.17.4 — 2026-10-06

The bootstrap gets cheaper inside a coding sandbox: `--offline` no longer runs `wrangler whoami`, `--no-install` skips step 2, `ROCKETFLARE_BOOTSTRAP_SKIP` leaves out named steps and `ROCKETFLARE_ALLOW_ROOT=1` lifts the root refusal. `pnpm install` stops downloading cloudflared; `pnpm dev:tunnel` installs it the first time it needs it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.4.md).

## 0.17.3 — 2026-10-06

A slow machine can raise every test time limit: `TEST_LATENCY_FACTOR` scales the vitest test, hook and teardown limits up, never down, so a coding sandbox running one test by hand stops timing out at 5 s.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.3.md).

## 0.17.2 — 2026-10-06

CI waits for one runner, not two: the Launch attestation lookup becomes `Gate`'s first step. A failed bundle attach no longer turns a live staging deploy red, old bundle drafts are pruned, and `plugin upgrade` removes only packages a plugin added.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.2.md).

## 0.17.1 — 2026-10-05

Plugin dependencies stay in step: `plugin add` keeps declared ranges, `plugin check` accepts narrower ones, `plugin upgrade --apply` installs, re-ranges and removes them; and `kit:upgrade` prints porting-note paths that exist in the copy.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.1.md).

## 0.17.0 — 2026-10-05

CI and deploy stop repeating work on an already-gated tree: `ci.yml` can reuse Launch's `launch/gate` attestation, a version-only release bump rides its parent's green CI, and production deploys staging's verified bundle instead of rebuilding.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.17.0.md).

## 0.16.3 — 2026-10-05

`pnpm kit:upgrade` and the rename now write `.rocketflare.json` in Biome's layout, so a copy's own `pnpm lint` passes on the stamped file instead of failing on the arrays `JSON.stringify` spread over several lines.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.16.3.md).

## 0.16.2 — 2026-10-04

A copy now numbers its own releases: `scripts/rename.mjs` restarts the root `package.json` version at `0.1.0` and empties `CHANGELOG.md`, so an app no longer carries on from the kit's version; the kit version stays in `.rocketflare.json`.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.16.2.md).

## 0.16.1 — 2026-10-04

With `AUTH_OIDC_ONLY=true` the login page no longer redirects to the issuer on its own: it shows one "Continue with <label>" button, so signing in through SSO (Launch, Okta, Keycloak…) is always a click.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.16.1.md).

## 0.16.0 — 2026-09-30

`pnpm gate` is now the one definition of an app's checks — lint, typecheck, test, build — run before every commit, as a copy's single CI job and by Launch's ship gate, with the driver seam proved under both drivers.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.16.0.md).

## 0.15.8 — 2026-09-29

The kit's own tests now live in `apps/web/tests/kit-only/`, which the rename deletes and the upgrade never ports, so a copy's gate no longer fails on the kit's version chain.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.8.md).

## 0.15.7 — 2026-09-29

`pnpm test:ephemeral` runs the test suite with no Docker against a throwaway Neon gate branch, which `safetyCheck()` accepts only when the caller names the branch and binds it to the URL's endpoint.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.7.md).

## 0.15.6 — 2026-09-28

Opening a magic link no longer spends its token: `GET /auth/magic-link/verify` redirects to a new `/magic-link/confirm` page whose "Sign in" button posts the token, so mail scanners (Safe Links, Mimecast) cannot break sign-in.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.6.md).

## 0.15.5 — 2026-09-28

`db:migrate:ci` now works as a least-privilege owner without CREATEDB: the role phase switches the app role's CREATEDB and CREATEROLE off only when they are on, which Postgres 16+ otherwise refuses.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.5.md).

## 0.15.4 — 2026-09-28

An app's staging and production deploys check wrangler parity with the parity test alone, so the depth-1 deploy checkout no longer fails the whole config project on tests that read git history.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.4.md).

## 0.15.3 — 2026-09-28

A copy's CI no longer re-runs its gate with default plugins (which failed on every copy with plugins installed), deploys skip the gate for an already-green commit, and the neon test run stops timing out.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.3.md).

## 0.15.2 — 2026-09-28

Renaming now keeps `rocketflare-dev/` references upstream, names the test Compose project per app, and gives a hyphenated slug the `<snake>_` API-key prefix and a green gate, which a new CI job proves on every pull request.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.2.md).

## 0.15.1 — 2026-09-28

A rename to a hyphenated slug no longer breaks the evals script: the kit never uses its own name as a code identifier, and a config test enforces it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.1.md).

## 0.15.0 — 2026-09-27

The kit now runs on two database drivers, chosen per deployment by `DATABASE_DRIVER`: the Neon serverless driver (a fresh copy's default, no Hyperdrive) or postgres.js through Hyperdrive (any Postgres, and what an existing copy keeps).
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.15.0.md).

## 0.14.0 — 2026-09-27

Five opt-in capabilities, all off by default: sign-in with any OIDC issuer, deploying through an external deployer so CI holds no Cloudflare token, configurable dev ports, `pnpm bootstrap --db-url` against an existing database with no Docker, and a `db-roles` fix so migrations and deploys work as Neon's owner role.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.14.0.md).

## 0.13.0 — 2026-09-27

Plugins can ship agent skills: a plugin declares `"skills"`, keeps them at `skills/<dir>/`, and `pnpm plugin add` installs each at `.claude/skills/<dir>/`, where `upgrade` replaces and `remove` deletes it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.13.0.md).

## 0.12.0 — 2026-09-26

The plugin surface gains the seams a connector needs: unauthenticated public mounts under `/api/hooks/<id>`, signed round-trip state, feature checks off-request, and idempotent knowledge ingest keyed by an external id.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.12.0.md).

## 0.11.0 — 2026-09-26

Developer-run evals for chat and agents: `pnpm eval` runs vitest-evals suites against the real code in-process, with baselines and `--compare`, and thumbs on answers feed `rocketflare evals promote`.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.11.0.md).

## 0.10.1 — 2026-09-25

A copy of the kit now hears about newer kit releases on its own: a Claude Code `SessionStart` hook tells the person once per session, with each release's summary and a pointer to `/rf-upgrade`.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.10.1.md).

## 0.10.0 — 2026-09-25

AI tracing now exports vendor-neutral OTLP spans with GenAI conventions — nested model, tool, retrieval and embeddings spans — to Langfuse, Phoenix or any backend, and records them locally for `rocketflare traces`.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.10.0.md).

## 0.9.0 — 2026-09-18

A plugin's `agentTools` may now be async and answer per tenant, and `@/plugins/api` exports `sealSecret`/`openSecret` so a plugin can store a tenant's credential encrypted.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.9.0.md).

## 0.8.1 — 2026-09-18

Agent context now loads on demand: rules scope by `paths:` and `CLAUDE.md` names its docs rather than `@`-importing them, cutting roughly 100k tokens from every session start.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.8.1.md).

## 0.8.0 — 2026-09-18

**Plugin compatibility is OBSERVED rather than declared**: a plugin states one `minKit` floor and the symbols it `uses`, which the kit checks against a ledger it emits — and porting notes become instructions rather than essays.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.8.0.md).

## 0.7.0 — 2026-09-18

**The plugin contract becomes injected context with a version of its own, and deleting a tenant now purges the R2 objects and plugin state the FK cascade cannot reach.** (D31; `docs/CONCEPTS.md` §16.)
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.7.0.md).

## 0.6.1 — 2026-09-17

**0.6.0's gate was red for anyone with a default plugin installed, and this is the fix:** the wrangler parity test demanded tomls that `pnpm plugin add` deliberately never writes.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.6.1.md).

## 0.6.0 — 2026-09-17

Analytics left the kit: it is `rocketflare-plugin-analytics` 1.0.0 now, a separate repository installed by `pnpm plugin add` and listed in `.rocketflare.json` `defaultPlugins`, so a fresh clone still gets dashboards (D31; `docs/CONCEPTS.md` §8 is a pointer, §16 the decision record).
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.6.0.md).

## 0.5.0 — 2026-09-17

**The kit gained the seam a plugin plugs into (D31): five barrels, closed registries reopened as `CORE_X`, `pnpm plugin` as the lifecycle, and the demo feature re-shipped as the reference plugin — an app with no plugins behaves as before.**
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.5.0.md).

## 0.4.0 — 2026-09-16

**An agent run can now stop and ask a person, resume on their answer, and be watched live on a page of its own** (issues #17 and #7) — four schema changes and one new `[vars]` key.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.4.0.md).

## 0.3.0 — 2026-09-15

Feature flags have a source (D30): `FEATURES_ENABLED` in `[vars]` decides whether a surface ships in a deployment at all, and a global admin drives the per-organisation rollout from `/admin/feature-flags` with no redeploy.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.3.0.md).

## 0.2.0 — 2026-09-14

**Breaking, with three migrations.** Groups and per-row visibility for documents and dashboards, AG-UI as the wire protocol for chat and agent runs, a chat inspector with per-turn model attribution, a document viewer, and `run_worker_first` covering every API prefix.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.2.0.md).

## 0.1.0 — 2026-09-11

The first release: the whole kit — `docs/CONCEPTS.md` §§1–12 — and the §13 upgrade path that lets a detached, renamed copy absorb every release after it.
[Porting note](https://github.com/rocketflare-dev/rocketflare/blob/0.52/docs/upgrades/0.1.0.md).
