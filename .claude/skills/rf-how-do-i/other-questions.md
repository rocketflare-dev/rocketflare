# Questions that are not a feature

Contents: [A role](#a-role) · [Kit behaviour](#kit-behaviour) · [A small seam](#a-small-seam) ·
[A test](#a-test) · [An integration](#an-integration)

These end in a plan too (SKILL.md step 5), and you still write no code.

## A role

[roles.md](roles.md) is the one path: read it and teach from it. No schema, no route. Settle three things:

1. **Which role**: a built-in one, or a new one with a `label`, a `rank` and the role it is `like` (§5).
2. **What changes, per core subject**: a replaced cell, a condition, a field rule, or a property.
3. **Who gives it**: invitations, `OIDC_ROLE_MAP`, or the single-tenant join role.

Check each wish against §6 and "Known gaps" before agreeing. Owner governance, support and the global admin
are not configurable. A noun of the app's own is a domain's subject with `grants`, not a cell.

The plan lists the `withCells`, `withProperties` and `APP_ROLES` lines, then §8's checks: `pnpm web
roles:table` (commit the table), the roles conformance suite, the gate, and the app's own route tests for
what was given or taken away.

## Kit behaviour

Find the module first (each package's `README.md` maps it), then recommend the first that works
(root `KIT.md`, "Changing the kit's code"):

1. **The public API or the scaffold**: a slot, a config var, a public subpath, a prop, or a route or page
   that is the app's own already.
2. **Edit the package file.** It is allowed; `pnpm kit:upgrade` merges later releases into it. Then run
   `pnpm test --kit <folder>` (the gate never does), judge each failure as the change they meant or a bug,
   and pin the edit in the app's own tests. A kit bug or a missing seam is worth an issue to the kit.

Example, "change how the chat stream formats tool calls": the page is scaffold
(`apps/web/src/ui/pages/chat/ChatPage.tsx`, level 1). The bubble is kit-ui's
`components/chat/ChatBubble.tsx`, and the events are built in kit-ai's `chat/internal/agui.ts` (level 2).

Two package files an app may need to edit:

| To | Edit |
|---|---|
| correct a model's price | `MODEL_PRICES` in `packages/kit-contracts/src/ai/pricing.ts` (USD per million tokens, by model-id prefix), and `PRICES_UPDATED`. A model left out shows "—" |
| add a chat or embeddings provider | `packages/kit-ai/src/models/README.md`, "Adding a provider or a model". A vendor that speaks an existing format needs only a `PROVIDER_PRESETS` entry in `packages/kit-contracts/src/ai/config.ts` |

The plan names the level, the module and the reason.

## A small seam

Data on the unit (`defineDomainUi`, `defineDomain`, or a plugin's halves) or in the app's own file, never a
kit edit. Every slot: [slice.md](slice.md), "One row per layer".

| They want | Where |
|---|---|
| a count on a nav item | `navBadges: { '<id>:<name>': { queryKey, path, guard } }`, and `badgeKey` on the item |
| a link in the user menu | `userMenu: [{ to, label, icon, guard }]` on the unit, or `createKitUi({ userMenu })` in `apps/web/src/ui/kit.ts` |
| a heading or data rows in the side nav | a group's `section`, `action` and `rows`. Model: `packages/kit-examples/src/example-sales/web/ui/index.ts` |
| no search engine indexing | `NO_INDEX = "true"` in both tomls |
| a response header | `responseHeaders` on the unit, or `APP_RESPONSE_HEADERS` in `apps/web/src/api/response-headers.ts`; a `_headers` file in `apps/web/src/ui/public/` for static files |
| search over only some documents | `knowledgeSearchTool(ctx, { name, description, filters })` in the unit's `tools`, or `searchKnowledge(ctx, { query, filters })`. Model: `packages/kit-examples/src/example-hr/web/server/tools.ts` |

## A test

**Run a kit package's tests**: `pnpm test --kit <folder>`, the folder's name under `packages/` (`kit-ai`,
`plugin-<id>`). The gate never runs them in an app (`.claude/rules/kit/testing.md`, "Where a test lives").

**One fails**: if the app edited that package, it is the change they meant (keep the edit, pin it in the
app's own tests) or a bug in the edit (fix it). If the app removed a unit or changed a default, it is that
choice, not a bug.

**A conformance case fails for a kit route changed on purpose**: waive that one case, never the suite, in
`routeWaivers` in `apps/web/src/kit-checks.ts`, with a reason a reviewer can check. The failing test's name
starts with the case key (`packages/kit-testkit/ROUTE-CASES.md`):

```ts
routeWaivers: { 'route:documents D3': 'Uploads are versioned here, so the same text answers 201' }
```

- A **permission** case also needs the app's own test of the new rule:
  `{ reason, replacedBy: 'tests/api/<file>.test.ts' }`, that file naming the case key.
- **An authentication or tenant-isolation case (every `:sign-in` and `:session-only` one) is never
  waived.** Tell them the route must keep that behaviour, and offer another way to the change they wanted.

**A test names `member` or `admin` and fails after a cell changed**: ask the matrix instead
(`roleThatCan('manage', 'Document')`, `roleThatCannot`, `roleWhere` from `@testkit/integration`), and skip
the case when no role fits.

**Pin the app's own nav, Home or composition**: an app test under `apps/web/tests/ui/` (model:
`packages/kit-examples/tests/example-hr/ui/leave-nav.test.tsx`), asserting over what the app composes
(`@testkit/fixtures/composition`), never a hard-coded list of the kit's units.

**Test a kit page the app changed**: an app receives no test of the kit's scaffold, so this one is its own,
under `apps/web/tests/ui/`, with `renderWithProviders`. Start from the kit's test of that page: the
repository in `.rocketflare.json` `kit.repo`, at tag `kit.version`, file `tests/kit-only/ui/<page>.test.tsx`
under `apps/web/`. Drop the cases about what the app removed, and assert what its page does now.

## An integration

"Connect to X" (Xero, Slack, a calendar, a CRM). The kit holds the connection, the sealed credential, the
sign-in, the refresh, the screens and the audit; the person writes only what X is and what the app does with
it. Read `docs/CONCEPTS.md` §17 for what exists and its gaps (no outbound webhooks),
and `pnpm plugin list --available` for a published one first.

1. **Settle with them**: whose account acts (the organisation's, each person's, or either), how X signs in (an
   API key, or a sign-in the person grants), what the app reads and writes there, and which writes need a yes.
2. **The path**: `pnpm integration new <id> --auth apikey|oauth2 --in <domain|plugin>` (`--new-domain` when the
   vendor gets a domain of its own) writes the declaration, its test and the operator's secret names. They fill in `hosts`, `health` and the tools, list it under the
   unit's `integrations` slot and run the scaffolded test, which uses `@testkit/integrations`
3. **Who may connect or manage it** is the role matrix (`roles.md`, "Integrations"); never a screen of their own
4. **Name the traps**: the rules in `.claude/rules/kit/integrations.md` (one client, no stored token, who
   acts, an SDK that must run on workerd). For OAuth the operator registers `<APP_URL>/api/integrations/callback`
   with the vendor and sets two secrets

Size: an API-key vendor with a few tools is small; a vendor that pushes changes to the app adds `webhooks` and `events` (the rule, "Receiving webhooks").
