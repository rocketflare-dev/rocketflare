// The test kit's fixture app: a snapshot of the kit's `apps/web/src/worker.ts`. Do not edit: it is written from the kit's own file.
/**
 * Cloudflare Worker entry: `export default { fetch, queue, scheduled, email }` plus the in-script
 * Durable Object class (`NotificationsHub`) and the Workflow class (`AgentRunWorkflow`). The app's
 * `kit` (`./kit.ts`) is handed to every entry point but `fetch` (whose middleware reads it in
 * `api/index.ts`) and to the Workflow class: each builds the invocation's config, platform and
 * database from it.
 *
 * A class the platform constructs comes from a factory and is exported as a CLASS declaration,
 * `export class X extends createX() {}` — never `export const X = createX()`, which turns the
 * binding's generated type (`DurableObjectNamespace<import("./src/worker").X>`) into `any`. The
 * export name is the toml's `class_name`: renaming it needs a `renamed_classes` migration.
 * The classes are exported HERE — never from api/index.ts, which must stay importable from Node
 * tests.
 *
 * The third export line is the plugin seam: Cloudflare resolves a binding's `class_name`
 * against the named exports of THIS module and nowhere else, so a plugin that ships a DO or a
 * Workflow needs a line here. That line is permanent and names no plugin —
 * `plugins/worker-exports.ts` is the sixth barrel, one `export *` per installed plugin, written by
 * `pnpm plugin add` and deleted by `pnpm plugin remove`. Nothing about installing a plugin edits
 * this file.
 *
 * `fetch` is the app behind `withInternalDispatch`: the queue consumer and the cron entry relay
 * their work to `POST /__internal/dispatch` over the `SELF` service binding, answered there
 * before the app (and its middleware) sees the request (kit-platform-cloudflare's `dispatch.ts`).
 */

import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import { withInternalDispatch } from '@rocketflare/kit-platform-cloudflare/dispatch'
import { emailHandler } from '@rocketflare/kit-platform-cloudflare/email'
import { createNotificationsHub } from '@rocketflare/kit-platform-cloudflare/notifications-hub'
import { queueHandler } from '@rocketflare/kit-platform-cloudflare/queue'
import { scheduledHandler } from '@rocketflare/kit-platform-cloudflare/scheduled'
import { app } from './api'
import type { AppBindings } from './env'
import { kit } from './kit'

export class NotificationsHub extends createNotificationsHub<AppBindings>() {}
export class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}
export * from './plugins/worker-exports'

export default {
  fetch: withInternalDispatch(kit, app.fetch),
  queue: queueHandler(kit),
  scheduled: scheduledHandler(kit),
  email: emailHandler(kit),
} satisfies ExportedHandler<AppBindings>
