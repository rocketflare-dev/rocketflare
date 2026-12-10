---
breaking: false
migrations: []
areas: [config, provisioning, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-platform-cloudflare/./storage#createR2Storage
    change: compatible
  - row: kit-testkit/./fixtures/bindings#HostedHubNamespace
    change: compatible
---

## What changed

A new `[vars]` entry, `DATA_JURISDICTION` (`eu`, `us`, `fedramp` or blank), keeps the app's R2 buckets, KV namespaces and notifications hub in one Cloudflare jurisdiction; provisioning sets it from the database's region (#393).

- kit-core's config slice declares `DATA_JURISDICTION`; blank or missing means none. Both tomls carry `DATA_JURISDICTION = ""`, and the parity test wants it identical in both and on every `[[r2_buckets]]` block's `jurisdiction`.
- Set, direct uploads sign for `https://<account>.<jurisdiction>.r2.cloudflarestorage.com`, and every `NotificationsHub` object is addressed through `NOTIFICATIONS_HUB.jurisdiction(<it>)`. The hub holds nothing at rest; the objects addressed before are simply abandoned. Local workerd has no Durable Object jurisdictions, so under `APP_ENV=development` the hub is addressed without one.
- `pnpm provision neon` writes `eu` for an EU or UK Neon region (`aws-eu-*`, `azure-gwc`) and blank for any other, with `jurisdiction` on every R2 binding, in both tomls. It writes nothing over storage already created: an app provisioned before keeps its var and gets a warning.
- `pnpm provision cloudflare <env>` creates the buckets and the KV namespaces in the jurisdiction (`--jurisdiction`), sets each bucket's CORS rule there, and refuses a bucket that exists only outside it.
- `docs/DEPLOY.md` "Data residency" is updated and gains "Moving an existing app into a jurisdiction".

## How to apply

- Take the release.
- Add `DATA_JURISDICTION = ""` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, if the upgrade did not (the parity test compares `[vars]` keys).
- An app not yet provisioned does nothing more: its first `pnpm provision` writes the value and creates the storage in the jurisdiction.
- An app already provisioned whose data must rest in the EU moves its storage by `docs/DEPLOY.md` "Moving an existing app into a jurisdiction": a bucket or a namespace never changes jurisdiction, and setting the var alone points the app at buckets that do not exist. Otherwise leave the var blank.
- Commit both tomls and deploy each environment.

## Conflicts to expect

An app that edited the `[vars]` block or the `[[r2_buckets]]` block of a toml: carry the `DATA_JURISDICTION` line, and the comment above the R2 block, over by hand.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/patch-toml.test.ts packages/kit-tools/tests/config/provision-neon.test.ts` passes.
- `pnpm test config apps/web/tests/config/wrangler-parity.test.ts` passes.
- `pnpm gate` passes.
