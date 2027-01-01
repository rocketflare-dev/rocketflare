---
breaking: false
migrations: []
areas: [api, tooling, ci]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./config#coreConfig
    change: compatible
---

## What changed

The app's email can name a reply address with `EMAIL_REPLY_TO`, and the kit's code checks take less of an app's CI time.

- `EMAIL_REPLY_TO` in `[vars]` is the Reply-To of every email `sendEmail` sends, through Resend or Cloudflare. It is one bare address. Unset, nothing changes.
- The Node API, driver and tenant-query checks parse only the files whose text holds a word they look for. What they find is the same.
- `@anthropic-ai/sdk` is 1.25.0.

## How to apply

- Remove the app's own reply-to edit from `packages/kit-core/src/config.ts` and `packages/kit-core/src/email/outbound.ts`, and keep the `EMAIL_REPLY_TO` value in both tomls. A value with a display name (`Help <help@example.com>`) must become the bare address, or the app refuses to start. <!-- applies: grep apps/web/wrangler*.toml ^EMAIL_REPLY_TO -->
- Remove `EMAIL_REPLY_TO` from the app's own config slice (`apps/web/src/config.ts`, or a plugin's or domain's `config`): `coreConfig` declares it now, and two slices may not declare one key. <!-- applies: grep apps/web/src/** EMAIL_REPLY_TO\s*: -->
- Set `EMAIL_REPLY_TO` in both tomls if nobody reads the `EMAIL_FROM` mailbox. <!-- applies: info -->

## Conflicts to expect

- `packages/kit-core/src/config.ts` and `packages/kit-core/src/email/outbound.ts` → `EMAIL_REPLY_TO` added → take the kit's lines over an app's own.

## Verify

- `pnpm gate` passes.
