---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The documents now say that a deployed Worker fetching another Worker in the same account gets a bare 404 (Cloudflare's error 1042), and that a service binding in both tomls is the fix.

- `docs/DEPLOY.md` § Troubleshooting (new): the symptom, the service binding, and the `global_fetch_strictly_public` flag as the alternative.
- `.claude/rules/kit/cloudflare.md` ("A Worker calling another Worker"): the same, for an agent.
- The kit's tomls do not change.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces both documents where the app left them alone.
- If the app or a plugin fetches another Worker in the same Cloudflare account by URL, add a `[[services]]` binding to both tomls (the same `binding`, `service` naming each environment's Worker), call it through the binding, then run `pnpm types` and commit `worker-configuration.d.ts`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
