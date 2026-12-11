---
name: example-feature
description: Exercise the example-feature reference plugin end to end — turn its flag on, create and list notes, fire the example-feature.ping smoke job through the queue, and follow a signed public ping link — or explain what each part demonstrates before deleting it. Use when someone asks to try, demo, smoke-test or understand the reference plugin, or to prove the queue or a public mount works locally.
---

# example-feature — exercising the reference plugin

`example-feature` is the plugin the kit ships to be READ and then DELETED. It is
a notes list that touches every slot a plugin can fill. This skill is also the reference for the
plugin skills slot itself: it lives at `.claude/skills/example-feature/` because the plugin's
manifest declares `"skills": ["example-feature"]`, and `pnpm plugin remove example-feature` deletes
it with the rest of the plugin.

The map of what demonstrates what is `packages/plugin-example-feature/README.md` — read it
first, and answer "what does X show?" from it rather than from memory.

## Before anything: the dev server and a session

1. `pnpm dev:status` — if nothing is listening on :3000, run `pnpm dev` in the
   background (it keeps running) and wait for the port.
2. `pnpm cli whoami` — if it is not signed in, the human runs
   `pnpm cli login --server http://localhost:3000` (a browser opens). Do not try to do this for
   them.

## 1. Turn the flag on

The plugin's flag `example-feature` defaults **off**, and the mount answers 404
`feature_disabled` until it is on. Check with `pnpm cli features list`.

To turn it on, a global admin opens <http://localhost:3000/admin/feature-flags> and sets
**Example feature** to on (or to a rollout that includes the tenant). `pnpm seed --demo` sets it to
50 % tenant rollout, which may or may not include yours. Re-run `pnpm cli features list` to confirm.

## 2. Notes — the CRUD shape and the tenant predicate

- In the app: <http://localhost:3000/example-feature> (the nav item appears only with the flag on).
- From the CLI: `pnpm cli example-feature notes list`.

A new organisation gets one welcome note from the `onTenantCreated` hook. Members may read and
create; editing and deleting other people's notes is admin-level (`ExampleNote` grants).

Creating a note also EMITS `example-feature.note.created`. Two subscribers get their own
queued delivery: the handler writes an `example_note.created` row to the activity feed, and the
`example-feature.note-stats` agent is triggered (not for a title starting "draft") — it shows on
<http://localhost:3000/agents> with the event as who started it. `GET /api/agents/bindable?event=
example-feature.note.created` lists it as bindable too.

## 3. The smoke job — producer → queue → consumer

`pnpm cli example-feature ping` calls `POST /api/example-feature/ping`, which ENQUEUES
`example-feature.ping` and answers 202 with the job id. The proof is in the `pnpm dev` output: a log
line `example-feature.ping: pong` with the tenant id. No line → the queue consumer is not running;
check the `pnpm dev` output.

## 4. The public mount — a signed link with no session

`POST /api/example-feature/ping-link` (signed in) mints a URL under
`/api/hooks/example-feature/ping?state=…`, valid for a few minutes. Opening it needs NO session: the
handler verifies the signed state, re-checks the flag for the tenant the state names, and enqueues
the same ping. It is the shape every consent callback and webhook in a plugin follows. A tampered or
expired link answers 401; with the flag off, 404.

## 5. The example SSO — signing someone in through the identity seam (development only)

Sign out, open `/login`: "Example SSO (development only)" sits under the other methods with an
email field (`ServerPlugin.loginMethods`). Submitting goes to
`/api/hooks/example-feature/sso/start?email=…`, which plays an identity provider — it vouches for any
address, which is why both routes 404 outside `APP_ENV=development` — and redirects to `/sso/callback`,
which verifies the signed assertion and returns `identityFor(c, 'example-feature').signIn(...)`.
Without a tenant the usual `SIGNUP_MODE` applies (`invite_only` → "There's no invitation…"). Add
`&tenantId=<id>&role=member` to the start URL (flag on for that tenant) and the person lands in that
organisation with a membership marked "Managed" on Settings → People. The plugin wrote no session,
user or membership itself — that is the point.

## 6. Copying its shape into your own plugin

Most plugins start as a copy of this one, so three shapes are worth copying exactly:

- **Thin routes.** `api/routes.ts` validates, makes ONE call into `services/notes.ts` and answers.
  Each `…As(ctx: RequestCtx, …)` service takes the request context whole and does the checks in
  the kit's order: the role (`ctx.guard`), the id's shape, the row (404), the own-row rule (403).
  A route never guards, queries or decides by role itself; `pnpm plugin check` warns
  (`shape:fat-route`) when one does.
- **The engine / scaffold sort** in `plugin.json`. `scaffold` lists what an app will be handed as
  an example later: routes (`api/**`), the page (`ui/pages/**`), the CLI commands, the tests that
  drive them (`tests/{api,ui}/routes/**`), and the two assembly files (`scaffold.assembly`):
  `server.ts` attaches the routers to the engine with `withRoutes`, `ui.ts` the page and nav with
  `withPages`, and the barrel lines import those. Everything else is engine, and the engine
  imports no scaffold file (`pnpm plugin check` fails one that does); the scaffold reaches the
  engine through `entries` (`public.ts`, `ui/public.ts`, the shared contracts), and only the
  assembly imports the engine's units. After moving files, run
  `pnpm plugin export <id> --in-place`, then `pnpm plugin check`:
  every `shape:` warning names the file and the fix. A plugin with no sort gets one `unsorted`
  warning; none of them changes the exit code.
- **The mounts in `server.ts`.** The authed mount is a loader, so its routes leave Worker startup;
  copy it for a router whose routes pull code nothing else at startup imports. The public mount is
  eager: one small router whose imports load at startup anyway gains nothing from a loader. Which
  to pick, and how to see the difference: `.claude/rules/kit/worker-startup.md`.

## 7. Deleting it

`pnpm plugin remove example-feature` shows the plan; `--apply` deletes its directories (this skill
included), its barrel lines and its surface. Then `pnpm db:generate` emits `DROP TABLE
"example_notes"` — read it before `pnpm db:migrate` — and run the gate. Stop and ask before `--apply`:
it is the human's decision.
