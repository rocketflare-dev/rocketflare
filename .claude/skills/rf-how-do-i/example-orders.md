# A worked slice: orders with an approval step, as a domain

<!-- agent-docs-check: hypothetical — every orders path below is what you would create -->

Use it for its **shape**, not its nouns. Tickets, expenses, bookings or reviews get the same walk.

Contents: [Step 0](#domain-plugin-or-core-step-0) · [The interview](#the-interview-step-1) ·
[The layers](#the-layers-step-2) · [The traps](#the-traps-that-apply-here-step-3) ·
[Sizing](#sizing-step-4)

> "I want to create orders, approve them, and see dashboards."

## Domain, plugin or core? (step 0)

No published plugin does purchase orders, and they are this organisation's own process: a domain, id
`orders`.

## The interview (step 1)

- **What is an order, and who owns it?** A purchase request inside one organisation (`tenantId`), which
  remembers who raised it (`requestedByUserId`).
- **What states?** `draft → submitted → approved | rejected`; an approved order can be `cancelled`.
- **Who does what?** A member raises and submits their own; an admin decides anyone's; everyone in the
  organisation can read.
- **What must not happen on the request?** The email to the requester.
- **What gets counted?** Orders per week by status, and approval turnaround.
- **Live?** The approvals queue refreshes when a colleague decides.

**Read back:** *An order is raised by a member inside one organisation and moves draft → submitted →
approved or rejected, with cancellation after approval. Members raise and submit their own; admins decide.
Decisions email the requester, refresh every open queue, and feed a dashboard of volume and turnaround.*

## The layers (step 2)

Three trees (`packages/shared/src/orders/`, `apps/web/src/orders/`, `apps/cli/src/orders/`) and one line in
each of the five app lists (`.claude/rules/kit/domains.md`). Copy from `packages/kit-examples/src/example-hr/` (laid out as the app's trees): its leave request is
an approval like this one.

| Layer | Where, in the domain | Slot | Copy from | Green when |
|---|---|---|---|---|
| Contract | `packages/shared/src/orders/index.ts`, imported as `@rocketflare/shared/orders/index`: the schemas, and `ORDER_STATUSES` as the one source for the enum and the UI | `SharedDomain` | `packages/kit-examples/src/example-hr/shared/index.ts` | `pnpm typecheck` |
| Subject, event | the same file: `Order`, `orders.order.decided` | `subjects`, `events` | the same file | `pnpm test config` |
| Schema | `apps/web/src/orders/db/schema.ts`: `id`, `tenantId: tenantRef(tenants)`, `requestedByUserId`, `status`, `decidedByUserId`, `decidedAt`, `...timestamps()`, `tenantIsolation('orders_orders')` | a line in `app-schema.ts` | `packages/kit-examples/src/example-hr/web/db/schema.ts` | `pnpm db:generate`, **read the SQL**, `pnpm db:migrate` |
| Permissions | `apps/web/src/orders/index.ts` | `grants`, per role | `example-hr`'s `grants` | a 403 test for the role refused |
| Route | `server/routes.ts`. **The decision is its own route** (`POST /:id/decision`), not a `PATCH` that sets a status | `mounts` | `packages/kit-examples/src/example-hr/web/server/routes.ts` | its API test, tenant isolation included |
| Service | `server/orders.ts`: which status may follow which, and who may make each move. It emits the event after the row is stored | none | `packages/kit-examples/src/example-hr/web/server/leave-actions.ts` | tested through the route |
| Job | `orders.decided`, or the kit's `email.send` when it is only an email | `jobs`, `jobHandlers` | `packages/plugin-example-feature/src/jobs/ping.ts` | the message is in `stubs(env).queue.messages` |
| Nudge | `ctx.nudge('orders:order', id)` in the service, after the commit | none | `example-hr` | `stubs(env).hub.broadcasts` |
| Hook and page | `ui/hooks/useOrders.ts`, `ui/pages/OrdersPage.tsx` | `routes`, `nav`, `queryKeys` | `packages/kit-examples/src/example-hr/web/ui/` | `pnpm test ui` |
| Cube | `server/cubes.ts`, `where: eq(orders.tenantId, tenantIdOf(ctx))` | `extensions: analyticsExtensions({ cubes, cubeIsolationCases })` | the analytics plugin | its own tenant-isolation case |
| CLI (optional) | `apps/cli/src/orders/index.ts`, with `--json` | `register` | `packages/kit-examples/src/example-sales/cli/index.ts` | `pnpm --filter @rocketflare/cli test` |

## The traps that apply here (step 3)

- Another organisation's order id is a 404 on every route, the decision included.
- "Members see only their own" is an extra `userId` filter. Dropping the tenant filter because it "already
  narrows it" is how data leaks.
- **Approve is a transition, not a field write**: a `PATCH` that accepts any status lets a member approve
  their own order.
- The email is a job, not an `await` in the route.
- A `budgets` domain that books an approved order handles `orders.order.decided`. Only a synchronous read
  goes through `orders/public.ts`, with `orders` in its `dependsOn`.
- `orders:order` is the same string in the nudge and in `queryKeys`.
- `Orders.count` can never be renamed once a dashboard stores it.

## Sizing (step 4)

The slice to the page first; the dashboard later, once real orders exist.

Say what the kit does **not** give: multi-step or conditional approval (two approvers, thresholds by
amount), a workflow engine behind `status`, and money (currency, rounding, tax). An "approver" is a role the
app adds ([roles.md](roles.md) §5) or a group raised to `admin` by a domain grant; "admins approve" is the
honest first cut.
