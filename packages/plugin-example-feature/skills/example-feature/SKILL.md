---
name: example-feature
description: Exercises the example-feature reference plugin end to end (turns its flag on, creates and lists notes, sends the example-feature.ping job through the queue, follows a signed public ping link) or explains what each part demonstrates before it is deleted. Use when someone asks to try, demo, smoke-test or understand the reference plugin, or to prove the queue or a public mount works locally.
---

# example-feature: exercising the reference plugin

`example-feature` ships to be read and then deleted. What each part demonstrates is in
`packages/plugin-example-feature/README.md`: answer "what does X show?" from it.

## Before anything

1. `pnpm dev:status`. If nothing is listening on port 3000, run `pnpm dev` in the background and wait for it.
2. `pnpm cli whoami`. If it is not signed in, the person runs `pnpm cli login --server http://localhost:3000`: a
   browser opens, so you cannot do it for them.

## 1. Turn the flag on

The flag `example-feature` is **off** by default, and the routes answer 404 `feature_disabled` until it is on. Check
with `pnpm cli features list`. A global admin turns it on at <http://localhost:3000/admin/feature-flags>.

## 2. Notes: create, read, and an event

- In the app: <http://localhost:3000/example-feature>. From the CLI: `pnpm cli example-feature notes list`.
- Members read and create; editing or deleting someone else's note is for an admin.
- Creating one emits `example-feature.note.created`: an entry appears in the activity feed, and the
  `example-feature.note-stats` agent runs (<http://localhost:3000/agents>), unless the title starts with "draft".

## 3. The job: producer, queue, consumer

`pnpm cli example-feature ping` enqueues the job and answers with its id. The proof is a line in the `pnpm dev`
output, `example-feature.ping: pong`, with the tenant id. No line means the consumer is not running.

## 4. The public mount: a signed link with no session

`POST /api/example-feature/ping-link`, signed in, returns a URL under `/api/hooks/example-feature/ping?state=…`, good
for a few minutes. Opening it needs no session and enqueues the same ping. A tampered or expired link answers 401;
with the flag off, 404.

## 5. The example sign-in (development only)

Sign out and open `/login`: "Example SSO (development only)" takes an email and plays an identity provider that
vouches for any address, which is why it answers 404 outside `APP_ENV=development`. Without a tenant, `SIGNUP_MODE`
applies. With `&tenantId=<id>&role=member` on the start URL, and the flag on there, the person lands in that
organisation with a membership marked "Managed" in Settings → People.

## 6. Copying its shape

- **Thin routes**: `apps/web/src/plugins/example-feature/api/routes.ts` validates and makes one call into
  `packages/plugin-example-feature/src/services/notes.ts`, which checks the role, the id, the row (404) and the
  own-row rule (403), in that order.
- **Engine and scaffold**: the engine imports no scaffold file. `server.ts` and `ui.ts` attach the routes and pages.
- **A mount is a loader** when its routes pull code nothing else at start-up imports
  (`.claude/rules/kit/worker-startup.md`).

After moving files: `pnpm plugin export example-feature --in-place`, then `pnpm plugin check example-feature`.

## 7. Deleting it

**Ask before `--apply`: it is the person's decision.**

1. `pnpm plugin remove example-feature` shows the plan; the same with `--apply` deletes the plugin, this skill
   included.
2. `pnpm db:generate --name plugin-example-feature-remove` writes `DROP TABLE "example_notes"`: read it, then
   `pnpm db:migrate`.
3. `pnpm gate`.
