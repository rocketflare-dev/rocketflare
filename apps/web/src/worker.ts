/**
 * Cloudflare Worker entry: `export default { fetch, queue, scheduled, email }` plus the in-script
 * Durable Object class (`NotificationsHub`) and the Workflow class (`AgentRunWorkflow`). The app's
 * `host` (`./host.ts`) is handed to the entry points and the Workflow class, which build a platform
 * per invocation.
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
 */
import { email } from './api/email'
import { app } from './api/index'
import { scheduled } from './api/scheduled'
import { createAgentRunWorkflow } from './api/workflows/agent-run'
import type { AppBindings } from './env'
import { host } from './host'
import { createNotificationsHub } from './platform/cloudflare/notifications-hub'
import { queueHandler } from './platform/cloudflare/queue'

export class NotificationsHub extends createNotificationsHub<AppBindings>() {}
export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}
export * from './plugins/worker-exports'

export default {
  fetch: app.fetch,
  queue: queueHandler(host),
  scheduled,
  email,
} satisfies ExportedHandler<AppBindings>
