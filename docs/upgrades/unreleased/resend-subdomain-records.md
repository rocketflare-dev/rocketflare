---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision email` no longer doubles the subdomain in the DNS records it writes for a sending domain below the registered one, such as `mail.example.com`.

- Resend names a subdomain's records relative to the registered domain (`send.mail`, `resend._domainkey.mail` for `mail.example.com`). `qualifyRecordName` appended the whole sending domain to them, writing `send.mail.mail.example.com`, so the domain never verified.
- It now places a name that ends in the labels the sending domain adds to one of its parents under that parent (`send.mail.example.com`). A name relative to the sending domain itself (`send`) and an already-qualified one are handled as before.

## How to apply

- Take `packages/kit-tools/src/provision/resend.ts`.
- If the copy provisioned email on a subdomain before this release, delete the doubled records (`*.mail.mail.example.com`-shaped names) from the Cloudflare zone, then run `pnpm provision email` again. A copy that fixed the names by hand in its own `qualifyRecordName` can take the kit's function instead.

## Conflicts to expect

`packages/kit-tools/src/provision/resend.ts` → `qualifyRecordName` gains a loop over the domain's parents → take the kit's function whole.

## Verify

- `pnpm provision email` on a `mail.<your domain>` sending domain writes `send.mail.<your domain>` and `resend._domainkey.mail.<your domain>`, and Resend reports the domain verified.
