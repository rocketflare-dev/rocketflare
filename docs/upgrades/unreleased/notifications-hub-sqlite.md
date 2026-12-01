---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The `NotificationsHub` Durable Object migration is now `new_sqlite_classes`, because Cloudflare no longer creates key-value backed namespaces and a first deploy failed with error 10099 or 10097.

- `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`: `[[migrations]] tag = "v1"` declares `new_sqlite_classes = ["NotificationsHub"]` instead of `new_classes`.
- The hub keeps no storage, so the backend changes nothing at run time.
- `docs/DEPLOY.md` (bindings table) and `.claude/rules/cloudflare.md` say the same.
- Cloudflare's documentation: a namespace's storage backend cannot change once it exists, and `new_sqlite_classes` cannot be set on a class already deployed. The only route between the two is deleting the class and creating it again.
- Accounts that already have a key-value namespace can still create more. An account without one cannot.

## How to apply

- Decide per Cloudflare account. Has a Worker from either toml been deployed with the `v1` migration as `new_classes` on that account?
- If no environment has ever deployed, take the change: set `new_sqlite_classes = ["NotificationsHub"]` under `tag = "v1"` in both tomls.
- If an environment has already deployed, keep `new_classes = ["NotificationsHub"]` in both tomls and do not take this change. Its namespace is key-value backed and stays so. The account can still create key-value namespaces, so an environment you deploy later on the same account works too. Record the kept line as a `localEdits` entry in `.rocketflare.json` so later upgrades do not offer it again.
- If production has deployed but staging lives on a different account that has no key-value namespace, staging cannot deploy `new_classes`. Keep both tomls identical (the parity test requires it) and move staging to production's account, or replace the hub's namespace everywhere, as below.
- Do not edit `tag = "v1"` in place on an environment that has deployed it in order to change the backend. Cloudflare applies a tag once, so the edit is not a conversion. If you want SQLite there, add a later migration that deletes the class (`deleted_classes`), and one that creates it again under a new class name with `new_sqlite_classes`, updating `class_name` and the `worker.ts` export. The hub holds only live WebSocket connections, so the cost is that connected clients reconnect.
- A copy that already patched this by hand with a comment of its own: keep your line and drop the comment if you like. The upgrade will show it as drift once, or not at all if the line now matches.

## Conflicts to expect

A copy that already changed the line to `new_sqlite_classes` by hand sees no conflict. A copy that kept `new_classes` on purpose sees a one-line conflict in each toml: keep `new_classes`.

## Verify

- `pnpm test config wrangler-parity` passes.
- `pnpm --filter @rocketflare/web exec wrangler deploy --dry-run` and `pnpm --filter @rocketflare/web exec wrangler deploy --dry-run -c wrangler.staging.toml` both succeed (after `pnpm --filter @rocketflare/web build:ui`).
- On a first deploy, `wrangler deploy` no longer fails with error 10099 or 10097.
