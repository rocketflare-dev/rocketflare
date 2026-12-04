---
breaking: false
migrations: []
areas: [database, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm db:migrate` renames a replanted app's 0.x role to `rocketflare_app` when `.rocketflare.json` names it under `replanted`, and `db:generate`'s scratch check drops the role it created.

- `.rocketflare.json` may hold `replanted: { from, at, legacyRole }`, written once by the replant. `packages/kit-tools/src/upgrade/release-manifest.mjs` checks its shape (`readReplanted`, `replantedProblems`, `legacyRoleProblem`), the manifest format stays 1, and `kit:upgrade` keeps the key.
- `packages/kit-tools/src/database/db-roles.ts` gains `legacyRole`: in the role phase, before anything is created, `ALTER ROLE <legacy> RENAME TO rocketflare_app` when only the old role exists; nothing when the new one exists (a warning with counts when both do). It refuses a privileged, system, owner, connected, or login-capable old role without `APP_DATABASE_URL` naming the new one. It never drops a role. `bin/db-roles.ts` reads the key; an app without it runs the same statements as before.
- `packages/kit-tools/bin/db-generate.ts`: when the scratch check had to create `rocketflare_app`, it drops it again afterwards, so it no longer blocks that rename.
- Docs: `docs/RLS.md` "After a replant", a rollback row in `docs/DEPLOY.md`, `.claude/rules/kit/database.md`, `docs/CONCEPTS.md` §13.8.

## How to apply

- Nothing for an app made from 1.0: it has no `replanted` key, and the role phase is unchanged for it.
- Take the kit's `packages/kit-tools` files as released (sealed package).
- In `docs/RLS.md`, `docs/DEPLOY.md` and `.claude/rules/kit/database.md`, take the kit's new paragraphs if the app keeps those documents.

## Conflicts to expect

- None in a 1.0 app: the changed files are sealed package code and kit docs.

## Verify

- `pnpm test api packages/kit-tools/tests/api/db-roles-legacy.test.ts packages/kit-tools/tests/api/db-roles.test.ts` passes.
- `pnpm db:migrate` prints `Role 'rocketflare_app' ready` with no `rename legacy role` line.
- `pnpm gate` passes.
