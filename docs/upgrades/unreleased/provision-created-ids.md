---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`cf-provision.sh` reads a created Hyperdrive or KV id only from a create that succeeded, and only from the id's own field, so a failed create no longer patches the Cloudflare account id into both tomls.

- A failed `wrangler hyperdrive create` or `wrangler kv namespace create` prints the API path, which holds the account id; the script took the first 32-hex string in the output, read that as the new id, and `--apply` wrote it into `wrangler.toml` and `wrangler.staging.toml`. Found in the field.
- The script now checks each create's exit status, then reads the id from `"id": "…"`, `id = "…"` or `Created new Hyperdrive … config: …`. Anything else stops with "could not create … or read its id" and the wrangler output.

## How to apply

- Take `packages/kit-tools/bin/cf-provision.sh` (the sealed package carries it).
- If an earlier provisioning run failed on Hyperdrive or KV, compare the `[[hyperdrive]]` and `[[kv_namespaces]]` ids in both tomls with your Cloudflare account id (`wrangler whoami`); one that equals it is wrong. Replace it with the real id from `wrangler hyperdrive list` / `wrangler kv namespace list`, or rerun `pnpm provision cloudflare <env> --force`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/cf-provision-ids.test.ts` passes.
- No id in `apps/web/wrangler.toml` or `apps/web/wrangler.staging.toml` equals the account id `wrangler whoami` prints.
