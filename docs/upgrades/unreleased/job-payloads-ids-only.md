---
breaking: false
migrations: ["the email_outbox table and its status enum"]
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-contracts/./registry/jobs#CORE_JOB_VARIANTS
    change: compatible
  - row: kit-contracts/./registry/jobs#buildJobSchemas
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-core/./db/client#CoreSchema
    change: compatible
  - row: kit-core/./unit#KitCoreJobType
    change: compatible
  - row: kit-core/./unit#createKitCoreUnit
    change: compatible
  - row: kit-tools/./dev/tool-egress#toolEgressReport
    change: compatible
---

## What changed

Job payloads and agent-run step results now carry ids and statuses only, never content, because Cloudflare stores both outside the database's region (#389); the gate and `pnpm plugin check` enforce it for every unit's jobs.

- kit-core: `email.send`'s payload is `{ emailId, tenantId? }`, the id of a new `email_outbox` row holding the recipient and the rendered message. The handler reads the row, sends, and clears its content (the address included), keeping the reason, organisation, status and times; a row already settled is not sent again. A dropped job settles its row `dropped`; the nightly sweep expires a row unsent after 7 days and deletes every row after 30.
- kit-sdk: `queueEmail(ctx, { to, subject, html, text?, link?, reason, tenantId })` from `@rocketflare/kit-sdk/email` writes the row and enqueues the job. `emailSendPayloadSchema` / `EmailSendPayload` are deprecated (use `emailOutboxPayloadSchema`); an `email.send` message in the old shape still queued at deploy fails the envelope check and is acked unsent.
- kit-core: the `activity.record` job is removed (it had no producer); `activityRecordPayloadSchema` / `ActivityRecordPayload` are deprecated with no replacement. Insert activity where it happens with `recordActivityAs`.
- kit-tools: `@rocketflare/kit-tools/dev/job-payloads` walks every job payload schema and refuses a string with no `max` or one over 200, `.email()`, `.url()`, `z.unknown()`, `z.any()`, `z.record()`, and a field named `html`, `body`, `content`, `text`, `subject`, `email`, `message` or `prompt`. `apps/web/tests/config/job-payloads.test.ts` runs it in the gate with the app's allowlist (`<type>.<field>` → reason); `pnpm plugin check` warns about a plugin's job as `<id>:job-payload:<type>.<field>` in this release, and fails it from a later minor: fix a plugin's payload now.
- kit-agents: an agent run's `execute#N` and `finish` steps return `errorCode` (one of `RUN_ERROR_CODES`) in place of the error's text, which is on the `agent_runs` row as before.
- Docs: the jobs README, `docs/CONCEPTS.md` §5 and §9, `docs/DEPLOY.md` "Data residency", `.claude/rules/kit/cloudflare.md` ("Queues and Workflows hold ids, never content").

## How to apply

- Take the release, then run `pnpm db:generate` and `pnpm db:migrate`: the upgrade generates the `email_outbox` migration into the app's journal.
- Copy `apps/web/tests/config/job-payloads.test.ts` from the release if the upgrade did not add it, and run it: each finding is one of your own job payloads (a domain's `jobs`, an installed plugin's) carrying a field that could hold content.
- For each finding, move the content to a row of your own table, carry the row's id in the payload, and read the row back in the handler under the job's tenant. Where a field is genuinely an identifier, give it a `max` of at most 200; where it must stay, add `'<type>.<field>': '<why it is not content>'` to `APP_ALLOWLIST` in that test.
- Replace every hand-built `email.send` enqueue (`ctx.enqueue({ type: 'email.send', payload: { to, subject, html, … } })`) with `await queueEmail(ctx, { to, subject, html, text, link, reason, tenantId: ctx.tenantId })` from `@rocketflare/kit-sdk/email`.
- Replace every `activity.record` enqueue with an inline `recordActivityAs(db, input, actor)` from `@rocketflare/kit-sdk/events`, inside the transaction of the change it records where there is one.
- If your own Workflow returns text from a step (a model's answer, an error message), write it to a row and return its id.

## Conflicts to expect

- An app that edited `packages/kit-core/src/email/email-send.ts`, `packages/kit-core/src/org/invitations.ts` or `packages/kit-core/src/unit.ts` gets a three-way merge there; the release's shape of each is the one the new payload needs.

## Verify

- `pnpm test config apps/web/tests/config/job-payloads.test.ts` passes.
- `pnpm plugin check` reports no `job-payload` warning.
- Under `pnpm dev`, inviting someone logs `[email:dev]` and leaves the invitation's `email_outbox` row `logged` with `recipient`, `subject` and `html` null.
- `pnpm gate` passes.
