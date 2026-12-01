---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The `NotificationsHub` Durable Object migration is now `new_sqlite_classes`, because Cloudflare no longer creates key-value backed namespaces and a first deploy failed with error 10099 or 10097.

- `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`: `[[migrations]] tag = "v1"` declares `new_sqlite_classes = ["NotificationsHub"]` instead of `new_classes`.
- The hub keeps no storage, so the backend changes nothing at run time.
- `docs/DEPLOY.md` (bindings table) and `.claude/rules/cloudflare.md` say the same.
- An environment that has already deployed is unaffected. Wrangler compares the deployed Worker's migration tag with the toml and sends only the migrations after it; with `v1` applied it sends none, so the line is never read there again. Its namespace stays key-value backed, which makes no difference to a hub with no storage.

## How to apply

- Take the change in both tomls, whether or not an environment has deployed: `new_sqlite_classes = ["NotificationsHub"]` under `tag = "v1"`. Keep the tag name `v1`.
- Nothing else to do in an environment that already deployed. Do not add a migration to convert it: Cloudflare cannot change an existing namespace's storage, and the hub has no use for it.
- A copy that already made this change by hand keeps its line, with its own comment or the kit's.
- A copy that renamed the tag, or added later migrations of its own, changes only the `new_classes` line of the migration that creates `NotificationsHub`.

## Conflicts to expect

None in a copy that left the migration alone. A copy that already patched the line by hand sees a conflict in the comment above it, in each toml: keep either comment.

## Verify

- `pnpm test config wrangler-parity` passes.
- `pnpm --filter @rocketflare/web exec wrangler deploy --dry-run` and `pnpm --filter @rocketflare/web exec wrangler deploy --dry-run -c wrangler.staging.toml` both succeed (after `pnpm --filter @rocketflare/web build:ui`).
- On a first deploy, `wrangler deploy` no longer fails with error 10099 or 10097.
