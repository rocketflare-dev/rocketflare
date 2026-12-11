---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The bindings-registry test's `HYPERDRIVE` and `EMAIL` spot checks now hold in a copy whose tomls declare those blocks, so the gate's typecheck passes after `provision --driver postgres` or with `EMAIL_SENDER=cloudflare`.

- `apps/web/tests/config/bindings-registry.test.ts` pinned `HYPERDRIVE` to `Hyperdrive | undefined` and `EMAIL` to `SendEmail | undefined`, the kit's unprovisioned toml. Once a toml declares the block, `wrangler types` makes the binding required and the typecheck failed with TS2344. Each now equals the app's own binding type and extends the optional one, so a degraded registry (`unknown`) still fails.

## How to apply

- In `apps/web/tests/config/bindings-registry.test.ts`, replace `expectTypeOf<RegisteredBindings['HYPERDRIVE']>().toEqualTypeOf<Hyperdrive | undefined>()` with `expectTypeOf<RegisteredBindings['HYPERDRIVE']>().toEqualTypeOf<AppBindings['HYPERDRIVE']>()` and `expectTypeOf<RegisteredBindings['HYPERDRIVE']>().toExtend<Hyperdrive | undefined>()`. An app may already carry these two lines (a fix made during its replant): then this step is done.
- Replace `expectTypeOf<RegisteredBindings['EMAIL']>().toEqualTypeOf<SendEmail | undefined>()` with `expectTypeOf<RegisteredBindings['EMAIL']>().toEqualTypeOf<AppBindings['EMAIL']>()` and `expectTypeOf<RegisteredBindings['EMAIL']>().toExtend<SendEmail | undefined>()`.

## Conflicts to expect

- An app that already made the `HYPERDRIVE` change by hand merges it cleanly (the same lines). One that changed these lines differently takes the kit's.

## Verify

- `pnpm web typecheck` passes, with and without a `[[hyperdrive]]` or `[[send_email]]` block in `apps/web/wrangler.toml`.
